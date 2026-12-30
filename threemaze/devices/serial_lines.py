"""Reading a device line by line from a serial port (plan item DPR-03; docs/protocol/device-v1.md).

One reader thread per device owns the port's reading side. It blocks in read() with a short
timeout (it wakes at the driver's completion of a read, never on a polling tick), splits what
arrives into lines and reassembles lines cut across reads (rule H1), stamps each line with the
session clock at the read that completed it (t_host_ns, rule H1), cuts off a line longer than its
profile allows and resynchronises at the next LF (rule F2), writes every line to the raw-line log,
hands the lines to the device's profile (threemaze/devices/profiles), and hands the records the
profile makes to the runtime in one batch per read: with loop.call_soon_threadsafe when the runtime
has an asyncio event loop, else by a direct call. The event loop is never polled and never sleeps for
the reader.

    LineFramer        bytes in, lines out (H1, F2), bounded buffer
    RawLineLog        the raw-line log, "three-maze raw capture 1"
    LineReader        the reader thread
    SerialLineSource  a device read this way: the host's side of the protocol through its
                      profile (open, start, stop, pulses), the heartbeat (rule H7) and the hand-off
                      of records
    driver "serial_lines": a device on a serial port of this computer (pySerial)

The driver "simulated" (simulated.py) is a SerialLineSource too, on an in-process port. This module
replaces, for the v1 rig runtime, the serial reading of v0.3 (_serial_read_loop in
backend/src/hallway_base.py), which polls the port from the event loop, sleeping 1 ms between turns,
about 15.6 ms on Windows.
"""
import collections
import contextlib
import errno
import json
import logging
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, ClassVar

from ..api import DeviceContext, DeviceError, InputDevice, OutputDevice, Pulse, register
from ..api.devices import Files
from ..config.rig import device_defaults
from ..core.records import PulseOutcome, Record, StreamFault
from .profiles import Profile
from .profiles.legacy_v03 import AXES, LegacyV03Profile, LegacyV03Settings
from .profiles.v1 import MAX_LINE, V1Profile, V1Settings

log = logging.getLogger("threemaze.devices.serial_lines")

RAW_FORMAT = "three-maze raw capture 1"
READ_TIMEOUT_S = 0.05   # a read waits at most this long, so that stop and requests are served
WRITE_TIMEOUT_S = 1.0
CALL_TIMEOUT_S = 2.0    # how long a request to the reader thread may wait for it
# The fields of a serial_lines entry that mean something in one profile only
PROFILE_FIELDS = {
    V1Profile.name: ("deviceId", "outputs", "openDelayMs", "helloIntervalMs", "helloTimeoutMs",
                     "stopTimeoutMs", "ackTimeoutMs"),
    LegacyV03Profile.name: ("initLines", "initDelayMs", "time"),
}


@dataclass(frozen=True, slots=True)
class Line:
    """One line as received: data with its line ending (for an overlong line, what was kept), and
    body without the LF and a CR before it, or None when the line is longer than allowed (F2)."""

    data: bytes
    body: bytes | None


class LineFramer:
    """Splits bytes into lines at LF, however they arrive (rule H1). Holds at most one line: a
    line with more than max_line bytes before its CR LF is cut off and reported once, and the bytes
    up to the next LF are dropped (rule F2)."""

    def __init__(self, max_line: int = MAX_LINE):
        self.max_line = max_line
        self._buf = bytearray()
        self._skipping = False   # inside an overlong line that was already reported

    @property
    def partial(self) -> bytes:
        """The incomplete line held so far."""
        return bytes(self._buf)

    def clear(self) -> None:
        self._buf.clear()
        self._skipping = False

    def feed(self, chunk: bytes) -> list[Line]:
        lines = []
        start = 0
        while True:
            end = chunk.find(b"\n", start)
            if end < 0:
                break
            if self._skipping:
                self._skipping = False
            else:
                if self._buf:
                    self._buf += chunk[start:end + 1]
                    data = bytes(self._buf)
                    self._buf.clear()
                else:
                    data = bytes(chunk[start:end + 1])
                body = data[:-1]
                if body.endswith(b"\r"):
                    body = body[:-1]
                lines.append(Line(data, body if len(body) <= self.max_line else None))
            start = end + 1
        if start < len(chunk) and not self._skipping:
            self._buf += chunk[start:]
            if len(self._buf) > self.max_line + 1:   # too long, even if a CR waits for its LF
                lines.append(Line(bytes(self._buf), None))
                self._buf.clear()
                self._skipping = True
        return lines


