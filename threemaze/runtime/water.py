"""The way of water: every pulse of the valve goes through here, whoever asks for it (ADR-0002, Rig
runtime: the safety envelope; docs/rig-file-v1.md, The valve).

    Water.ask()  -> refused, with the reason in a sentence
                 -> the valve's own thread -> OutputDevice.fire(), outcome() -> what came of it

- Limits. The rig file says how long a pulse may be, how long the valve stays closed between two
  and how long it may be open in a session; a flush of the line (prime) has a longest pulse of its
  own and counts for the other two. What goes beyond them is refused, never shortened. While nobody
  knows whether the valve has closed, nothing is given; only on a device that sends the samples too,
  and cannot close its output without ending them, the next pulse is what tells.
- One pulse at a time. An operator who asks while the valve is busy is refused, as they mean now. A
  reward of the task waits for the valve, for WAIT_S at most: two rewards of one sample, or one that
  the animal earns right after an operator's, are its own by the rules of the experiment, and to
  refuse one would make a trial without a reward of one that should have had it. That it has waited
  stands in the record. Later than that it would no longer tell the animal what it was for, and is
  refused.
- The record. A request is recorded before anything is done about it, and what came of it once the
  valve has closed (docs/data-format-v1.md, section 6). Nothing goes back to the motion worker, so
  no task can depend on a valve, and a session can be run again without one.
- The end. close() shuts the valve first, in the middle of a pulse too, and nothing opens it after
  that. A device that does not say that it has closed the valve raises an alarm, and is told again
  every RETRY_S as long as the session runs. One that hangs, and does not come back from a call at
  all, holds up neither the alarm (look_for_answer) nor the end.
- The guard (guard.py) can have it kept closed for a while: what runs then is cut short, and what
  waits goes on waiting. A trial that does not count any more gets no water at all (void), but for
  what an operator gives.

The valve's thread is the only one that opens it and waits for the device; ask(), telemetry(),
answered_late(), hold(), release() and void() come from the event loop and never wait for either.
"""
import logging
import math
import threading
from bisect import bisect_left
from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from ..api import DeviceError, OutputDevice, Pulse
from ..api.devices import first_line
from ..core.priority import come_first
from ..core.records import PulseOutcome
from ..link.server import text

if TYPE_CHECKING:
    from .session import Session

log = logging.getLogger("threemaze.runtime.water")

WAIT_S = 1.0          # how long a reward of the task waits for the valve at most
RETRY_S = 1.0         # how often a valve that may be open is told to close
SLACK_US = 1000       # a pulse that lasted so nearly as long as it should was given as it should
JOIN_S = 2.0          # how long the end waits for the valve's thread, once the valve was closed
ANSWER_S = 3.0        # a device that takes longer to close the valve, or to say that a pulse is over, hangs
MAX_LATE = 10         # answers that nobody waited for: so many are recorded, the others counted
MAX_WIDTH_US = (1 << 53) - 1   # what is asked for can be longer than any number may say (E2)

NO_VALVE = "This rig has no valve: its rig file binds no device to the role reward."
NOT_STARTED = "The session has not started yet."
ENDING = "The session is ending."
MAY_BE_OPEN = "The valve may still be open from the pulse before: look at it first."


class Calibration:
    """How much water a pulse gives: the points of the rig file, [[ms, ul], ...], which somebody has
    measured, and straight lines between them. Beyond them nobody knows."""

    def __init__(self, points: Sequence[Sequence[float]]):
        self._us = [round(ms * 1000) for ms, _ in points]
        self.ul = [ul for _, ul in points]

    def width_us(self, volume_ul: float) -> int | None:
        us = _between(volume_ul, self.ul, self._us)
        return None if us is None else round(us)

    def volume_ul(self, width_us: int) -> float | None:
        """In whole nanolitres, more than any valve is good for."""
        ul = _between(width_us, self._us, self.ul)
        return None if ul is None else round(ul, 3)

    def volumes_ul(self, longest_us: int) -> list[float] | None:
        """The least and the most that a pulse can give which is no longer than that."""
        if longest_us < self._us[0]:
            return None
        most_ul = _between(min(longest_us, self._us[-1]), self._us, self.ul)
        # Not rounded up, or it would take a pulse that is too long
        return [self.ul[0], max(self.ul[0], math.floor(most_ul * 1000) / 1000)]


def _between(x: float, xs: Sequence[float], ys: Sequence[float]) -> float | None:
    """The y at x on the lines through the points, whose x rise; None beyond them."""
    if not xs[0] <= x <= xs[-1]:
        return None
    i = bisect_left(xs, x)
    if xs[i] == x:
        return ys[i]
    return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1])


