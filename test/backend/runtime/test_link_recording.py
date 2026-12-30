"""What the motion worker sends reaches the session's files (threemaze/link/server.py with
threemaze/record, docs/data-format-v1.md): poses to pose.tsv, motion events to events.jsonl (stale
ones marked), frame and long-task reports to frames.tsv and longtasks.jsonl, the ready and clock
reports to events.jsonl and the ready report and the hello to session.json; what arrives before
the session is armed is recorded once it is; and every session alarm is in session.json and
events.jsonl, those the end of the session raises included. The simulated rig runs in real time
and a fake motion worker (a websockets client in the test's process) answers it; every message
the server sends is validated (rule E4) and every session.json against its schema."""
import asyncio
import contextlib
import copy
import json
import math
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import jsonschema
import pytest

from websockets.exceptions import ConnectionClosed

from test_link import WORLD, closed, join, link_log, receive, send, serve
from threemaze.devices.profiles.v1 import V1Profile
from threemaze.devices.serial_lines import RawLineLog
from threemaze.link import server as link_server, telemetry
from threemaze.link.validate import LINK_SCHEMAS
from threemaze.record import (FileWriter, SessionRecorder, estimate_bytes_per_hour, read_log,
                              read_table)
from threemaze.record.recorder import PREFLIGHT_FRAME_HZ
from threemaze.record.session import SESSION_JSON
from threemaze.runtime import SessionError, process, session as session_module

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
    record of the render host (render.report frames), and the last one when the session is stopping
    (R4). Returns (samples, frames) once the session ends."""
    seen, frames, last = [], 0, None

    async def frame():
        nonlocal frames
        await send(ws, {"type": "render.report", "t": 3, "data": {
            "kind": "frames", "time_origin_us": 1_792_765_391_123_456, "world": WORLD,
            "frames": [frame_record(frames, last["seq"], last["t_dev_us"])]}})
        frames += 1

    try:
        while True:
            message = await receive(ws)
            if message["type"] == "session.state" and message["data"]["state"] == "stopping":
                await frame()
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
                last = s
                if len(seen) % frames_every == 0:
                    await frame()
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


def test_link_recording_a_device_profile_may_have_any_name(run, sim_rig_path, tmp_path,
                                                          monkeypatch):
    """A device format that a lab defines for itself has its own name, which the welcome and every
    session.state (all checked against the schemas) and session.json take."""
    monkeypatch.setattr(V1Profile, "name", "lab-treadmill-2")

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, welcome, state = await join(server.url, motion_hello(session.session_id))
        await asyncio.gather(asyncio.to_thread(session.abort, "test over"), closed(ws))
        await server.close()
        return session, [welcome["data"]["device"], state["data"]["device"]]

    session, devices = run(main())
    devices += record_of(session)["devices"].values()
    assert [device["profile"] for device in devices] == ["lab-treadmill-2"] * 4
    # The record takes the names that the link takes
    assert SCHEMA["$defs"]["device"]["properties"]["profile"]["pattern"] == LINK_SCHEMAS[
        "common.schema.json"]["$defs"]["id"]["pattern"]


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


def test_link_recording_what_no_recorder_took_is_named_in_the_link_log(run, sim_rig_path, tmp_path):
    """Arming fails, so no recorder takes what the motion worker sent before: the link log, which
    holds it whole, says so before it ends."""
    def no_recorder():
        raise OSError("no room")

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        await send(ws, example("render.report--ready"))
        await send(ws, example("event--fall"))
        await send(ws, example("pose.batch"))
        await ws.send("flush")
        await receive(ws)
        session._open_recorder = no_recorder
        connection, real_send = server.motion.ws, server.motion.ws.send

        async def slow_send(frame):
            await asyncio.sleep(0.1)      # the end on the link takes longer than closing the files
            await real_send(frame)

        connection.send = slow_send
        with pytest.raises(SessionError, match="no room"):
            await asyncio.to_thread(session.arm)
        await closed(ws)
        await server.close()
        return server, session

    server, session = run(main())
    records = link_log(session)
    [unrecorded] = [r for r in records if r["event"] == "unrecorded"]
    assert unrecorded["messages"] == server.counts["unrecorded"] == 3
    assert [r["message"] for r in records if "message" in r][1:] == [
        example(name) for name in ("render.report--ready", "event--fall", "pose.batch")]
    assert records[-1]["event"] == "stream_end"


def test_link_recording_a_message_the_recorder_refuses_is_a_warning(run, sim_rig_path, tmp_path):
    """JSON may write a whole number as 7.0, and the schemas take it; the tables do not. The first
    of such messages raises an alarm, as the first that does not validate does."""
    refused = example("pose.batch")
    refused["data"]["poses"][0]["seq"] = 7.0

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        for _ in range(2):
            await send(ws, refused)
        await send(ws, example("event--land"))            # recorded all the same
        await ws.send("flush")
        await receive(ws)
        await asyncio.to_thread(session.abort, "test over")
        await ws.close()
        await server.close()
        return server, session

    server, session = run(main())
    assert server.counts["unrecorded"] == 2
    events = events_of(session)
    why = "seq: 7.0 is not an integer from 0 up to 4294967295"
    assert [e["data"] for e in events if e["kind"] == "warning"] == [{
        "code": "link_not_recorded", "input": "poses", "message": f"RecordError: {why}"}] * 2
    [alarm] = record_of(session)["alarms"]
    assert alarm["data"] == {"code": "not_recorded", "input": "poses"} and alarm["reason"].startswith(
        f"the recorder refused a message of the motion client (poses: {why}): what it says is"
        " missing from the session's tables.")
    assert [e["kind"] for e in events if e["src"] == "motion"] == ["land"]
    batches = [r["message"] for r in link_log(session) if r["event"] == "pose.batch"]
    assert batches == [refused] * 2                      # the link log keeps what has no row


# The columns of pose.tsv and frames.tsv that have another name than the message's field
COLUMNS = {"x": "x_cm", "feet_y": "feet_y_cm", "z": "z_cm", "yaw": "yaw_rad", "t_raf_us": "raf_us",
           "t_start_us": "entry_us", "t_end_us": "exit_us"}


def rebuilt(entry, session):
    """The message that a line of the link log stands for: the one it holds or, for a batch of
    poses or frames, the one that its rows give, those with its receive time."""
    if "message" in entry:
        return entry["message"]
    table, records, number = (("pose.tsv", "poses", "seq") if entry["event"] == "pose.batch" else
                              ("frames.tsv", "frames", "frame"))
    rows = [r for r in read_table(session.dir / table).rows if r["t_host_ns"] == entry["t_ns"]]
    assert (entry[records], entry[f"first_{number}"], entry[f"last_{number}"]) == (
        len(rows), rows[0][number], rows[-1][number])
    # Every field of the protocol's pose and frame: one that has no column would be lost
    defs = LINK_SCHEMAS[f"{entry['event']}.schema.json"]["$defs"]
    fields = defs[records[:-1]]["properties"]
    values = [{name: row[COLUMNS.get(name, name)] for name in fields} for row in rows]
    data = {"world": rows[0]["world"], records: [
        {name: value for name, value in record.items() if value is not None} for record in values]}
    if records == "frames":
        data.update(kind="frames", time_origin_us=rows[0]["time_origin_us"])
    # ... and of the batch itself
    assert data.keys() == {name for part in ("data", "frames") if part in defs
                           for name in defs[part]["properties"]}
    return {"type": entry["event"], "t": entry["t"], "data": data}


def test_link_recording_the_link_log_and_the_tables_give_back_every_message(run, sim_rig_path,
                                                                            tmp_path):
    """A batch of poses or frames that has its rows in pose.tsv or frames.tsv is one line of the
    link log, and nothing the motion worker sent is lost by it: the line and the rows give back the
    message, its floats to the last bit. A batch from before the session was armed is whole, and so
    is one that says something the protocol does not know, which a receiver accepts (rule E5)."""
    def poses(t, world, *batch):
        return {"type": "pose.batch", "t": t, "data": {"world": world, "poses": list(batch)}}

    def frames(t, world, *batch):
        return {"type": "render.report", "t": t, "data": {
            "kind": "frames", "time_origin_us": 1_792_765_391_123_456, "world": world,
            "frames": list(batch)}}

    def moved(seq, epoch=0, **fields):
        return {**pose_of({"seq": seq, "t_dev_us": 4000 * seq}, epoch), **fields}

    before_the_first_pose = {"frame": 0, "t_raf_us": 5, "t_start_us": 6, "t_end_us": 7, "epoch": 0,
                             "flags": 1}
    sent = [
        poses(1, WORLD, moved(0, x=0, yaw=0)),          # JavaScript writes 0.0 as 0
        poses(2, WORLD, moved(1, x=1 / 3, z=-0.0348999984562397, contact=True),
              moved(2, feet_y=1.9073486123843963e-09, yaw=-math.pi, airborne=True)),
        frames(3, WORLD, before_the_first_pose, frame_record(1, 1, 4000),
               {**frame_record(2, 1, 6000), "seq_next": 2, "flags": 18}),
        example("event--fall"),
        poses(4, "other", moved(3, epoch=1)),
        frames(5, "other", {**frame_record(3, 3, 12_000), "epoch": 1}),
        example("render.report--long-tasks"),
        poses(6, WORLD, moved(4), moved(5, speed=1.5)),
        frames(7, WORLD, {**frame_record(4, 4, 16_000), "gpu_us": 700})]

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        await send(ws, sent[0])
        await ws.send("flush")
        await receive(ws)
        await asyncio.to_thread(session.arm)
        for message in sent[1:]:
            await send(ws, message)
        await ws.send("flush")
        await receive(ws)
        await asyncio.gather(asyncio.to_thread(session.abort, "test over"), closed(ws))
        await server.close()
        return session

    session = run(main())
    entries = [r for r in link_log(session) if r["event"] in ("pose.batch", "render.report",
                                                              "event")]
    assert [rebuilt(entry, session) for entry in entries] == sent
    assert [entry.get("message") for entry in entries] == [sent[0], None, None, sent[3], None, None,
                                                           *sent[6:]]
    # The line that the page of the data format shows is one of these
    page = (REPO / "docs" / "data-format-v1.md").read_text(encoding="utf-8")
    [shown] = [json.loads(line) for line in page.splitlines() if line.startswith('{"t_ns"')]
    assert shown.keys() == entries[1].keys()


# --- the free-disk estimate ----------------------------------------------------------------------

async def busy_worker(ws, frame_hz):
    """A motion worker that sends what a real one does while the animal runs: the poses of the
    samples received every 20 ms, with coordinates of 16 to 17 digits, and once a second the
    records of its render host's frames, each drawn between two samples."""
    poses, last, frames, began = [], None, 0, time.monotonic()

    async def every_20_ms():
        nonlocal frames
        while True:
            await asyncio.sleep(0.02)
            if poses:
                batch, poses[:] = poses[:], []
                await send(ws, {"type": "pose.batch", "t": 9_000_000, "data": {
                    "world": WORLD, "poses": batch}})
            due = int((time.monotonic() - began) * frame_hz)
            if due - frames >= frame_hz * 0.99 and last is not None:
                records = [{**frame_record(k, last["seq"], last["t_dev_us"]),
                            "seq_next": last["seq"] + 1} for k in range(frames, due)]
                frames = due
                await send(ws, {"type": "render.report", "t": 9_000_000, "data": {
                    "kind": "frames", "time_origin_us": 1_792_765_391_123_456, "world": WORLD,
                    "frames": records}})

    sending = asyncio.create_task(every_20_ms())
    try:
        while True:
            message = await receive(ws, validate=False)
            if message["type"] == "sample.batch":
                for last in message["data"]["samples"]:
                    k = last["seq"]
                    poses.append({**pose_of(last), "x": -100 / 3 + k * 1e-3, "yaw": k / 7e4,
                                  "z": -200 / 3 - k * 1e-3})
    except Exception:  # noqa: BLE001 - the session's end closes the connection (4004)
        sending.cancel()


