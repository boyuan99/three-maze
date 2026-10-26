"""The session: from a rig file to open devices and back (plan item DPR-06a; ADR-0002).

    s = Session()
    s.configure("rigs/sim.json")                      # IDLE -> CONFIGURED: rig file validated
    s.set_task(TaskSource("declarative", "hallway04"))
    s.arm()        # -> ARMED: session folder with the rig file and its hash; devices open
    s.start()      # -> RUNNING: input devices stream
    s.stop()       # -> STOPPING -> COMPLETE (or ABORTED if a device failed while stopping)

abort(reason) ends any session that is not over (-> ABORTED). Whenever a session stops or aborts,
every output device is put in its safe state first, then input streams stop, then every device
is closed; a failing device does not keep the others from being made safe. Used as a context
manager, a session that is left by an exception is aborted.

Arming also checks that the data root has room for the session's data and opens the session's
recorder (plan item DPR-07, threemaze/record/recorder.py): `recorder` takes the device samples,
poses, events, commands and render reports of the session, and records every state the session
enters from ARMED on. Once the session has ended, the recorder is closed, its files complete on
disk, and `recording` holds its summary.

The session feeds its recorder the motion device's samples itself: each batch its devices' readers
hand over (plan item DPR-03) goes first to the recorder, one samples.tsv row per sample, and then
to the listeners below. So a sample is recorded when the runtime receives it, whatever the motion
worker and the renderer do. A session with an event loop gets the batches on that loop, so before
it closes the recorder it waits until the loop has delivered every batch read before the devices
closed.

The session record (plan item DPR-08a, threemaze/record/session.py) is written when the session
folder exists, at each change of state, and a last time once the recorder is closed: status
running until then, complete or aborted after. `record` takes what reaches the runtime later,
from any thread and without waiting for the disk: the motion worker's hello (client_hello, which
keeps a hello that comes before the session is armed until the record exists), the renderer's
ready report (passed on by the recorder), the rig-information probe (record.set_rig_info) and the
build (record.set_build). Before it creates its folder, a session looks for sessions of its data
root that a runtime left running when it ended, marks them crashed and names them in
`crashed_sessions`.

Session alarms (raise_alarm, for example from the link server) go to the session record's
`alarms` and to events.jsonl as `alarm` events, as they are raised; one raised before the session
is armed, once the record and the recorder exist.

When the session ends, its listeners may finish their own part first (before_recording_closes,
at most END_WAIT_S in all): the link server sends the motion worker the last samples and takes
their poses, so that these, and the alarms the end raises, are recorded before the recorder
closes its files.

An invalid rig file fails in configure(), so nothing is opened or written for it. A failure
while arming (a device that does not open, a data root that cannot be created) aborts the
session. Every transition is stamped on the session clock (perf_counter_ns) and anchored to
the wall clock.

Listeners (add_listener) learn of every transition, on_session_state(session, transition), and
get every batch of records a device reads, on_device_batch(session, device name, records), as the
link to the motion worker does (plan item DPR-06b). A session given an asyncio event loop calls
them on that loop, the device batches through loop.call_soon_threadsafe from the devices' reader
threads, in the order the records were read; its blocking calls (arm, start, stop, abort) are then
made from another thread, for example with asyncio.to_thread. Without a loop, listeners are called
on the thread that made the transition or read the records.
"""
import asyncio
import contextlib
import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..api.devices import Device, DeviceContext, InputDevice, OutputDevice
from ..api.registry import driver_class
from ..config.rig import RigConfig, load_rig
from ..core.clock import ClockAnchor, SessionClock
from ..core.records import DeviceSample
from ..core.states import InvalidTransition, SessionState, StateMachine, Transition
from ..record.recorder import SessionRecorder, disk_preflight
from ..record.session import SessionRecord, alarm_entry, find_crashed_sessions, mark_crashed
from ..record.session_dir import (check_session_id, create_session_dir, default_session_id,
                                  write_rig_copy)

S = SessionState
log = logging.getLogger("threemaze.runtime")

# Kind of device each role needs
INPUT_ROLES = frozenset({"motion"})
OUTPUT_ROLES = frozenset({"reward"})

# Phase 1 runs declarative tasks only; code tasks are phase 2 (D20 = c, owner 2026-10-09)
TASK_KINDS = ("declarative",)

