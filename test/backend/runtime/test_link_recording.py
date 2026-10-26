"""What the motion worker sends reaches the session's files (threemaze/link/server.py with
threemaze/record, docs/data-format-v1.md): poses to pose.tsv, motion events to events.jsonl (stale
ones marked), frame and long-task reports to frames.tsv and longtasks.jsonl, the ready and clock
reports to events.jsonl and the ready report and the hello to session.json; what arrives before
the session is armed is recorded once it is; and every session alarm is in session.json and
events.jsonl, those the end of the session raises included. The simulated rig runs in real time
and a fake motion worker (a websockets client in the test's process) answers it; every message
the server sends is validated (rule E4) and every session.json against its schema."""
import asyncio
import copy
import json
import threading
import time
from pathlib import Path

import jsonschema

from test_link import WORLD, join, receive, send, serve
from threemaze.record import read_log, read_table
from threemaze.record.session import SESSION_JSON
from threemaze.record.tables import RecordError

REPO = Path(__file__).resolve().parents[3]
EXAMPLES = REPO / "protocol" / "v1" / "examples"
SCHEMA = json.loads((REPO / "schema" / "session-v1.schema.json").read_text(encoding="utf-8"))
VERSIONS = {"electron": "44.7.0", "chromium": "152.0.7444.59", "v8": "15.2.110",
            "three": "0.169.0", "rapier3d-compat": "0.14.0", "ajv": "8.20.0"}


def example(name):
    return json.loads((EXAMPLES / f"{name}.json").read_text(encoding="utf-8"))


def motion_hello(session_id):
    message = example("hello--motion")
    message["data"].update(session=session_id, versions=dict(VERSIONS))
    return message


def record_of(session):
    record = json.loads((session.dir / SESSION_JSON).read_text(encoding="utf-8"))
    errors = list(jsonschema.Draft202012Validator(SCHEMA).iter_errors(record))
    assert not errors, [f"{list(e.absolute_path)}: {e.message}" for e in errors]
    return record


def events_of(session):
    return read_log(session.dir / "events.jsonl").records


def pose_of(sample, epoch=0):
    """The pose a motion core would send for a sample: a step forward along -z per sample."""
    return {"seq": sample["seq"], "epoch": epoch, "t_dev_us": sample["t_dev_us"], "x": 0.0,
            "feet_y": 0.0, "z": -0.5584 * (sample["seq"] + 1), "yaw": 0.0, "contact": False,
            "airborne": False}


def frame_record(index, seq, t_dev_us):
    raf = 1_000_000 + index * 16_667
    return {"frame": index, "t_raf_us": raf, "t_start_us": raf + 200, "t_end_us": raf + 1_400,
            "epoch": 0, "seq": seq, "t_dev_us": t_dev_us, "flags": 0}


async def fake_worker(ws, frames_every=10):
    """A fake motion worker: for every batch, the poses of its samples first, then a seq_gap
    event for each sample after a gap (rules P1, P2, S3); every frames_every samples, one frame
    record of the render host (render.report frames). Returns (samples, frames) once the
    session ends."""
    seen, frames = [], 0
    try:
        while True:
            message = await receive(ws)
            if message["type"] != "sample.batch":
                continue
            batch = message["data"]["samples"]
            await send(ws, {"type": "pose.batch", "t": 1, "data": {
                "world": WORLD, "poses": [pose_of(s) for s in batch]}})
            for s in batch:
                if s["gap"]:
                    await send(ws, {"type": "event", "t": 2, "data": {
                        "kind": "seq_gap", "seq": s["seq"], "epoch": 0, "t_dev_us": s["t_dev_us"],
                        "world": WORLD, "lost": s["gap"]}})
                seen.append(s["seq"])
                if len(seen) % frames_every == 0:
                    await send(ws, {"type": "render.report", "t": 3, "data": {
                        "kind": "frames", "time_origin_us": 1_792_765_391_123_456,
                        "world": WORLD, "frames": [frame_record(frames, s["seq"], s["t_dev_us"])]}})
                    frames += 1
    except Exception:  # noqa: BLE001 - the session's end closes the connection (4004)
        return seen, frames