def _anchor() -> dict[str, Any]:
    return {"wall_utc": datetime.now(timezone.utc).isoformat(timespec="microseconds"),
            "perf_counter_ns": time.perf_counter_ns()}


class RawLineLog:
    """The raw-line log of one device, in the format of tools/capture_raw.py ("three-maze raw
    capture 1"): comment lines '# {json}' (settings, clock anchors, every write to the device,
    totals), then '<t_host_ns> TAB <the line's bytes as received, its line ending included>' for
    every line read. An overlong line is logged as far as it was kept, with a newline added and a
    comment saying so; a line still incomplete at the end is written with a newline added.

    files, the session's writer (threemaze/record/writer.py), writes it as the file `name`, so a
    slow disk never holds up the reader. Rejected lines stay in the log (rule H2)."""

    def __init__(self, files: Files, name: str, info: dict[str, Any]):
        self._files, self._name = files, name
        self.lines = 0
        files.create(name, _comment({
            "format": RAW_FORMAT, "tool": "threemaze/devices/serial_lines.py", **info,
            "columns": "host perf_counter_ns<TAB>raw line bytes as received (line ending"
                       " included)"}) + _comment({"opened": _anchor()}))

    def line(self, t_ns: int, data: bytes) -> None:
        self.lines += 1
        end = b"" if data.endswith(b"\n") else b"\n"
        self._files.put(self._name, b"%d\t%b%b" % (t_ns, data, end))

    def wrote(self, t_ns: int, data: bytes) -> None:
        text = data.decode("ascii", "backslashreplace")
        self.comment({"wrote_to_device": {"perf_counter_ns": t_ns, "bytes": text}})

    def comment(self, obj: dict[str, Any]) -> None:
        self._files.put(self._name, _comment(obj))

    def close(self, t_ns: int, partial: bytes = b"") -> None:
        """The last lines; the file itself is closed with the session's others."""
        if partial:
            self._files.put(self._name, b"%d\t%b\n" % (t_ns, partial))
        self.comment({"closed": _anchor(), "lines": self.lines,
                      "incomplete_last_line_bytes": len(partial)})


def _comment(obj: dict[str, Any]) -> bytes:
    return b"# " + json.dumps(obj).encode("ascii") + b"\n"


Deliver = Callable[[list[Record]], None]


