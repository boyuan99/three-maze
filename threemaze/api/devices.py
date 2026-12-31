"""Base classes of device drivers (backend-modules design, "Driver interface (L3)").

A driver is a class registered under a name (`register`); a rig file's device entry names its
driver, and the rest of the entry is the driver's configuration. The runtime creates one
instance per device bound to a role and calls, in this order:

    open()        before the session is armed: open the port, check the device; raise
                  DeviceError to refuse to arm
    start()       input devices, when the session starts running
    fire(), outcome()
                  output devices, for each pulse: begin it, then wait for its end
    stop()        input devices, when it stops
    safe_state()  output devices: whenever the session stops or aborts, first, and whenever the motion
                  worker or the ball is silent (threemaze/runtime/guard.py), after which other pulses
                  may come; in the middle of a pulse too; idempotent
    close()       always, last; idempotent

An input device hands what it reads to the runtime as batches of records
(threemaze.core.records): it calls ctx.on_batch(device name, records), through
ctx.loop.call_soon_threadsafe when the runtime runs an asyncio event loop. The reading side of
the built-in drivers is threemaze/devices/serial_lines.py (SerialLineSource, plan item DPR-03); it
joins this API when rig builders can write drivers of their own (plan item DPR-28, phase 2).

An output device gets one pulse at a time, on a thread that the runtime keeps for it
(threemaze/runtime/water.py), which has checked the limits of the rig file before.
"""
import asyncio
import logging
from abc import ABC, abstractmethod
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar, Protocol


class DeviceError(Exception):
    """A device cannot be opened, started or stopped, or does not match the rig file."""


def first_line(exc: Exception) -> str:
    """What an error says first, without its full stop: a driver's has more lines, which repeat
    names and numbers."""
    return next(iter(str(exc).strip().splitlines()), type(exc).__name__).rstrip(".")


class Clock(Protocol):
    def now_ns(self) -> int: ...


class Files(Protocol):
    """The session folder's files (threemaze/record/writer.py). Neither method may be called once
    the device is closed."""

    def create(self, name: str, header: str | bytes = "") -> None:
        """Make a file now, for example raw/ball.tsv; OSError if it cannot be made."""

    def put(self, name: str, line: str | bytes) -> bool:
        """Add a line, its line end included, to a file, which is made with its first line if it
        does not exist. Never waits for the disk; any thread."""


@dataclass(frozen=True)
class DeviceContext:
    """What the runtime gives a device: the session clock, the session folder and, for a device
    that keeps logs in it, its files (None: it keeps none), the folder that relative paths in the
    rig file start from, the device's calibration entry, a logger, and where its records go:
    on_batch(device name, records), called on `loop` (with call_soon_threadsafe) when the runtime
    has an event loop, else on the device's reader thread; None: nowhere."""

    clock: Clock
    session_dir: Path
    rig_dir: Path
    calibration: Mapping[str, Any] | None = None
    log: logging.Logger = field(default_factory=lambda: logging.getLogger("threemaze.devices"))
    loop: asyncio.AbstractEventLoop | None = None
    on_batch: Callable[[str, list[Any]], None] | None = None
    files: Files | None = None

    def resolve(self, path: str) -> Path:
        """A path from the rig file: relative paths are relative to the rig file's folder."""
        p = Path(path)
        return p if p.is_absolute() else self.rig_dir / p


@dataclass(frozen=True)
class Pulse:
    """What came of one pulse of an output, as its driver knows it. What it does not know, it says:
    a width that nobody has measured is None, and is_closed is False as long as the output may be
    open."""

    # done, refused, failed, unresolved (nobody can say); truncated: cut short, nobody has measured
    # where. One that was measured is done: its width tells the runtime whether it was cut short
    outcome: str
    width_us: int | None = None     # how long the output was open
    # Whose clock says so (device protocol v1, section 8.4): hardware, that of the device; software,
    # this computer's; unreported: nobody's, and done means that the time has passed
    timing: str = "unreported"
    reason: str | None = None       # why it is not done, in one sentence without its full stop
    is_closed: bool = True
    # When it opened and closed, for the record: t_on_ns and t_off_ns on the session clock, or
    # t_on_dev_us and t_off_dev_us on the device's own
    times: Mapping[str, int] = field(default_factory=dict)


class Device:
    """Common part of input and output devices."""

    driver: ClassVar[str] = ""        # set by register()
    driver_version: ClassVar[str] = "1"

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        self.name = name
        self.config = config
        self.ctx = ctx

    @classmethod
    def roles(cls, config: Mapping[str, Any]) -> frozenset[str]:
        """The roles a device with this configuration can serve."""
        found: set[str] = set()
        if issubclass(cls, InputDevice):
            found.add("motion")
        if issubclass(cls, OutputDevice):
            found.add("reward")
        return frozenset(found)

    @classmethod
    def axis_count(cls, config: Mapping[str, Any]) -> int | None:
        """Sensor axes per sample, when the configuration fixes it; None when only the device
        knows (it then reports it in its hello, which open() checks against the calibration)."""
        return None

    @classmethod
    def check_config(cls, config: Mapping[str, Any], rig_dir: Path) -> list[tuple[str, str]]:
        """Checks the schema cannot express: (JSON pointer below the device entry, message).
        rig_dir is the folder that relative paths in the rig file start from, so a driver can
        check here the files its entry names; the session is then refused before it is armed."""
        return []

    def open(self) -> None:
        pass

    def close(self) -> None:
        pass

    def describe(self) -> dict[str, Any]:
        """Identity for the session record."""
        return {"driver": self.driver, "driver_version": self.driver_version}


class InputDevice(Device, ABC):
    """A device whose stream the session reads (roles motion and lick)."""

    @property
    def lick_channels(self) -> int:
        """How many lick channels it has; known once it is open."""
        return 0

    @abstractmethod
    def start(self) -> None:
        """Begin the stream."""

    @abstractmethod
    def stop(self) -> None:
        """End the stream; idempotent."""


class OutputDevice(Device, ABC):
    """A device the session drives (role reward)."""

    @abstractmethod
    def fire(self, cmd_id: int, width_us: int) -> None:
        """Open the output now, for so long. Returns as soon as that is under way; raises if it
        could not be asked for, and then nobody knows whether the output has opened."""

    @abstractmethod
    def outcome(self) -> Pulse:
        """Wait until the pulse that fire() has begun is over, or nobody can say any more what
        becomes of it. Called right after fire(), on the same thread."""

    @abstractmethod
    def safe_state(self) -> None:
        """Close every output now (a valve closed), also one that a pulse holds open: from another
        thread than outcome(), which then returns. Raises DeviceError if the device does not say
        that it has. Idempotent; does nothing, and does not raise, once the device is closed."""
