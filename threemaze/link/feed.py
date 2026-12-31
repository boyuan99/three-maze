"""What has happened in a session, for its monitors (protocol/v1/SPEC.md, rule T2).

What the runtime records of a session, somebody who looks on can use too: the trials, what became of
the rewards, what operators asked for, the alarms. The feed gives each of these a number and keeps the
newest EVENTS_KEPT, as JSON, once for all monitors, and of the whole session those that somebody
who comes hours later has to know: the alarms, since a file that is no longer written says so once;
how each trial has ended and what became of its water, or the window would count too few of them; and
what operators did. The link server knows of each monitor the number of the last one it was sent, and
puts those after it into the monitor's next session.state. So

- a monitor that comes in the middle of a session gets what has happened before: all of that, and of
  the rest what is still here;
- one that does not read takes no memory: when it reads again it gets all that it has not had, or
  sees by the numbers that some of the rest are missing;
- an event costs the runtime the same however many monitors there are.
"""
import json
from collections import deque
from collections.abc import Mapping
from itertools import islice
from typing import Any

EVENTS_KEPT = 4000   # of a session with ten to a trial, those of the last 400 trials
ENDS_KEPT = 50_000   # no session has so many, but a task that ends a trial with every sample, by a
                     # mistake, must not fill the memory

# The events that monitors are told (SPEC.md, section 10). Zones, timers and what the task's states
# react to come many to a trial, and are in the record
KINDS = frozenset(("trial_start", "trial_end", "reward", "task_state", "world_switch",
                   "teleport_applied", "display", "freeze", "fall", "task_fault", "task_end", "walker",
                   "output", "trial_void"))
# ... and those of them that are kept for the whole session, with whatever an operator has caused
WHOLE = frozenset(("trial_end", "output", "fall", "trial_void"))

_encode = json.JSONEncoder(allow_nan=False, separators=(",", ":")).encode


class Feed:
    """The events of one session, on the link server's event loop."""

    def __init__(self) -> None:
        self.last = 0                                     # the number of the newest
        self._events: deque[str] = deque(maxlen=EVENTS_KEPT)
        self._whole: list[tuple[int, str]] = []           # few: alarms, and what operators did
        self._ends: deque[tuple[int, str]] = deque(maxlen=ENDS_KEPT)
        self._began: tuple[int, int] | None = None        # the trial that started last, t_dev_us

    def tell(self, what: str, said: Mapping[str, Any], t_ns: int, trial: int | None,
             **more: Any) -> None:
        """what: event, request, alarm or warning, as ToldEvent in session.state.schema.json names
        it, and said what it has there; trial: the one that is open or has ended last."""
        self.last += 1
        event = {"n": self.last, "t_us": t_ns // 1000, **more, what: said}
        if trial is not None:
            event["trial"] = trial
        text = _encode(event)
        self._events.append(text)
        if what != "event" or said.get("source") == "operator":
            self._whole.append((self.last, text))
        elif said["kind"] in WHOLE:
            self._ends.append((self.last, text))

    def event(self, data: Mapping[str, Any], t_ns: int, trial: int | None) -> None:
        """The data of an event, of any kind: those of KINDS are told."""
        kind, more = data["kind"], {}
        if kind not in KINDS:
            return
        if kind == "trial_start":
            self._began = (data["trial"], data["t_dev_us"])
        elif kind == "trial_end" and self._began is not None and self._began[0] == data["trial"]:
            more["lasted_us"] = max(0, data["t_dev_us"] - self._began[1])
        self.tell("event", data, t_ns, trial, **more)

    def after(self, n: int) -> list[str]:
        """The events after the n-th, the oldest first, as far as they are still here."""
        if n >= self.last:
            return []
        gone = self.last - len(self._events)   # the number of the last of the rest that has gone
        news = list(islice(reversed(self._events), self.last - n))   # a few of thousands
        before = [] if n >= gone else sorted(
            one for kept in (self._whole, self._ends) for one in kept if n < one[0] <= gone)
        return [*(text for _, text in before), *reversed(news)]
