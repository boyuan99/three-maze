"""Session states and lifecycle (plan item DPR-06a): IDLE -> CONFIGURED -> ARMED -> RUNNING ->
STOPPING -> COMPLETE | ABORTED; an invalid rig file fails before ARMED; one task source per
session (ADR-0002); outputs are made safe first whenever a session ends."""
import asyncio
import itertools
import json
import threading
import time

import pytest

from threemaze.config import RigFileError
from threemaze.core import InvalidTransition, SessionState, StateMachine, TRANSITIONS
from threemaze.core.records import StreamFault
from threemaze.devices.simulated import SimulatedDevice
from threemaze.record.session import SessionRecord
from threemaze.runtime import Session, SessionError, TaskSource, TaskSourceError
from threemaze.runtime.session import END_WAIT_S
from threemaze.runtime.water import Water

S = SessionState
TASK = TaskSource("declarative", "test-task")

ALLOWED = {
    (S.IDLE, S.CONFIGURED), (S.IDLE, S.ABORTED),
    (S.CONFIGURED, S.ARMED), (S.CONFIGURED, S.ABORTED),
    (S.ARMED, S.RUNNING), (S.ARMED, S.ABORTED),
    (S.RUNNING, S.STOPPING), (S.RUNNING, S.ABORTED),
    (S.STOPPING, S.COMPLETE), (S.STOPPING, S.ABORTED),
}


def test_transition_table_is_the_documented_one():
    table = {(a, b) for a, targets in TRANSITIONS.items() for b in targets}
    assert table == ALLOWED
    assert {state for state in S if state.final} == {S.COMPLETE, S.ABORTED}


@pytest.mark.parametrize("source, target", list(itertools.product(S, S)))
def test_every_transition_allowed_or_refused(source, target):
    machine = StateMachine(0)
    machine._state = source
    if (source, target) in ALLOWED:
        step = machine.go(target, 5, "why")
        assert machine.state is target and step.t_ns == 5 and machine.history == [step]
    else:
        with pytest.raises(InvalidTransition):
            machine.go(target, 5)
        assert machine.state is source and machine.history == []


def events(session, device):
    path = session.dir / "sim" / f"{device}.jsonl"
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


LIFECYCLE = ("open", "start", "safe_state", "stop", "close")


def names(session, device):
    """The runtime's calls on a simulated device, from its log (which has the device's own events
    too)."""
    return [record["event"] for record in events(session, device) if record["event"] in LIFECYCLE]


@pytest.fixture
def session(sim_rig_path, tmp_path):
    s = Session()
    s.configure(sim_rig_path, data_root=tmp_path / "data")
    s.set_task(TASK)
    return s


def test_full_lifecycle(session):
    assert session.state is S.CONFIGURED
    folder = session.arm()
    assert session.state is S.ARMED and folder.is_dir()
    assert set(session.devices) == {"ball", "valve"}
    assert session.inputs == {"motion": session.devices["ball"]}
    assert session.outputs == {"reward": session.devices["valve"]}
    session.start()
    assert session.state is S.RUNNING
    session.stop()
    assert session.state is S.COMPLETE and session.abort_reason is None
    assert [t.target for t in session.history] == [S.CONFIGURED, S.ARMED, S.RUNNING, S.STOPPING,
                                                   S.COMPLETE]
    stamps = [t.t_ns for t in session.history]
    assert stamps == sorted(stamps)
    assert set(session.anchors) == {"configured", "armed", "running", "stopping", "complete"}
    assert names(session, "ball") == ["open", "start", "safe_state", "stop", "close"]
    assert names(session, "valve") == ["open", "safe_state", "close"]


def test_invalid_rig_fails_before_armed(sim_rig_data, write_rig, tmp_path):
    sim_rig_data["devices"]["ball"]["periodUs"] = 0
    s = Session()
    with pytest.raises(RigFileError) as excinfo:
        s.configure(write_rig(sim_rig_data), data_root=tmp_path / "data")
    assert [issue.pointer for issue in excinfo.value.issues] == ["/devices/ball/periodUs"]
    assert s.state is S.IDLE and s.history == []
    assert not (tmp_path / "data").exists()  # nothing written for an invalid rig
    with pytest.raises(InvalidTransition):
        s.arm()


def test_second_task_source_refused(sim_rig_path, tmp_path):
    s = Session()
    s.set_task(TaskSource("declarative", "first"))
    with pytest.raises(TaskSourceError, match="exactly one"):
        s.set_task(TaskSource("declarative", "second"))
    s.configure(sim_rig_path, data_root=tmp_path)
    with pytest.raises(TaskSourceError, match="exactly one"):
        s.set_task(TaskSource("declarative", "third"))
    assert s.task.ref == "first"