class LineReader:
    """The reader thread of one device: read, frame, log, parse, hand on (see the module docstring).

    The port is anything with pySerial's reading interface: read(size) that waits at most its
    timeout for the bytes asked for, in_waiting, reset_input_buffer() and, optionally,
    cancel_read(). call() runs a function on the reader thread between two reads, so that a discard
    and the command that follows it are never interleaved with the processing of a read."""

    def __init__(self, port: Any, profile: Profile, clock: Any, deliver: Deliver, *,
                 raw: RawLineLog | None = None, name: str = "serial-reader",
                 max_line: int = MAX_LINE):
        self.port = port
        self.profile = profile
        self.clock = clock
        self.raw = raw
        self.framer = LineFramer(max_line)
        self.stats = {"reads": 0, "bytes": 0, "batches": 0, "timeouts": 0, "discarded_bytes": 0}
        self.error: BaseException | None = None
        self.failure: str | None = None   # why the thread ended early, as its StreamFault says
        self._deliver = deliver
        self._actions: collections.deque[Callable[[], None]] = collections.deque()
        self._running = False
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)

    @property
    def alive(self) -> bool:
        return self._thread.is_alive()

    def start(self) -> None:
        self._running = True
        self._thread.start()

    def stop(self, timeout_s: float = CALL_TIMEOUT_S) -> None:
        """Ask the thread to end and wait for it (the port is closed after this)."""
        self._running = False
        self._wake()
        if self._thread.is_alive() and self._thread is not threading.current_thread():
            self._thread.join(timeout_s)

    def call(self, fn: Callable[[], Any], timeout_s: float = CALL_TIMEOUT_S) -> Any:
        """Run fn on the reader thread between two reads (or here, if the thread has ended)."""
        if threading.current_thread() is self._thread or not self._thread.is_alive():
            return fn()
        once = threading.Lock()
        done = threading.Event()
        box: dict[str, Any] = {}

        def task() -> None:
            if not once.acquire(blocking=False):
                return
            try:
                box["value"] = fn()
            except BaseException as exc:  # noqa: BLE001 - re-raised in the caller's thread
                box["error"] = exc
            finally:
                done.set()

        self._actions.append(task)
        self._wake()
        deadline = time.monotonic() + timeout_s
        while not done.wait(0.05):
            if not self._thread.is_alive():
                task()  # the thread ended before it ran the task: run it here
            elif time.monotonic() > deadline:
                raise TimeoutError(f"{self._thread.name}: no answer within {timeout_s} s")
        if "error" in box:
            raise box["error"]
        return box.get("value")

    def discard(self) -> None:
        """Drop everything received so far: the driver's input buffer and the partial line."""
        try:
            self.port.reset_input_buffer()
        except Exception as exc:  # noqa: BLE001 - a port without input buffer to reset
            log.debug("%s: reset_input_buffer: %r", self._thread.name, exc)
        partial = self.framer.partial
        self.framer.clear()
        if partial:
            self.stats["discarded_bytes"] += len(partial)
            if self.raw is not None:
                text = partial.decode("ascii", "backslashreplace")
                self.raw.comment({"discarded": {"perf_counter_ns": self.clock.now_ns(),
                                                "bytes": text}})

    def restart(self, send: Callable[[], None]) -> None:
        """Discard, begin the profile's stream, then send (on the reader thread, rule H4)."""
        self.discard()
        self.profile.begin_stream()
        send()

    def begin(self) -> None:
        """Begin the profile's stream on a device that streams already (on the reader thread, rule
        H4). What has arrived is read as part of the time before, not dropped: that could cut a line
        in two, whose rest may look like a whole one."""
        self._read_waiting()
        self.profile.begin_stream()

    def end_stream(self) -> None:
        with contextlib.suppress(Exception):   # a port that has failed says so when it is read
            self._read_waiting()
        records = self.profile.end_stream(self.clock.now_ns())
        if records:
            self._deliver(records)

    def _wake(self) -> None:
        cancel = getattr(self.port, "cancel_read", None)
        if cancel is not None:
            try:
                cancel()
            except Exception as exc:  # noqa: BLE001 - the read then ends at its timeout
                log.debug("%s: cancel_read: %r", self._thread.name, exc)

    def _run_actions(self) -> None:
        while self._actions:
            self._actions.popleft()()

    def _read_waiting(self) -> None:
        """Read what has arrived by now, if anything has."""
        if waiting := self.port.in_waiting:
            self._take(self.port.read(waiting))

    def _take(self, chunk: bytes) -> None:
        """The bytes of a read that has just ended: their lines, to the log and to the profile."""
        t_ns = self.clock.now_ns()
        raw, stats = self.raw, self.stats
        if not chunk:
            stats["timeouts"] += 1
            return
        stats["reads"] += 1
        stats["bytes"] += len(chunk)
        records: list[Record] = []
        for line in self.framer.feed(chunk):
            if raw is not None:
                raw.line(t_ns, line.data)
            if line.body is None:
                self.profile.overflow(t_ns)
                if raw is not None and not line.data.endswith(b"\n"):
                    raw.comment({"cut_off": {"perf_counter_ns": t_ns,
                                             "kept_bytes": len(line.data)}})
            else:
                records += self.profile.parse(line.body, t_ns)
        if records:
            stats["batches"] += 1
            self._deliver(records)

    def _run(self) -> None:
        port = self.port
        try:
            while self._running:
                if self._actions:
                    self._run_actions()
                try:
                    chunk = port.read(port.in_waiting or 1)
                except Exception as exc:  # noqa: BLE001 - OSError, SerialException: port gone
                    if self._running:
                        log.error("%s: reading the port failed, it reads no more: %r",
                                  self._thread.name, exc)
                        self._fail(connection_lost(exc), exc)
                    break
                self._take(chunk)
        except Exception as exc:  # noqa: BLE001 - a bug must not end the stream silently
            log.exception("%s: reader thread failed", self._thread.name)
            self._fail(f"the reader failed: {type(exc).__name__}: {exc}", exc)
        finally:
            self._running = False
            self._run_actions()

    def _fail(self, reason: str, exc: BaseException) -> None:
        self.error, self.failure = exc, reason
        try:
            self._deliver([StreamFault(reason, self.clock.now_ns())])
        except Exception:  # noqa: BLE001 - nothing more can be done from here
            log.exception("%s: could not report %s", self._thread.name, reason)


