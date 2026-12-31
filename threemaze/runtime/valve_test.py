"""Test a valve while no session is there: does it open, does it close, and how much water does a pulse
give? The page Valve test of the control window starts it (electron/valveTest.cjs); by hand

    python -m threemaze.runtime.valve_test --rig <rig file> --ms 70 [--pulses 100 --every-ms 500]

opens the valve of the rig once, or so often, or with --output <card>/<channel> --volts <what opens it>
that on an output of an NI-DAQ card for which there is no rig file yet, or with --simulated none. It
prints a line of JSON just before each pulse and one behind it, with what has come of the test until then:

    {"pulse": 2, "isOpen": true, "given": 1, "isCut": false, "openMs": 70.1, "leastMs": 70.1,
     "meanMs": 70.1, "mostMs": 70.1, "timing": "software"}

given: the pulses that were given as they should. isCut: one was cut short, and is not among them.
openMs: how long the valve was open in all, but for a pulse of which nobody can say it; leastMs, meanMs,
mostMs: the shortest of the given, their average and the longest. timing: by whose clock
(docs/rig-file-v1.md, How exact a pulse is); unreported: by nobody's. Then openMs is as long as was asked
for, and the other three are null. The last line has the same, and

    {"outcome": "done", "why": "", "mayBeOpen": false, ...}

outcome: done; stopped, because nobody wanted it any more; truncated, its device has closed the valve
too early; refused, not opened; failed or unresolved, nobody can say what came of the last pulse. why: a
sentence, unless it is done or stopped. mayBeOpen: the device did not say that the valve is closed.

Whatever the rig is, no pulse is longer than LONGEST_MS, no series has more than MOST_PULSES or opens
the valve for longer than MOST_OPEN_MS in all, and between two pulses it is closed for CLOSED_MS. For a
rig file the limits of its `safety` hold as well, for one test as for a session. One pulse that is longer
than a reward may be is a flush of the line, if safety.prime allows it. What is too much is refused
before anything is opened, and the way of water (water.py) looks at each pulse again. How the test ends,
and who closes the valve then, by_hand.py says.
"""
import argparse
import dataclasses
import math
import os
import threading
from collections.abc import Callable, Mapping
from typing import Any

from ..config.rig import RigConfig
from .by_hand import (Hand, add_valve_arguments, parse_with_valve, rig_by, run, said, tell,
                      with_valve)

LONGEST_MS = 10_000        # long enough to fill the tube
CLOSED_MS = 50
MOST_PULSES = 1000
MOST_OPEN_MS = 120_000
# The same as the safety.reward of a rig file has them
LIMITS = {"maxPulseMs": LONGEST_MS, "minIntervalMs": CLOSED_MS, "maxTotalMsPerSession": MOST_OPEN_MS}

NOTHING = {"given": 0, "isCut": False, "openMs": 0, "leastMs": None, "meanMs": None, "mostMs": None,
           "timing": None}


def _us(ms: float) -> int:
    return round(ms * 1000)


def _long(ms: float) -> str:
    return f"{ms:g} ms" if ms < 1000 else f"{math.floor(ms + 0.5) / 1000:.3f}".rstrip("0").rstrip(".") + " s"


def why_not(ms: float, pulses: int, every_ms: float, safety: Mapping[str, Any]) -> tuple[str, str] | None:
    """What is in the way of so many pulses of this length, one every so many ms: the field that has to be
    another one (ms, pulses or every) and a sentence; None if nothing is. safety: that of the rig. The page
    says the same while somebody types (src/control/valve/limits.ts); test/frontend/control/valveCases.json
    holds the two together."""
    reward, prime = safety["reward"], safety.get("prime", {}).get("maxPulseMs", 0)
    is_series = pulses > 1
    name, at_once = (("prime", prime) if not is_series and prime > reward["maxPulseMs"] else
                     ("reward", reward["maxPulseMs"]))
    if _us(ms) > _us(min(at_once, LONGEST_MS)):
        if at_once >= LONGEST_MS:
            return "ms", f"A pulse of a test lasts {_long(LONGEST_MS)} at most."
        who = "In a series the rig file" if is_series and prime > at_once else "The rig file"
        return "ms", f"{who} allows {_long(at_once)} at a time (safety.{name}.maxPulseMs)."
    if pulses > MOST_PULSES:
        return "pulses", f"A series has {MOST_PULSES} pulses at most."
    closed = max(reward["minIntervalMs"], CLOSED_MS)
    if is_series and _us(every_ms) - _us(ms) < _us(closed):
        whose = ("The rig file keeps the valve closed" if closed > CLOSED_MS else "The valve stays closed")
        where = " (safety.reward.minIntervalMs)" if closed > CLOSED_MS else ""
        return "every", (f"{whose} for {_long(closed)} between two pulses{where}: with {_long(ms)} it can"
                         f" open every {_long((_us(ms) + _us(closed)) / 1000)}.")
    in_all = min(reward["maxTotalMsPerSession"], MOST_OPEN_MS)
    if pulses * _us(ms) > _us(in_all):
        what = f"{pulses} pulses of {_long(ms)} open" if is_series else f"A pulse of {_long(ms)} opens"
        rule = ("a test may do that" if in_all == MOST_OPEN_MS else
                "the rig file allows that (safety.reward.maxTotalMsPerSession)")
        return ("pulses" if is_series else "ms"), (
            f"{what} the valve for {_long(pulses * _us(ms) / 1000)} in all, and {rule} for {_long(in_all)}.")
    return None