def growing_bytes(folder):
    """The bytes that grow with the length of a session: every row and logged batch, without the
    headers, the settings and what the session logs once."""
    total = 0
    for name in ("samples.tsv", "pose.tsv", "frames.tsv"):
        total += sum(map(len, (folder / name).read_bytes().splitlines(keepends=True)[1:]))
    raw = (folder / "raw" / "ball.tsv").read_bytes().splitlines(keepends=True)
    link = (folder / "link.jsonl").read_bytes().splitlines(keepends=True)
    return (total + sum(len(line) for line in raw if not line.startswith(b"#"))
            + sum(len(line) for line in link if b'"event":"pose.batch"' in line
                  or b'"event":"render.report"' in line))


def test_link_recording_the_free_disk_estimate_covers_what_a_session_writes(run, sim_rig_data,
                                                                            write_rig, tmp_path):
    """A session is armed only with room for an hour of its data, so the estimate must not be below
    what sessions really write, at 20, 250 and 1,000 samples per second (and not far above, or it
    would refuse sessions that fit)."""
    async def one(period_us):
        sim_rig_data["devices"]["ball"]["periodUs"] = period_us
        server, session = await serve(None, tmp_path / str(period_us), rig=write_rig(sim_rig_data),
                                      check_outgoing=False)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(busy_worker(ws, PREFLIGHT_FRAME_HZ))
        await asyncio.to_thread(session.start)
        while session.recorder.files.counts()["frames.tsv"]["rows"] == 0:
            await asyncio.sleep(0.01)
        await asyncio.to_thread(session.stop)
        await worker
        await server.close()
        hours = session.recording["files"]["samples.tsv"]["rows"] * period_us / 3600e6
        return growing_bytes(session.dir) / hours

    async def main():
        return await asyncio.gather(*(one(period) for period in (50_000, 4_000, 1_000)))

    for period_us, measured in zip((50_000, 4_000, 1_000), run(main(), timeout=30)):
        estimate = estimate_bytes_per_hour(period_us=period_us, n_axes=3)
        print(f"{1e6 / period_us:g} samples/s: {measured / 1e6:.0f} MB per hour measured,"
              f" {estimate / 1e6:.0f} estimated")
        assert measured <= estimate <= 2 * measured, (period_us, measured, estimate)


