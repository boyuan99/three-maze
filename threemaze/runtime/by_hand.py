"""The valve of a rig that a person opens by hand, while no session is there: what the flush of its line
(flush.py), the test of the valve (valve_test.py) and the program that only closes it (close_valve.py)
have in common.

The water takes the way that it takes in a session (water.py), so that nothing opens the valve past the
limits of the rig. Of the rig only the valve is opened, and no ball. Its driver closes it before anything
else, whatever an earlier program has left there. No folder is made, so nothing records it: this is no
water of an animal, and nobody may be at the spout.

Which valve it is says --rig, a rig file with what is chosen for this computer in its place; or, where
there is no such file, --output with --volts, an analog output of an NI-DAQ card, or --simulated, which
gives no water. For the last two a rig is made in memory, and its limits are those of whoever asks.

A program that starts one of these holds its stdin open. When that ends, because somebody does not want
the water any more or because the program is gone, the valve is closed at once; by hand Ctrl+C does it.
Nothing here closes it when the process itself is killed: docs/rig-file-v1.md, A valve that may be open.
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
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from ..api.devices import DeviceContext, DeviceError, OutputDevice, first_line
from ..api.registry import driver_class
from ..config.describe import problems_of
from ..config.rig import (RigConfig, RigFileError, add_chosen_arguments, chosen_by, load_rig,
                          parse_rig)
from ..core.clock import SessionClock
from ..core.priority import raise_priority, shorten_turns
from .process import utf8_output, watch_parent_pipe
from .water import NO_VALVE, Water

log = logging.getLogger("threemaze.by_hand")

# Longer than any device takes to say that a pulse is over; what Water gives up by itself comes sooner
ANSWER_S = 5.0
PIPE_POLL_S = 0.02     # somebody who wants the water to stop does not wait for the look at the pipe
MOST_VOLTS = 10.0

Said = dict[str, Any]


def said(outcome: str, why: str = "", *, may_be_open: bool = False, **more: Any) -> Said:
    """What a program prints of its work, for the one that has started it."""
    return {"outcome": outcome, **more, "why": why, "mayBeOpen": may_be_open}


class Hand:
    """Whoever stands at the valve, in the place of a session: what the way of water asks of one. Nobody
    records or listens, but for what comes of each pulse. unwanted: once it is set the valve is closed at
    once, in the middle of a pulse too, and does not open again."""

    session_id = "by hand"
    has_begun = True

    def __init__(self, rig: RigConfig, valve: OutputDevice, unwanted: threading.Event):
        self.rig, self.clock, self.unwanted = rig, SessionClock(), unwanted
        self.outputs, self.inputs = {"reward": valve}, {}
        self.recorder = self
        self._came: queue.SimpleQueue[dict[str, Any]] = queue.SimpleQueue()
        self._timing: str | None = None
        self._is_over = threading.Event()
        self._water = Water(self)
        threading.Thread(target=self._close_if_unwanted, name="unwanted", daemon=True).start()

    # --- what Water asks of a session ----------------------------------------------------------------

    def command(self, row: Mapping[str, Any], t_host_ns: int | None = None) -> None:
        if row["kind"] == "outcome":
            self._timing = row.get("timing")

    def output(self, event: dict[str, Any]) -> None:
        self._came.put({**event, "timing": self._timing})

    def raise_alarm(self, source: str, reason: str, **_: Any) -> None:
        log.warning("%s: %s", source, reason)

    def warn(self, code: str, message: str, **_: Any) -> None:
        log.warning("%s: %s", code, message)

    # --- what a person does --------------------------------------------------------------------------

    def pulse(self, ms: float, action: str) -> dict[str, Any]:
        """Open the valve once, by the limits of the rig, and wait until it has closed. action: reward or
        prime, whose limits it has. Returns what the link protocol's output event says of it, with
        `timing`, by whose clock width_us is (docs/data-format-v1.md, section 6), and `reason`, a
        sentence, unless it is done."""
        _, why_not = self._water.ask({"duration_ms": ms, "source": "operator"}, self.clock.now_ns(),
                                     action=action, src="operator")
        end = time.monotonic() + ms / 1000 + ANSWER_S
        while True:
            # In short pieces: on Windows the main thread hears no Ctrl+C while it waits
            with contextlib.suppress(queue.Empty):
                came = self._came.get(timeout=0.05)
                return came if why_not is None else {**came, "reason": why_not}
            if time.monotonic() > end:
                return {"outcome": "unresolved", "width_us": None, "timing": None,
                        "reason": "Its device hangs."}

    def close(self) -> bool:
        """Close the valve, for good. Whether its device says that it is closed."""
        self._is_over.set()
        return self._shut()

    def _shut(self) -> bool:
        try:
            self._water.close()
            return True
        except Exception as exc:  # noqa: BLE001 - whatever it is, the valve may be open
            log.error("the valve did not say that it has closed: %r", exc)
            return False

    def _close_if_unwanted(self) -> None:
        self.unwanted.wait()
        if not self._is_over.is_set():
            self._shut()


def valve_of(rig: RigConfig) -> OutputDevice:
    """The device that opens the valve, which nobody has opened yet. Raises DeviceError."""
    name = rig.bindings["reward"]
    spec = rig.devices[name]
    cls = driver_class(spec.driver)
    if cls is None:
        raise DeviceError(f"device {name!r}: driver {spec.driver!r} is not available")
    # It keeps no logs, and nobody reads what else a device sends that has a ball, too
    return cls(name, spec.config, DeviceContext(
        clock=SessionClock(), session_dir=Path(os.devnull), rig_dir=rig.rig_dir,
        calibration=rig.calibration.get(name), log=logging.getLogger(f"threemaze.devices.{name}")))


def with_valve(rig: RigConfig, unwanted: threading.Event, work: Callable[[Hand], Said]) -> Said:
    """What `work` says of its work with the valve of this rig, and whether the valve is closed behind
    it."""
    if "reward" not in rig.bindings:
        return said("refused", NO_VALVE)
    try:
        valve = valve_of(rig)
    except DeviceError as exc:
        return said("refused", f"{first_line(exc)}.")
    try:
        try:
            valve.open()
        except Exception as exc:  # noqa: BLE001 - whatever a driver raises: nobody has opened the valve
            return said("refused", f"The valve does not answer: {first_line(exc)}.")
        hand = Hand(rig, valve, unwanted)
        try:
            came = work(hand)
        finally:
            is_closed = hand.close()
        return {**came, "mayBeOpen": not is_closed}
    finally:
        valve.close()


# --- which valve ---------------------------------------------------------------------------------------


def add_valve_arguments(parser: argparse.ArgumentParser) -> None:
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--rig", help="the valve of this rig file (docs/rig-file-v1.md)")
    which.add_argument("--output", metavar="CARD/CHANNEL",
                       help="a valve on this analog output of an NI-DAQ card, by its names in NI MAX")
    which.add_argument("--simulated", action="store_true", help="none: it is simulated, and gives no water")
    parser.add_argument("--volts", type=float,
                        help=f"with --output: what holds the valve open, up to {MOST_VOLTS:g}")
    add_chosen_arguments(parser)


def parse_with_valve(parser: argparse.ArgumentParser, argv: list[str] | None) -> argparse.Namespace:
    args = parser.parse_args(argv)
    if args.output is not None and not (args.volts is not None and 0 < args.volts <= MOST_VOLTS):
        parser.error(f"--volts: more than 0, and at most {MOST_VOLTS:g}")
    return args


def rig_by(args: argparse.Namespace, limits: Mapping[str, float]) -> RigConfig:
    """limits: those of safety.reward for a rig that is made here. Raises RigFileError or OSError."""
    if args.rig is not None:
        return load_rig(args.rig, chosen_by(args))
    if args.simulated:
        return _made({"driver": "simulated", "deviceId": "sim-valve", "outputs": 1}, limits)
    card, _, channel = args.output.rpartition("/")
    return _made({"driver": "nidaq_ao", "device": card, "channel": channel, "openV": args.volts,
                  "closedV": 0.0}, limits)


def _made(valve: Mapping[str, Any], limits: Mapping[str, float]) -> RigConfig:
    """A rig with this valve alone. A rig has a ball, too, and nobody opens this one."""
    data = {
        "format": "three-maze-rig", "version": 1, "name": "by-hand", "dataRoot": ".",
        "devices": {"ball": {"driver": "simulated", "deviceId": "sim-ball", "periodUs": 50_000},
                    "valve": dict(valve)},
        "bindings": {"motion": "ball", "reward": "valve"},
        "calibration": {"ball": {"matrix": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}},
        "safety": {"reward": dict(limits)}}
    return parse_rig(json.dumps(data).encode(), source="(a rig for one valve)", rig_dir=Path.cwd())


# --- the programs --------------------------------------------------------------------------------------


def tell(what: Mapping[str, Any]) -> None:
    print(json.dumps(what), flush=True)


def run(rig_of: Callable[[], RigConfig], work: Callable[[RigConfig, threading.Event], Said], *,
        nothing: Mapping[str, Any]) -> int:
    """The rest of a program that opens the valve: `work` gets the rig, and the event that is set when
    nobody wants the water any more. What it says is the last line; with a rig file that cannot be used
    that has `nothing`, what the program says of a valve that it has not opened."""
    utf8_output()
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    # As in a session, so that a pulse is as long as it is there (docs/rig-file-v1.md, How exact a pulse is)
    raise_priority()
    shorten_turns()
    unwanted = threading.Event()
    watch_parent_pipe(lambda why: unwanted.set(), poll_s=PIPE_POLL_S)
    for name in ("SIGINT", "SIGBREAK", "SIGTERM"):
        if (number := getattr(signal, name, None)) is not None:
            signal.signal(number, lambda *_: unwanted.set())
    try:
        rig = rig_of()
    except (RigFileError, OSError) as exc:
        tell(said("refused", f"The rig file cannot be used. {' '.join(problems_of(exc))}", **nothing))
        return 0
    # What goes wrong from here on may leave the valve open: then no last line says anything else, and whoever
    # has started this has the valve closed (electron/valve.cjs)
    tell(work(rig, unwanted))
    return 0