def _within(rig: RigConfig) -> RigConfig:
    """The rig with the limits of a test, where its own are wider."""
    reward, prime = rig.safety["reward"], rig.safety.get("prime")
    safety: dict[str, Any] = {"reward": {
        "maxPulseMs": min(reward["maxPulseMs"], LONGEST_MS),
        "minIntervalMs": max(reward["minIntervalMs"], CLOSED_MS),
        "maxTotalMsPerSession": min(reward["maxTotalMsPerSession"], MOST_OPEN_MS)}}
    if prime is not None:
        safety["prime"] = {"maxPulseMs": min(prime["maxPulseMs"], LONGEST_MS)}
    return dataclasses.replace(rig, safety=safety)


class _Sums:
    def __init__(self) -> None:
        self._given = self._open_us = 0
        self._widths_us: list[int] = []   # of the given, where somebody has measured them
        self._is_cut = False
        self._timing: str | None = None

    def add(self, came: Mapping[str, Any]) -> None:
        width_us, is_done = came["width_us"], came["outcome"] == "done"
        if not is_done and came["outcome"] != "truncated":
            return   # nobody can say how long the valve was open
        self._given += is_done
        self._is_cut |= not is_done
        self._timing = came["timing"]
        if width_us is None:
            self._open_us += came["commanded_us"] if is_done else 0
            return
        self._open_us += width_us
        if is_done:
            self._widths_us.append(width_us)

    def until_now(self) -> dict[str, Any]:
        its = self._widths_us
        return {"given": self._given, "isCut": self._is_cut, "openMs": self._open_us / 1000,
                "leastMs": min(its) / 1000 if its else None,
                "meanMs": round(sum(its) / len(its)) / 1000 if its else None,
                "mostMs": max(its) / 1000 if its else None, "timing": self._timing}


def give_pulses(rig: RigConfig, ms: float, pulses: int, every_ms: float, unwanted: threading.Event,
                tells: Callable[[Mapping[str, Any]], None] = lambda news: None) -> dict[str, Any]:
    """Open the valve of the rig so often for so long, and say what came of it, as the module does.
    unwanted: once it is set the valve is closed at once, in the middle of a pulse too, and the test is
    over. tells gets each line but the last."""
    # The way of water says that there is none
    if "reward" in rig.bindings:
        if (what := why_not(ms, pulses, every_ms, rig.safety)) is not None:
            return said("refused", what[1], **NOTHING)
        rig = _within(rig)
    sums = _Sums()

    def work(hand: Hand) -> dict[str, Any]:
        safety = rig.safety
        is_flush = "prime" in safety and _us(ms) > _us(safety["reward"]["maxPulseMs"])
        gap_ns, every_ns = round(safety["reward"]["minIntervalMs"] * 1e6), round(every_ms * 1e6)
        now_ns = hand.clock.now_ns
        due_ns = now_ns()
        for pulse in range(1, pulses + 1):
            # In short pieces: on Windows the main thread hears no Ctrl+C while it waits
            while (left_ns := due_ns - now_ns()) > 0 and not unwanted.wait(min(left_ns / 1e9, 0.05)):
                pass
            if unwanted.is_set():
                return said("stopped")
            begun_ns = now_ns()
            # Before it is told to open: whoever hears nothing more has to know that it may be
            tells({"pulse": pulse, "isOpen": True, **sums.until_now()})
            came = hand.pulse(ms, "prime" if is_flush else "reward")
            sums.add(came)
            tells({"pulse": pulse, "isOpen": False, **sums.until_now()})
            if came["outcome"] != "done":
                is_stopped = unwanted.is_set() and came["outcome"] in ("truncated", "refused")
                return said("stopped") if is_stopped else said(came["outcome"], came["reason"])
            # One that comes late, as on a busy computer, does not make the next one come too soon
            due_ns = max(begun_ns + every_ns, now_ns() + gap_ns)
        unwanted.wait(gap_ns / 1e9)   # the next test is another process, which knows nothing of this one
        return said("done")

    return {**with_valve(rig, unwanted, work), **sums.until_now()}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m threemaze.runtime.valve_test",
                                     description="Open a valve by hand, once or in a series of pulses.")
    add_valve_arguments(parser)
    parser.add_argument("--ms", required=True, type=float, help="how long a pulse is")
    parser.add_argument("--pulses", type=int, default=1, help="how many (default 1)")
    parser.add_argument("--every-ms", type=float, default=500.0,
                        help="from the beginning of one to that of the next (default 500)")
    args = parse_with_valve(parser, argv)
    if not (0 < args.ms < math.inf and _us(args.ms) >= 1 and 0 < args.every_ms < math.inf):
        parser.error("--ms, --every-ms: more than 0")
    if args.pulses < 1:
        parser.error("--pulses: 1 or more")
    return run(lambda: rig_by(args, LIMITS),
               lambda rig, unwanted: give_pulses(rig, args.ms, args.pulses, args.every_ms, unwanted, tell),
               nothing=NOTHING)


if __name__ == "__main__":
    code = main()
    os._exit(code)   # as the runtime does (process.py): Python can hang while it takes itself apart