def test_link_recording_poses_events_reports_and_the_hello_reach_the_session_files(
        run, sim_rig_data, write_rig, tmp_path):
    """The simulated device at 250 Hz with three samples dropped: every sample has its
    samples.tsv row and exactly one pose.tsv row, the last ones included; the gap is a stamped
    motion event; the frames, long tasks, ready and clock reports are in their files; the hello's
    versions and the render host are in session.json."""
    sim_rig_data["devices"]["ball"].update(periodUs=4000,
                                            faults=[{"type": "drop", "seq": 60, "count": 3}])
    rig = write_rig(sim_rig_data)

    async def main():
        server, session = await serve(None, tmp_path, rig=rig)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(fake_worker(ws))
        await send(ws, example("render.report--ready"))
        await asyncio.to_thread(session.start)
        await send(ws, example("render.report--clock"))
        await send(ws, example("render.report--long-tasks"))
        await asyncio.sleep(1.0)
        await asyncio.to_thread(session.stop)
        seen, frames = await asyncio.wait_for(worker, 10)
        await server.close()
        return server, session, seen, frames

    server, session, seen, frames = run(main(), timeout=60)
    samples = read_table(session.dir / "samples.tsv").rows
    poses = read_table(session.dir / "pose.tsv").rows
    assert len(samples) > 200 and [r["seq"] for r in samples] == seen
    assert [r["seq"] for r in poses] == seen                    # one pose per sample, the last too
    assert all(p["world"] == WORLD and p["t_host_ns"] > 0 for p in poses)
    assert server.counts["unrecorded"] == 0
    events = events_of(session)
    [gap] = [e for e in events if e["src"] == "motion"]
    assert (gap["kind"], gap["seq"], gap["data"]) == ("seq_gap", 63, {"lost": 3})
    assert (gap["epoch"], gap["world"]) == (0, WORLD) and "stale" not in gap
    render = [(e["kind"], e["data"].get("phase")) for e in events if e["src"] == "render"]
    assert render == [("ready", None), ("clock", "self_test")]
    states = [e["data"]["state"] for e in events if e["kind"] == "state"]
    assert states == ["armed", "running", "stopping", "complete"]
    frame_rows = read_table(session.dir / "frames.tsv").rows
    assert len(frame_rows) == frames > 20
    assert [r["frame"] for r in frame_rows] == list(range(frames))
    long_tasks = read_log(session.dir / "longtasks.jsonl").records
    assert [t["type"] for t in long_tasks] == ["longtask", "long-animation-frame", "handler"]
    record = record_of(session)
    assert record["status"] == "complete" and record["alarms"] == []
    client = record["client"]
    assert (client["role"], client["protocol_version"], client["versions"]) == (
        "motion", "1.0", VERSIONS)
    assert record["render"]["host"] == "main" and record["render"]["refresh_hz"] == 60
    files = record["recording"]["files"]
    assert files["pose.tsv"]["rows"] == len(seen) and files["frames.tsv"]["rows"] == frames


def test_link_recording_stale_events_are_recorded_as_stale(run, sim_rig_path, tmp_path):
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        teleport = example("event--teleport-applied")
        teleport["data"].update(epoch=1)
        land = example("event--land")
        await send(ws, teleport)
        await ws.send("flush")                            # bad_json: everything before is handled
        await receive(ws)
        server.advance_epoch(4)                           # a teleport the runtime issued
        land["data"].update(epoch=1)
        await send(ws, land)                              # stale now
        await ws.send("flush")
        await receive(ws)
        await asyncio.to_thread(session.abort, "test over")
        await ws.close()
        await server.close()
        return session

    session = run(main())
    motion = [(e["kind"], e["epoch"], e.get("stale", False)) for e in events_of(session)
              if e["src"] == "motion"]
    assert motion == [("teleport_applied", 1, False), ("land", 1, True)]


