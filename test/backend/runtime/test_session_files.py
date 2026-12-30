"""The files of a session folder on a disk that fails or holds a write: a file that can no longer be
written raises one alarm, at once, and the session goes on without it; a write that hangs holds up
neither the samples nor the heartbeats. The simulated rig runs in real time and a fake motion worker
(a websockets client in the test's process) answers it."""
import asyncio
import threading
import time

import pytest

from fakedisk import Disk
from test_link import WORLD, join, link_log, receive, send, serve
from test_link_recording import (alarm_events, events_of, fake_worker, motion_hello, pose_of,
                                 record_of)
from test_process import alarms
from threemaze.link.validate import WATCHDOG_MS
from threemaze.record import read_table
from threemaze.record.writer import FileWriter
from threemaze.runtime import Session, SessionError, TaskSource

FULL = "OSError: [Errno 28] No space left on device"


@pytest.fixture
def quick_writer(monkeypatch):
    """The writer writes every 20 ms instead of every second."""
    monkeypatch.setitem(FileWriter.__init__.__kwdefaults__, "flush_interval_s", 0.02)


@pytest.fixture
def rig_250hz(sim_rig_data, write_rig):
    sim_rig_data["devices"]["ball"]["periodUs"] = 4000
    return write_rig(sim_rig_data)


async def until(condition, timeout_s=5.0):
    deadline = time.monotonic() + timeout_s
    while not condition() and time.monotonic() < deadline:
        await asyncio.sleep(0.01)


@pytest.mark.parametrize("name", ["link.jsonl", "raw/ball.tsv", "sim/ball.jsonl", "samples.tsv",
                                  "pose.tsv", "events.jsonl"])
def test_a_file_that_cannot_be_written_raises_one_alarm_and_the_session_goes_on(
        run, rig_250hz, tmp_path, monkeypatch, quick_writer, name):
    disk = Disk(monkeypatch, name)

    async def main():
        server, session = await serve(None, tmp_path, rig=rig_250hz)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(fake_worker(ws))
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.1)
        disk.full = True
        session.recorder.event("runtime", "warning", data={"code": "test"})  # events.jsonl
        session.devices["ball"].log.write("test")                            # sim/ball.jsonl
        await until(lambda: session.alarms)
        raised = (session.state.value, [alarm["reason"] for alarm in session.alarms])
        await asyncio.sleep(0.2)
        await asyncio.to_thread(session.stop)
        seen, _ = await asyncio.wait_for(worker, 10)
        await server.close()
        return server, session, raised, seen, ws.close_code

    server, session, (state, reasons), seen, code = run(main(), timeout=30)
    # The event loop, which also carries the samples and the heartbeats, never wrote to the disk
    assert disk.threads and threading.current_thread() not in disk.threads
    # The alarm came while the session ran, and it is the only one
    assert state == "running" and len(reasons) == 1 and name in reasons[0] and FULL in reasons[0]
    record = record_of(session)
    [alarm] = record["alarms"]
    assert (alarm["source"], alarm["reason"], alarm["data"]) == (
        "recorder", reasons[0], {"code": "file_lost", "file": name})
    # The motion worker got every sample until the end of the session, which completed
    assert (record["status"], code, server.stream.undelivered) == ("complete", 4004, 0)
    assert record["recording"]["errors"] == [f"{name}: {FULL}"]
    files = record["recording"]["files"]
    assert files[name]["dropped"] > 0
    assert [other for other in files if files[other]["dropped"]] == [name]
    # ... and every other file is whole
    if name != "samples.tsv":
        assert [r["seq"] for r in read_table(session.dir / "samples.tsv").rows] == seen
    if name != "pose.tsv":
        assert [r["seq"] for r in read_table(session.dir / "pose.tsv").rows] == seen
    if name != "events.jsonl":
        assert [e["data"]["file"] for e in alarm_events(session)] == [name]
        assert events_of(session)[-1]["data"] == {"state": "complete"}
    if name != "link.jsonl":
        assert link_log(session)[-1]["event"] == "stream_end"
    if name == "pose.tsv":  # the link log takes the poses that get no row any more
        whole = [p["seq"] for r in link_log(session) if r["event"] == "pose.batch"
                 and "message" in r for p in r["message"]["data"]["poses"]]
        assert whole and whole == seen[-len(whole):]