@pytest.mark.parametrize("rate", [20, 250, 1000])
def test_link_recording_the_free_disk_estimate_is_what_a_long_session_writes(tmp_path, rate):
    """One second of a session of 8 hours, whose numbers are longer than those a test can wait for,
    through the recorder, the raw-line log and the link log: the estimate leaves nothing out."""
    seqs, period_us = range(28_800_000 - rate, 28_800_000), 1_000_000 // rate
    t_us, t_ns, value, world = 10 ** 10, 10 ** 15, -0.24430000000000002, "w" * 16
    files, server = FileWriter(tmp_path), link_server.LinkServer()
    recorder = SessionRecorder(files, n_axes=3)
    raw = RawLineLog(files, "raw/ball.tsv", {})
    server.session, server.state = SimpleNamespace(recorder=recorder), "running"
    server.link_log.open(files)

    def receive_message(kind, data):
        server._handlers[kind](SimpleNamespace(id="motion-10"),
                               {"type": kind, "t": t_us, "data": data}, t_ns)

    poses = []
    for seq in seqs:
        raw.line(t_ns, b"S,%d,%d,%d,0,%b*FF\n" % (seq, t_us % 2 ** 32, period_us,
                                                  b",".join([b"-2147483648"] * 3)))
        recorder.sample({"seq": seq, "t_dev_us": t_us, "t_host_ns": t_ns, "dt_us": period_us,
                         "gap": 0, "flags": 0, "raw": [-123] * 3, "d": [value] * 3})
        poses.append({"seq": seq, "epoch": 10, "t_dev_us": t_us, "x": value, "feet_y": value,
                      "z": value, "yaw": value, "contact": False, "airborne": False})
    in_batch = max(1, rate // 50)        # the poses of 20 ms
    for k in range(0, rate, in_batch):
        receive_message("pose.batch", {"world": world, "poses": poses[k:k + in_batch]})
    receive_message("render.report", {
        "kind": "frames", "time_origin_us": t_ns, "world": world, "frames": [
            {"frame": 10 ** 6 + k, "t_raf_us": t_us, "t_start_us": t_us, "t_end_us": t_us,
             "epoch": 10, "seq": seqs[-2], "seq_next": seqs[-1], "t_dev_us": t_us, "flags": 0}
            for k in range(PREFLIGHT_FRAME_HZ)]})
    assert recorder.close()["errors"] == []
    written = 3600 * growing_bytes(tmp_path)
    estimate = estimate_bytes_per_hour(period_us=period_us, n_axes=3)
    assert written <= estimate <= 1.03 * written, (written, estimate)


# --- session alarms ------------------------------------------------------------------------------

def alarm_events(session):
    return [e for e in events_of(session) if e["kind"] == "alarm"]


def test_link_recording_alarms_go_to_session_json_and_events(run, sim_rig_data, write_rig,
                                                             tmp_path):
    """An alarm raised while configured (written once armed), the backlog alarm of a motion
    worker that takes no samples, and the alarm the end of the session raises for the samples
    never sent: all three in session.json and as alarm events, with their fields."""
    sim_rig_data["devices"]["ball"]["periodUs"] = 4000    # the backlog of 100 is there in 0.4 s
    rig = write_rig(sim_rig_data)

    async def main():
        server, session = await serve(None, tmp_path, rig=rig, backlog=100, drain_timeout_s=0.3)
        session.raise_alarm("test", "raised before the session was armed", step=1)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        reading = asyncio.create_task(closed(ws))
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
        assert await reading == 4004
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

    async def later(batch, *before):
        await asyncio.sleep(delay_s)
        await asyncio.gather(*before)  # timers that are due at the same moment run in any order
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
                sends.append(asyncio.create_task(later(batch, *sends[-1:])))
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


@pytest.mark.parametrize("last", ["come", "are missing"])
def test_link_recording_the_end_waits_for_the_frames_the_render_host_holds(run, sim_rig_path,
                                                                            tmp_path, last):
    """The render host sends its frames once a second, and the rest when it hears that the session
    is stopping: these are recorded too, although they come after the last pose. An alarm says when
    they do not come."""
    def frames(first):
        return {"type": "render.report", "t": 1, "data": {
            "kind": "frames", "time_origin_us": 1, "world": WORLD, "frames": [
                {"frame": first, "t_raf_us": 1, "t_start_us": 1, "t_end_us": 1, "epoch": 0,
                 "flags": 0}]}}

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))

        async def worker():
            await send(ws, frames(0))
            with contextlib.suppress(Exception):  # closed at the session's end
                while True:
                    message = await receive(ws)
                    if message["type"] == "sample.batch":
                        await send(ws, {"type": "pose.batch", "t": 1, "data": {
                            "world": WORLD, "poses": [pose_of(s) for s in message["data"]["samples"]]}})
                    elif message["type"] == "session.state" and last == "come" \
                            and message["data"]["state"] == "stopping":
                        await asyncio.sleep(0.05)
                        await send(ws, frames(1))

        going = asyncio.create_task(worker())
        await asyncio.to_thread(session.start)
        await asyncio.sleep(0.3)
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(going, 10)
        await server.close()
        return session

    session = run(main(), timeout=30)
    frames = [r["frame"] for r in read_table(session.dir / "frames.tsv").rows]
    alarms = [a["reason"] for a in record_of(session)["alarms"]]
    assert (frames, alarms) == (([0, 1], []) if last == "come" else ([0], [
        "the render host sent no frames at the end of the session: frames.tsv may lack the last"
        " second"]))