# How long the end of a session waits for its event loop to deliver the batches read before the
# devices closed, so that their samples reach the recorder before it closes its files
LOOP_WAIT_S = 5.0
# How long, then, it waits for its listeners to finish their part of the end (the link server's:
# the last samples to the motion worker, their poses, the final state)
END_WAIT_S = 5.0
# Samples the recorder refuses are each logged; this many are also named in warning events
MAX_UNRECORDED_WARNINGS = 10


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
        self.data_root: Path | None = None
        self.session_id: str | None = None
        self.dir: Path | None = None
        self.devices: dict[str, Device] = {}          # name -> device, in the order opened
        self.inputs: dict[str, InputDevice] = {}      # role -> device
        self.outputs: dict[str, OutputDevice] = {}    # role -> device
        self.anchors: dict[str, ClockAnchor] = {}     # state -> clocks read at the transition
        self.failures: list[DeviceFailure] = []       # device errors while stopping or aborting
        self.alarms: list[dict[str, Any]] = []         # raise_alarm(), for the session record
        self.client: tuple[dict, int | None] | None = None  # the motion worker's hello, t_host_ns
        self._lock = threading.Lock()  # alarms and client against record and recorder appearing
        self.abort_reason: str | None = None
        self.recorder: SessionRecorder | None = None  # from arming until the session has ended
        self.recording: dict | None = None            # the recorder's summary, once closed
        self.preflight: dict | None = None            # the free-disk check made when arming
        self.record: SessionRecord | None = None      # session.json, from arming on
        self.crashed_sessions: list[str] = []         # found and marked when arming
        self.unrecorded_samples = 0                   # samples the recorder refused (logged)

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
            return
        try:
            self.loop.call_soon_threadsafe(self._call_listeners, method, args)
        except RuntimeError:  # the event loop is closed: nobody listens any more
            log.error("session %s: %s not delivered: the event loop is closed",
                      self.session_id or "-", method)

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
        motion device's samples to the recorder, then the batch to the listeners."""
        if self.recorder is not None and device == self.rig.bindings["motion"]:
            self._record_samples(records)
        self._call_listeners("on_device_batch", (device, records))

    def raise_alarm(self, source: str, reason: str, **fields: Any) -> dict[str, Any]:
        """Record a session alarm: something that puts the session's data at risk and that the
        operator must see, such as samples the motion worker does not take as fast as they come
        (plan item DPR-06b). The session goes on; the alarm goes to the session record's alarms
        and to events.jsonl (an alarm event), now if the session is armed, else once it is.
        Acting on alarms is the watchdog's (plan item DPR-11). Any thread; never waits for the
        disk."""
        alarm = {"t_ns": self.clock.now_ns(), "source": source, "reason": reason, **fields}
        with self._lock:
            self.alarms.append(alarm)
            recorder = self.recorder
            if self.record is not None:  # under the lock: the latest list is the last update
                self._record_alarms(self.record, self.alarms)
        log.error("session %s: alarm from %s: %s", self.session_id or "-", source, reason)
        if recorder is not None:
            self._record_alarm(recorder, alarm)
        return alarm

    def _record_alarm(self, recorder: SessionRecorder, alarm: dict[str, Any]) -> None:
        entry = alarm_entry(alarm)
        try:
            recorder.event("runtime", "alarm", t_host_ns=entry["t_host_ns"], data={
                "source": entry["source"], "reason": entry["reason"], **entry["data"]})
        except Exception as exc:  # noqa: BLE001 - the alarm is logged and in the record
            log.error("session %s: an alarm event was not recorded: %r", self.session_id, exc)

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
        describe = getattr(driver_class(spec.driver), "link_device_for", None)
        return describe(spec.config, self.rig.calibration.get(name)) if describe else None

    # --- lifecycle ---------------------------------------------------------------------------

    def configure(self, rig: str | Path | RigConfig, *, data_root: str | Path | None = None,
                  session_id: str | None = None) -> None:
        """IDLE -> CONFIGURED. Loads and validates the rig file (RigFileError if it is invalid; the
        session then stays IDLE). data_root replaces the rig file's dataRoot (tests, tools)."""
        self._require(S.CONFIGURED)
        config = rig if isinstance(rig, RigConfig) else load_rig(rig)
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
            raise TaskSourceError(f"{source}: this runtime runs {', '.join(TASK_KINDS)} tasks only"
                                  " (code tasks are phase 2, D20)")
        self.task = source

    def arm(self) -> Path:
        """CONFIGURED -> ARMED: mark the sessions of the data root that a runtime left running when
        it ended; create the session folder, copy the rig file and its hash into it and write
        session.json; open and check every bound device; check the free disk space and open the
        recorder. Returns the session folder."""
        self._require(S.ARMED)
        if self.task is None:
            raise SessionError("no task source: call set_task() before arm()")
        try:
            self._mark_crashed_sessions()
            self.dir = create_session_dir(self.data_root, self.session_id)
            write_rig_copy(self.dir, self.rig.raw, self.rig.sha256)
            self._open_record()
            self._open_devices()
            self._open_recorder()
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
        try:
            for device in _unique(self.inputs.values()):
                device.start()
        except Exception as exc:
            self._shutdown()
            self._end(S.ABORTED, f"starting failed: {exc}")
            raise SessionError(f"cannot start the session: {exc}") from exc
        self._go(S.RUNNING)

    def stop(self) -> None:
        """RUNNING -> STOPPING -> COMPLETE; ABORTED instead if a device fails while stopping."""
        self._require(S.STOPPING)
        self._go(S.STOPPING)
        failures = self._shutdown()
        if failures:
            self._end(S.ABORTED, "stopping failed: " + "; ".join(
                f"{f.device}.{f.action}: {f.error}" for f in failures))
        else:
            self._end(S.COMPLETE)

    def abort(self, reason: str) -> None:
        """Any state that is not final -> ABORTED, outputs made safe first. Never raises because
        a device fails; the failures are in `failures`."""
        self._require(S.ABORTED)
        self._shutdown()
        self._end(S.ABORTED, reason)

    def __enter__(self) -> "Session":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        if not self.state.final:
            if exc_type is not None:
                self.abort(f"{exc_type.__name__}: {exc}")
            elif self.state is S.RUNNING:
                self.stop()
            else:
                self.abort(f"closed in state {self.state.value}, before it ran")
        return False

    # --- devices -----------------------------------------------------------------------------

    def _open_devices(self) -> None:
        rig = self.rig
        for name in rig.bound_devices():
            spec = rig.devices[name]
            cls = driver_class(spec.driver)
            if cls is None:
                raise SessionError(f"device {name!r}: driver {spec.driver!r} is not available")
            ctx = DeviceContext(clock=self.clock, session_dir=self.dir, rig_dir=rig.rig_dir,
                                calibration=rig.calibration.get(name),
                                log=logging.getLogger(f"threemaze.devices.{name}"),
                                loop=self.loop, on_batch=self._on_batch)
            device = cls(name, spec.config, ctx)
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
                               data_root=self.data_root)
        for step in self._machine.history:
            record.state_changed(step.target.value, self.anchors[step.target.value], step.reason,
                                 write=False)
        record.update(crashed_sessions=list(self.crashed_sessions), write=False)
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
        return described

    def _open_recorder(self) -> None:
        """Check the free disk space for the motion device's rate, then open the recorder. Its
        samples.tsv has one column per column of the calibration matrix, which rule H5 has checked
        against the axes of the device's hello."""
        name = self.rig.bindings["motion"]
        n_axes = len(self.rig.calibration[name]["matrix"][0])
        info = self.devices[name].describe()
        period_us = info.get("period_us") or (info.get("hello") or {}).get("period_us")
        if period_us:
            self.preflight = disk_preflight(self.data_root, period_us=period_us, n_axes=n_axes)
        else:
            log.warning("session %s: device %s states no sample period, so the free disk space"
                        " was not checked", self.session_id, name)
        recorder = SessionRecorder(self.dir, n_axes=n_axes, seq_source=info.get("seq_source"),
                                   clock=self.clock, on_ready=self.record.render_ready)
        for name in self.crashed_sessions:
            recorder.event("runtime", "warning", data={
                "code": "crashed_session", "session": name,
                "message": "a session of this data root was left running by a runtime that ended;"
                           " it is marked crashed"})
        with self._lock:  # alarms raised before: recorded here, later ones by raise_alarm
            self.recorder = recorder
            earlier = list(self.alarms)
        for alarm in earlier:
            self._record_alarm(recorder, alarm)

    def _record_samples(self, records: list) -> None:
        """One samples.tsv row for each sample of a batch of the motion device, as the batch
        arrives (plan item DPR-07). A sample the recorder refuses is logged, and named in a warning
        event; the samples after it are recorded all the same, and the recorder's seq check counts
        the one that is missing (seq_mismatches)."""
        recorder = self.recorder
        for record in records:
            if type(record) is not DeviceSample:
                continue
            try:
                recorder.sample(record)
            except Exception as exc:  # noqa: BLE001 - the next samples and the listeners go on
                self.unrecorded_samples += 1
                log.error("session %s: sample %d not recorded: %s: %s", self.session_id,
                          record.seq, type(exc).__name__, exc)
                if self.unrecorded_samples <= MAX_UNRECORDED_WARNINGS:
                    with contextlib.suppress(Exception):
                        recorder.event("runtime", "warning", data={
                            "code": "sample_not_recorded", "seq": record.seq,
                            "message": f"{type(exc).__name__}: {exc}"})

    def _wait_for_loop(self) -> None:
        """Before the recorder closes: wait until the event loop has run what the devices' readers
        handed to it. The loop runs those callbacks in the order they came, so once one queued now
        has run, every batch read before the devices closed has reached the recorder. A loop that
        is not running delivers nothing to wait for, and on the loop's own thread the wait could
        never end: the batches it still holds then come after the files are closed."""
        loop = self.loop
        if loop is None or loop.is_closed() or not loop.is_running():
            return
        try:
            on_loop = asyncio.get_running_loop() is loop
        except RuntimeError:  # this thread runs no event loop
            on_loop = False
        if on_loop:
            log.warning("session %s ended on its event loop's thread: device batches that the loop"
                        " still holds are not recorded", self.session_id)
            return
        delivered = threading.Event()
        try:
            loop.call_soon_threadsafe(delivered.set)
        except RuntimeError:  # closed meanwhile: nothing more is delivered
            return
        if not delivered.wait(LOOP_WAIT_S):
            log.error("session %s: the event loop did not run within %g s; device batches it still"
                      " holds are not recorded", self.session_id, LOOP_WAIT_S)

    def _wait_for_listeners(self) -> None:
        """Before the recorder closes: each listener with before_recording_closes(session,
        timeout_s) finishes its part of the end of the session, END_WAIT_S at most in all."""
        deadline = time.monotonic() + END_WAIT_S
        for listener in list(self.listeners):
            wait = getattr(listener, "before_recording_closes", None)
            if wait is None:
                continue
            try:
                wait(self, max(0.0, deadline - time.monotonic()))
            except Exception:  # noqa: BLE001 - closing the files must go on
                log.exception("session %s: listener %r failed before the recording closed",
                              self.session_id, listener)

    def _close_recording(self) -> None:
        """Close the recorder, then write the last session record (complete or aborted) and
        release its lock; once, and never raises (a failure goes into the summary's errors)."""
        if self.recorder is not None and self.recording is None:
            self._wait_for_loop()
            self._wait_for_listeners()
            try:
                self.recording = self.recorder.close()
            except Exception as exc:  # noqa: BLE001 - ending the session must not fail here
                self.recording = {"errors": [f"closing the recorder: {type(exc).__name__}: {exc}"]}
            if self.recording.get("errors"):
                log.error("session %s: recording errors: %s", self.session_id,
                          "; ".join(self.recording["errors"]))
        if self.record is not None and not self.record.closed:
            self.record.finish(self.state.value, devices=self._describe_devices(),
                               recording=self.recording)

    def _shutdown(self) -> list[DeviceFailure]:
        """Every output device safe, input streams stopped, every device closed: each step for
        every device, whatever the others do. Returns the failures of this call."""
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
                attempt(name, "safe_state", device.safe_state)
        for device in _unique(self.inputs.values()):  # the devices start() started
            attempt(device.name, "stop", device.stop)
        for name, device in reversed(devices):
            attempt(name, "close", device.close)
        self.failures.extend(failures)
        return failures


def _unique(devices):
    return list({id(device): device for device in devices}.values())