def connection_lost(exc: BaseException) -> str:
    """A port that fails while it is open, for whoever stands at the rig."""
    return ("the connection to it is lost, as when its cable is pulled out or its power goes"
            f" ({type(exc).__name__}: {exc}). It does not come back into this session: put the cable"
            " back, then start a new one")


def why_not_open(port: str, exc: Exception) -> str:
    """A port that cannot be opened, for whoever stands at the rig. pySerial has put the error of
    Windows into its text; on Linux it has the number, where a missing right is one of its own."""
    said, number = str(exc), getattr(exc, "errno", None)
    if "FileNotFoundError" in said or number == errno.ENOENT:
        from serial.tools.list_ports import comports  # looks into the system's list, opens nothing
        there = ", ".join(sorted(p.device for p in comports())) or "none"
        return (f"this computer has no serial port {port} (it has: {there}). Is the cable in, and is it the"
                " port that the rig file names?")
    if "PermissionError" in said or number == errno.EBUSY:
        return (f"another program holds the port {port}. Close it there first: a serial monitor, the"
                " program that loads the firmware, or another three-maze")
    return f"cannot open port {port!r}: {said}"


class _Heartbeat:
    """Sends a heartbeat command every period from its own thread (rule H7)."""

    def __init__(self, send: Callable[[], None], period_s: float, name: str):
        self._send = send
        self._period = period_s
        self._stop = threading.Event()
        self.sent = 0
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join(1.0)

    def _run(self) -> None:
        while True:
            try:
                self._send()
            except OSError as exc:  # the port is gone; the session's shutdown follows
                log.warning("%s: heartbeat stopped: %r", self._thread.name, exc)
                return
            self.sent += 1
            if self._stop.wait(self._period):
                return


@dataclass
class _Fired:
    """The pulse that the device was told to give, until outcome() has said what came of it. Its
    times are of the session clock: time.monotonic() goes in steps of 15.6 ms on Windows."""

    cmd_id: int
    width_us: int
    at_ns: int                           # before it was told
    answer: PulseOutcome | None = None
    cut_ns: int | None = None            # when safe_state() has come meanwhile
    has_closed: bool | None = None       # ... and what the device has said to that