def test_code_task_refused_in_phase_1():
    with pytest.raises(TaskSourceError, match=r"^code task 'Hallway02': this runtime runs declarative"
                                              r" tasks only; tasks in code are not supported yet$"):
        Session().set_task(TaskSource("code", "Hallway02"))


def test_task_source_needed_before_arming(sim_rig_path, tmp_path):
    s = Session()
    s.configure(sim_rig_path, data_root=tmp_path)
    with pytest.raises(SessionError, match="no task source"):
        s.arm()
    assert s.state is S.CONFIGURED


def test_task_source_fixed_once_armed(session):
    session.arm()
    with pytest.raises(TaskSourceError):
        session.set_task(TASK)
    session.abort("test over")


@pytest.mark.parametrize("call", ["start", "stop"])
def test_out_of_order_calls_refused(session, call):
    with pytest.raises(InvalidTransition):
        getattr(session, call)()
    assert session.state is S.CONFIGURED


def test_configure_twice_refused(session, sim_rig_path):
    with pytest.raises(InvalidTransition):
        session.configure(sim_rig_path)


@pytest.mark.parametrize("session_id", ["../escape", "ses-1\n"])  # $ would pass a final LF
def test_invalid_session_id_refused_before_armed(sim_rig_path, tmp_path, session_id):
    with pytest.raises(ValueError, match="invalid session id"):
        Session().configure(sim_rig_path, data_root=tmp_path, session_id=session_id)


def test_device_that_fails_to_open_aborts(session, monkeypatch):
    """The valve is opened, and so closed, before the ball is looked for: an earlier session may
    have left it open."""
    real_open = SimulatedDevice.open

    def open_or_fail(self):
        real_open(self)
        if self.name == "ball":
            raise OSError("ball not found")

    monkeypatch.setattr(SimulatedDevice, "open", open_or_fail)
    with pytest.raises(SessionError, match="ball not found"):
        session.arm()
    assert session.state is S.ABORTED
    assert "ball not found" in session.abort_reason
    assert names(session, "valve") == ["open", "safe_state", "close"]
    assert names(session, "ball")[-1] == "close"
    assert (session.dir / "rig.json").is_file()  # the folder records the attempt


def test_abort_makes_outputs_safe_before_anything_else(session):
    session.arm()
    session.start()
    session.abort("operator pressed stop")
    assert session.state is S.ABORTED and session.abort_reason == "operator pressed stop"
    log = sorted(events(session, "ball") + events(session, "valve"), key=lambda r: r["t_ns"])
    order = [record["event"] for record in log if record["event"] in ("safe_state", "stop", "close")]
    assert order == ["safe_state", "safe_state", "stop", "close", "close"]


def test_a_reason_that_takes_time_to_find_out_keeps_no_output_open(session):
    asked = []

    def reason():
        asked.append(time.perf_counter_ns())
        return "the page has died"

    session.arm()
    session.start()
    session.abort(reason)
    assert session.state is S.ABORTED and session.abort_reason == "the page has died"
    ends = [record["t_ns"] for name in ("ball", "valve") for record in events(session, name)
            if record["event"] in ("safe_state", "stop", "close")]
    assert len(ends) == 5 and max(ends) <= asked[0] and len(asked) == 1


def test_the_valve_may_open_as_soon_as_samples_can_come(session, monkeypatch):
    """The first of them may already bring a reward, before the session is recorded as running."""
    begun = []
    start = SimulatedDevice.start
    monkeypatch.setattr(SimulatedDevice, "start", lambda self: (
        begun.append((session.state, session.has_begun)), start(self))[1])
    session.arm()
    assert not session.has_begun
    session.start()
    assert begun == [(S.ARMED, True)]
    session.stop()   # its guard would watch on, beside the tests that come after


def test_stopping_closes_the_valve_before_it_waits_for_the_disk(session, monkeypatch):
    """A session goes on into its next state once that is on disk, and a busy one can take seconds."""
    seen = []
    close, state_changed = Water.close, SessionRecord.state_changed
    monkeypatch.setattr(Water, "close", lambda self: (seen.append("valve"), close(self))[1])
    monkeypatch.setattr(SessionRecord, "state_changed", lambda self, state, *args, **kwargs: (
        seen.append(state), state_changed(self, state, *args, **kwargs))[1])
    session.arm()
    session.start()
    del seen[:]
    session.stop("enough")
    assert seen == ["valve", "stopping", "valve", "complete"]   # the second time it is closed


