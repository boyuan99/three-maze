"""Flush the line of the valve while no session is there: the tube is empty before the first animal of a
day, and its first rewards would be air.

    python -m threemaze.runtime.flush --rig <rig file> --ms <for how long>

opens the valve of the rig once, or that which a person has chosen for this computer in its place
(--water-output, or --ball-port of a valve that is on the device of the ball). It prints a line "open" when it tells the valve to, and one of JSON
when the flush is over:

    {"outcome": "done", "ms": 2000.0, "why": "", "mayBeOpen": false}

outcome: done; truncated, closed too early; refused, not opened; failed or unresolved, nobody can say
what came of it. ms: for how long it was open, null if nobody knows. why: a sentence, unless it is done.
mayBeOpen: the device did not say that the valve is closed: somebody has to look at it.

safety.prime of the rig file says how long a flush may be, and without it there is none. After one the
valve stays closed for safety.reward.minIntervalMs, before another one can begin. What a flush has in
common with whatever else opens the valve by hand, its end above all, by_hand.py says.
"""
import argparse
import os
import threading
from collections.abc import Callable
from typing import Any

from ..config.rig import RigConfig, add_chosen_arguments, chosen_by, load_rig
from .by_hand import Hand, run, said, with_valve


NOTHING = {"ms": None}   # what is said of a flush for which the valve was not opened


def flush(rig: RigConfig, ms: float, unwanted: threading.Event,
          opens: Callable[[], None] = lambda: None) -> dict[str, Any]:
    """Open the valve once for so long, and say what came of it. unwanted: once it is set the valve is
    closed at once, also in the middle. opens is called just before the valve is told to open."""
    def work(hand: Hand) -> dict[str, Any]:
        opens()
        came = hand.pulse(ms, "prime")
        outcome, width_us, why = came["outcome"], came["width_us"], came.get("reason") or ""
        if outcome == "truncated" and unwanted.is_set():
            why = "It was closed before its time, as somebody wanted it."
        if outcome == "done":   # the next one is another process, which knows nothing of this one
            unwanted.wait(rig.safety["reward"]["minIntervalMs"] / 1000)
        return said(outcome, why, ms=None if width_us is None else width_us / 1000)

    return {**NOTHING, **with_valve(rig, unwanted, work)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m threemaze.runtime.flush",
                                     description="Flush the line of a rig's valve, without a session.")
    parser.add_argument("--rig", required=True, help="the rig file (docs/rig-file-v1.md)")
    parser.add_argument("--ms", required=True, type=float, help="for how long the valve is to be open")
    add_chosen_arguments(parser)
    args = parser.parse_args(argv)
    if not 0 < args.ms < float("inf"):
        parser.error("--ms: more than 0")
    return run(lambda: load_rig(args.rig, chosen_by(args)),
               lambda rig, unwanted: flush(rig, args.ms, unwanted, lambda: print("open", flush=True)),
               nothing=NOTHING)


if __name__ == "__main__":
    code = main()
    os._exit(code)   # as the runtime does (process.py): Python can hang while it takes itself apart
