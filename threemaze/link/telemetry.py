"""The session's numbers for the control window (plan item DPR-20; protocol/v1/SPEC.md, rule T1).

While a session is configured (states configured, armed, running and stopping) the link server
sends every client a session.state with `telemetry` every TELEMETRY_S (100 ms), so that the
control window shows the session at about 10 Hz and the stimulus window does no work for it
(ADR-0003 1b; plan item REN-6 shows them). This module computes the numbers, on the server's event
loop, from what the server sees anyway: the motion device's samples and faults, the render
reports, the latest pose; and from the device's and the recorder's counters. The fields are those
of session.state.schema.json (Telemetry), all optional; before the session is armed none is sent.

    samples, seq_gaps, samples_lost   the motion device's samples the runtime received, the
                                      sequence gaps among them and the samples lost in those gaps
                                      (device protocol v1, H3); the rows of samples.tsv and their
                                      `gap` column count the same
    sample_rate_hz                    samples received in the last second of the session clock,
                                      per second of device time: (n - 1) / (t_dev_us of the last
                                      minus that of the first), 0 with fewer than two. The device
                                      clock, not the receive times, sets the rate's denominator:
                                      a read hands over one line or several, so a count of receive
                                      times over a 1 s window reads 19, 20 or 21 at 20 samples per
                                      second, 5 % off, where the plan asks for 1 % (DPR-20). A
                                      device without a clock (time_source host) stamps t_dev_us at
                                      receipt, so its rate keeps the jitter of its reads
                                      Absent for a device whose losses nobody can see
                                      (completeness received)
    sample_age_us, pose_age_us        how long ago the last sample and the last pose were received:
                                      who gets the message late cannot tell it from the message
    bytes_on_disk                     from the writer (threemaze/record/writer.py): a file that no
                                      longer grows is one that nobody would notice
    crc_errors, parse_errors          lines the device's reader rejected (device protocol v1,
                                      section 8.3 counters), when its driver counts them
    licks                             how many contacts with the spout have begun, on all lick channels,
                                      and whether there is one now; absent if the rig records none
    device_state                      fault once the motion device's stream failed (a StreamFault),
                                      streaming while the device streams, idle otherwise
    trials, rewards_commanded,        from the recorder (threemaze/record/trials.py): trial_end
    rewards_acknowledged              events accepted; reward requests, also those that are refused;
                                      done outcomes
    frames                            frame records received (render.report frames)
    late_frames                       intervals between consecutive frame records longer than 1.5
                                      frame periods, the counting rule of ADR-0003, Decision 2
                                      (docs/timing/gate-analysis.md, section 3), with the period
                                      the render host reports: 1 / median_hz of its latest
                                      frame-clock result, before that 1 / refresh_hz of its ready
                                      report; an interval that ends at a hidden or context-lost
                                      frame, or spans a jump in the frame index, is not counted.
                                      Absent until a period is known; the intervals before it
                                      wait (MAX_WAITING at most) and are counted then. A number
                                      to watch during a session: the gate's late and missed frames
                                      are counted only by `npm run timing:gate` from frames.tsv,
                                      with the session's median interval as the period (plan item
                                      REN-13; reconciliation R6: no second implementation)
    clock_check                       pending until the render host's first frame-clock result
                                      (render.report clock), then pass, and fail from the first
                                      result that failed on: a failed self-test is not hidden by a
                                      rolling result that passes (D8)
    frame_rate_hz                     median_hz of the latest of these results
    falls                             how often the agent has fallen: fall events of the motion core,
                                      each once the agent has sunk by SUNK_CM (fallen)
    distance_cm                       the way from each pose to the next of the same epoch, so but for the
                                      jumps of a teleport or a switch between worlds: path_cm of the
                                      record's statistics
    pose                              the latest pose the motion worker sent, with its world
    task                              the world the agent is in, the task's state, and the trial
                                      that is open or ended last, with its block; and who holds the
                                      agent and who keeps the screen black, as long as somebody
                                      does: from the task's events (link protocol, section 10) that
                                      are not stale. Each is there once an event has told it, the
                                      block only for a planned trial. A session without a task has no
                                      such events, and no `task`. What a window needs that opens in
                                      the middle of a session is there too, although an event has
                                      told it: when the open trial started, where the task has put
                                      the agent, its variables, what waits for the next trial to be
                                      one of them, and how much it gives as a reward

valve and water are for whoever drives the valve to fill in (plan items DPR-09, DPR-10): as long as
nobody does, they are absent, which says that the runtime does not know.

Beside the numbers it keeps the agent's positions for the monitors (rule T3): of the poses, which come
with every sample, at most 20 a second, and besides the last one of each trial and of each place that
the agent is taken from, so that a way ends where it ended. Their times are those of the device clock,
laid on the runtime's: by themselves the poses would have the time of the batch that they came in.

It also notices what no longer comes while the session runs, for an alarm each time (gone_silent):
the samples, which are the task's clock, and the frames that the render host reports; and an agent
that falls and falls, because it has run off an open edge (falls_on).
"""
import math
from collections import deque
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from ..record.formats import TASK_EVENTS