def test_link_recording_what_comes_before_arming_is_recorded_once_armed(run, sim_rig_path,
                                                                        tmp_path):
    """The motion worker connects while the session is configured: its hello, a ready report and
    an event wait for the recorder and the record, and are written when the session is armed,
    after its armed state, with the times they were received. An alarm raised meanwhile, the
    session's only one, is in session.json and events.jsonl too."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        await send(ws, example("render.report--ready"))
        await send(ws, example("event--fall"))
        await ws.send("flush")
        await receive(ws)
        early = len(server._early)
        session.raise_alarm("test", "raised before the session was armed")
        await asyncio.to_thread(session.arm)
        await asyncio.to_thread(session.abort, "test over")
        await ws.close()
        await server.close()
        return server, session, early

    server, session, early = run(main())
    assert early == 2 and server._early == [] and server.counts["unrecorded"] == 0
    events = events_of(session)
    order = [(e["src"], e["kind"]) for e in events]
    assert order == [("runtime", "alarm"), ("runtime", "state"), ("render", "ready"),
                     ("motion", "fall"), ("runtime", "state")]
    armed_at = events[1]["t_host_ns"]
    assert events[2]["t_host_ns"] < armed_at and events[3]["t_host_ns"] < armed_at
    record = record_of(session)
    assert record["client"]["versions"] == VERSIONS and record["render"]["host"] == "main"
    [alarm] = record["alarms"]
    assert (alarm["source"], alarm["reason"]) == ("test", "raised before the session was armed")
    assert alarm["t_host_ns"] == events[0]["t_host_ns"] < armed_at


def test_link_recording_what_comes_while_arming_follows_the_armed_state(run, sim_rig_path,
                                                                        tmp_path):
    """The session's recorder exists a moment before its armed state is recorded: a report that
    arrives in between waits, and events.jsonl still has the armed state first."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        opened, go_on = threading.Event(), threading.Event()
        open_recorder = session._open_recorder

        def open_recorder_and_hold():
            open_recorder()
            opened.set()
            go_on.wait(10)

        session._open_recorder = open_recorder_and_hold
        arming = asyncio.create_task(asyncio.to_thread(session.arm))
        assert await asyncio.to_thread(opened.wait, 10)
        await send(ws, example("render.report--ready"))
        await ws.send("flush")
        await receive(ws)                    # handled: a recorder, but no armed state yet
        go_on.set()
        await arming
        await asyncio.to_thread(session.abort, "test over")
        await ws.close()
        await server.close()
        return session

    session = run(main())
    order = [(e["src"], e["kind"], e.get("data", {}).get("state")) for e in events_of(session)]
    assert order == [("runtime", "state", "armed"), ("render", "ready", None),
                     ("runtime", "state", "aborted")]


def test_link_recording_a_message_the_recorder_refuses_is_a_warning(run, sim_rig_path, tmp_path,
                                                                   monkeypatch):
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)

        def refuse(data, t_host_ns=None):
            raise RecordError("pose: not recordable here")

        monkeypatch.setattr(session.recorder, "poses", refuse)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        await send(ws, example("pose.batch"))
        await send(ws, example("event--land"))            # recorded all the same
        await ws.send("flush")
        await receive(ws)
        await asyncio.to_thread(session.abort, "test over")
        await ws.close()
        await server.close()
        return server, session

    server, session = run(main())
    assert server.counts["unrecorded"] == 1
    events = events_of(session)
    [warning] = [e for e in events if e["kind"] == "warning"]
    assert warning["data"] == {"code": "link_not_recorded", "input": "poses",
                               "message": "RecordError: pose: not recordable here"}
    assert [e["kind"] for e in events if e["src"] == "motion"] == ["land"]


# --- session alarms ------------------------------------------------------------------------------

def alarm_events(session):
    return [e for e in events_of(session) if e["kind"] == "alarm"]


