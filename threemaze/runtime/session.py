"""The session: from a rig file to open devices and back (plan item DPR-06a; ADR-0002).

    s = Session()
    s.configure("rigs/sim.json")                      # IDLE -> CONFIGURED: rig file validated
    s.set_task(TaskSource("declarative", "hallway04"))
    s.arm()        # -> ARMED: session folder with the rig file and the experiment; devices open
    s.start()      # -> RUNNING: input devices stream
    s.stop()       # -> STOPPING -> COMPLETE (or ABORTED if a device has failed)

stop() can be told who or what ended the session, for the record. abort(reason) ends any session
that is not over (-> ABORTED), one that runs by way of STOPPING. Whenever a session stops or aborts,
every output device is put in its safe state first, then input streams stop, then every device is
closed; a failing device does not keep the others from being made safe. Used as a context manager, a
session that is left by an exception is aborted.

Arming also checks that the data root has room for the session's data and opens the session's
recorder (threemaze/record/recorder.py): `recorder` takes the device samples, poses, events,
commands and render reports of the session, and records every state the session enters from ARMED
on. `files` (threemaze/record/writer.py) writes every table and log of the session folder; one that
fails raises an alarm, and the session goes on. Once the session has ended, the files are closed,
complete on disk, and `recording` holds the summary.

The session feeds its recorder the motion device's samples itself: each batch its devices' readers
hand over (plan item DPR-03) goes first to the recorder, one samples.tsv row per sample and, if the
rig file binds the role lick, one licks.tsv row per lick edge, and then to the listeners below. So a
sample is recorded when the runtime receives it, whatever the motion worker and the renderer do. A
session with an event loop gets the batches on that loop, so before it closes its files it waits
until the loop has delivered every batch read before the devices closed.

The session record (plan item DPR-08a, threemaze/record/session.py) is written when the session
folder exists, at each change of state, and a last time once the files are closed: status
running until then, complete or aborted after. `record` takes what reaches the runtime later,
from any thread and without waiting for the disk: the motion worker's hello (client_hello, which
keeps a hello that comes before the session is armed until the record exists), the renderer's
ready report (passed on by the recorder) and the build (record.set_build). What the launcher knows of
the displays and the graphics card is there from the start (rig_info). Before it creates its folder, a session looks for sessions of its data
root that a runtime left running when it ended, marks them crashed and names them in
`crashed_sessions`.

Session alarms (raise_alarm, for example from the link server) go to the session record's
`alarms` and to events.jsonl as `alarm` events, as they are raised; one raised before the session
is armed, once the record and the recorder exist. The session raises one itself when a device's stop
report says that its last samples were lost: nothing else could, as no sample came after them.

A reward that the experiment's task or an operator asks for (reward, called by the link server) goes
to `water` (threemaze/runtime/water.py), which keeps the limits of the rig file, gives it or refuses
it, and records what came of it; the listeners learn that too (on_output). Whatever an operator asks
for, a reward included, has a row of its own in events.jsonl that says what became of it
(operator_request, called by the link server). While the session runs, `guard` (threemaze/runtime/
guard.py) keeps the valve closed as long as nothing is heard of the motion worker or of the ball.

When the session ends, its listeners may finish their own part first (before_recording_closes,
END_WAIT_S after the end began at the latest): the link server sends the motion worker the last
samples and takes their poses, so that these, and the alarms the end raises, are recorded before the
files close.

A session whose rig is that of a rehearsal (rehearsal.py) is one. It is a session in all but its devices:
whatever driver the rig names, it makes a stand-in in the place of each, and nothing else.

An invalid rig file fails in configure(), so nothing is opened or written for it. A failure
while arming (a device that does not open, a data root that cannot be created) aborts the
session. Every transition is stamped on the session clock (perf_counter_ns) and anchored to
the wall clock.

Listeners (add_listener) learn of every transition, on_session_state(session, transition), and
get every batch of records a device reads, on_device_batch(session, device name, records), as the
link to the motion worker does (plan item DPR-06b); and, for the monitors and in the order of the
record, every alarm, warning of a device and request of an operator, on_session_event(session, src,
kind, t_host_ns, data, seq), and what has become of a reward, on_output(session, output), with the
data of the link protocol's event of that kind. A session given an asyncio event loop calls them on
that loop, the device batches through loop.call_soon_threadsafe from the devices' reader threads, in
the order the records were read; its blocking calls (arm, start, stop, abort) are then made from
another thread, for example with asyncio.to_thread. Without a loop, listeners are called on the
thread that made the transition or read the records.
"""
import asyncio
import collections
import contextlib
import logging
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..api.devices import Device, DeviceContext, InputDevice, OutputDevice
from ..api.registry import driver_class
from ..config.experiment import ExperimentFile
from ..config.rig import RigConfig, load_rig
from ..config.subject import check_subject
from ..core.clock import ClockAnchor, SessionClock
from ..core.records import (DeviceEvent, DeviceMessage, DeviceSample, PulseOutcome, StopReport,
                            StreamFault)