TELEMETRY_S = 0.1                  # rule T1: at least every 100 ms
RATE_WINDOW_NS = 1_000_000_000     # sample_rate_hz: over the last second
MAX_WAITING = 10_000               # frame intervals kept until the frame period is known
SAMPLES_SILENT_S = 1.0             # no sample for so long,
SAMPLES_SILENT_PERIODS = 20        # ... or for so many sample periods, if these are longer
BALL_LOST = 3                      # T_fault (S4): so many times as long, and the session is over
FEW_FRAMES = 10                    # fewer frames than this in so long (R5): their reports are due
FRAMES_SILENT_S = 3.0              # every second, so the picture has stood still for 2 s or more
FALLS_ON_US = 2_000_000            # a fall of so long, on the device clock, is one of 20 m
SUNK_CM = 0.3                      # who has sunk by so much falls. One whose middle is less than half a
                                   # cm beyond an edge rests on it, 0.27 cm lower, and can come back
POSITION_US = 50_000               # rule T3: from one position to the next
CLOCKS_DRIFT = 1000                # two clocks go apart by less than one part in so many
_HIDDEN, _CONTEXT_LOST = 1 << 2, 1 << 3   # frame record flags (render.report.schema.json)


class Telemetry:
    """The numbers of one session. Every method runs on the link server's event loop."""

    def __init__(self, sample_period_us: int | None = None, *, sees_losses: bool = True,
                 records_licks: bool = False) -> None:
        self.samples_silent_s = max(SAMPLES_SILENT_S,
                                    SAMPLES_SILENT_PERIODS * (sample_period_us or 0) / 1e6)
        self.ball_lost_s = BALL_LOST * self.samples_silent_s
        # gone_silent()'s calls since the last of them; "frames" too, once there is a render host
        self._calls_without = {"samples": 0}
        self._new_frames = 0         # less than FEW_FRAMES
        self.samples = 0
        self.seq_gaps = 0
        self.samples_lost = 0
        self.fault = False
        self._sees_losses, self._records_licks = sees_losses, records_licks
        self.licks = 0
        self._contacts: set[int] = set()     # the lick channels that are in contact
        self._window: deque[tuple[int, int]] = deque()   # (t_host_ns, t_dev_us), last second
        self.frames = 0
        self.late_frames = 0
        self.unjudged_frames = 0     # intervals dropped while waiting for the period
        self._last_frame: tuple[int, int] | None = None  # (frame index, t_raf_us)
        self._waiting: list[int] = []
        self._refresh_period_us: float | None = None
        self._clock_period_us: float | None = None
        self.clock_check: str | None = None              # None (pending), "pass" or "fail"
        self.is_ready = False                            # the render host's picture
        self.task: dict[str, Any] = {}                   # where the task is, as far as it has said
        self.falls = 0
        self._fall: tuple[int, int] | None = None        # epoch and t_dev_us of its first pose
        self._falls_us: int | None = 0                   # and how long it has gone on; None once told
        self._over_edge: Mapping[str, Any] | None = None  # the event of one that may still come back,
        self._fallen: list[Mapping[str, Any]] = []       # and of those that nobody was told of
        self._feet: tuple[int, float, bool] | None = None    # epoch, height, on a floor: the latest pose,
        self._stood: tuple[int, float] | None = None     # and where it had a floor before that
        self.sampled_ns: int | None = None               # when the last sample and pose came
        self._posed_ns: int | None = None
        self.distance_cm = 0.0
        self._positions: list[dict[str, Any]] = []       # those that no monitor has had yet
        self._position_due_us = 0                        # on the device clock
        self._passed_over: tuple | None = None           # the last pose, if it is no position
        self._last_place: tuple | None = None            # epoch, x, z of the last pose
        self._clocks: tuple[int, int] | None = None      # device clock, and the runtime's ahead of it

    # --- inputs --------------------------------------------------------------------------------

    def on_samples(self, samples: Iterable[Any]) -> None:
        """The motion device's samples (DeviceSample), in the order received."""
        self._calls_without["samples"] = 0
        window = self._window
        last = None
        for s in samples:
            self.samples += 1
            if s.gap:
                self.seq_gaps += 1
                self.samples_lost += s.gap
            last = (s.t_host_ns, s.t_dev_us)
            window.append(last)
        if last is not None:
            self.sampled_ns = last[0]
            self._lay_clocks(*last)
            self._trim(last[0])

    def on_licks(self, edges: Iterable[Any]) -> None:
        """The motion device's lick edges (DeviceEvent), in the order received."""
        for edge in edges:
            self.licks += edge.level
            (self._contacts.add if edge.level else self._contacts.discard)(edge.channel)

    def on_fault(self) -> None:
        """The motion device's stream failed."""
        self.fault = True

    def on_event(self, data: Mapping[str, Any], t_ns: int) -> None:
        """The data of an event that is not stale (validated by the server) and came at t_ns, after the
        pose of its sample."""
        kind, task = data["kind"], self.task
        # What a button of the experiment does is the task's own, whoever has pressed it (V5)
        who = "task" if "button" in data else data.get("source", "task")
        if kind in ("trial_end", "teleport_applied", "world_switch") and self._passed_over:
            self._keep(*self._passed_over)
        if kind == "fall":
            self._over_edge = data
            self._judge_fall()
        elif kind == "teleport_applied" and "spawn" in data and who == "task":
            task["spawn"] = data["spawn"]
        if kind not in TASK_EVENTS:
            return
        if kind == "world_switch":
            task["world"] = data["to"]
        elif kind not in ("task_event", "trial_end"):  # these may name another (SPEC.md, V1)
            task["world"] = data["world"]
        if kind == "freeze":
            self._ask("held_by", who, data["freeze"])
        elif kind == "display":
            self._ask("black_by", who, data["display"] == "blank")
        elif kind == "world_switch":
            self._ask("held_by", "transition", data.get("transition", {}).get("motion") == "freeze")
        elif kind == "task_end" or data.get("event") == "world:switched":
            self._ask("held_by", "transition", False)
        if kind == "task_state":
            task["state"] = data["state"]
        elif kind in ("trial_start", "trial_end"):
            task["trial"], block = data["trial"], data["block"]
            task.pop("block", None)
            if block is not None:
                task["block"] = block
            task.pop("trial_since_us", None)
            if kind == "trial_start":
                task["trial_since_us"] = t_ns // 1000
                task["variables"] = dict(data["variables"])
                task.pop("waits", None)          # it has them
            elif "variables" in task:
                # The end of a trial changes a count over the last ones, which no event of its own says
                known = task["variables"]
                task["variables"] = {**known, **{name: value for name, value
                                                 in data.get("values", {}).items() if name in known}}
        elif kind == "world_switch":
            if "spawn" in data:
                task["spawn"] = data["spawn"]
            elif data["to"] != data["from"]:  # it has kept its place, and was never put in this world
                task.pop("spawn", None)
        elif kind == "variables" and data.get("waits"):
            known = task.get("variables", {})
            waits = {name: value for name, value in {**task.pop("waits", {}), **data["values"]}.items()
                     if name not in known or value != known[name]}   # one of these is taken back
            if waits:
                task["waits"] = waits
        elif kind == "variables":
            task["variables"] = {**task.get("variables", {}), **data["values"]}
        elif kind == "reward" and data.get("source") is None:
            task["reward"] = {name: data[name] for name in ("duration_ms", "volume_ul")
                              if name in data}

    def _ask(self, what: str, who: str, asks: bool) -> None:
        """The agent is held, and the screen black, as long as one of them wants it so (V5)."""
        others = [one for one in self.task.pop(what, ()) if one != who]
        if asks or others:
            self.task[what] = sorted([*others, who]) if asks else others

    def on_report(self, data: Mapping[str, Any]) -> None:
        """A render.report's data (validated by the server)."""
        kind = data.get("kind")
        if kind == "frames":
            frames = data.get("frames") or ()
            self._new_frames += len(frames)
            if self._new_frames >= FEW_FRAMES:
                self._new_frames = self._calls_without["frames"] = 0
            self._frames(frames)
        elif kind == "ready":
            self.is_ready = True
            self._calls_without["frames"] = 0
            refresh = data.get("refresh_hz")
            if isinstance(refresh, (int, float)) and refresh > 0:
                self._refresh_period_us = 1e6 / refresh
                self._judge_waiting()
        elif kind == "clock":
            median = data.get("median_hz")
            if isinstance(median, (int, float)) and median > 0:
                self._clock_period_us = 1e6 / median
                self._judge_waiting()
            passed = data.get("pass") is True
            if self.clock_check != "fail":
                self.clock_check = "pass" if passed else "fail"

    # --- where the agent is ----------------------------------------------------------------------

    def on_poses(self, world: str, poses: Sequence[Mapping[str, Any]], t_ns: int) -> None:
        """The poses of a pose.batch, which came at t_ns, in order; before the events of the last of
        them (P2)."""
        self._posed_ns = t_ns
        self._look_for_fall(poses)
        self._lay_clocks(t_ns, poses[-1]["t_dev_us"])
        trial = self.task["trial"] if "trial_since_us" in self.task else None   # the one that is open
        for pose in poses:
            here, last = (pose["epoch"], pose["x"], pose["z"]), self._last_place
            if last is not None and last[0] == here[0]:   # no teleport and no switch in between
                self.distance_cm += math.hypot(here[1] - last[1], here[2] - last[2])
            self._last_place = here
            # Up to half a period early is in time: a device of 20 samples a second goes unevenly
            if pose["t_dev_us"] < self._position_due_us - POSITION_US // 2:
                self._passed_over = (world, pose, trial)
                continue
            self._position_due_us = max(self._position_due_us, pose["t_dev_us"]) + POSITION_US
            self._keep(world, pose, trial)

    def _lay_clocks(self, t_ns: int, dev_us: int) -> None:
        """Something that was taken at dev_us has come at t_ns. Nothing comes before it was taken, so
        what took least time on its way tells best how far apart the two clocks are: mostly a sample,
        for the poses come later, and the first of them much later if the stimulus is slow at first."""
        ahead_us = t_ns // 1000 - dev_us
        if self._clocks is not None:
            last_us, was_us = self._clocks
            ahead_us = min(ahead_us, was_us + max(0, dev_us - last_us) // CLOCKS_DRIFT)
            dev_us = max(dev_us, last_us)
        self._clocks = (dev_us, ahead_us)

    def taken_us(self, t_dev_us: int) -> int:
        """The runtime's clock at this moment of the device's, once a sample has come."""
        return t_dev_us + self._clocks[1]

    def _keep(self, world: str, pose: Mapping[str, Any], trial: int | None) -> None:
        self._passed_over = None
        position = {"t_us": max(0, self.taken_us(pose["t_dev_us"])), "world": world}
        if trial is not None:
            position["trial"] = trial
        position.update((name, pose[name]) for name in ("x", "feet_y", "z", "yaw"))
        self._positions.append(position)

    def take_positions(self) -> list[dict[str, Any]]:
        """Those since the last call, the oldest first (Position, session.state.schema.json)."""
        positions, self._positions = self._positions, []
        return positions

    def _look_for_fall(self, poses: Sequence[Mapping[str, Any]]) -> None:
        for pose in poses:
            airborne = bool(pose.get("airborne"))
            if self._feet is not None and self._feet[2]:
                self._stood = self._feet[:2]
            self._feet = (pose["epoch"], pose["feet_y"], not airborne)
            self._judge_fall()
            if not airborne:
                self._over_edge = None   # it has come back
                self._fall, self._falls_us = None, 0
            elif self._fall is None or self._fall[0] != pose["epoch"]:   # a teleport ends one, too
                self._fall, self._falls_us = (pose["epoch"], pose["t_dev_us"]), 0
            elif self._falls_us is not None:
                self._falls_us = pose["t_dev_us"] - self._fall[1]

    def _judge_fall(self) -> None:
        """Whether the agent that has no floor under it has sunk by now."""
        event, feet, stood = self._over_edge, self._feet, self._stood
        if event is None:
            return
        if feet is not None and feet[0] != event["epoch"]:
            self._over_edge = None   # it was put elsewhere before
        elif feet is None or stood is None or stood[0] != feet[0] or stood[1] - feet[1] >= SUNK_CM:
            self._over_edge = None
            self._fallen.append(event)
            self.falls += 1

    def take_falls(self) -> list[Mapping[str, Any]]:
        """The events of the falls since the last call: of each once the agent has sunk by SUNK_CM."""
        falls, self._fallen = self._fallen, []
        return falls

    def falls_on(self) -> bool:
        """Whether the agent has been falling for FALLS_ON_US by the last pose. Says so once for each
        fall. Not while the task holds it: that is how a task with open edges makes it wait there
        before it puts it back."""
        if (not self._falls_us or self._falls_us < FALLS_ON_US
                or "task" in self.task.get("held_by", ())):
            return False
        self._falls_us = None
        return True

    # --- what no longer comes -------------------------------------------------------------------

    def gone_silent(self, every_s: float, is_behind: bool = False) -> list[str]:
        """Which of "samples" and "frames" no longer come, or of the frames hardly any (a minimised
        window may go on with one a second): each once, and again only after it has come back; and
        "ball" once the samples have stayed away for so long that it is lost. To be called every
        every_s while the session runs, and it counts these calls, not the time: while the event loop
        stands still, nobody takes what has come. Nor does a call count for the frames when the runtime
        is_behind with what the motion client has sent: they may be behind it."""
        limits_s = {"samples": {"samples": self.samples_silent_s, "ball": self.ball_lost_s},
                    "frames": {"frames": FRAMES_SILENT_S}}
        silent = []
        for name, calls in self._calls_without.items():
            if name == "frames" and is_behind:
                continue
            self._calls_without[name] = calls + 1
            silent += [what for what, limit_s in limits_s[name].items()
                       if calls < limit_s / every_s <= calls + 1]
        return silent

    # --- frames ----------------------------------------------------------------------------------

    @property
    def period_us(self) -> float | None:
        return self._clock_period_us if self._clock_period_us is not None \
            else self._refresh_period_us

    def _frames(self, frames: Iterable[Mapping[str, Any]]) -> None:
        for f in frames:
            self.frames += 1
            index, raf = f["frame"], f["t_raf_us"]
            flags = int(f["flags"])  # JSON may write a whole number as 1.0, and the schema takes it
            last, self._last_frame = self._last_frame, (index, raf)
            if last is None or index != last[0] + 1:
                continue  # the first frame, or records were lost: the interval is unknown
            if flags & (_HIDDEN | _CONTEXT_LOST):
                continue
            self._judge(raf - last[1])

    def _judge(self, interval_us: int) -> None:
        period = self.period_us
        if period is None:
            if len(self._waiting) < MAX_WAITING:
                self._waiting.append(interval_us)
            else:
                self.unjudged_frames += 1
            return
        if interval_us > 1.5 * period:  # exactly 1.5 periods is not late
            self.late_frames += 1

    def _judge_waiting(self) -> None:
        waiting, self._waiting = self._waiting, []
        for interval in waiting:
            self._judge(interval)

    # --- the rate --------------------------------------------------------------------------------

    def _trim(self, now_ns: int) -> None:
        window = self._window
        cut = now_ns - RATE_WINDOW_NS
        while window and window[0][0] <= cut:
            window.popleft()

    def sample_rate_hz(self, now_ns: int) -> float:
        """Samples received in the last second (session clock), per second of device time."""
        self._trim(now_ns)
        window = self._window
        if len(window) < 2:
            return 0.0
        span_us = window[-1][1] - window[0][1]
        if span_us <= 0:  # a device clock that did not advance: fall back on the receive times
            span_us = (window[-1][0] - window[0][0]) / 1000
            if span_us <= 0:
                return 0.0
        return round((len(window) - 1) * 1e6 / span_us, 3)

    # --- the message -----------------------------------------------------------------------------

    def snapshot(self, now_ns: int, *, device: Any = None, streaming: bool = False,
                 recorder: Any = None, pose: Mapping[str, Any] | None = None) -> dict[str, Any]:
        """The telemetry object of a session.state (session.state.schema.json, Telemetry).
        device: the motion device (its counters(), where it has them); streaming: the device
        streams; recorder: the session's recorder (its counts(), and its files)."""
        out: dict[str, Any] = {"samples": self.samples,
                               "sample_rate_hz": self.sample_rate_hz(now_ns)}
        for name, at_ns in (("sample_age_us", self.sampled_ns), ("pose_age_us", self._posed_ns)):
            if at_ns is not None:
                out[name] = max(0, now_ns - at_ns) // 1000
        if self._sees_losses:
            out.update(seq_gaps=self.seq_gaps, samples_lost=self.samples_lost)
        if self._records_licks:
            out["licks"] = {"count": self.licks, "level": int(bool(self._contacts))}
        counters = _call(device, "counters")
        if counters:
            for name in ("crc_errors", "parse_errors"):
                if isinstance(counters.get(name), int):
                    out[name] = counters[name]
        out["device_state"] = "fault" if self.fault else "streaming" if streaming else "idle"
        counts = _call(recorder, "counts")
        if counts:
            out.update((name, counts[name]) for name in
                       ("trials", "rewards_commanded", "rewards_acknowledged") if name in counts)
        written = getattr(getattr(recorder, "files", None), "bytes_on_disk", None)
        if written is not None:
            out["bytes_on_disk"] = written
        out["frames"] = self.frames
        if self.period_us is not None:
            out["late_frames"] = self.late_frames
        out["clock_check"] = self.clock_check or "pending"
        if self._clock_period_us is not None:
            out["frame_rate_hz"] = round(1e6 / self._clock_period_us, 2)
        out["falls"], out["distance_cm"] = self.falls, round(self.distance_cm, 1)
        if pose is not None:
            out["pose"] = dict(pose)
        if "world" in self.task:
            out["task"] = dict(self.task)
        return out


def _call(target: Any, method: str) -> Any:
    call = getattr(target, method, None)
    if call is None:
        return None
    try:
        return call()
    except Exception:  # noqa: BLE001 - a number missing from the panel must not stop the link
        return None
