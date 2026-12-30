"""Flush the line of the valve while no session is there: the tube is empty before the first animal of a
day, and its first rewards would be air.

    python -m threemaze.runtime.flush --rig <rig file> --ms <for how long>

opens the valve of the rig once. It prints a line "open" when it tells the valve to, and one of JSON
when the flush is over:

    {"outcome": "done", "ms": 2000.0, "why": "", "mayBeOpen": false}

outcome: done; truncated, closed too early; refused, not opened; failed or unresolved, nobody can say
what came of it. ms: for how long it was open, null if nobody knows. why: a sentence, unless it is done.
mayBeOpen: the device did not say that the valve is closed: somebody has to look at it.

The water takes the way that it takes in a session (water.py), so that nothing opens the valve past the
limits of the rig file: safety.prime says how long a flush may be, and without it there is none. After
one the valve stays closed for safety.reward.minIntervalMs, before another one can begin. Of the rig
only the valve is opened, and no ball. No folder is made, so nothing records it: a flush is no water
of an animal, and nobody may be at the spout.

A program that starts this holds its stdin open. When that ends, because somebody does not want the water
any more or because the program is gone, the valve is closed at once; by hand Ctrl+C does it. Nothing
here closes it when this process is killed: docs/rig-file-v1.md, A valve that may be open.
"""
import argparse
import contextlib
import json
import logging
import os
import queue
import signal
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from ..api.devices import DeviceContext, DeviceError, OutputDevice, first_line
from ..api.registry import driver_class
from ..config.describe import problems_of
from ..config.rig import RigConfig, RigFileError, load_rig
from ..core.clock import SessionClock
from .process import utf8_output, watch_parent_pipe
from .water import NO_VALVE, Water

log = logging.getLogger("threemaze.flush")

# Longer than any device takes to say that a pulse is over; what Water gives up by itself comes sooner
ANSWER_S = 5.0


class _Bench:
    """What the way of water asks of a session, for a valve by itself: nobody records or listens, but for
    what comes of the flush."""

    session_id = "flush"
    has_begun = True

    def __init__(self, rig: RigConfig, valve: OutputDevice):
        self.rig, self.clock = rig, SessionClock()
        self.outputs, self.inputs = {"reward": valve}, {}
        self.recorder = SimpleNamespace(command=lambda row, t_host_ns=None: None)
        self.came: queue.SimpleQueue[dict[str, Any]] = queue.SimpleQueue()

    def output(self, event: dict[str, Any]) -> None:
        self.came.put(event)

    def raise_alarm(self, source: str, reason: str, **_: Any) -> None:
        log.warning("%s: %s", source, reason)

    def warn(self, code: str, message: str, **_: Any) -> None:
        log.warning("%s: %s", code, message)


def _said(outcome: str, why: str = "", *, ms: float | None = None, may_be_open: bool = False
          ) -> dict[str, Any]:
    return {"outcome": outcome, "ms": ms, "why": why, "mayBeOpen": may_be_open}


def _valve_of(rig: RigConfig) -> OutputDevice:
    name = rig.bindings["reward"]
    spec = rig.devices[name]
    cls = driver_class(spec.driver)
    if cls is None:
        raise DeviceError(f"device {name!r}: driver {spec.driver!r} is not available")
    # It keeps no logs, and nobody reads what else a device sends that has a ball, too
    return cls(name, spec.config, DeviceContext(
        clock=SessionClock(), session_dir=Path(os.devnull), rig_dir=rig.rig_dir,
        calibration=rig.calibration.get(name), log=logging.getLogger(f"threemaze.devices.{name}")))


def flush(rig: RigConfig, ms: float, unwanted: threading.Event,
          opens: Callable[[], None] = lambda: None) -> dict[str, Any]:
    """Open the valve once for so long, and say what came of it. unwanted: once it is set the valve is
    closed at once, also in the middle. opens is called when the valve is told to open."""
    if "reward" not in rig.bindings:
        return _said("refused", NO_VALVE)
    try:
        valve = _valve_of(rig)
    except DeviceError as exc:
        return _said("refused", f"{first_line(exc)}.")
    try:
        try:
            valve.open()
        except Exception as exc:  # noqa: BLE001 - whatever a driver raises: nobody has opened the valve
            return _said("refused", f"The valve does not answer: {first_line(exc)}.")
        return _flush(_Bench(rig, valve), ms, unwanted, opens)
    finally:
        valve.close()


def _flush(bench: _Bench, ms: float, unwanted: threading.Event, opens: Callable[[], None]
           ) -> dict[str, Any]:
    water = Water(bench)
    is_over = threading.Event()

    def close_if_unwanted() -> None:
        unwanted.wait()
        if not is_over.is_set():
            _close(water)

    threading.Thread(target=close_if_unwanted, name="unwanted", daemon=True).start()
    try:
        _, why_not = water.ask({"duration_ms": ms, "source": "operator"}, bench.clock.now_ns(),
                               action="prime", src="operator")
        if why_not is not None:
            return _said("refused", why_not)
        opens()
        came = _wait(bench.came, ms / 1000 + ANSWER_S)
        width_us = came["width_us"]
        why, outcome = came.get("reason") or "", came["outcome"]
        if outcome == "truncated" and unwanted.is_set():
            why = "It was closed before its time, as somebody wanted it."
    except queue.Empty:
        width_us, why, outcome = None, "Its device hangs.", "unresolved"
    finally:
        is_over.set()
        is_closed = _close(water)
    if outcome == "done":   # the next one is another process, which knows nothing of this one
        unwanted.wait(bench.rig.safety["reward"]["minIntervalMs"] / 1000)
    return _said(outcome, why, ms=None if width_us is None else width_us / 1000,
                 may_be_open=not is_closed)


def _wait(came: queue.SimpleQueue[dict[str, Any]], timeout_s: float) -> dict[str, Any]:
    """The next that comes. In short pieces: on Windows the main thread hears no Ctrl+C while it waits."""
    end = time.monotonic() + timeout_s
    while True:
        with contextlib.suppress(queue.Empty):
            return came.get(timeout=0.05)
        if time.monotonic() > end:
            raise queue.Empty


def _close(water: Water) -> bool:
    """Whether the device says that the valve is closed."""
    try:
        water.close()
        return True
    except Exception as exc:  # noqa: BLE001 - whatever it is, the valve may be open
        log.error("the valve did not say that it has closed: %r", exc)
        return False


def main(argv: list[str] | None = None) -> int:
    utf8_output()
    parser = argparse.ArgumentParser(prog="python -m threemaze.runtime.flush",
                                     description="Flush the line of a rig's valve, without a session.")
    parser.add_argument("--rig", required=True, help="the rig file (docs/rig-file-v1.md)")
    parser.add_argument("--ms", required=True, type=float, help="for how long the valve is to be open")
    args = parser.parse_args(argv)
    if not 0 < args.ms < float("inf"):
        parser.error("--ms: more than 0")
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    unwanted = threading.Event()
    watch_parent_pipe(lambda why: unwanted.set())
    for name in ("SIGINT", "SIGBREAK", "SIGTERM"):
        if (number := getattr(signal, name, None)) is not None:
            signal.signal(number, lambda *_: unwanted.set())
    try:
        came = flush(load_rig(args.rig), args.ms, unwanted, lambda: print("open", flush=True))
    except (RigFileError, OSError) as exc:
        came = _said("refused", f"The rig file cannot be used. {' '.join(problems_of(exc))}")
    print(json.dumps(came), flush=True)
    return 0


if __name__ == "__main__":
    code = main()
    os._exit(code)   # as the runtime does (process.py): Python can hang while it takes itself apart
