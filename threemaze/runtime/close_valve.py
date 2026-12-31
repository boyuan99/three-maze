"""Close a valve and do nothing else: for when a program that had opened it by hand is gone without having
said that it has closed it (electron/valve.cjs).

    python -m threemaze.runtime.close_valve --rig <rig file>

takes the valve as valve_test.py does, so with --output and --volts or --simulated as well, and prints
one line of JSON:

    {"isClosed": true, "why": ""}

A card that belongs to a program which has only just gone is not free at once: it is tried again for some
seconds. why: a sentence that says why nobody knows that the valve is closed.
"""
import argparse
import logging
import os
import sys
import time
from typing import Any

from ..api.devices import first_line
from ..config.describe import problems_of
from ..config.rig import RigConfig, RigFileError
from .by_hand import add_valve_arguments, parse_with_valve, rig_by, tell, valve_of
from .process import utf8_output
from .water import NO_VALVE

log = logging.getLogger("threemaze.close_valve")

AGAIN_FOR_S, PAUSE_S = 4.0, 0.3
# Nothing is opened, so no limit is wanted: a rig has to have some
LIMITS = {"maxPulseMs": 1, "minIntervalMs": 0, "maxTotalMsPerSession": 1}


def close_valve(rig: RigConfig, *, again_for_s: float = AGAIN_FOR_S) -> dict[str, Any]:
    if "reward" not in rig.bindings:
        return {"isClosed": False, "why": NO_VALVE}
    end = time.monotonic() + again_for_s
    while True:
        try:
            _close(rig)
            return {"isClosed": True, "why": ""}
        except Exception as exc:  # noqa: BLE001 - whatever a driver raises, the valve may be open
            log.warning("the valve did not say that it is closed: %r", exc)
            if time.monotonic() > end:
                return {"isClosed": False, "why": f"{first_line(exc)}."}
        time.sleep(PAUSE_S)


def _close(rig: RigConfig) -> None:
    valve = valve_of(rig)
    try:
        valve.open()         # which closes it before anything else
        valve.safe_state()
    finally:
        valve.close()


def main(argv: list[str] | None = None) -> int:
    utf8_output()
    parser = argparse.ArgumentParser(prog="python -m threemaze.runtime.close_valve",
                                     description="Close a valve, and do nothing else.")
    add_valve_arguments(parser)
    args = parse_with_valve(parser, argv)
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    try:
        came = close_valve(rig_by(args, LIMITS))
    except (RigFileError, OSError) as exc:
        came = {"isClosed": False, "why": f"The rig file cannot be used. {' '.join(problems_of(exc))}"}
    tell(came)
    return 0


if __name__ == "__main__":
    code = main()
    os._exit(code)   # as the runtime does (process.py): Python can hang while it takes itself apart