class SerialLineSource(InputDevice, OutputDevice):
    """A device whose port is read line by line (see the module docstring). A subclass supplies the
    port (open_port) and the profile (profile_for); this class runs the reader thread, the
    raw-line log at <session>/raw/<device>.tsv, the host's side of the session sequence through the
    profile, the heartbeat, and hands every record to the runtime: ctx.on_batch(device name,
    records), on ctx.loop with call_soon_threadsafe when the runtime has one. Only what the device
    says of the pulse that outcome() waits for goes there instead.

    With periodUs in its configuration the device streams samples (role motion) and may report licks
    with them (role lick: whether it has a channel, it says when it is opened); with outputs >= 1 it
    drives outputs (role reward). One device may do all of it."""

    driver_version = "1"
    read_timeout_s: ClassVar[float] = READ_TIMEOUT_S

    @classmethod
    def roles(cls, config: Mapping[str, Any]) -> frozenset[str]:
        found = set()
        if "periodUs" in config:
            found.update(("motion", "lick"))
        if config.get("outputs", 0) >= 1:
            found.add("reward")
        return frozenset(found)

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        super().__init__(name, config, ctx)
        self.profile: Profile | None = None
        self.port: Any = None
        self.raw: RawLineLog | None = None
        self.reader: LineReader | None = None
        self.hello: dict[str, Any] | None = None
        self.streaming = False
        self.stop_report: str | None = None    # the record of the last stream's stop report
        self.fault: str | None = None          # why the stream has ended before its time
        self.undelivered = 0                   # records the runtime's loop could not take any more
        self._write_lock = threading.Lock()
        self._cv = threading.Condition()
        self._want: Callable[[Record], bool] | None = None
        self._found: Record | None = None
        self._fired: _Fired | None = None
        self._beat: _Heartbeat | None = None

    # --- what a subclass supplies -------------------------------------------------------------

    @property
    def title(self) -> str:
        """How a message names the device: as the rig file does, and where it is, if it has a place."""
        return f"device {self.name!r}"

    @classmethod
    def profile_for(cls, config: Mapping[str, Any],
                    calibration: Mapping[str, Any] | None) -> Profile:
        """A new profile for a device with this rig-file entry and calibration entry."""
        raise NotImplementedError

    @classmethod
    def link_device_for(cls, config: Mapping[str, Any],
                        calibration: Mapping[str, Any] | None) -> dict[str, Any]:
        """The link protocol's MotionDevice from the rig file alone, before the device is open."""
        return cls.profile_for(config, calibration).link_device()

    def open_port(self) -> Any:
        """The open port: pySerial's interface (see LineReader), with the read timeout
        read_timeout_s. Raise DeviceError if it cannot be opened."""
        raise NotImplementedError

    def raw_log_name(self) -> str | None:
        """The raw-line log's file in the session folder; None if the device keeps none."""
        return f"raw/{self.name}.tsv" if self.ctx.files is not None else None

    def raw_log_info(self) -> dict[str, Any]:
        return {"device": self.name, "driver": self.driver}

    # --- lifecycle ----------------------------------------------------------------------------

    def open(self) -> None:
        self.profile = self.profile_for(self.config, self.ctx.calibration)
        self.port = self.open_port()
        raw_log = self.raw_log_name()
        if raw_log is not None:
            self.raw = RawLineLog(self.ctx.files, raw_log, self.raw_log_info())
        self.reader = LineReader(self.port, self.profile, self.ctx.clock, self._records,
                                 raw=self.raw, name=f"reader-{self.name}",
                                 max_line=self.profile.max_line)
        self.reader.start()
        self._do(self.profile.open)
        self.hello = self.profile.record()["hello"]

    def start(self) -> None:
        if self.port is None or "motion" not in self.roles(self.config):
            return
        self._do(self.profile.start)
        if self.fault is not None:            # it has ended since the session was armed
            raise DeviceError(f"{self.title}: {self.fault}")
        self.streaming = True

    def stop(self) -> None:
        if not self.streaming:
            return
        self.streaming = False
        if self.reader.failure is not None:   # nobody is there to be told; the runtime knows why
            self.end_stream()
            return
        report = self.profile.stop(self)
        self.stop_report = report.record if report is not None else None

    def _do(self, step: Callable[["SerialLineSource"], Any]) -> Any:
        """A step of the profile. Should the port fail meanwhile, that is the reason, in words."""
        try:
            return step(self)
        except (DeviceError, OSError) as exc:
            if self.reader.failure is not None:
                raise DeviceError(f"{self.title}: {self.reader.failure}") from exc
            if isinstance(exc, DeviceError):
                raise
            raise DeviceError(f"{self.title}: {connection_lost(exc)}") from exc

    # --- outputs: the rig file gives a device's first channel to its role ----------------------

    def fire(self, cmd_id: int, width_us: int) -> None:
        if self.port is None:
            raise DeviceError(f"{self.title} is not open")
        with self._cv:   # first: the answer can be there before write() has returned
            self._fired = _Fired(cmd_id, width_us, self.ctx.clock.now_ns())
        try:
            self.profile.pulse(self, cmd_id, 0, width_us)
        except Exception:
            self._fired = None   # nobody will ask what came of it: an answer is for the record
            raise

    def outcome(self) -> Pulse:
        """Rule H8: what the device says of it, within ackTimeoutMs of its end; for a device that
        says nothing (ack=0), that its time is over. A pulse that is being cut short has no such
        end: what the device says to the closing tells more."""
        fired, patience_s = self._fired, self.profile.pulse_answer_s
        ends_ns = fired.at_ns + fired.width_us * 1000
        until_ns = ends_ns + round((patience_s or 0) * 1e9)
        with self._cv:
            while (fired.answer is None and fired.has_closed is None and self.reader.alive
                   and ((left_ns := until_ns - self.ctx.clock.now_ns()) > 0
                        or fired.cut_ns is not None)):
                # A reader that ends tells nobody
                self._cv.wait(min(left_ns / 1e9, READ_TIMEOUT_S) if left_ns > 0 else READ_TIMEOUT_S)
            self._fired = None   # an answer that comes from now on is too late
        if fired.answer is not None:
            return self._answered(fired.answer)
        if patience_s is None and self.reader.alive and fired.has_closed is not False:
            is_cut = fired.cut_ns is not None and fired.cut_ns < ends_ns
            return Pulse("truncated" if is_cut else "done")
        why = self.reader.failure or "the device did not say what became of it"
        return Pulse("unresolved", reason=why, is_closed=bool(fired.has_closed))

    @staticmethod
    def _answered(answer: PulseOutcome) -> Pulse:
        if answer.done:
            return Pulse("done", answer.width_us, "hardware", times={
                "t_on_dev_us": answer.t_on_dev_us, "t_off_dev_us": answer.t_off_dev_us})
        return Pulse(answer.outcome, reason=answer.why_not,
                     is_closed=answer.reason in ("range", "channel"))

    def safe_state(self) -> None:
        if self.port is None or self.reader is None or not self.config.get("outputs", 0):
            return
        with self._cv:
            fired = self._fired
            if fired is not None:
                fired.cut_ns = self.ctx.clock.now_ns()
        has_closed = False
        try:
            if self.streaming:
                # One device for motion and reward: this stop ends its stream too, and the stop
                # report answers it
                self.stop()
                has_closed = self.stop_report is not None
            has_closed = has_closed or self.profile.stop_outputs(self)
        finally:   # its answer to a pulse that this has ended came before the one to the closing
            with self._cv:
                if fired is not None:
                    fired.has_closed = has_closed
                    self._cv.notify_all()
        if not has_closed:
            raise DeviceError(f"device {self.name!r} did not say that it has closed its output")

    def close(self) -> None:
        # A closed device has no port: safe_state(), start() and stop() then do nothing and fire()
        # refuses, as the OutputDevice contract asks (safe_state must not raise once closed)
        self.streaming = False
        if self._beat is not None:
            self._beat.stop()
            self._beat = None
        if self.reader is not None:
            self.reader.stop()
        port, self.port = self.port, None
        if port is not None:
            try:
                port.close()
            except Exception as exc:  # noqa: BLE001 - closing must go on
                log.warning("device %s: closing the port: %r", self.name, exc)
        if self.raw is not None:
            partial = self.reader.framer.partial if self.reader is not None else b""
            self.raw.close(self.ctx.clock.now_ns(), partial)
            self.raw = None

    def describe(self) -> dict[str, Any]:
        out = {**super().describe(), "hello": self.hello, "stop_report": self.stop_report,
               "raw_log": self.raw_log_name()}
        if self.profile is not None:
            # The device's fields of the session record, where device-v1.md section 8.3 puts
            # them (rule H9): profile, hello, guarantees, the levels, counters, output_timing
            out.update(self.profile.record())
        if self.reader is not None:
            out["reader"] = {**self.reader.stats, "failure": self.reader.failure,
                             "undelivered_records": self.undelivered}
        return out

    def link_device(self) -> dict[str, Any] | None:
        """The motion device's entry of the link protocol's welcome, once the device is open."""
        return self.profile.link_device() if self.profile is not None else None

    @property
    def lick_channels(self) -> int:
        return self.profile.lick_channels if self.profile is not None else 0

    def counters(self) -> dict[str, int] | None:
        """The profile's counters so far (device-v1.md section 8.3), for the control window's
        telemetry (threemaze/link/telemetry.py); None before the device is opened. A copy, read
        from any thread while the reader thread counts."""
        return dict(self.profile.counters) if self.profile is not None else None

    # --- the Host interface the profile uses --------------------------------------------------

    @property
    def unfinished(self) -> bytes:
        return self.reader.framer.partial

    def write(self, data: bytes) -> None:
        with self._write_lock:
            if self.raw is not None:
                self.raw.wrote(self.ctx.clock.now_ns(), data)
            self.port.write(data)

    def discard(self) -> None:
        self.reader.call(self.reader.discard)

    def restart(self, data: bytes) -> None:
        self.reader.call(lambda: self.reader.restart(lambda: self.write(data)))

    def begin(self) -> None:
        self.reader.call(self.reader.begin)

    def end_stream(self) -> None:
        self.reader.call(self.reader.end_stream)

    def request(self, data: bytes, match: Callable[[Record], bool], *, timeout_s: float,
                retry_s: float | None = None) -> Record | None:
        with self._cv:
            self._want, self._found = match, None
        try:
            deadline = time.monotonic() + timeout_s
            while True:
                self.write(data)
                until = deadline if retry_s is None else min(deadline, time.monotonic() + retry_s)
                with self._cv:
                    while self._found is None and self.reader.alive:
                        remaining = until - time.monotonic()
                        if remaining <= 0:
                            break
                        self._cv.wait(remaining)
                    if self._found is not None:
                        return self._found
                if not self.reader.alive or time.monotonic() >= deadline:
                    return None
        finally:
            with self._cv:
                self._want = None

    def heartbeat(self, data: bytes, period_s: float) -> None:
        if self._beat is None:
            self._beat = _Heartbeat(lambda: self.write(data), period_s, name=f"beat-{self.name}")
            self._beat.start()

    # --- records, on the reader thread --------------------------------------------------------

    def _is_awaited(self, record: Record) -> bool:
        """Whether outcome() has taken it. It waits for one answer to one pulse: a second, one to
        another pulse and one that is too late are for the runtime to record."""
        if type(record) is not PulseOutcome:
            return False
        with self._cv:
            fired = self._fired
            if fired is None or fired.answer is not None or fired.cmd_id != record.cmd_id:
                return False
            fired.answer = record
            self._cv.notify_all()
            return True

    def _records(self, records: list[Record]) -> None:
        for record in records:
            if type(record) is StreamFault:
                self.fault = record.reason
        records = [record for record in records if not self._is_awaited(record)]
        if not records:
            return
        want = self._want
        if want is not None:
            for record in records:
                if want(record):
                    with self._cv:
                        if self._want is want and self._found is None:
                            self._found = record
                            self._cv.notify_all()
                    break
        on_batch = self.ctx.on_batch
        if on_batch is None:
            return
        loop = self.ctx.loop
        if loop is None:
            on_batch(self.name, records)
            return
        try:
            loop.call_soon_threadsafe(on_batch, self.name, records)
        except RuntimeError:  # the runtime's event loop is closed: say so, never silently
            self.undelivered += len(records)
            log.error("device %s: %d records not delivered: the runtime's event loop is closed"
                      " (%d so far)", self.name, len(records), self.undelivered)