def test_link_recording_alarms_go_to_session_json_and_events(run, sim_rig_path, tmp_path):
    """An alarm raised while configured (written once armed), the backlog alarm of a motion
    worker that does not read, and the alarm the end of the session raises for the samples
    never sent: all three in session.json and as alarm events, with their fields."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path, backlog=100, drain_timeout_s=0.3)
        session.raise_alarm("test", "raised before the session was armed", step=1)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id), max_queue=1,
                              max_size=None)              # reads nothing more
        connection = server.motion.ws
        never, real_send = asyncio.Event(), connection.send

        async def stuck(frame):
            if frame.startswith('{"type":"sample.batch"'):
                await never.wait()
            await real_send(frame)

        connection.send = stuck
        await asyncio.to_thread(session.start)
        while not server.stream.alarmed:
            await asyncio.sleep(0.05)
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(server.finished.wait(), 10)
        await server.close()
        return session

    session = run(main(), timeout=60)
    record = record_of(session)
    reasons = [(a["source"], a["reason"].split(" (")[0]) for a in record["alarms"]]
    assert reasons[0] == ("test", "raised before the session was armed")
    assert record["alarms"][0]["data"] == {"step": 1}
    backlog = [a for a in record["alarms"] if "more than the bound" in a["reason"]]
    assert len(backlog) == 1 and backlog[0]["source"] == "link"
    assert backlog[0]["data"]["limit"] == 100 and backlog[0]["data"]["backlog"] > 100
    assert any("never sent" in a["reason"] or "not delivered" in a["reason"]
               for a in record["alarms"])   # the end: what the worker did not take
    events = alarm_events(session)
    assert [(e["data"]["source"], e["data"]["reason"]) for e in events] == [
        (a["source"], a["reason"]) for a in record["alarms"]]
    assert [e["t_host_ns"] for e in events] == [a["t_host_ns"] for a in record["alarms"]]
    assert events[0]["data"]["step"] == 1 and all(e["src"] == "runtime" for e in events)
    assert len(record["alarms"]) == len(session.alarms)


def test_link_recording_the_end_alarm_without_a_motion_worker_is_recorded(run, sim_rig_path,
                                                                          tmp_path):
    """No motion worker: the samples the session read are never sent, and the alarm the end of
    the session raises for them reaches the files, which close only after it."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.3)
        await asyncio.to_thread(session.stop)
        await server.close()
        return session

    session = run(main())
    record = record_of(session)
    [alarm] = record["alarms"]
    assert alarm["source"] == "link" and "the session ended without a motion client" in alarm[
        "reason"]
    samples = read_table(session.dir / "samples.tsv").rows
    assert alarm["data"]["first_seq"] == samples[0]["seq"]
    assert alarm["data"]["last_seq"] == samples[-1]["seq"]
    [event] = alarm_events(session)
    assert event["data"]["reason"] == alarm["reason"] and record["recording"]["late"] == 0


def test_link_recording_an_alarm_raised_while_the_record_opens_is_not_lost(sim_rig_path, tmp_path,
                                                                            monkeypatch):
    """session.json's alarms are replaced whole at each alarm, and the record's thread writes the
    latest list: an alarm raised on another thread while arming hands the record the alarms of
    before must not be overtaken by that older list."""
    from threemaze.record.session import SessionRecord
    from threemaze.runtime import Session, TaskSource

    set_alarms, handing = SessionRecord.set_alarms, threading.Event()

    def slow_set_alarms(record, alarms):
        if len(alarms) == 1:  # arming hands the record the alarm of before; slowly
            handing.set()
            threading.Event().wait(0.3)
        set_alarms(record, alarms)

    monkeypatch.setattr(SessionRecord, "set_alarms", slow_set_alarms)
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path, session_id="ses-alarms")
    session.set_task(TaskSource("declarative", "linear_track"))
    session.raise_alarm("test", "first")
    arming = threading.Thread(target=session.arm)
    arming.start()
    assert handing.wait(10)
    session.raise_alarm("test", "second")
    arming.join(10)
    session.abort("test over")
    record = record_of(session)
    assert [a["reason"] for a in record["alarms"]] == ["first", "second"]
    assert [e["data"]["reason"] for e in alarm_events(session)] == ["first", "second"]


def test_link_recording_session_json_rejects_a_malformed_alarm():
    validator = jsonschema.Draft202012Validator(SCHEMA["properties"]["alarms"] | {
        "$defs": SCHEMA["$defs"]})
    good = [{"t_host_ns": 1, "source": "link", "reason": "r", "data": {}}]
    assert validator.is_valid(good)
    for bad in ({"t_host_ns": -1}, {"source": "Link"}, {"data": None}, {"extra": 1}):
        entry = copy.deepcopy(good[0]) | bad
        assert not validator.is_valid([entry]), bad
    assert not validator.is_valid([{"t_host_ns": 1, "source": "link", "reason": "r"}])


# --- the end of the session: the poses of the last samples (rule P1) ----------------------------