from ..core.states import InvalidTransition, SessionState, StateMachine, Transition
from ..record.recorder import SessionRecorder, disk_preflight
from ..record.session import SessionRecord, find_crashed_sessions, mark_crashed
from ..record.session_dir import (EXPERIMENT_COPY, RIG_COPY, check_session_id, create_session_dir,
                                  default_session_id, write_copy)
from ..record.writer import FileWriter
from .guard import Guard
from .rehearsal import Rolling, StandIn
from .water import NOT_STARTED, Water

S = SessionState
log = logging.getLogger("threemaze.runtime")

# Kind of device each role needs
INPUT_ROLES = frozenset({"motion", "lick"})
OUTPUT_ROLES = frozenset({"reward"})

# Phase 1 runs declarative tasks only; code tasks are phase 2 (D20 = c, owner 2026-10-09)
TASK_KINDS = ("declarative",)

# How long the end of a session may take until it closes its files: it makes the devices safe and
# closes them, then its event loop delivers the batches read before, then its listeners finish their
# part. With a motion worker that takes nothing any more the link server's part takes 8.25 s
# (link/server.py), and the runtime's process exits 10 s after it was asked to (process.py)
END_WAIT_S = 9.0
# ... but the event loop always gets this long, however slow the devices were: it holds samples
LOOP_WAIT_S = 1.0
# An alarm says when the disk has room for less than so many minutes of the session
LOW_DISK_MIN = 15
# Samples the recorder refuses are each logged; this many are also named in warning events
MAX_UNRECORDED_WARNINGS = 10
# A device's messages with one code that are logged and recorded; more are only counted
MAX_DEVICE_MESSAGES = 10


class SessionError(Exception):
    """The session cannot go on; the message says why (the cause is chained)."""


class TaskSourceError(SessionError):
    """A second task source, or a kind of task this runtime does not run."""


@dataclass(frozen=True)
class TaskSource:
    """Where the session's task comes from. A session has exactly one (ADR-0002, "One task source
    per session"), so that one writer owns the epoch."""

    kind: str
    ref: str  # names the task for people and the session record, for example an experiment id
    file: ExperimentFile | None = None  # what it is read from, copied into the session folder

    def __str__(self) -> str:
        return f"{self.kind} task {self.ref!r}"


@dataclass(frozen=True)
class DeviceFailure:
    device: str
    action: str
    error: str