@dataclass
class _Request:
    cmd_id: int
    action: str                    # reward, prime
    source: str                    # task, operator
    stamp: dict[str, Any]          # what the protocol's event of it has besides: seq, trial ...
    width_us: int | None           # None if nobody can say how long the pulse is to be
    asked_ns: int = 0              # from when on it waits
    has_to_wait: bool = False      # the valve was not free when it was asked for
    sent_ns: int | None = None     # when the valve was told to open
    used_us: int = 0               # ... and how much of what a session has that counts for
    cut: str | None = None         # why the guard has closed it before its time
    is_over: bool = False          # what came of it is known, or nobody waits for that any more
    button: str | None = None      # of the experiment, which an operator has pressed for it

    @property
    def is_experiments(self) -> bool:
        """It stands in the experiment file: a reward of the task, or one of a button. Whoever presses
        one is told that it was done, and not what became of its water."""
        return self.source == "task" or self.button is not None


@dataclass
class _Sums:
    """Of the rewards that were given, for the control window. A flush is not the animal's water."""
    open_us: int = 0
    volume_ul: float = 0.0
    knows_volume: bool = True      # of every one of them
    rewards: int = 0
    manual: int = 0
    unmeasured: int = 0            # nobody has measured how long: as long as it was asked for
    refused: int = 0               # rewards of the task for which the valve has not opened