async def late_worker(ws, delay_s, stop_after=None):
    """A motion worker whose poses come delay_s after their samples; with stop_after, it sends no
    pose after that many samples (but goes on reading)."""
    seen, sends = [], []

    async def later(batch):
        await asyncio.sleep(delay_s)
        await send(ws, {"type": "pose.batch", "t": 1, "data": {
            "world": WORLD, "poses": [pose_of(s) for s in batch]}})

    try:
        while True:
            message = await receive(ws)
            if message["type"] != "sample.batch":
                continue
            batch = message["data"]["samples"]
            if stop_after is not None:
                batch = batch[:max(0, stop_after - len(seen))]
            seen.extend(s["seq"] for s in message["data"]["samples"])
            if batch:
                sends.append(asyncio.create_task(later(batch)))
    except Exception:  # noqa: BLE001 - closed at the session's end
        await asyncio.gather(*sends, return_exceptions=True)
        return seen


def test_link_recording_the_end_waits_for_the_poses_of_the_last_samples(run, sim_rig_path,
                                                                         tmp_path):
    """Poses that come 0.2 s after their samples: the final state waits for the pose of the last
    sample sent, so pose.tsv has a row for every row of samples.tsv."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(late_worker(ws, 0.2))
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.6)
        await asyncio.to_thread(session.stop)
        seen = await asyncio.wait_for(worker, 10)
        await server.close()
        return session, seen

    session, seen = run(main(), timeout=30)
    samples = [r["seq"] for r in read_table(session.dir / "samples.tsv").rows]
    poses = [r["seq"] for r in read_table(session.dir / "pose.tsv").rows]
    assert samples == seen and poses == samples and len(samples) >= 10


def test_link_recording_the_end_waits_for_missing_poses_only_so_long(run, sim_rig_path, tmp_path):
    async def main():
        server, session = await serve(sim_rig_path, tmp_path, pose_wait_s=0.3)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(late_worker(ws, 0.0, stop_after=5))
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.6)
        loop = asyncio.get_running_loop()
        t0 = loop.time()
        await asyncio.to_thread(session.stop)
        took = loop.time() - t0
        seen = await asyncio.wait_for(worker, 10)
        await server.close()
        return session, seen, took

    session, seen, took = run(main(), timeout=30)
    poses = [r["seq"] for r in read_table(session.dir / "pose.tsv").rows]
    assert poses == seen[:5] and len(seen) > 5
    assert 0.25 <= took < 2.0  # the wait, give or take a tick of the Windows timer (15.6 ms)
    [missing] = [r for r in read_log(session.dir / "link.jsonl").records
                 if r["event"] == "poses_missing"]
    assert (missing["up_to_seq"], missing["last_pose_seq"]) == (seen[-1], seen[4])
    assert missing["client_gone"] is False and missing["waited_s"] >= 0.25


def test_link_recording_the_wait_for_poses_ends_when_the_worker_goes(run, sim_rig_path,
                                                                     tmp_path):
    """The motion worker closes its connection while the end waits for the pose of the last
    sample: the wait ends with the connection, not after pose_wait_s."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path, pose_wait_s=5.0)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(late_worker(ws, 0.0, stop_after=5))
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.6)
        stopping = asyncio.create_task(asyncio.to_thread(session.stop))
        while server._pose_wanted is None:   # the end waits for the last pose
            await asyncio.sleep(0.01)
        loop = asyncio.get_running_loop()
        t0 = loop.time()
        await ws.close()                     # the worker goes
        await asyncio.wait_for(server.finished.wait(), 10)
        took = loop.time() - t0
        await asyncio.wait_for(stopping, 10)
        seen = await asyncio.wait_for(worker, 10)
        await server.close()
        return session, seen, took

    session, seen, took = run(main(), timeout=30)
    assert took < 2.0 and len(seen) > 5, took
    [missing] = [r for r in read_log(session.dir / "link.jsonl").records
                 if r["event"] == "poses_missing"]
    assert missing["client_gone"] is True and missing["waited_s"] < 2.0
    assert record_of(session)["status"] == "complete"


def test_link_recording_no_wait_for_the_link_once_its_event_loop_has_stopped(run, sim_rig_path,
                                                                            tmp_path):
    """A session that ends after its event loop has stopped: nothing can end it on the link any
    more, so the session does not wait for that (END_WAIT_S) before it closes its files."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        await server.close()
        return session

    session = run(main())
    started = time.monotonic()
    session.abort("the event loop has stopped")
    assert time.monotonic() - started < 2.0
    record = record_of(session)
    assert record["status"] == "aborted" and record["recording"]["errors"] == []