@register("serial_lines")
class SerialLinesDevice(SerialLineSource):
    """Driver "serial_lines": a device on a serial port of this computer (USB CDC or a UART), read
    in the profile its rig-file entry names (v1 or legacy-v0.3). The port is a port name or a
    pySerial URL (serial.serial_for_url), so "loop://" serves the tests without hardware.
    docs/rig-file-v1.md lists the fields; their defaults come from the rig file's schema
    ($defs/serialLinesDevice)."""

    @classmethod
    def axis_count(cls, config: Mapping[str, Any]) -> int | None:
        return AXES if config["profile"] == LegacyV03Profile.name else None

    @classmethod
    def check_config(cls, config: Mapping[str, Any], rig_dir: Path) -> list[tuple[str, str]]:
        profile = config["profile"]
        problems = [(f"/{field}", f"only a device with the profile {other} has it, not one with {profile}")
                    for other, fields in PROFILE_FIELDS.items() if other != profile
                    for field in fields if field in config]
        if profile == LegacyV03Profile.name:
            if "periodUs" not in config:
                problems.append(("/periodUs", "missing: the lines of v0.3's Teensy do not say how far"
                                              " apart they are"))
            if config.get("rawLog") is False:
                problems.append(("/rawLog", "the lines of v0.3's Teensy have no checksum, so they are"
                                            " always kept as they came"))
            problems += [(f"/initLines/{i}", "holds something that is no plain text, such as the line end"
                                             " \\n: leave that out, every line is sent with one")
                         for i, line in enumerate(config.get("initLines", ()))
                         if not (line.isascii() and line.isprintable())]
        elif not cls.roles(config):
            problems.append(("", "a serial_lines device needs periodUs (to stream samples) or outputs"
                                 " >= 1 (to drive outputs)"))
        return problems

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        super().__init__(name, config, ctx)
        self.settings = {**device_defaults("serialLinesDevice"), **config}

    @property
    def title(self) -> str:
        return f"{super().title} on {self.settings['port']}"

    @classmethod
    def profile_for(cls, config: Mapping[str, Any],
                    calibration: Mapping[str, Any] | None) -> Profile:
        s = {**device_defaults("serialLinesDevice"), **config}
        matrix = (calibration or {}).get("matrix")
        if s["profile"] == LegacyV03Profile.name:
            return LegacyV03Profile(LegacyV03Settings(
                init_lines=s["initLines"], init_delay_ms=s["initDelayMs"], period_us=s["periodUs"],
                time=s["time"], matrix=matrix))
        if s["profile"] != V1Profile.name:  # the schema admits no other in this version
            raise DeviceError(f"profile {s['profile']!r} is not available")
        return V1Profile(V1Settings(
            device_id=s.get("deviceId"), period_us=s.get("periodUs", 0), matrix=matrix,
            outputs=s.get("outputs", 0), open_delay_ms=s["openDelayMs"],
            hello_interval_ms=s["helloIntervalMs"], hello_timeout_ms=s["helloTimeoutMs"],
            stop_timeout_ms=s["stopTimeoutMs"], ack_timeout_ms=s["ackTimeoutMs"]))

    def open_port(self) -> Any:
        import serial  # pySerial (requirements.txt)
        port = self.settings["port"]
        try:
            return serial.serial_for_url(port, baudrate=self.settings["baud"],
                                         timeout=self.read_timeout_s, write_timeout=WRITE_TIMEOUT_S)
        except (OSError, ValueError) as exc:  # serial.SerialException is an OSError
            raise DeviceError(f"{self.title}: {why_not_open(port, exc)}") from None

    def raw_log_name(self) -> str | None:
        return super().raw_log_name() if self.settings["rawLog"] else None

    def raw_log_info(self) -> dict[str, Any]:
        s = self.settings
        return {**super().raw_log_info(), "port": s["port"], "baud": s["baud"],
                "profile": s["profile"]}

    def describe(self) -> dict[str, Any]:
        s = self.settings
        out = {**super().describe(), "port": s["port"], "period_us": s.get("periodUs", 0)}
        if s["profile"] == LegacyV03Profile.name:
            return {**out, "init_lines": list(s["initLines"]), "init_delay_ms": s["initDelayMs"],
                    "time": s["time"]}
        return {**out, "device_id": s.get("deviceId"), "outputs": s.get("outputs", 0)}