class Water:
    """The valve of one session, from arming until the session has ended."""

    def __init__(self, session: "Session"):
        self._session, rig = session, session.rig
        name = rig.bindings.get("reward")
        self._device: OutputDevice | None = session.outputs.get("reward")
        self._name = name
        # A device that also streams the samples closes its output only together with the stream
        self._closes_alone = self._device not in session.inputs.values()
        points = rig.calibration.get(name, {}).get("points")
        self._calibration = Calibration(points) if points else None
        limits = rig.safety.get("reward", {})
        self._longest_us = {"reward": _us(limits.get("maxPulseMs", 0))}
        if "prime" in rig.safety:
            self._longest_us["prime"] = _us(rig.safety["prime"]["maxPulseMs"])
        self._gap_us = _us(limits.get("minIntervalMs", 0))
        self._most_us = _us(limits.get("maxTotalMsPerSession", 0))
        self._cv = threading.Condition()
        self._firing = threading.Lock()        # held while the valve is told to open
        self._shutting = threading.Lock()      # and while it is told to close
        self._closing = threading.Lock()       # and during the end, close()
        self._hung: threading.Thread | None = None   # is still telling a device to close it that hangs
        self._overdue: _Request | None = None  # the pulse of which its device should have told long ago
        self._why_open: Exception | None = None   # ... why nobody knows then that it has closed
        self._cmd_id = 0
        self._waiting: deque[_Request] = deque()
        self._running: _Request | None = None
        self._last: _Request | None = None     # for which the valve was told to open last
        self._ending = False
        self._held: str | None = None          # why it is kept closed for a while
        self._void: dict[int, str] = {}        # the trials that get no water, and why
        self._free_ns = 0                      # when the valve may open again
        self._used_us = 0                      # how long it was open, as the limit counts it
        self._doubt: _Request | None = None    # the pulse after which nobody knows if it has closed
        self._unanswered: dict[int, _Request] = {}
        self._late: list[PulseOutcome] = []    # answers to the pulse that runs, once it is given up
        self._n_late = 0
        self._sums = _Sums()
        self._said: set[tuple[str, str | int]] = set()   # what has raised its alarm
        self._thread = threading.Thread(target=self._run, name="valve", daemon=True)
        if self._device is not None:
            self._thread.start()

    # --- what is asked for ---------------------------------------------------------------------

    def ask(self, asked: Mapping[str, Any], t_host_ns: int, *, action: str = "reward",
            src: str = "motion", late_us: int = 0) -> tuple[int, str | None]:
        """A reward or a flush (prime), as the link protocol's reward event says it: duration_ms or
        volume_ul, with a source if it was not the task, and the button. late_us: how long ago the animal
        has earned it, if the motion worker was silent since: that counts as waiting for the valve. Returns
        its cmd_id and, if it is refused, why. If not, the listeners learn what came of it (on_output),
        as they do of a refusal."""
        with self._cv:
            self._cmd_id += 1
            cmd_id = self._cmd_id
        width_us, why_not = self._width(action, asked)
        source = asked.get("source", "task")
        stamp = {name: asked[name] for name in ("trial", "seq", "epoch", "t_dev_us", "world")
                 if asked.get(name) is not None}
        request = _Request(cmd_id, action, source, stamp, width_us, button=asked.get("button"))
        data = {name: value for name, value in asked.items()
                if name in ("volume_ul", "source", "button") or isinstance(value, Mapping)}
        row = {"src": src, "kind": "request", "cmd_id": cmd_id, "action": action,
               **{name: value for name, value in stamp.items() if name != "world"}}
        if width_us is not None:
            row["width_us"] = width_us
        if data:
            row["data"] = data
        if not self._record(row, t_host_ns):
            why_not = ("record", "It could not be recorded.")
        now = self._session.clock.now_ns()
        request.asked_ns = now - late_us * 1000
        with self._cv:
            why_not = self._hindrance(request, why_not, now)
            if why_not is None:
                self._waiting.append(request)
                self._cv.notify_all()
                return cmd_id, None
        self._refuse(request, *why_not)
        return cmd_id, why_not[1]

    def _width(self, action: str, asked: Mapping[str, Any]
               ) -> tuple[int | None, tuple[str, str] | None]:
        """How long the valve has to be open for what is asked for, or why nobody can say."""
        duration_ms, volume_ul = asked.get("duration_ms"), asked.get("volume_ul")
        for size in (duration_ms, volume_ul):
            if isinstance(size, Mapping):      # of an operator: {"param": "rewardMs"}
                [value] = size.values()
                return None, ("value", f'Only the task knows its value "{value}": say how many'
                                       " milliseconds or microlitres.")
        if duration_ms is not None:
            return round(min(duration_ms * 1000, MAX_WIDTH_US)), None
        if self._calibration is None:
            return None, ("calibration", "The rig file has no calibration of the valve, so nobody"
                          f" knows how long {volume_ul:g} µl take. Write what you have measured"
                          f' into it, "calibration": {{"{self._name or "valve"}": {{"points": [[ms,'
                          ' ul], ...]}}, or give the reward in milliseconds (durationMs).')
        width_us = self._calibration.width_us(volume_ul)
        if width_us is None:
            least, most = self._calibration.ul[0], self._calibration.ul[-1]
            has = f"goes from {least:g} to {most:g}" if most > least else f"has only {least:g}"
            return None, ("beyond", f"Nobody has measured how long {volume_ul:g} µl take: the"
                          f" calibration of the valve {has} µl.")
        return width_us, None

    def _hindrance(self, request: _Request, why_not: tuple[str, str] | None, now: int
                   ) -> tuple[str, str] | None:
        """Why the valve must not open for it, or None; with the lock."""
        if self._device is None:
            return "valve", NO_VALVE
        if not self._session.has_begun:
            return "early", NOT_STARTED
        if self._ending:
            return "ending", ENDING
        if (why := self._why_void(request)) is not None:
            return "void", why
        if not request.is_experiments and self._held is not None:   # they mean now
            return "held", self._held
        longest_us = self._longest_us.get(request.action)
        if longest_us is None:
            return "prime", ('The rig file does not say how long the line may be flushed: write'
                             ' "prime": {"maxPulseMs": ...} into its "safety".')
        if why_not is not None:
            return why_not
        width_us = request.width_us
        if self._doubt is not None and self._closes_alone:
            return "open", MAY_BE_OPEN
        if width_us < 1:
            return "length", "No valve opens for less than a microsecond."
        if width_us > longest_us:
            what = "safety.prime" if request.action == "prime" else "safety.reward"
            return "length", (f"A pulse of {_ms(width_us)} is too long for this rig, whose valve"
                              f" may be open for {_ms(longest_us)} at a time ({what}.maxPulseMs).")
        promised, left_us = self._promised(), self._left_us()
        if width_us > left_us:
            return "total", (f"The valve may be open for {_ms(self._most_us)} in a session, of"
                             f" which {_ms(left_us)} are left"
                             " (safety.reward.maxTotalMsPerSession).")
        waited_us = (now - request.asked_ns) // 1000
        if waited_us > WAIT_S * 1e6:
            return "late", _too_late(waited_us)
        wait_us = (self._free_after(promised, now) - now) // 1000
        if wait_us <= 0:
            request.has_to_wait = self._held is not None or waited_us > 0
            return None
        if not request.is_experiments:
            return "busy", ("The valve is busy with another pulse." if promised else
                            f"The last pulse has just ended: this rig keeps {_ms(self._gap_us)}"
                            " between two (safety.reward.minIntervalMs).")
        if waited_us + wait_us > WAIT_S * 1e6:
            return "late", (f"The valve is not free for another {_about(wait_us)}, and by then the"
                            " animal would no longer know what the water is for.")
        request.has_to_wait = True
        return None

    def _promised(self) -> list[_Request]:
        """What the valve is still to give, the running pulse included; with the lock."""
        return [*self._waiting, *([self._running] if self._running else [])]

    def _left_us(self) -> int:
        """How long the valve may be open in this session, besides what is promised; with the lock."""
        used_us = self._used_us + sum(one.width_us for one in self._promised())
        return max(0, self._most_us - used_us)

    def _free_after(self, promised: Sequence[_Request], now: int) -> int:
        """When the valve may open again if these are given first; with the lock."""
        at = self._free_ns
        for one in sorted(promised, key=lambda one: one.cmd_id):
            begins = one.sent_ns if one.sent_ns is not None else max(at, now)
            at = max(begins + one.width_us * 1000, now) + self._gap_us * 1000
        return at

    # --- the valve's thread --------------------------------------------------------------------

    def _run(self) -> None:
        while (request := self._next()) is not None:
            try:
                came = self._give(request)
                if came is not None:
                    self._finish(request, came)
            except Exception as exc:  # noqa: BLE001 - a mistake here must not leave the valve alone
                log.exception("session %s: pulse %d", self._session.session_id, request.cmd_id)
                self._finish(request, Pulse("unresolved", reason=first_line(exc), is_closed=False))

    def _next(self) -> _Request | None:
        """The next pulse, once the valve may open for it; None when the session ends. Meanwhile a
        valve that may be open is told to close again and again."""
        while True:
            with self._cv:
                if self._ending:
                    return None
                is_doubtful = self._doubt is not None and self._closes_alone
                wait_s = RETRY_S if is_doubtful else None
                if self._waiting and self._held is None:   # and nothing waits behind one in doubt
                    wait_s = (self._free_ns - self._session.clock.now_ns()) / 1e9
                    if wait_s <= 0:
                        self._running = self._waiting.popleft()
                        return self._running
                if self._cv.wait(wait_s) or not is_doubtful:
                    continue
            if self._shut() is None:
                self._has_closed()

    def _give(self, request: _Request) -> Pulse | tuple[str, str] | None:
        """Open the valve for it and wait until it has closed; or why it stays closed after all. None
        if the guard has closed it in this moment: the request waits on."""
        with self._firing:
            now = self._session.clock.now_ns()
            if self._ending:
                return "ending", ENDING
            with self._cv:
                if (why := self._why_void(request)) is not None:
                    return "void", why
                if self._held is not None:
                    self._running = None
                    self._waiting.appendleft(request)
                    return None
            waited_us = (now - request.asked_ns) // 1000
            if waited_us > WAIT_S * 1.1e6:   # the pulse before has taken longer than it should
                return "late", _too_late(waited_us)
            request.sent_ns, self._last = now, request
            try:
                self._device.fire(request.cmd_id, request.width_us)
            except Exception as exc:  # noqa: BLE001 - it may have opened all the same
                return Pulse("failed", reason=first_line(exc), is_closed=False)
        return self._device.outcome()

    def _shut(self) -> Exception | None:
        """Tell the device to close the valve; why nobody knows that it has, or None."""
        hangs = DeviceError(f"device {self._name!r} hangs: it does not come back from the call that closes"
                            " the valve")
        if self._hung is not None and self._hung.is_alive():
            return hangs
        came: list[Exception | None] = []
        closes = threading.Thread(target=self._tell_to_close, args=(came,), name="valve-close", daemon=True)
        closes.start()
        closes.join(ANSWER_S)
        if not came:
            self._hung = closes
            return hangs
        if came[0] is not None:
            return came[0]
        with self._cv:
            self._rests(self._session.clock.now_ns())
        return None

    def _tell_to_close(self, came: list[Exception | None]) -> None:
        come_first()
        with self._shutting:
            try:
                self._device.safe_state()
                came.append(None)
            except Exception as exc:  # noqa: BLE001 - whatever it is, the valve may be open
                came.append(exc)

    def _rests(self, closed_ns: int) -> None:
        """The valve closed then, or may have: the gap to the next pulse begins. With the lock."""
        self._free_ns = max(self._free_ns, closed_ns + self._gap_us * 1000)

    def _uses(self, request: _Request, open_us: int) -> None:
        """So much of the open time of a session is gone for it, by what is known now; as long as
        nobody knows that the valve has closed, it may be open. With the lock."""
        self._used_us += open_us - request.used_us
        request.used_us = open_us

    def _finish(self, request: _Request, pulse: Pulse | tuple[str, str]) -> None:
        if isinstance(pulse, tuple):
            if self._settle(request, "refused"):
                self._refuse(request, *pulse)
            return
        outcome, width_us, reason = pulse.outcome, pulse.width_us, pulse.reason
        has_closed = pulse.is_closed
        since_us = (self._session.clock.now_ns() - request.sent_ns) // 1000
        if width_us is not None and width_us > 1.1 * since_us + SLACK_US:   # no clock is so wrong
            reason = (f"its device says that the valve was open for {_ms(width_us)}, and it was"
                      f" told to open only {_about(since_us)} ago")
            outcome, width_us, has_closed = "unresolved", None, False
        # Of a pulse that this computer times it knows when its calls to a card return, not when the voltage
        # changes, and one call takes some ms longer than another: that one was too short only if it was cut
        may_be_short = pulse.timing != "software" or request.cut is not None or self._ending
        if (outcome == "done" and may_be_short and width_us is not None
                and width_us < request.width_us - SLACK_US):
            outcome = "truncated"
        if not has_closed and not self._ending and self._closes_alone:
            has_closed = self._shut() is None
        if not self._settle(request, outcome, width_us, has_closed):
            return   # close() has not waited for it any longer
        words = self._why(outcome, reason, request)
        self._tell(request, outcome, words, pulse, width_us)
        if outcome in ("failed", "unresolved"):
            self._alarm("reward", words, request, code="water_unknown")
        elif outcome == "refused" and request.is_experiments:
            self._alarm_not_given("device", words, request)
        elif outcome == "truncated" and request.is_experiments and not self._ending:
            self._alarm("reward", f"{_whose(request)} was cut short: {words}", request,
                        code="reward_cut_short")
        if width_us is not None:
            self._watch_length(request, width_us)
        if self._doubt is request and not self._ending:
            self._may_be_open(request)
        elif self._overdue is request:   # it has answered after all
            self._take_back(request)
        self._overdue = None
        self._take_late()

    def _settle(self, request: _Request, outcome: str, width_us: int | None = None,
                has_closed: bool = True) -> bool:
        """The pulse is over: what counts for the limits, and the sums. False if close() has done
        that already."""
        with self._cv:
            if request.is_over:
                return False
            request.is_over, self._running = True, None
            if outcome != "refused":
                now = self._session.clock.now_ns()
                open_us = request.width_us if width_us is None else width_us
                # The device may have told of the end before it came
                self._rests(max(now, request.sent_ns + open_us * 1000))
                if outcome in ("failed", "unresolved"):
                    open_us = max(open_us, (now - request.sent_ns) // 1000)
                self._uses(request, open_us)
            if outcome in ("done", "truncated") and request.action == "reward":
                self._add(request, outcome, width_us)
            if outcome in ("failed", "unresolved"):
                self._unanswered[request.cmd_id] = request
            waiting: Sequence[_Request] = ()
            if not has_closed:
                self._doubt = request
                if self._closes_alone:   # nothing is given behind it
                    waiting, self._waiting = self._waiting, deque()
            elif outcome != "refused":   # which says nothing of the pulse before
                self._doubt = None
        for one in waiting:
            self._refuse(one, "open", MAY_BE_OPEN)
        return True

    def _add(self, request: _Request, outcome: str, width_us: int | None) -> None:
        sums, volume_ul = self._sums, self._volume(request, outcome, width_us)
        sums.open_us += request.width_us if width_us is None else width_us
        sums.unmeasured += width_us is None
        if volume_ul is None:
            sums.knows_volume = False
        else:
            sums.volume_ul = round(sums.volume_ul + volume_ul, 3)
        if outcome == "done":
            sums.manual += request.source == "operator"
            sums.rewards += request.source == "task"

    def _volume(self, request: _Request, outcome: str, width_us: int | None) -> float | None:
        """How much water came, by the calibration. It was measured with pulses that were asked for,
        so one that lasted as long as it should, within SLACK_US, gave what stands there for it. Of
        one that was cut short somewhere nobody knows."""
        if self._calibration is None or (outcome == "truncated" and width_us is None):
            return None
        if width_us is None or abs(width_us - request.width_us) <= SLACK_US:
            width_us = request.width_us
        return self._calibration.volume_ul(width_us)

    def _why(self, outcome: str, reason: str | None, request: _Request | None = None
             ) -> str | None:
        """What the record and a person are told besides the outcome, in a sentence."""
        if outcome == "truncated":
            return (request.cut if request.cut else
                    "The session ended during the pulse." if self._ending else
                    "Its device has closed the valve too early.")
        if outcome == "refused":
            return f"The valve's device has refused it: {reason}."
        if outcome in ("failed", "unresolved"):
            return f"Nobody knows how much water came: {reason}."
        if request.has_to_wait:
            waited_us = (request.sent_ns - request.asked_ns) // 1000
            return f"It has waited {_about(waited_us)} for the valve."
        return None

    # --- a valve that may be open --------------------------------------------------------------

    def _may_be_open(self, last: _Request | None) -> None:
        """After this pulse, or although nobody has asked for one yet."""
        self._alarm(
            "valve", "The valve may still be open: its device has not said that it has closed it."
            " Look at it, and shut off the water by hand if it runs", last,
            last.cmd_id if last else "", code="valve_may_be_open")

    def _has_closed(self) -> None:
        """Its device has answered after all. The valve may have been open until now."""
        with self._cv:
            last, self._doubt = self._doubt, None
            if last is None:
                return
            now = self._session.clock.now_ns()
            self._rests(now)
            self._uses(last, (now - last.sent_ns) // 1000)
        self._take_back(last)

    def look_for_answer(self) -> None:
        """Nobody comes back from the call of a device that hangs, and so nobody would say that the
        valve may be open. The guard asks for this all the time, on its own thread."""
        with self._cv:
            one = self._running
            if one is None or one.sent_ns is None or one is self._overdue or (
                    self._session.clock.now_ns() < one.sent_ns + one.width_us * 1000 + ANSWER_S * 1e9):
                return
            self._overdue = one
        self._may_be_open(one)

    def _take_back(self, last: _Request) -> None:
        """The alarm that the valve may be open since this pulse, if there was one."""
        with self._cv:
            alarm = ("valve_may_be_open", last.cmd_id)
            if alarm not in self._said:
                return
            self._said.remove(alarm)   # the next time it is news again
        self._session.warn("valve_closed", "The valve is closed: its device has said so after all",
                           cmd_id=last.cmd_id)

    def _watch_length(self, request: _Request, width_us: int) -> None:
        """A valve that closes too late gives more water than anybody has asked for."""
        longest_us = self._longest_us[request.action]
        is_too_long = width_us > longest_us + SLACK_US
        # A busy computer or a slow device is not so late: more than a tenth
        if is_too_long or width_us > 1.1 * request.width_us + SLACK_US:
            limit = f" longer than this rig allows ({_ms(longest_us)})," if is_too_long else ""
            self._alarm(
                "valve", f"The valve was open for {_ms(width_us)},{limit} although it was to close"
                f" after {_ms(request.width_us)}", request, request.cmd_id if is_too_long else "",
                code="valve_open_too_long")

    def answered_late(self, answer: PulseOutcome) -> None:
        """What a device says of a pulse that nobody waits for any more (rule H8): it is recorded,
        and changes nothing of what was said of that pulse; but a valve that may have been open has
        closed. Of a pulse that has not been given yet it can say nothing: that would be taken for
        what came of it."""
        with self._cv:
            if self._running is not None and self._running.cmd_id == answer.cmd_id:
                self._late.append(answer)   # its time has just run out: the record says that first
                return
            if not 1 <= answer.cmd_id <= self._cmd_id or any(
                    one.cmd_id == answer.cmd_id for one in self._waiting):
                return                      # the raw-line log has it
            self._n_late += 1
            is_recorded = self._n_late <= MAX_LATE
            request = self._unanswered.pop(answer.cmd_id, None) if answer.done else None
            has_closed = request is not None and request is self._doubt
        if is_recorded:
            row = {"src": "device", "kind": "outcome", "cmd_id": answer.cmd_id,
                   "outcome": answer.outcome, "device": self._name, "data": {"late": True}}
            if answer.done:
                row.update(width_us=answer.width_us, timing="hardware")
            else:
                row["data"]["reason"] = self._why(answer.outcome, answer.why_not)
            self._record(row, answer.t_host_ns)
        if has_closed:
            self._has_closed()
        if request is not None:
            with self._cv:   # it has counted for as long as nobody knew better
                self._uses(request, min(request.used_us, answer.width_us))
            self._watch_length(request, answer.width_us)

    def _take_late(self) -> None:
        with self._cv:
            late, self._late = self._late, []
        for answer in late:
            self.answered_late(answer)

    # --- the guard -----------------------------------------------------------------------------

    def hold(self, why: str) -> None:
        """Nothing opens the valve from now on until release(). why: the sentence that is told of a
        pulse which this cuts short, and to an operator who asks meanwhile. A pulse that runs goes on
        until close_held()."""
        with self._cv:
            self._held = why

    def release(self) -> None:
        """The next that waits is given, if it has not waited for too long."""
        with self._cv:
            self._held = None
            self._cv.notify_all()

    def close_held(self) -> None:
        """Close the valve that is held, in the middle of a pulse too, unless it has been released
        meanwhile. On a device that streams the samples as well this would end them, and the session
        with them: there the pulse goes on to its end, to which that device sees itself. Waits for the
        device."""
        if self._device is None or not self._closes_alone:
            return
        # Behind a pulse that is just being sent, and none is sent before it is done
        if not self._firing.acquire(timeout=JOIN_S):   # its device hangs, as look_for_answer() tells
            return
        try:
            with self._cv:
                if self._held is None or self._ending:   # the end closes it, and then its device
                    return
                running = self._running
                if running is not None and running.sent_ns is not None:
                    running.cut = self._held
            error = self._shut()
        finally:
            self._firing.release()
        if error is not None:   # what comes of a pulse says so too; without one it had closed before
            log.error("session %s: the valve did not answer the guard: %r", self._session.session_id,
                      error)

    def void(self, trial: int, why: str) -> None:
        """This trial does not count: the task gets no more water for it. why: a sentence."""
        with self._cv:
            self._void[trial] = why
            its = [one for one in self._waiting if self._why_void(one) is not None]
            for one in its:
                self._waiting.remove(one)
        for one in its:
            self._refuse(one, "void", why)

    def _why_void(self, request: _Request) -> str | None:
        """Why the trial that has earned it does not count; with the lock. None has earned an operator's:
        that of a button names the one that was open."""
        return self._void.get(request.stamp.get("trial")) if request.source == "task" else None

    # --- the end -------------------------------------------------------------------------------

    @property
    def owes_the_task(self) -> bool:
        """Whether a reward that the task has asked for is still being given, or waits."""
        with self._cv:
            return any(one.is_experiments for one in (self._running, *self._waiting) if one)

    def close(self) -> None:
        """The session ends. The valve is closed first and at once, in the middle of a pulse too,
        and does not open again; then what came of that pulse is recorded. Raises if its device does
        not say that it has closed it. Whoever calls it while another does waits for that: the
        session's files are closed next, and the rows belong in them."""
        with self._closing:
            if not self._ending:
                self._why_open = self._end()
        if self._why_open is not None:
            raise self._why_open

    def _end(self) -> Exception | None:
        if self._device is None:
            self._ending = True
            return None
        # A pulse that is just being sent goes out before the closing, not after it
        is_free = self._firing.acquire(timeout=JOIN_S)
        with self._cv:
            self._ending = True
            waiting, self._waiting = self._waiting, deque()
            self._cv.notify_all()
        if is_free:
            self._firing.release()
        error = self._shut()
        for request in waiting:
            self._refuse(request, "ending", ENDING)
        self._thread.join(JOIN_S)
        with self._cv:
            given_up = self._running       # its device answers nothing at all any more
        if given_up is not None and self._settle(given_up, "unresolved", None, error is None):
            words = self._why("unresolved", "its device hangs")
            self._tell(given_up, "unresolved", words)
            self._take_late()
        overdue, self._overdue = self._overdue, None
        if error is None:
            self._has_closed()
            if overdue is not None:
                self._take_back(overdue)
        else:   # also if the last pulse is long over: who knows what the device has done since
            self._may_be_open(self._doubt or self._last)
        return error

    # --- what is said of it --------------------------------------------------------------------

    def telemetry(self) -> dict[str, Any]:
        """valve and water of session.state (protocol/v1/session.state.schema.json, Telemetry)."""
        if self._device is None:
            return {"valve": {"available": False, "reason": NO_VALVE}}
        with self._cv:
            valve = {"available": True, "open": self._running is not None}
            if any(why is not None for why in (self._doubt, self._why_open, self._overdue)):
                valve["may_be_open"] = True
            sums = self._sums
            water = {"open_us": sums.open_us, "rewards": sums.rewards, "manual": sums.manual}
            if self._calibration is not None and sums.knows_volume:
                water["volume_ul"] = sums.volume_ul
            if sums.unmeasured:
                water["unmeasured"] = sums.unmeasured
            if sums.refused:
                water["refused"] = sums.refused
        return {"valve": valve, "water": water}

    def limits(self) -> dict[str, Any] | None:
        """water_limits of session.state: what may still be asked for; None without a valve."""
        if self._device is None:
            return None
        longest_us = self._longest_us["reward"]
        with self._cv:
            limits = {"longest_us": longest_us, "gap_us": self._gap_us, "most_us": self._most_us,
                      "left_us": self._left_us()}
        volumes_ul = self._calibration and self._calibration.volumes_ul(longest_us)
        return {**limits, "volumes_ul": volumes_ul} if volumes_ul else limits

    def _tell(self, request: _Request, outcome: str, reason: str | None, pulse: Pulse | None = None,
              width_us: int | None = None) -> None:
        """What came of a request, for the record and for the listeners (on_output)."""
        if outcome == "refused" and request.source == "task":
            with self._cv:
                self._sums.refused += 1
        is_given = outcome in ("done", "truncated")
        volume_ul = self._volume(request, outcome, width_us) if is_given else None
        data: dict[str, Any] = {}
        if reason:
            data["reason"] = reason
        if volume_ul is not None:
            data["volume_ul"] = volume_ul
        if is_given and width_us is None:
            data["commanded_us"] = request.width_us
        if request.sent_ns is not None:
            data["t_sent_ns"] = request.sent_ns
        by_device = pulse is not None and (pulse.timing == "hardware" or outcome == "refused")
        row = {"src": "device" if by_device else "runtime", "kind": "outcome",
               "cmd_id": request.cmd_id, "outcome": outcome}
        if request.sent_ns is not None:
            row["device"] = self._name
        if is_given:
            row["timing"] = pulse.timing
            data.update(pulse.times)
        if width_us is not None:
            row["width_us"] = width_us
        if data:
            row["data"] = data
        self._record(row)
        output = {"kind": "output", "cmd_id": request.cmd_id, "action": request.action,
                  "outcome": outcome, "width_us": width_us, "commanded_us": request.width_us,
                  "source": request.source, **request.stamp}
        if request.button is not None:
            output["button"] = request.button
        if volume_ul is not None:
            output["volume_ul"] = volume_ul
        if reason:   # which can hold what the link does not carry: the words of a driver
            output["reason"] = text(reason)
        self._session.output(output)

    def _refuse(self, request: _Request, kind: str, reason: str) -> None:
        """A request for which the valve has not opened."""
        self._tell(request, "refused", reason)
        if request.is_experiments and kind != "ending":   # the last samples can still ask then
            self._alarm_not_given(kind, reason, request)

    def _record(self, row: dict[str, Any], t_host_ns: int | None = None) -> bool:
        try:
            self._session.recorder.command(row, t_host_ns)
            return True
        except Exception as exc:  # noqa: BLE001 - the valve and the link go on
            log.error("session %s: a line of commands.jsonl was not recorded: %r",
                      self._session.session_id, exc)
            return False

    def _alarm_not_given(self, kind: str, reason: str, request: _Request) -> None:
        self._alarm("reward", f"{_whose(request)} was not given: {reason}", request, kind,
                    code="reward_not_given")

    def _alarm(self, source: str, reason: str, request: _Request | None, kind: str | int = "", *,
               code: str) -> None:
        """One alarm for each kind of trouble, at its first request."""
        with self._cv:
            if (code, kind) in self._said:
                return
            self._said.add((code, kind))
        fields: dict[str, Any] = {"code": code}
        if request is not None:
            fields["cmd_id"] = request.cmd_id
            if "seq" in request.stamp:
                fields["seq"] = request.stamp["seq"]
        self._session.raise_alarm(source, reason, **fields)


def _whose(request: _Request) -> str:
    return ("A reward of the task" if request.button is None else
            f"The water of the button {request.button}")


def _too_late(waited_us: int) -> str:
    return (f"It has waited {_about(waited_us)} for the valve, and by now the animal would no longer know"
            " what the water is for.")


def _us(ms: float) -> int:
    return round(ms * 1000)


def _ms(us: int) -> str:
    """For a person: 70 ms, 300.001 ms, 60 s. Exact, or a pulse of 300 ms would be too long for a
    valve that may be open for 300 ms."""
    value, unit = (f"{us / 1000:.3f}", "ms") if us < 10_000_000 else (f"{us / 1e6:.6f}", "s")
    return f"{value.rstrip('0').rstrip('.')} {unit}"


def _about(us: int) -> str:
    return _ms(round(us, -2))