class Session:
    def __init__(self, clock=None, *, loop: asyncio.AbstractEventLoop | None = None):
        self.clock = clock if clock is not None else SessionClock()
        self.loop = loop
        self.listeners: list[Any] = []
        self._machine = StateMachine(self.clock.now_ns())
        self.rig: RigConfig | None = None
        self.task: TaskSource | None = None
        self.subject: dict[str, Any] | None = None   # what the operator said of the animal
        self.rig_info: dict[str, Any] | None = None  # ... and the launcher of this computer, before arm()
        self.data_root: Path | None = None
        self.session_id: str | None = None
        self._has_default_id = False
        self.dir: Path | None = None
        self.devices: dict[str, Device] = {}          # name -> device, in the order opened
        self.inputs: dict[str, InputDevice] = {}      # role -> device
        self.outputs: dict[str, OutputDevice] = {}    # role -> device
        self.water: Water | None = None               # the valve, from arming on
        self.has_begun = False                        # samples may come: only now it may open
        self.guard: Guard | None = None               # ... and who closes it when all is silent
        self.anchors: dict[str, ClockAnchor] = {}     # state -> clocks read at the transition
        self.failures: list[DeviceFailure] = []       # device errors while stopping or aborting
        self.alarms: list[dict[str, Any]] = []         # raise_alarm(), for the session record
        self.client: tuple[dict, int | None] | None = None  # the motion worker's hello, t_host_ns
        self._lock = threading.Lock()  # alarms and client against record and recorder appearing
        self.abort_reason: str | None = None
        # Who has ended it, in a word for the monitors (ended_by, session.state.schema.json): whoever
        # calls stop() or abort() says so before
        self.ended_by: str | None = None
        self.files: FileWriter | None = None          # writes every table and log, from arming on
        self.recorder: SessionRecorder | None = None  # from arming until the session has ended
        self.recording: dict | None = None            # the recorder's summary, once closed
        self.preflight: dict | None = None            # the free-disk check made when arming
        self.record: SessionRecord | None = None      # session.json, from arming on
        self.crashed_sessions: list[str] = []         # found and marked when arming
        self.unrecorded_samples = 0                   # samples and licks that the recorder refused
        self.stream_fault: str | None = None          # why the motion device's stream ended early
        # Device name -> how many diagnostic messages it sent, by code
        self.device_messages: dict[str, collections.Counter[str]] = {}
        self._early_events: list[tuple] = []          # events of before the recorder was opened
        self._untold: collections.deque[tuple] = collections.deque()   # _notify_recorded
        self._telling = threading.Lock()              # held while the listeners hear of them
        self._end_by = 0.0                            # when the end stops waiting (time.monotonic)

    # --- state -------------------------------------------------------------------------------

    @property
    def state(self) -> SessionState:
        return self._machine.state

    @property
    def history(self) -> list[Transition]:
        return list(self._machine.history)

    def _require(self, target: SessionState) -> None:
        if not self._machine.can(target):
            raise InvalidTransition(self.state, target)

    def _go(self, target: SessionState, reason: str | None = None) -> None:
        anchor = self.clock.anchor()
        step = self._machine.go(target, anchor.perf_ns, reason)
        self.anchors[target.value] = anchor
        if target is S.ABORTED:
            self.abort_reason = reason
        log.info("session %s: %s%s", self.session_id or "-", target.value,
                 f" ({reason})" if reason else "")
        if self.recorder is not None:
            data = {"state": target.value, **({"reason": reason} if reason else {})}
            try:
                self.recorder.event("runtime", "state", data=data, t_host_ns=anchor.perf_ns)
            except Exception as exc:  # noqa: BLE001 - recording must not stop a transition
                log.error("session %s: the %s state was not recorded: %r", self.session_id,
                          target.value, exc)
        if self.record is not None:
            # The last record waits until the recorder has closed its files (_close_recording)
            try:
                self.record.state_changed(target.value, anchor, reason, write=not target.final)
            except Exception as exc:  # noqa: BLE001 - recording must not stop a transition
                log.error("session %s: session.json not written: %r", self.session_id, exc)
        # The listeners learn of the state once it is recorded
        self._notify("on_session_state", step)

    def _end(self, target: SessionState, reason: str | None = None) -> None:
        """COMPLETE or ABORTED, then the recording is closed."""
        self._go(target, reason)
        self._close_recording()

    # --- listeners ---------------------------------------------------------------------------

    def add_listener(self, listener: Any) -> None:
        """Call listener.on_session_state(session, transition) and listener.on_device_batch(
        session, device name, records), where it has them (see the module docstring)."""
        self.listeners.append(listener)

    def _notify(self, method: str, *args: Any) -> None:
        if self.loop is None:
            self._call_listeners(method, args)
        else:
            self._call_soon(method, self._call_listeners, method, args)

    def _notify_recorded(self, method: str, *args: Any) -> None:
        """Something has been recorded: the listeners hear of it in the order of the record,
        whichever thread it came from. On the event loop, which records most of it, they do at once:
        a turn of the loop later the next trial may have begun."""
        self._untold.append((method, args))
        if self.loop is None or self._is_on_loop():
            self._tell_untold()
        else:
            self._call_soon(method, self._tell_untold)

    def _tell_untold(self) -> None:
        # Whoever is at it tells what comes meanwhile, too: a listener may record something itself,
        # and without a loop so may another thread
        while self._untold and self._telling.acquire(blocking=False):
            try:
                while self._untold:
                    self._call_listeners(*self._untold.popleft())
            finally:
                self._telling.release()

    def _call_soon(self, method: str, call: Callable[..., None], *args: Any) -> None:
        try:
            self.loop.call_soon_threadsafe(call, *args)
        except RuntimeError:  # the event loop is closed: nobody listens any more
            log.error("session %s: %s not delivered: the event loop is closed",
                      self.session_id or "-", method)

    def _is_on_loop(self) -> bool:
        try:
            return asyncio.get_running_loop() is self.loop
        except RuntimeError:  # this thread runs no event loop
            return False

    def _call_listeners(self, method: str, args: tuple) -> None:
        for listener in list(self.listeners):
            call = getattr(listener, method, None)
            if call is None:
                continue
            try:
                call(self, *args)
            except Exception:  # noqa: BLE001 - one listener must not stop the others
                log.exception("session %s: listener %r failed in %s", self.session_id or "-",
                              listener, method)

    def _on_batch(self, device: str, records: list) -> None:
        """A device's batch, on the loop if the session has one (the devices hand it there): the
        motion device's samples to the recorder, the device's own messages to the log and the
        events, what it says of a pulse too late to the water, an alarm for samples lost at the end
        of its stream, then the batch to the listeners."""
        if self.recorder is not None and device == self.rig.bindings["motion"]:
            self._record_samples(records)
        for record in records:
            if type(record) is DeviceMessage:
                self._on_device_message(device, record)
            elif type(record) is StreamFault and device == self.rig.bindings["motion"]:
                self.stream_fault = self.stream_fault or record.reason   # the first one ended it
            elif type(record) is PulseOutcome and self.water is not None:
                self.water.answered_late(record)
            elif type(record) is StopReport and record.lost_at_end:
                self.raise_alarm("device", f"the device {device} says that it sent"
                                 f" {record.n_samples} samples, but the last {record.lost_at_end}"
                                 " of them never arrived", code="last_samples_lost", device=device,
                                 n_samples=record.n_samples, lost_at_end=record.lost_at_end)
        self._call_listeners("on_device_batch", (device, records))

    def _on_device_message(self, device: str, message: DeviceMessage) -> None:
        """A diagnostic message of a device (device protocol v1, section 4.6): a warning in the log
        and in events.jsonl, for the first few with its code, as a device may send one with every
        sample. session.json counts them all."""
        counts = self.device_messages.setdefault(device, collections.Counter())
        counts[message.code] += 1
        if counts[message.code] > MAX_DEVICE_MESSAGES:
            return
        last = counts[message.code] == MAX_DEVICE_MESSAGES
        log.warning("session %s: device %s reports %s: %s%s", self.session_id, device, message.code,
                    message.text, " (more of these are only counted)" if last else "")
        self._event("device", "warning", message.t_host_ns, {
            "device": device, "code": message.code, "message": message.text})

    def _event(self, src: str, kind: str, t_host_ns: int, data: dict[str, Any],
               seq: int | None = None) -> None:
        """An event for events.jsonl, recorded now or once the recorder is open, and then for the
        listeners. Any thread; never waits for the disk."""
        self._record_event(src, kind, t_host_ns, data, seq)
        self._notify_recorded("on_session_event", src, kind, t_host_ns, data, seq)

    def _record_event(self, src: str, kind: str, t_host_ns: int, data: dict[str, Any],
                      seq: int | None) -> None:
        with self._lock:
            recorder = self.recorder
            if recorder is None:
                self._early_events.append((src, kind, t_host_ns, data, seq))
                return
        try:
            recorder.event(src, kind, t_host_ns=t_host_ns, data=data, seq=seq)
        except Exception as exc:  # noqa: BLE001 - it is in the log and, an alarm, in the record
            log.error("session %s: an event (%s %s) was not recorded: %r", self.session_id, src,
                      kind, exc)

    def raise_alarm(self, source: str, reason: str, **fields: Any) -> dict[str, Any]:
        """Record a session alarm: something that puts the session's data at risk and that the
        operator must see, such as samples the motion worker does not take as fast as they come
        (plan item DPR-06b). The session goes on; the alarm goes to the session record's alarms
        and to events.jsonl (an alarm event), now if the session is armed, else once it is. Any
        thread; never waits for the disk. fields: with a `code`, one word by which a program knows
        the alarm, whatever its reason says (docs/data-format-v1.md, section 5)."""
        alarm = {"t_ns": self.clock.now_ns(), "source": source, "reason": reason, **fields}
        with self._lock:
            self.alarms.append(alarm)
            if self.record is not None:  # under the lock: the latest list is the last update
                self._record_alarms(self.record, self.alarms)
        log.error("session %s: alarm from %s: %s", self.session_id or "-", source, reason)
        self._event("runtime", "alarm", alarm["t_ns"],
                    {"source": source, "reason": reason, **fields})
        return alarm

    def warn(self, code: str, message: str, **fields: Any) -> None:
        """A warning event of the runtime's own, for events.jsonl and the log. Any thread."""
        log.warning("session %s: %s", self.session_id or "-", message)
        self._event("runtime", "warning", self.clock.now_ns(),
                    {"code": code, "message": message, **fields})

    def _record_alarms(self, record: SessionRecord, alarms: list[dict[str, Any]]) -> None:
        try:
            record.set_alarms(alarms)
        except Exception as exc:  # noqa: BLE001
            log.error("session %s: the alarms were not recorded in session.json: %r",
                      self.session_id, exc)

    def client_hello(self, data: dict[str, Any], t_host_ns: int | None = None) -> None:
        """The motion worker's hello (link protocol, C5: its versions), for the session record:
        recorded now if the record exists, else when the session is armed. Any thread."""
        with self._lock:
            self.client = (dict(data), t_host_ns)
            record = self.record
        if record is not None:
            record.client_hello(data, t_host_ns)

    def operator_request(self, request: dict[str, Any], t_host_ns: int,
                         seq: int | None = None) -> None:
        """What an operator asked for, and what became of it (link protocol, O6), for events.jsonl:
        now, or once the session is armed. seq: the sample after which it was done. On the event
        loop; never waits for the disk."""
        self._event("operator", "command", t_host_ns, request, seq)

    def reward(self, asked: Mapping[str, Any], t_host_ns: int, src: str = "motion",
               action: str = "reward", late_us: int = 0) -> tuple[int, str | None]:
        """A reward that the task or an operator (src operator) asks for, or a flush of the line
        (action prime), as the link protocol's reward event says it (Water.ask). Returns the number
        under which on_output will tell what came of it, and why it is refused, if it is. On the
        event loop; never waits for the disk or the valve."""
        if self.water is None:
            log.error("session %s: a reward before the session was armed is refused",
                      self.session_id or "-")
            return 0, NOT_STARTED
        return self.water.ask(asked, t_host_ns, action=action, src=src, late_us=late_us)

    @property
    def owes_water(self) -> bool:
        """Whether a reward that the task has asked for is being given, or waits for the valve."""
        return self.water is not None and self.water.owes_the_task

    @property
    def is_rehearsal(self) -> bool:
        return self.rig is not None and self.rig.is_rehearsal

    @property
    def ball(self) -> Rolling | None:
        """The ball that somebody rolls in the place of an animal: that of a rehearsal, once it is armed."""
        return getattr(self.inputs.get("motion"), "ball", None)

    def output(self, output: dict[str, Any]) -> None:
        """What came of a reward or a flush, as the link protocol's event of kind output, to the
        listeners: on_output(session, output). Any thread."""
        self._notify_recorded("on_output", output)

    def motion_link_device(self) -> dict[str, Any] | None:
        """The motion device's profile and guarantee level as the link protocol's welcome gives
        them (protocol/v1/common.schema.json, MotionDevice): from the open device once the session
        is armed, before that from the rig file; None if its driver cannot say."""
        device = self.inputs.get("motion")
        link_device = getattr(device, "link_device", None)
        info = link_device() if link_device is not None else None
        if info is not None or self.rig is None:
            return info
        name = self.rig.bindings["motion"]
        spec = self.rig.devices[name]
        describe = getattr(self._driver_of(name), "link_device_for", None)
        return describe(spec.config, self.rig.calibration.get(name)) if describe else None

    # --- lifecycle ---------------------------------------------------------------------------

    def configure(self, rig: str | Path | RigConfig, *, data_root: str | Path | None = None,
                  session_id: str | None = None) -> None:
        """IDLE -> CONFIGURED. Loads and validates the rig file (RigFileError if it is invalid; the
        session then stays IDLE). data_root replaces that of the rig and stands in the record as it is
        (tests; what a person has chosen comes with the RigConfig). A session_id must be new in the
        data root, or arm() fails; without one the session gets an id of its own."""
        self._require(S.CONFIGURED)
        config = rig if isinstance(rig, RigConfig) else load_rig(rig)
        self._has_default_id = not session_id
        session_id = session_id or default_session_id(config.name)
        check_session_id(session_id)
        self.rig = config
        self.data_root = Path(data_root) if data_root is not None else config.data_root
        self.session_id = session_id
        self._go(S.CONFIGURED)

    def set_task(self, source: TaskSource) -> None:
        """Name the session's task source, once, before the session is armed."""
        if self.task is not None:
            raise TaskSourceError(f"the session already has a task source ({self.task}); a session"
                                  f" has exactly one, so {source} is refused (ADR-0002)")
        if self.state not in (S.IDLE, S.CONFIGURED):
            raise SessionError("the task source is set before the session is armed"
                               f" (state {self.state.value})")
        if source.kind not in TASK_KINDS:
            raise TaskSourceError(f"{source}: this runtime runs {', '.join(TASK_KINDS)} tasks only;"
                                  " tasks in code are not supported yet")
        self.task = source

    def set_subject(self, subject: Mapping[str, Any]) -> None:
        """What is known of the animal (threemaze/config/subject.py), before the session is armed.
        Without it the record says that nobody said which one it was."""
        if self.state not in (S.IDLE, S.CONFIGURED):
            raise SessionError("the animal is named before the session is armed"
                               f" (state {self.state.value})")
        self.subject = check_subject(dict(subject))

    def arm(self) -> Path:
        """CONFIGURED -> ARMED: mark the sessions of the data root that a runtime left running when
        it ended; create the session folder, copy the rig file and the experiment file into it, each
        with its hash, and write session.json; open and check every bound device; check the free disk
        space and open the recorder. Returns the session folder."""
        self._require(S.ARMED)
        if self.task is None:
            raise SessionError("no task source: call set_task() before arm()")
        try:
            self._mark_crashed_sessions()
            self.dir = create_session_dir(self.data_root, self.session_id,
                                          is_default=self._has_default_id)
            write_copy(self.dir, RIG_COPY, self.rig.raw, self.rig.sha256)
            if self.task.file is not None:
                write_copy(self.dir, EXPERIMENT_COPY, self.task.file.raw, self.task.file.sha256)
            self.files = FileWriter(self.dir, on_error=self._on_file_error)
            self._open_record()
            self._open_devices()
            self._open_recorder()
            self.water = Water(self)
            self.guard = Guard(self.water, self.clock)
            self.record.update(devices=self._describe_devices(), preflight=self.preflight,
                               write=False)
        except Exception as exc:
            self._shutdown()
            self._end(S.ABORTED, f"arming failed: {exc}")
            raise SessionError(f"cannot arm the session: {exc}") from exc
        self._go(S.ARMED)
        return self.dir

    def start(self) -> None:
        """ARMED -> RUNNING: start every input device's stream."""
        self._require(S.RUNNING)
        self.has_begun = True
        self.guard.start()   # before the first sample, at which a task can ask for water
        try:
            for device in _unique(self.inputs.values()):
                device.start()
        except Exception as exc:
            self._shutdown()
            self._end(S.ABORTED, f"starting failed: {exc}")
            raise SessionError(f"cannot start the session: {exc}") from exc
        self._go(S.RUNNING)

    def stop(self, reason: str | None = None) -> None:
        """RUNNING -> STOPPING -> COMPLETE; ABORTED instead if the stream of the motion device has
        failed before, so that the samples stop in the middle, or if a device fails while stopping.
        The reason goes with STOPPING."""
        self._require(S.STOPPING)
        self._end_by = time.monotonic() + END_WAIT_S
        if self.water is not None:   # the new state waits for the disk, and the valve does not
            with contextlib.suppress(Exception):   # _shutdown() asks again and hears of it
                self.water.close()
        self._go(S.STOPPING, reason)
        failures = self._shutdown()
        why = []
        if self.stream_fault is not None:
            why.append(f"the stream of the motion device failed: {self.stream_fault}")
        if failures:
            why.append("stopping failed: " + "; ".join(
                f"{f.device}.{f.action}: {f.error}" for f in failures))
        if why:
            self._end(S.ABORTED, "; ".join(why))
        else:
            self._end(S.COMPLETE)

    def abort(self, reason: str | Callable[[], str], seen: str | None = None) -> None:
        """Any state that is not final -> ABORTED, outputs made safe first. A session that runs goes
        through STOPPING: so everybody hears at once that it ends, nobody can do anything in it any
        more, and the scene is asked for its last frames. Never raises because a device fails; the
        failures are in `failures`. A reason that takes time to find out is a function: it is asked
        once every output is safe and every device closed, and STOPPING has what was `seen` until
        then."""
        self._require(S.ABORTED)
        known = seen if callable(reason) else reason
        # The outputs before the state, which waits for the disk
        is_ending = (lambda: self._go(S.STOPPING, known)) if self.state is S.RUNNING else None
        self._shutdown(is_ending)
        self._end(S.ABORTED, reason() if callable(reason) else reason)

    def __enter__(self) -> "Session":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        if not self.state.final:
            if exc_type is not None:
                self.abort(f"{exc_type.__name__}: {exc}")
            elif self.state is S.RUNNING:
                self.stop("the program that ran the session has left it")
            else:
                self.abort(f"closed in state {self.state.value}, before it ran")
        return False

    # --- devices -----------------------------------------------------------------------------

    def _driver_of(self, name: str) -> type[Device]:
        """What a device of the rig file is made of. Every device comes from here, and in a rehearsal it is a
        stand-in: there is no way from one to a port, a card or a valve."""
        if self.rig.is_rehearsal:
            return StandIn
        driver = self.rig.devices[name].driver
        cls = driver_class(driver)
        if cls is None:
            raise SessionError(f"device {name!r}: driver {driver!r} is not available")
        return cls

    def _open_devices(self) -> None:
        rig = self.rig
        # The valve first: one that an earlier session has left open is closed as it is opened, and
        # the ball can take seconds to answer
        outputs = {rig.bindings[role] for role in OUTPUT_ROLES & rig.bindings.keys()}
        for name in sorted(rig.bound_devices(), key=lambda name: name not in outputs):
            ctx = DeviceContext(clock=self.clock, session_dir=self.dir, rig_dir=rig.rig_dir,
                                calibration=rig.calibration.get(name),
                                log=logging.getLogger(f"threemaze.devices.{name}"),
                                loop=self.loop, on_batch=self._on_batch, files=self.files)
            device = self._driver_of(name)(name, rig.devices[name].config, ctx)
            self.devices[name] = device  # before open(): a device that fails to open is closed too
            device.open()
        for role, name in rig.bindings.items():
            device = self.devices[name]
            if role in INPUT_ROLES and isinstance(device, InputDevice):
                self.inputs[role] = device
            elif role in OUTPUT_ROLES and isinstance(device, OutputDevice):
                self.outputs[role] = device
            else:
                raise SessionError(f"device {name!r} cannot serve the {role} role")
        if "lick" in self.inputs and not self.inputs["lick"].lick_channels:
            raise SessionError(f"the rig file takes licks from the device {rig.bindings['lick']!r}"
                               " (bindings.lick), but its hello declares no lick channel: its record would"
                               " say that the animal never licked")

    # --- recording -------------------------------------------------------------------------------

    def _mark_crashed_sessions(self) -> None:
        """Sessions of the data root that a runtime left open when it ended (it was killed or it
        crashed): mark each crashed and remember it. A failure here is logged and does not stop
        the new session."""
        try:
            crashed = find_crashed_sessions(self.data_root)
        except Exception as exc:  # noqa: BLE001 - a damaged data root must not block a session
            log.error("looking for crashed sessions in %s failed: %r", self.data_root, exc)
            return
        for folder in crashed:
            try:
                marked = mark_crashed(folder, detected_by=self.session_id)
            except Exception as exc:  # noqa: BLE001
                log.error("could not mark session %s as crashed: %r", folder.name, exc)
                continue
            if not marked:
                continue  # closed, or taken by another runtime, since it was found
            log.warning("session %s was left running by a runtime that ended; marked crashed",
                        folder.name)
            self.crashed_sessions.append(folder.name)

    def _open_record(self) -> None:
        """Write the first session.json (status running, the states so far) under the lock."""
        record = SessionRecord(self.dir, session_id=self.session_id, rig=self.rig, task=self.task,
                               subject=self.subject, data_root=self.data_root)
        for step in self._machine.history:
            record.state_changed(step.target.value, self.anchors[step.target.value], step.reason,
                                 write=False)
        record.update(crashed_sessions=list(self.crashed_sessions), rig_info=self.rig_info, write=False)
        record.open()
        with self._lock:  # what came before: the hello and alarms raised while configured
            self.record = record
            client = self.client
            if self.alarms:  # under the lock, as in raise_alarm, so no later alarm is overtaken
                self._record_alarms(record, self.alarms)
        if client is not None:
            record.client_hello(*client)

    def _describe_devices(self) -> dict[str, dict]:
        """Each opened device as the session record states it: its roles, then its driver's
        description (device protocol v1, section 8.3, for the devices that speak it)."""
        roles: dict[str, list[str]] = {}
        for role, name in self.rig.bindings.items():
            roles.setdefault(name, []).append(role)
        described = {}
        for name, device in self.devices.items():
            try:
                described[name] = {"roles": roles.get(name, []), **device.describe()}
            except Exception as exc:  # noqa: BLE001 - one device must not lose the others
                described[name] = {"roles": roles.get(name, []),
                                   "describe_error": f"{type(exc).__name__}: {exc}"}
            if name in self.device_messages:
                described[name]["messages"] = dict(self.device_messages[name])
        return described

    def _open_recorder(self) -> None:
        """Check the free disk space for the motion device's rate, then open the recorder. Its
        samples.tsv has one column per column of the calibration matrix, which rule H5 has checked
        against the axes of the device's hello, and one per lick channel, if the rig records licks."""
        name = self.rig.bindings["motion"]
        n_axes = len(self.rig.calibration[name]["matrix"][0])
        info = self.devices[name].describe()
        period_us = info.get("period_us") or (info.get("hello") or {}).get("period_us")
        if period_us:
            self.preflight = disk_preflight(self.data_root, period_us=period_us, n_axes=n_axes)
            per_hour = self.preflight["estimate_bytes_per_hour"]
            self.files.tell_when_below(per_hour * LOW_DISK_MIN // 60, self._on_low_disk)
        else:
            log.warning("session %s: device %s states no sample period, so the free disk space"
                        " was not checked", self.session_id, name)
        n_licks = self.inputs["lick"].lick_channels if "lick" in self.inputs else 0
        recorder = SessionRecorder(self.files, n_axes=n_axes, n_licks=n_licks,
                                   seq_source=info.get("seq_source"), clock=self.clock,
                                   on_ready=self.record.render_ready)
        for name in self.crashed_sessions:
            self._event("runtime", "warning", self.clock.now_ns(), {
                "code": "crashed_session", "session": name,
                "message": f"the session {name} did not end: its runtime stopped while it ran. It is"
                           " marked as crashed now"})
        with self._lock:
            self.recorder = recorder
            early, self._early_events = self._early_events, []
        for event in early:
            self._record_event(*event)

    def _on_low_disk(self, free: int) -> None:
        """The disk will be full before long, by this session or by something else. On the writer's
        thread, once."""
        minutes = free * 60 // self.preflight["estimate_bytes_per_hour"]
        self.raise_alarm("recorder", "the data disk is nearly full: it has room for about"
                         f" {minutes} min more of this session, {free / 1e6:.0f} MB",
                         code="disk_nearly_full", free_bytes=free)

    def _on_file_error(self, name: str, exc: Exception) -> None:
        """A table or log can no longer be written (a full disk, a lost drive): the session goes on
        without it. On the writer's thread, once per file."""
        self.raise_alarm("recorder", f"{name} can no longer be written, its lines from now on are"
                                     f" lost: {type(exc).__name__}: {exc}", code="file_lost",
                         file=name)

    def _record_samples(self, records: list) -> None:
        """One samples.tsv row for each sample of a batch of the motion device, as the batch
        arrives (plan item DPR-07), and one licks.tsv row for each lick edge, if the rig records
        licks. What the recorder refuses is logged, and named in a warning event, and an alarm tells
        of the first one; what comes after it is recorded all the same, and the recorder's seq check
        counts a sample that is missing (seq_mismatches)."""
        recorder = self.recorder
        for record in records:
            what = "sample" if type(record) is DeviceSample else (
                "lick" if type(record) is DeviceEvent and record.kind == "lick" else None)
            if what is None or (what == "lick" and not recorder.n_licks):
                continue
            try:
                (recorder.sample if what == "sample" else recorder.lick)(record)
            except Exception as exc:  # noqa: BLE001 - the next records and the listeners go on
                self.unrecorded_samples += 1
                log.error("session %s: %s %s not recorded: %s: %s", self.session_id, what,
                          record.seq, type(exc).__name__, exc)
                if self.unrecorded_samples <= MAX_UNRECORDED_WARNINGS:
                    with contextlib.suppress(Exception):
                        recorder.event("runtime", "warning", data={
                            "code": f"{what}_not_recorded", "seq": record.seq,
                            "message": f"{type(exc).__name__}: {exc}"})
                if self.unrecorded_samples == 1:
                    self.raise_alarm("recorder", f"the recorder refused sample {record.seq} of the"
                                     f" motion device ({exc}): samples.tsv lacks it, and any more of"
                                     " them", code="not_recorded", seq=record.seq)

    def _wait_for_loop(self) -> None:
        """Once the devices are closed: wait until the event loop has run what their readers handed to
        it, the last samples and why a stream has failed. The loop runs those callbacks in the order
        they came, so once one queued now has run, every batch read before the devices closed has
        reached the session and its recorder. A loop that is not running delivers nothing to wait for,
        and on the loop's own thread the wait could never end: the batches it still holds then come
        after the files are closed."""
        loop = self.loop
        if loop is None or loop.is_closed() or not loop.is_running():
            return
        if self._is_on_loop():
            log.warning("session %s ended on its event loop's thread: device batches that the loop"
                        " still holds are not recorded", self.session_id)
            return
        delivered = threading.Event()
        try:
            loop.call_soon_threadsafe(delivered.set)
        except RuntimeError:  # closed meanwhile: nothing more is delivered
            return
        if not delivered.wait(max(LOOP_WAIT_S, self._end_by - time.monotonic())):
            log.error("session %s: the event loop did not run in time; device batches it still"
                      " holds are not recorded", self.session_id)

    def _wait_for_listeners(self) -> None:
        """Before the files close: each listener with before_recording_closes(session, timeout_s)
        finishes its part of the end of the session."""
        for listener in list(self.listeners):
            wait = getattr(listener, "before_recording_closes", None)
            if wait is None:
                continue
            try:
                wait(self, max(0.0, self._end_by - time.monotonic()))
            except Exception:  # noqa: BLE001 - closing the files must go on
                log.exception("session %s: listener %r failed before the recording closed",
                              self.session_id, listener)

    def _close_recording(self) -> None:
        """Close the session's files, then write the last session record (complete or aborted) and
        release its lock; never raises (a failure goes into the summary's errors)."""
        if self.files is not None:
            self._wait_for_listeners()
        if self.recorder is not None:
            try:
                self.recording = self.recorder.close()
            except Exception as exc:  # noqa: BLE001 - ending the session must not fail here
                self.recording = {"errors": [f"closing the recorder: {type(exc).__name__}: {exc}"]}
            if self.recording["errors"]:
                log.error("session %s: recording errors: %s", self.session_id,
                          "; ".join(self.recording["errors"]))
        elif self.files is not None:  # arming failed before the recorder was opened
            self.files.close()
        if self.record is not None and not self.record.closed:
            statistics = None if self.recorder is None else self.recorder.statistics.summary()
            self.record.finish(self.state.value, devices=self._describe_devices(),
                               recording=self.recording, statistics=statistics)

    def _shutdown(self, once_safe: Callable[[], None] | None = None) -> list[DeviceFailure]:
        """The end begins: every output device safe, then once_safe(), input streams stopped, every
        device closed, each step for every device, whatever the others do; then what they handed over
        last has reached the session. Returns the failures of this call."""
        if self.guard is not None:
            self.guard.stop()
        self._end_by = self._end_by or time.monotonic() + END_WAIT_S
        failures = []
        devices = list(self.devices.items())

        def attempt(name, action, call):
            try:
                call()
            except Exception as exc:  # noqa: BLE001 - one device must not stop the others' shutdown
                failures.append(DeviceFailure(name, action, f"{type(exc).__name__}: {exc}"))
                log.error("device %s: %s failed: %r", name, action, exc)

        for name, device in devices:
            if isinstance(device, OutputDevice):
                has_water = self.water is not None and device is self.outputs.get("reward")
                attempt(name, "safe_state", self.water.close if has_water else device.safe_state)
        if once_safe is not None:
            once_safe()
        for device in _unique(self.inputs.values()):  # the devices start() started
            attempt(device.name, "stop", device.stop)
        for name, device in reversed(devices):
            attempt(name, "close", device.close)
        self._wait_for_loop()
        self.failures.extend(failures)
        return failures


def _unique(devices):
    return list({id(device): device for device in devices}.values())