def test_failure_while_stopping_aborts_but_still_closes_everything(session, monkeypatch):
    def broken_stop(self):
        raise RuntimeError("stream did not end")

    session.arm()
    session.start()
    monkeypatch.setattr(SimulatedDevice, "stop", broken_stop)
    session.stop()
    assert session.state is S.ABORTED
    assert "ball.stop: RuntimeError: stream did not end" in session.abort_reason
    assert names(session, "ball")[-1] == "close" and names(session, "valve")[-1] == "close"
    assert [(f.device, f.action) for f in session.failures] == [("ball", "stop")]


@pytest.mark.parametrize("device, state", [("ball", S.ABORTED), ("valve", S.COMPLETE)])
def test_a_session_whose_ball_failed_in_the_middle_is_not_complete(session, device, state):
    """Whoever counts complete sessions must not count one whose samples stop before its end. That is
    said of the ball's stream; the valve's connection carries none."""
    session.arm()
    session.start()
    session.devices[device].ctx.on_batch(device, [StreamFault("its cable was pulled out", 5)])
    session.stop("an operator ended the session")
    assert session.state is state
    assert session.abort_reason == ("the stream of the motion device failed: its cable was pulled out"
                                    if state is S.ABORTED else None)


def test_a_fault_that_the_event_loop_has_not_handed_on_yet_counts_too(sim_rig_path, tmp_path, monkeypatch):
    """The readers hand what they have to the event loop, which may be busy while the session is being
    stopped. Of several faults the first one says why the stream ended, and a device that fails to close
    does not hide it."""
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever)
    thread.start()
    is_free = threading.Event()
    try:
        session = Session(loop=loop)
        session.configure(sim_rig_path, data_root=tmp_path / "data")
        session.set_task(TASK)
        session.arm()
        session.start()
        ball = session.devices["ball"]

        def close(real=ball.close):
            real()
            is_free.set()
            raise RuntimeError("the port hangs")
        monkeypatch.setattr(ball, "close", close)
        loop.call_soon_threadsafe(is_free.wait, 30)
        ball._records([StreamFault("its cable was pulled out", 5), StreamFault("nothing is there", 6)])
        session.stop()
    finally:
        is_free.set()
        loop.call_soon_threadsafe(loop.stop)
        thread.join(30)
        loop.close()
    assert session.state is S.ABORTED and session.abort_reason == (
        "the stream of the motion device failed: its cable was pulled out; stopping failed: ball.close:"
        " RuntimeError: the port hangs")


@pytest.mark.parametrize("end", ["stop", "abort"])
def test_what_slow_devices_take_comes_off_the_listeners_time(session, monkeypatch, end):
    """The runtime's process exits 10 s after it was asked to, finished or not: a valve that is slow
    to answer must not add to the time a motion worker that hangs takes, or session.json would
    still say running, and the next session would take this one for crashed."""
    class Listener:
        def before_recording_closes(self, session, timeout_s):
            self.timeout_s = timeout_s

    def slow_safe_state(self):
        time.sleep(0.2)
        safe_state(self)

    safe_state = SimulatedDevice.safe_state
    monkeypatch.setattr(SimulatedDevice, "safe_state", slow_safe_state)
    listener = Listener()
    session.add_listener(listener)
    session.arm()
    session.start()
    getattr(session, end)("the launcher asked")
    # Both devices are slow: 0.4 s, by a clock that ticks every 16 ms on Windows
    assert END_WAIT_S - 3.0 < listener.timeout_s < END_WAIT_S - 0.35


def test_context_manager_aborts_on_exception(session):
    with pytest.raises(KeyError):
        with session:
            session.arm()
            session.start()
            raise KeyError("task crashed")
    assert session.state is S.ABORTED and "KeyError" in session.abort_reason
    assert names(session, "valve")[-1] == "close"


def test_context_manager_stops_a_running_session(session):
    with session:
        session.arm()
        session.start()
    assert session.state is S.COMPLETE
    assert [(step.target, step.reason) for step in session.history[-2:]] == [
        (S.STOPPING, "the program that ran the session has left it"), (S.COMPLETE, None)]


def test_abort_of_a_final_session_refused(session):
    session.abort("never ran")
    assert session.state is S.ABORTED
    with pytest.raises(InvalidTransition):
        session.abort("again")