@pytest.mark.parametrize("sent", [0, 3])
def test_link_recording_the_end_waits_for_the_first_poses_too(run, sim_rig_path, tmp_path, sent):
    """A session that has just begun: the motion worker still starts when it ends, or hangs at the
    first sample. If no pose comes, an alarm says so."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path, pose_wait_s=0.4)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        batches = asyncio.Queue()

        async def take():
            with contextlib.suppress(ConnectionClosed):
                while True:
                    message = await receive(ws)
                    if message["type"] == "sample.batch":
                        await batches.put(message["data"]["samples"])

        taking = asyncio.create_task(take())
        await asyncio.to_thread(session.start)
        while server.stream.last_sent_seq is None or server.stream.last_sent_seq < 2:
            await asyncio.sleep(0.01)
        stopping = asyncio.create_task(asyncio.to_thread(session.stop))
        while server._pose_wanted is None:   # the end waits for the last pose
            await asyncio.sleep(0.01)
        got = [s for _ in range(batches.qsize()) for s in batches.get_nowait()]
        if sent:
            await send(ws, {"type": "pose.batch", "t": 1, "data": {
                "world": WORLD, "poses": [pose_of(s) for s in got]}})
        await stopping
        await taking
        await server.close()
        return session, [s["seq"] for s in got]

    session, got = run(main(), timeout=30)
    assert [r["seq"] for r in read_table(session.dir / "samples.tsv").rows] == got
    assert [r["seq"] for r in read_table(session.dir / "pose.tsv").rows] == (got if sent else [])
    assert [(a["source"], a["data"]) for a in record_of(session)["alarms"]] == (
        [] if sent else [("link", {"code": "last_poses_missing", "up_to_seq": got[-1]})])


def test_link_recording_a_picture_that_stands_still_raises_an_alarm(run, sim_rig_path, tmp_path,
                                                                    monkeypatch):
    """The window's main thread hangs, or the window is hidden: the motion worker and its task go
    on, and the animal runs its trials in front of a standing picture. One alarm says so, and
    another one if it happens again; whoever runs the session hears it too (R5), and ends it."""
    for module in (telemetry, link_server):
        monkeypatch.setattr(module, "FRAMES_SILENT_S", 1.0)

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        server.add_listener(SimpleNamespace(on_link_picture_lost=lambda _, why: heard.append(why)))
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(fake_worker(ws, frames_every=10 ** 9))
        await send(ws, example("render.report--ready"))
        await asyncio.to_thread(session.start)
        while not session.alarms:                 # not one frame since the scene was ready
            await asyncio.sleep(0.01)
        for index in range(40):                   # ten new ones five times in the time allowed
            await send(ws, {"type": "render.report", "t": 3, "data": {
                "kind": "frames", "time_origin_us": 1, "world": WORLD, "frames": [
                    frame_record(3 * index + k, 0, 0) for k in range(3)]}})
            await asyncio.sleep(0.05)
        while_they_came = len(session.alarms)
        while len(session.alarms) == while_they_came:
            await asyncio.sleep(0.01)
        await asyncio.sleep(1.3)                  # for a third one, if it were not once each time
        await asyncio.to_thread(session.stop)
        await worker
        await server.close()
        return session, while_they_came

    heard = []
    session, while_they_came = run(main(), timeout=30)
    assert while_they_came == 1
    said = ("the scene has reported fewer than 10 frames in 1 s: its picture stands still, or its window"
            " is hidden")
    assert [(a["source"], a["reason"]) for a in record_of(session)["alarms"]] == [("link", said)] * 2
    assert heard == [said] * 2


@pytest.mark.parametrize("period_us, seq, duration_ms, limit_s", [
    (4_000, 50, 1_500, 1), (100_000, 5, 3_600_000, 2)], ids=["for-a-moment", "for-good"])
def test_link_recording_a_ball_that_falls_silent_raises_alarms(
        run, sim_rig_data, write_rig, tmp_path, period_us, seq, duration_ms, limit_s):
    """The device sends nothing any more, and its port shows no error. The samples are the task's
    clock, so without them no trial and no session ends by itself: an alarm says so while there is
    time to look, a slow device having more time than a fast one. If they never come back, its stop
    report tells how many were lost at the end."""
    sim_rig_data["devices"]["ball"].update(
        periodUs=period_us, faults=[{"type": "silence", "seq": seq, "durationMs": duration_ms}])

    async def main():
        server, session = await serve(None, tmp_path, rig=write_rig(sim_rig_data))
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url, motion_hello(session.session_id))
        worker = asyncio.create_task(fake_worker(ws, frames_every=10 ** 9))
        await asyncio.to_thread(session.start)
        while not session.alarms:
            await asyncio.sleep(0.01)
        if duration_ms < 2_000:
            while server.telemetry.samples < seq + 50:
                await asyncio.sleep(0.01)
        await asyncio.to_thread(session.stop)
        await worker
        await server.close()
        return session

    session = run(main(), timeout=30)
    record, rows = record_of(session), read_table(session.dir / "samples.tsv").rows
    silent, *at_the_end = record["alarms"]
    assert (silent["source"], silent["data"]) == (
        "link", {"code": "samples_silent", "device": "ball"})
    assert f"the motion device has sent no sample for {limit_s} s:" in silent["reason"]
    silent_s = (silent["t_host_ns"] - rows[seq - 1]["t_host_ns"]) / 1e9
    assert limit_s - 0.2 < silent_s < limit_s + 2      # later only on a computer that is busy
    if duration_ms < 2_000:
        assert at_the_end == [] and rows[seq]["gap"] > 300
        return
    [lost] = at_the_end
    n_samples, n_lost = lost["data"]["n_samples"], lost["data"]["lost_at_end"]
    assert (lost["source"], lost["data"]["device"], len(rows)) == ("device", "ball", seq)
    assert lost["reason"] == (f"the device ball says that it sent {n_samples} samples, but the last"
                              f" {n_lost} of them never arrived")
    assert n_samples - n_lost == seq and n_lost > 15
    assert record["devices"]["ball"]["counters"]["samples_lost"] == n_lost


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


def test_link_recording_the_session_waits_for_the_whole_end_of_the_link():
    """A motion client that takes nothing any more uses up the time limits of the last samples,
    their poses and the final state. The session's files must close later, or they would lack the
    alarms and the link records of that end; and the runtime's self-deadline must be later still."""
    longest = (link_server.DRAIN_TIMEOUT_S + link_server.POSE_WAIT_S + link_server.FRAMES_WAIT_S
               + link_server.SEND_TIMEOUT_S)
    assert longest < session_module.END_WAIT_S < process.SHUTDOWN_DEADLINE_S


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
