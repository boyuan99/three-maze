"""What monitors are told of a session (protocol/v1/SPEC.md, rules T1 to T3): its events, each once and
in order, also to one that comes in the middle or does not read for a while; where the agent has
been; the states of the session and who has ended it.

Whole sessions run in the real runtime (threemaze/runtime/process.py) on the simulated rig, with the
stand-in for the motion worker of test_task_session.py. Every message is validated (E4).
"""
import asyncio
import json
import math
import threading
from types import SimpleNamespace

import pytest

from test_link import WORLD, example, hello, join, make_session, pose, receive, send, serve
from test_link_recording import events_of, record_of
from test_operator import TOKEN, monitor, now_us, running
from test_process import CLOCK, FAILED, READY, SIM_RIG, InProcess
from test_task_session import StandIn, ends_it, two_worlds, watch
from test_telemetry import OwnClock
from threemaze.core.records import DeviceMessage, DeviceSample
from threemaze.core.states import SessionState
from threemaze.link import LinkServer, feed
from threemaze.link.feed import KINDS, Feed
from threemaze.link.server import _Client
from threemaze.link.telemetry import Telemetry
from threemaze.record import read_log, read_table
from threemaze.record.formats import COMMANDS, RUNTIME_EVENTS
from threemaze.runtime import Session, process as process_module

US = 1000   # ns


async def play(runtime, script, *, before=None):
    """Runs the script in the place of the motion worker, then goes on applying samples until the
    session is over. Returns the stand-in, what a monitor that was there from the beginning has
    heard, and what one hears that comes after the end."""
    seen, running_ = [], asyncio.create_task(runtime.run())
    await runtime.until("configured")
    while runtime.server is None or runtime.server.session is None:
        await asyncio.sleep(0.001)
    watching = asyncio.create_task(watch(runtime.server, seen))
    await runtime.until("armed")
    if before is not None:
        await before(runtime)
    w = StandIn(await runtime.client(READY, CLOCK))
    await script(w)
    await w.until_the_end()
    while not runtime.session.record.closed:
        await asyncio.sleep(0.01)
    late, _, last = await join(runtime.server.url, hello(role="monitor", rid="late"))
    await asyncio.sleep(0.05)
    runtime.request_shutdown(process_module.SHUTDOWN)
    await running_
    await asyncio.gather(watching, return_exceptions=True)
    return w, seen, last["data"]


def told(messages):
    return [event for message in messages for event in message.get("events", ())]


def went(messages):
    return [position for message in messages for position in message.get("positions", ())]


@pytest.fixture(scope="module")
def session(tmp_path_factory):
    """One session for the tests that look at a whole one: four trials in two worlds."""
    tmp_path, box = tmp_path_factory.mktemp("monitors"), {}
    rig = json.loads(SIM_RIG.read_text(encoding="utf-8"))
    rig["devices"]["ball"]["periodUs"] = 4000
    (tmp_path / "rig.json").write_text(json.dumps(rig), encoding="utf-8")

    watching = []

    async def middle(w):
        """One monitor more, from the middle of the session on."""
        whole = w.samples

        async def samples(n=1):
            await whole(n)
            if w.epoch == 1 and not watching:
                await box["runtime"].says_running()
                watching.append(asyncio.create_task(watch(box["runtime"].server, box["later"])))
        w.samples = samples
        await two_worlds(w)

    async def main():
        box.update(runtime=InProcess(tmp_path, tmp_path / "rig.json"), later=[])
        box["w"], box["seen"], box["last"] = await play(box["runtime"], middle)
        await asyncio.gather(*watching, return_exceptions=True)

    asyncio.run(asyncio.wait_for(main(), 60))
    return SimpleNamespace(**box, session=box["runtime"].session)


# --- the events (T2) ------------------------------------------------------------------------------