def test_a_link_log_that_cannot_be_made_raises_an_alarm_and_the_session_goes_on(
        run, rig_250hz, tmp_path, monkeypatch, quick_writer):
    disk = Disk(monkeypatch, "link.jsonl")
    disk.gone = True

    async def main():
        server, session = await serve(None, tmp_path, rig=rig_250hz)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(fake_worker(ws))
        await asyncio.to_thread(session.arm)
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.2)
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(worker, 10)
        await server.close()
        return server, session

    server, session = run(main(), timeout=30)
    record = record_of(session)
    assert record["status"] == "complete" and server.stream.undelivered == 0
    assert [alarm["data"]["file"] for alarm in record["alarms"]] == ["link.jsonl"]
    [error] = record["recording"]["errors"]
    assert error.startswith("link.jsonl: FileNotFoundError") and "the drive is gone" in error


@pytest.mark.parametrize("name", ["raw/ball.tsv", "samples.tsv"])
def test_a_raw_log_or_table_that_cannot_be_made_refuses_to_arm(rig_250hz, tmp_path, monkeypatch,
                                                              name):
    """Before the session is armed no animal runs: the operator gets the reason instead."""
    disk = Disk(monkeypatch, name)
    disk.gone = True
    session = Session()
    session.configure(rig_250hz, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "linear_track"))
    with pytest.raises(SessionError, match="the drive is gone"):
        session.arm()
    assert record_of(session)["status"] == "aborted"


@pytest.mark.parametrize("buffered", [False, True], ids=["write", "flush"])
def test_a_failure_of_the_last_write_is_in_both_records(rig_250hz, tmp_path, monkeypatch, buffered):
    """The disk fills up in the last second of a session, so that only closing the files finds out:
    the alarm still reaches events.jsonl and session.json, and no line counts as late."""
    monkeypatch.setitem(FileWriter.__init__.__kwdefaults__, "flush_interval_s", 60.0)
    disk = Disk(monkeypatch, "samples.tsv")
    disk.buffered = buffered
    session = Session()
    session.configure(rig_250hz, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "linear_track"))
    session.arm()
    disk.full = True
    session.start()
    time.sleep(0.1)
    session.stop()
    record = record_of(session)
    assert record["status"] == "complete" and record["recording"]["late"] == 0
    assert record["recording"]["errors"] == [f"samples.tsv: {FULL}"]
    [alarm], [event] = record["alarms"], alarm_events(session)
    assert alarm["data"] == {"code": "file_lost", "file": "samples.tsv"}
    assert event["data"]["reason"] == alarm["reason"]


def test_a_write_that_hangs_holds_up_no_heartbeat(run, rig_250hz, tmp_path, monkeypatch,
                                                  quick_writer):
    """A write of the link log that hangs for 0.4 s leaves the heartbeats closer together than the
    100 ms after which the motion worker gives up. Best of three: a busy test machine may hold up
    the event loop by itself."""
    disk = Disk(monkeypatch, "link.jsonl")

    async def main():
        server, session = await serve(None, tmp_path, rig=rig_250hz, check_outgoing=False)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        await asyncio.to_thread(session.start)
        longest = []
        for _ in range(3):
            began = last = time.monotonic()
            disk.hold_s, gap = 0.4, 0.0
            while last - began < 0.5:
                message = await receive(ws, skip=(), validate=False)
                if message["type"] == "heartbeat":
                    now = time.monotonic()
                    gap, last = max(gap, now - last), now
                elif message["type"] == "sample.batch":
                    await send(ws, {"type": "pose.batch", "t": 1, "data": {
                        "world": WORLD, "poses": [pose_of(s) for s in message["data"]["samples"]]}})
            assert disk.hold_s == 0.0     # a write was held
            longest.append(gap)
        worker = asyncio.create_task(fake_worker(ws))    # or the end would wait for the client
        await asyncio.to_thread(session.stop)
        await worker
        await server.close()
        return session, longest

    session, longest = run(main(), timeout=30)
    assert min(longest) < WATCHDOG_MS / 1000, longest
    record = record_of(session)
    assert alarms(record) == [] and record["recording"]["errors"] == []