def test_monitors_t2_are_told_what_is_recorded_each_event_once_and_in_order(session):
    events = told(session.seen)
    assert [e["n"] for e in events] == list(range(1, len(events) + 1))
    recorded = [e for e in events_of(session.session)
                if e["src"] in ("motion", "task") and e["kind"] in KINDS]
    said = [e for e in events if "event" in e and e["event"]["kind"] not in RUNTIME_EVENTS]
    assert [e["event"] for e in said] == [e for e in session.w.said if e["kind"] in KINDS]
    assert [e["t_us"] for e in said] == [e["t_host_ns"] // US for e in recorded]
    assert {e["kind"] for e in recorded} == KINDS - {"display", "freeze", "fall", "task_fault", "walker",
                                                     *RUNTIME_EVENTS}
    # what became of each reward, whatever that was, and every alarm
    asked = {i + 1: e["event"] for i, e in enumerate(
        e for e in events if e.get("event", {}).get("kind") == "reward")}
    outputs = [e["event"] for e in events if e.get("event", {}).get("kind") == "output"]
    rows = read_log(session.session.dir / COMMANDS).records
    widths = {r["cmd_id"]: r.get("width_us") for r in rows if r["kind"] == "request"}
    assert [(o["cmd_id"], o["outcome"], o["width_us"], o.get("reason")) for o in outputs] == [
        (r["cmd_id"], r["outcome"], r.get("width_us"), r.get("data", {}).get("reason"))
        for r in rows if r["kind"] == "outcome"] and len(outputs) == 3
    for o in outputs:
        reward = asked[o["cmd_id"]]
        assert (o["source"], o["commanded_us"], *(o[name] for name in ("trial", "seq", "world"))) == (
            "task", widths[o["cmd_id"]], *(reward[name] for name in ("trial", "seq", "world")))
    alarms = [e["alarm"] for e in events if "alarm" in e]
    assert [(a["source"], a["code"], a["reason"]) for a in alarms] == [
        (a["source"], a["data"]["code"], a["reason"]) for a in record_of(session.session)["alarms"]]
    assert alarms


def test_monitors_t2_requests_and_alarms_stand_where_they_were_recorded(run, sim_rig_path,
                                                                        tmp_path):
    """Between the events of the same turn of the event loop, in the trial that was open then."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await w.poses(0)
            await w.through()
            client = server.clients[operator.name]

            def says(kind, **fields):
                stamp = {"seq": 0, "epoch": 0, "t_dev_us": 50_000, "world": WORLD}
                server._on_event(server.motion, {"type": "event", "t": 1, "data": {
                    "kind": kind, **stamp, **fields}}, session.clock.now_ns())

            def asks(rid, action):
                server._on_command(client, {"type": "command", "t": now_us(), "id": rid,
                                            "data": {"action": action}}, session.clock.now_ns())

            for trial in (1, 2, 3):
                says("trial_start", trial=trial, block=None, params={}, factors={}, variables={})
                asks(f"n{trial}", {"note": {"text": str(trial)}})
                if trial == 2:
                    server._alarm("something is wrong", {"code": "unknown_world"})
                    says("reward", trial=2, duration_ms=70)
                says("trial_end", trial=trial, block=None, outcome=None, values={})
            return session, [json.loads(e) for e in server.feed.after(0)]

    session, events = run(main())
    names = {"request": "command", "alarm": "alarm"}
    said = [(names.get(what) or e["event"]["kind"], e.get("trial")) for e in events
            for what in ("event", "request", "alarm") if what in e]
    recorded = [e["kind"] for e in events_of(session) if e["kind"] in KINDS | {*names.values()}]
    kinds = [kind for kind, _ in said if kind != "output"]
    # On a slow computer more samples have come by then. That they have no pose is an alarm at the end
    assert recorded[:len(kinds)] == kinds and set(recorded[len(kinds):]) <= {"alarm"}
    assert [trial for _, trial in said] == [1] * 3 + [2] * (len(said) - 6) + [3] * 3
    assert [kind for kind, trial in said if trial == 2][:3] == ["trial_start", "command", "alarm"]


def test_monitors_t2_hear_in_the_order_of_the_record_what_a_listener_records():
    """As the link server does, which answers an operator when it hears of the water that they have
    asked for: here of two pulses, of which the valve's own thread has told while the event loop had
    other things to do."""
    heard, session = [], Session()

    class Server:
        def on_output(self, session, output):
            session.operator_request({"id": f"answer {output['cmd_id']}"}, 1)

    class News:
        def on_output(self, session, output):
            heard.append(f"pulse {output['cmd_id']}")

        def on_session_event(self, session, src, kind, t_host_ns, data, seq):
            heard.append(data["id"])

    for listener in (Server(), News()):
        session.add_listener(listener)
    session._untold.extend(("on_output", ({"cmd_id": n},)) for n in (1, 2))
    session.operator_request({"id": "freeze"}, 2)
    recorded = [data["id"] for _, _, _, data, _ in session._early_events]
    assert recorded == ["freeze", "answer 1", "answer 2"]
    assert heard == ["pulse 1", "pulse 2", *recorded]


def test_monitors_t2_an_event_says_in_which_trial_it_was_and_a_trial_how_long_it_took(session):
    def of(event):
        [(what, data)] = [(k, v) for k, v in event.items() if isinstance(v, dict)]
        return data.get("kind", what), event.get("trial")

    events = told(session.seen)
    assert [of(e) for e in events if of(e)[0] in ("task_state", "trial_start", "trial_end",
                                                  "world_switch", "reward", "task_end")] == [
        ("task_state", None), ("trial_start", 1), ("reward", 1), ("trial_end", 1),
        ("task_state", 1), ("world_switch", 1), ("trial_start", 2), ("world_switch", 2),
        ("reward", 2), ("trial_end", 2), ("reward", 2), ("trial_start", 3), ("world_switch", 3),
        ("trial_end", 3), ("trial_start", 4), ("world_switch", 4), ("task_end", 4)]
    trials = {t["trial"]: t for t in read_table(session.session.dir / "trials.tsv").rows}
    lasted = {e["trial"]: e["lasted_us"] for e in events if "lasted_us" in e}
    assert lasted == {n: t["end_t_dev_us"] - t["start_t_dev_us"] for n, t in trials.items()
                      if t["ended"]} and len(lasted) == 3


def test_monitors_t2_one_that_comes_later_is_told_what_was_before(session):
    whole = told(session.seen)
    assert session.later[0]["state"] == "running" and told(session.later[:1]) == [
        e for e in whole if e["n"] <= told(session.later[:1])[-1]["n"]]
    assert told(session.later) == whole and told([session.last]) == whole


def test_monitors_t1_the_states_are_there_with_their_times_and_who_has_ended_it(session):
    states = record_of(session.session)["states"]
    for last in (session.seen[-1], session.later[-1], session.last):
        assert last["states"] == [
            {"state": s["state"], "t_us": s["perf_ns"] // US,
             **({"reason": s["reason"]} if s["reason"] else {})} for s in states]
        assert (last["state"], last["ended_by"], last["scene"]) == ("complete", "task", "gone")
        assert last["simulated"] == ["motion", "reward"]
        # The numbers of the end, also for one that comes when nothing is counted any more
        numbers = last["telemetry"]
        assert (numbers["trials"], numbers["rewards_commanded"]) == (3, 3)
        assert numbers["samples"] == len(read_table(session.session.dir / "samples.tsv").rows)
    assert states[-2]["reason"] == "the task has ended (maxDuration)"
    scenes = [s["scene"] for s in session.seen]
    assert sorted(set(scenes), key=scenes.index) == ["absent", "loading", "ready", "gone"] or \
        sorted(set(scenes), key=scenes.index) == ["absent", "ready", "gone"]   # between two messages


def test_monitors_t2_the_motion_client_cannot_say_what_became_of_a_reward(run, sim_rig_path,
                                                                         tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await send(w.ws, example("event--output.json"))
            await w.through()
            return session, w.of("error")[0]["data"], server.feed.last

    session, error, count = run(main())
    assert (error["code"], count) == ("not_permitted", 0)
    assert error["message"] == "a motion client does not send what the runtime alone can say"
    assert "output" not in {e["kind"] for e in events_of(session)}


# --- where the agent has been (T3) ----------------------------------------------------------------

def test_monitors_t3_positions_are_poses_with_their_world_and_trial(session):
    poses = {(p["t_dev_us"], p["world"]): p
             for p in read_table(session.session.dir / "pose.tsv").rows}
    by_z = {(p["world"], p["epoch"], p["z_cm"]): p for p in poses.values()}
    positions, epoch, matched = went(session.seen), 0, []
    for p in positions:
        while (p["world"], epoch, p["z"]) not in by_z:
            epoch += 1                                   # never back: they come in order
            assert epoch < 6
        matched.append(by_z[p["world"], epoch, p["z"]])
    starts = {t["trial"]: (t["start_seq"], t["end_seq"] or math.inf)
              for t in read_table(session.session.dir / "trials.tsv").rows}
    for p, row in zip(positions, matched):
        open_ = [n for n, (first, last) in starts.items() if first < row["seq"] <= last]
        assert ([p["trial"]] if "trial" in p else []) == open_, row["seq"]
        assert (p["x"], p["feet_y"], p["yaw"]) == (row["x_cm"], row["feet_y_cm"], row["yaw_rad"])
    # At most 20 a second, and besides the last one of each trial and each place
    kept = {row["seq"] for row in matched}
    ends = {row["seq"] for row in poses.values()
            if row["seq"] in {last for _, last in starts.values()}
            or (row["epoch"] + 1, row["seq"] + 1) in {(q["epoch"], q["seq"])
                                                      for q in poses.values()}}
    assert ends <= kept
    lasted_s = (matched[-1]["t_dev_us"] - matched[0]["t_dev_us"]) / 1e6
    assert len(kept - ends) <= 20 * lasted_s + 2 and len(kept) >= 10 * lasted_s


def poses_at(times_us, *, step=1.0, epoch=0, world="a"):
    return [{"seq": i, "epoch": epoch, "t_dev_us": t, "x": 0.0, "feet_y": 0.5, "z": -step * i,
             "yaw": 0.25} for i, t in enumerate(times_us)]


@pytest.mark.parametrize("period_us, batch, wanted", [
    (1_000, 20, 20), (4_000, 5, 20), (20_000, 1, 20), (50_000, 1, 20), (49_800, 1, 20),
    (100_000, 1, 10)])
def test_monitors_t3_at_most_20_positions_a_second_whatever_the_rate_of_the_samples(
        period_us, batch, wanted):
    t, seconds = Telemetry(), 30
    poses = poses_at(range(7, seconds * 1_000_000, period_us))
    for i in range(0, len(poses), batch):
        t.on_poses("a", poses[i:i + batch], 1000 * (poses[i:i + batch][-1]["t_dev_us"] + 5_000_000))
    positions = t.take_positions()
    assert wanted * seconds - 2 <= len(positions) <= wanted * seconds + 1
    gaps = [b["t_us"] - a["t_us"] for a, b in zip(positions, positions[1:])]
    assert min(gaps[1:]) >= 49_000 - period_us % 50_000 and t.take_positions() == []
    assert t.snapshot(0)["distance_cm"] == pytest.approx(poses[0]["z"] - poses[-1]["z"])


def test_monitors_t3_the_times_are_as_even_as_the_samples_however_the_poses_come():
    """The device's clock goes 80 parts in a million slower than the runtime's, and a batch takes
    from 1 to 21 ms. Positions 50 ms apart stay so, and none is late by more than the least delay."""
    t, seen = Telemetry(), []
    for i in range(20 * 600):                            # ten minutes
        t_dev, delay_us = 50_000 * i, 1000 + (i * 7919) % 20_000
        true_us = 9_000_000 + round(t_dev * 1.00008)
        t.on_poses("a", poses_at([t_dev]), 1000 * (true_us + delay_us))
        [position] = t.take_positions()
        seen.append((position["t_us"], true_us))
    late = [t_us - true for t_us, true in seen[100:]]
    assert 0 <= min(late) and max(late) < 3000
    apart = [b[0] - a[0] for a, b in zip(seen[100:], seen[101:])]
    assert all(abs(gap - 50_000) < 2000 for gap in apart)


def test_monitors_t3_the_first_positions_have_their_times_however_late_the_first_poses_come():
    """The stimulus takes 170 ms for its first batch, and 2 ms for each after it."""
    t, seen = Telemetry(), []
    for i in range(20):
        t_dev, true_us = 50_000 * i, 9_000_000 + 50_000 * i
        t.on_samples([DeviceSample(i, t_dev, 50_000, (0,), (0.0, 0.0, 0.0), 0, 0,
                                   1000 * (true_us + 300))])
        if i >= 3:
            batch = poses_at(range(0, 200_000, 50_000)) if i == 3 else poses_at([t_dev])
            t.on_poses("a", batch, 1000 * (true_us + (20_000 if i == 3 else 2000)))
            seen += [p["t_us"] for p in t.take_positions()]
    assert seen == [9_000_300 + 50_000 * i for i in range(20)]


def test_monitors_t3_a_way_ends_where_it_ended_and_a_teleport_is_no_way():
    t = Telemetry()

    def says(kind, seq, epoch=0, **fields):
        t.on_event({"kind": kind, "seq": seq, "epoch": epoch, "t_dev_us": 1000 * seq, "world": "a",
                    **fields}, 0)

    says("trial_start", 0, trial=1, block=None, variables={})
    t.on_poses("a", poses_at(range(0, 31_000, 1000)), 10**9)          # positions at 0, 25 ms
    says("trial_end", 30, trial=1, block=None)
    says("teleport_applied", 30, 1, spawn="start")
    after = poses_at(range(31_000, 100_000, 1000), epoch=1)
    t.on_poses("a", after, 10**9 + 10**8)
    positions = [(p.get("trial"), p["z"]) for p in t.take_positions()]
    assert positions == [(1, 0.0), (1, -25.0), (1, -30.0), (None, -44.0)]
    # All that it ran before and after, also between two positions, and none of the way back
    assert t.snapshot(0)["distance_cm"] == 30 + 68


# --- one that does not read, and many ---------------------------------------------------------------

def slow_and_quick(sim_rig_path, tmp_path, script):
    """A server whose clock does not wait, with a monitor that reads and one that takes nothing until
    the script lets it; what each was sent."""
    async def main():
        loop = asyncio.get_running_loop()
        server = LinkServer(check_outgoing=True)
        server.attach(make_session(sim_rig_path, tmp_path, loop), world="hallway")
        got, reads = {"quick": [], "slow": []}, asyncio.Event()

        def client(name):
            async def take(frame):
                got[name].append(json.loads(frame)["data"])
                if name == "slow":
                    await reads.wait()

            server.clients[name] = _Client(SimpleNamespace(send=take), name, "monitor", {})

        client("quick")
        client("slow")
        pacing = asyncio.create_task(server._send_telemetry())
        await script(server, reads)
        pacing.cancel()
        return server, got

    with asyncio.Runner(loop_factory=OwnClock) as runner:
        return runner.run(main())


def say(server, count, kind="fall"):
    for i in range(count):
        server.feed.event({"kind": kind, "seq": i, "epoch": 0, "t_dev_us": i, "world": "hallway",
                           **({"freeze": True} if kind == "freeze" else {})}, 1000 * i, None)


def test_monitors_t2_one_that_does_not_read_piles_up_nothing_and_misses_nothing(sim_rig_path,
                                                                                tmp_path):
    async def script(server, reads):
        for _ in range(50):
            say(server, 20)
            await asyncio.sleep(0.1)
        slow = server.clients["slow"]
        waiting.append((slow.telemetry_skipped, len(slow.tasks)))
        reads.set()
        await asyncio.sleep(0.25)

    waiting = []
    _, got = slow_and_quick(sim_rig_path, tmp_path, script)
    assert waiting == [(48, 0)] or waiting == [(49, 0)]     # one message, which waits for it
    for messages in got.values():
        assert [e["n"] for e in told(messages)] == list(range(1, 1001))
    assert len(got["slow"]) < 6 < 50 <= len(got["quick"])


def test_monitors_t2_one_that_was_away_for_too_long_sees_that_events_are_missing(
        sim_rig_path, tmp_path, monkeypatch):
    async def script(server, reads):
        say(server, 5)
        await asyncio.sleep(0.15)
        say(server, 40, kind="freeze")
        await asyncio.sleep(0.1)
        reads.set()
        await asyncio.sleep(0.2)

    monkeypatch.setattr(feed, "EVENTS_KEPT", 30)
    _, got = slow_and_quick(sim_rig_path, tmp_path, script)
    assert [e["n"] for e in told(got["slow"])] == [*range(1, 6), *range(16, 46)]


def test_monitors_t2_an_event_is_written_once_for_all_of_them(sim_rig_path, tmp_path, monkeypatch):
    """So ten monitors cost no more than one, but for the sending."""
    written, encode = [], feed._encode
    monkeypatch.setattr(feed, "_encode", lambda event: written.append(event) or encode(event))

    async def main():
        server = LinkServer()
        server.attach(make_session(sim_rig_path, tmp_path, asyncio.get_running_loop()),
                      world="hallway")
        say(server, 100)
        clients = [_Client(None, f"m{i}", "monitor", {}) for i in range(10)]
        frame = server._monitor_frames()
        return [frame(client) for client in clients], [client.told for client in clients]

    with asyncio.Runner() as runner:
        frames, counts = runner.run(main())
    assert len(written) == 100 and counts == [100] * 10
    assert len({id(frame) for frame in frames}) == 1


def test_monitors_t2_the_next_session_begins_with_its_own_first_event(run, sim_rig_path, tmp_path):
    async def main():
        server, first = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(first.arm)
        ws, _, _ = await join(server.url, hello(role="monitor", rid="m1"))
        first.raise_alarm("link", "the first")
        await asyncio.to_thread(first.abort, "over")
        await asyncio.wait_for(server.finished.wait(), 10)
        second = make_session(sim_rig_path, tmp_path / "second", asyncio.get_running_loop())
        server.attach(second, world="hallway")
        second.raise_alarm("link", "the second")
        heard = []
        while not any(e.get("alarm", {}).get("reason") == "the second" for e in told(heard)):
            heard.append((await receive(ws, telemetry=True))["data"])
        await server.close()
        return [(e["n"], e["alarm"]["reason"]) for e in told(heard)]

    assert run(main()) == [(1, "the first"), (1, "the second")]


# --- what is not the motion client's --------------------------------------------------------------

def test_monitors_t2_alarms_and_warnings_come_from_any_thread_without_paths(run, sim_rig_path,
                                                                            tmp_path):
    """Before the session is armed too, and once each: the recorder gets those later. Arming finds
    a session that a runtime has left without an end."""
    left = tmp_path / "data" / "ses-left"
    left.mkdir(parents=True)
    (left / "session.json").write_text('{"status": "running"}', encoding="utf-8")

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        ws, _, first = await join(server.url, hello(role="monitor", rid="m1"))
        thread = threading.Thread(target=session.raise_alarm, args=(
            "recorder", "raw/ball.tsv can no longer be written: D:\\data is full"),
            kwargs={"file": "raw/ball.tsv"})
        thread.start()
        thread.join()
        session._on_batch("ball", [DeviceMessage("no/surface", "the sensor sees nothing", 5_000)])
        await asyncio.to_thread(session.arm)
        heard = [first["data"]]
        while heard[-1]["state"] != "armed" or "bytes_on_disk" not in heard[-1]["telemetry"]:
            heard.append((await receive(ws, telemetry=True))["data"])
        await asyncio.to_thread(session.abort, "over")
        while heard[-1]["state"] != "aborted":
            heard.append((await receive(ws, telemetry=True))["data"])
        await server.close()
        return session, heard

    session, heard = run(main())
    events = told(heard)
    assert [{k: v for k, v in e.items() if k != "t_us"} for e in events] == [
        {"n": 1, "alarm": {"source": "recorder", "about": "raw ball.tsv", "reason":
                           "raw ball.tsv can no longer be written: D: data is full"}},
        {"n": 2, "warning": {"device": "ball", "code": "no surface",
                             "message": "the sensor sees nothing"}},
        {"n": 3, "warning": {"code": "crashed_session", "message":
                             "the session ses-left did not end: its runtime stopped while it ran."
                             " It is marked as crashed now"}}]
    recorded = [e for e in events_of(session) if e["kind"] in ("alarm", "warning")]
    assert [e["t_host_ns"] // US for e in recorded] == [e["t_us"] for e in events]
    assert "ended_by" not in heard[-1] and heard[-1]["states"][-1]["reason"] == "over"


def test_monitors_t2_what_an_operator_asked_for_with_its_answer(run, sim_rig_path, tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await w.poses(0, 1)
            other = await monitor(server, None)
            await operator.does({"note": {"text": "1/2 of the dose \\ day 3"}})
            rid = await operator.ask({"teleport": "roof"}, trial=0)
            await w.refuses(await w.command(), 'The world has no spawn "roof".')
            await operator.answer(rid)
            await other.does({"mark": {}})
            code, said = await operator.does({"reward": {"durationMs": 40}})
            def all_there(m):
                events = told([s["data"] for s in m.of("session.state")])
                return sum("request" in e for e in events) == 4 and any(
                    e.get("event", {}).get("kind") == "output" for e in events)
            while not all_there(operator) or not all_there(other):
                await asyncio.sleep(0.01)
            return operator, other, code, said

    operator, other, code, said = run(main())
    heard = [[e for e in told([s["data"] for s in m.of("session.state")])]
             for m in (operator, other)]
    assert heard[0] == heard[1]
    assert [e["request"] for e in heard[0] if "request" in e] == [
        {"client": operator.name, "id": "c0", "action": {"note": {"text": "1/2 of the dose \\ day 3"}},
         "outcome": "done", "seq": 1},
        {"client": operator.name, "id": "c1", "action": {"teleport": "roof"}, "for_trial": 0,
         "outcome": "refused", "reason": 'The world has no spawn "roof".'},
        {"client": other.name, "id": "c0", "action": {"mark": {}}, "outcome": "refused",
         "reason": "This monitor may only look on: its hello did not bring the operator's token."},
        {"client": operator.name, "id": "c2", "action": {"reward": {"durationMs": 40}},
         "outcome": code, "seq" if code == "done" else "reason": said}]
    [output] = [e["event"] for e in heard[0] if e.get("event", {}).get("kind") == "output"]
    assert (output["source"], output["commanded_us"], output["outcome"]) == ("operator", 40_000, code)


@pytest.mark.parametrize("who, state", [("launcher", "complete"), ("pipe", "aborted"),
                                        ("operator", "complete"), ("scene", "aborted"),
                                        ("task", "aborted")])
def test_monitors_t1_who_has_ended_the_session(run, tmp_path, fast_rig, who, state):
    async def main():
        runtime = InProcess(tmp_path, fast_rig, operator_token=TOKEN)
        running_ = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        seen = []
        watching = asyncio.create_task(watch(runtime.server, seen))
        await w.samples(3)
        if who == "scene":
            w.ws.transport.abort()
        elif who == "task":
            await w.say("task_fault", message="A mistake.", state="run")
            await w.say("task_end", reason="fault", trial=None)
        else:
            await ends_it(runtime, who)
        await w.until_the_end()
        await runtime.until(state)
        while not seen or seen[-1]["state"] != state:
            await asyncio.sleep(0.01)
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running_
        await asyncio.gather(watching, return_exceptions=True)
        return seen

    seen = run(main(), timeout=30)
    assert seen[-1]["ended_by"] == ("launcher" if who == "pipe" else who)
    assert "ended_by" not in next(s for s in seen if s["state"] == "running")


def test_monitors_t1_nobody_ends_a_session_whose_clock_has_failed(run, tmp_path):
    async def main():
        runtime = InProcess(tmp_path)
        running_ = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws, _, _ = await join(runtime.server.url, hello(role="monitor", rid="m1"))
        clock = json.loads(CLOCK)
        clock["data"].update(FAILED)
        await runtime.client(READY, json.dumps(clock))
        while (last := (await receive(ws))["data"])["state"] != "aborted":
            pass
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running_
        return last

    last = run(main(), timeout=30)
    assert "ended_by" not in last and "did not pass its self-test" in last["reason"]


def test_monitors_t1_hear_on_while_the_end_waits_for_a_stimulus_that_hangs(run, sim_rig_path,
                                                                           tmp_path):
    """The end waits for the pose of the last sample, here for as long as the test likes. A window
    that heard nothing meanwhile would tell its operator that the session is lost."""
    async def main():
        waits = running(sim_rig_path, tmp_path, pose_wait_s=30)
        async with waits as (server, session, w, operator):
            await w.until(lambda m: m["type"] == "sample.batch")
            ending = asyncio.create_task(asyncio.to_thread(session.stop, "it is enough"))
            while server.state != "complete":
                await asyncio.sleep(0.001)
            new = await monitor(server)              # a window that opens just then
            await hears(operator, 3)
            await hears(new, 1)
            before = len(w.got)
            await hears(operator, 3)
            meanwhile = states(operator.got[-9:]) + states(new.got)
            await w.poses(server.stream.last_sent_seq)
            await ending
            over = await operator.until(lambda m: m["data"].get("state") == "complete")
            await w.until(lambda m: m["data"].get("state") == "complete")
            return meanwhile, over["data"], states(w.got[before:])

    async def hears(peer, count):
        before = len(states(peer.got))
        while len(states(peer.got)) < before + count:
            await asyncio.sleep(0.01)

    def states(messages):
        return [m["data"] for m in messages if m["type"] == "session.state"]

    meanwhile, over, to_the_worker = run(main())
    assert {(m["state"], m.get("reason"), "telemetry" in m) for m in meanwhile} == {
        ("stopping", "it is enough", True)}
    names = [[s["state"] for s in m["states"]] for m in (*meanwhile, over)]
    assert names == [["configured", "armed", "running", "stopping"]] * len(meanwhile) + [
        ["configured", "armed", "running", "stopping", "complete"]]
    assert [m["state"] for m in to_the_worker] == ["complete"]     # to whom nothing new was said


def test_monitors_t1_no_message_names_a_state_that_comes_after_its_own(run, sim_rig_path, tmp_path):
    """The session goes on in a thread of its own, and the server hears of it a moment later."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        while server.state != "armed":
            await asyncio.sleep(0.001)
        def message():
            said = json.loads(server._monitor_frames()(_Client(None, "m", "monitor", {})))["data"]
            return said["state"], *(state["state"] for state in said["states"])

        session._machine.go(SessionState.RUNNING, session.clock.now_ns())   # nobody has said so yet
        ahead = message()
        # Nor is one that never ran said to be stopping before its end is through: a launcher would
        # take it for one that has run
        server._set_state("aborted", "it could not start")
        ends = message()
        await asyncio.to_thread(session.abort, "over")
        await server.close()
        return ahead, ends

    assert run(main()) == (("armed", "configured", "armed"),) * 2


@pytest.mark.parametrize("bindings, simulated", [({"motion": "ball", "reward": "valve"}, ["reward"]),
                                                 ({"motion": "ball"}, None)])
def test_monitors_t1_the_port_and_what_is_simulated_are_known_before_anything_is_opened(
        run, tmp_path, sim_rig_data, write_rig, bindings, simulated):
    """The rig is only configured here: no serial port is opened."""
    sim_rig_data["devices"]["ball"] = {"driver": "serial_lines", "profile": "v1", "port": "COM3",
                                       "periodUs": 4000}
    sim_rig_data["bindings"] = bindings

    async def main():
        server, _ = await serve(None, tmp_path, rig=write_rig(sim_rig_data))
        ws, _, state = await join(server.url, hello(role="monitor", rid="m1"))
        worker, _, other = await join(server.url)
        for connection in (ws, worker):
            await connection.close()
        await server.close()
        return state["data"], other["data"]

    seen, to_the_worker = run(main())
    assert (seen["port"], seen["scene"], seen["telemetry"]) == ("COM3", "absent", {})
    assert seen.get("simulated") == simulated
    assert to_the_worker.keys() == {"state", "session", "experiment"}


def test_monitors_t1_after_the_end_the_numbers_go_on_once_a_second(sim_rig_path, tmp_path):
    """What is known of the valve can change after the end."""
    async def script(server, reads):
        reads.set()
        await asyncio.sleep(0.25)
        server.state, server._ended = "aborted", True
        server.reason = "over"
        times.append(asyncio.get_running_loop().time())
        await asyncio.sleep(5)

    times = []
    _, got = slow_and_quick(sim_rig_path, tmp_path, script)
    after = [m for m in got["quick"] if m["state"] == "aborted"]
    assert len(after) == 5 and all("telemetry" in m for m in after)


# --- the feed by itself -----------------------------------------------------------------------------

def test_monitors_feed_gives_what_is_after_a_number():
    f = Feed()
    assert f.after(0) == [] and f.last == 0
    for i in range(3):
        f.tell("alarm", {"source": "link", "reason": str(i)}, 5_000_999, None if i == 0 else i)
    assert [json.loads(e) for e in f.after(1)] == [
        {"n": n, "t_us": 5000, "trial": n - 1, "alarm": {"source": "link", "reason": str(n - 1)}}
        for n in (2, 3)]
    assert len(f.after(0)) == 3 and f.after(3) == [] == f.after(7)


def test_monitors_feed_keeps_what_somebody_has_to_know_who_comes_hours_later(monkeypatch):
    """That a file is no longer written, how every trial went and whether it counts, what water came, and
    what operators did; of the rest, many times as much, only the newest."""
    monkeypatch.setattr(feed, "EVENTS_KEPT", 3)
    f, state = Feed(), {"kind": "task_state"}
    said = [("event", state), ("alarm", {}), ("event", {"kind": "trial_end"}), ("event", state),
            ("event", {"kind": "teleport_applied", "source": "operator"}), ("request", {}),
            ("event", {"kind": "output", "source": "task"}), ("warning", {}),
            ("event", {"kind": "teleport_applied"}), ("event", {"kind": "fall"}),
            ("event", {"kind": "trial_void"}), ("event", state), ("alarm", {}), ("event", state)]
    for what, data in said:
        f.tell(what, data, 0, None)
    numbers = {n: [json.loads(e)["n"] for e in f.after(n)] for n in (0, 2, 9, 11, 12, 14)}
    whole = [2, 3, 5, 6, 7, 8, 10, 11]
    assert numbers == {0: [*whole, 12, 13, 14], 2: [*whole[1:], 12, 13, 14], 9: [10, 11, 12, 13, 14],
                       11: [12, 13, 14], 12: [13, 14], 14: []}


def test_monitors_feed_a_task_that_goes_round_does_not_fill_the_memory(monkeypatch):
    monkeypatch.setattr(feed, "EVENTS_KEPT", 2)
    monkeypatch.setattr(feed, "ENDS_KEPT", 4)
    f = Feed()
    f.tell("alarm", {}, 0, None)
    for _ in range(20):
        f.tell("event", {"kind": "trial_end"}, 0, None)
    # The alarm is still there, whatever came after it
    assert [json.loads(e)["n"] for e in f.after(0)] == [1, 18, 19, 20, 21]


def test_monitors_feed_does_not_guess_how_long_a_trial_took_whose_start_it_has_not_seen():
    f, stamp = Feed(), {"seq": 9, "epoch": 0, "t_dev_us": 9_000_000, "world": "a"}
    f.event({"kind": "trial_start", "trial": 3, **stamp}, 0, 3)
    f.event({"kind": "trial_end", "trial": 4, **stamp}, 0, 4)
    f.event({"kind": "zone", "zone": "reward", **stamp}, 0, 4)
    assert ["lasted_us" in json.loads(e) for e in f.after(0)] == [False, False]


def test_monitors_pose_is_the_whole_of_it(run, sim_rig_path, tmp_path):
    """The latest pose has its height, for worlds with several floors, and its age."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await send(w.ws, {"type": "pose.batch", "t": 1, "data": {
                "world": "hallway", "poses": [{**pose(0), "feet_y": 12.5}]}})
            state = await operator.until(
                lambda m: "pose" in m["data"].get("telemetry", {}))
            return state["data"]["telemetry"]

    numbers = run(main())
    assert numbers["pose"]["feet_y"] == 12.5 and numbers["pose_age_us"] < 5_000_000
