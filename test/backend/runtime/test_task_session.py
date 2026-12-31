"""A session that runs the task of an experiment with several worlds (plan items TS-14, TS-09). The
motion worker runs the task and reports it as events (link protocol, section 10). The runtime
records them, gives the rewards the task asks for, and ends the session when the task has ended.

The runtime is the real one (threemaze/runtime/process.py) on the simulated rig. In the place of the
motion worker a StandIn plays a script: it applies every sample, with a pose for each, and says what
a task would say, in the order the protocol asks for. Every message of both sides is validated (E4).
"""
import asyncio
import contextlib
import json
import threading
from collections import deque
from pathlib import Path

import pytest
from websockets.exceptions import ConnectionClosed

from test_link import (closed, event, hello, join, link_log, mutations, pose, receive, send,
                       serve)
from test_link_recording import events_of, frame_record, record_of
from test_process import CLOCK, READY, InProcess
from threemaze.devices.simulated import SimulatedDevice
from threemaze.link import server as link_server, telemetry, validate
from threemaze.link.validate import LINK_SCHEMAS, link_errors
from threemaze.record import FileWriter, RecordError, SessionRecorder, read_log, read_table
from threemaze.record.formats import COMMANDS, EVENTS, RUNTIME_EVENTS, TASK_EVENTS, TRIALS
from threemaze.runtime import Session, process as process_module

REPO = Path(__file__).resolve().parents[3]
EXAMPLES = REPO / "protocol" / "v1" / "examples"
STAMP = ("kind", "seq", "epoch", "t_dev_us", "world")


# --- the stand-in for the motion worker -----------------------------------------------------------

class StandIn:
    """The motion client: it applies samples (the agent runs ahead along -z) and says what the task
    does. It keeps what it said, to compare with the session folder."""

    def __init__(self, ws):
        self.ws, self.world, self.epoch, self.z = ws, "hallway", 0, 0.0
        self.waiting = deque()
        self.last = None        # the sample applied last
        self.said = []          # the data of every event
        self.poses = []         # (seq, epoch, world) of every pose

    async def samples(self, n=1):
        """Apply the next n samples."""
        for _ in range(n):
            while not self.waiting:
                message = await receive(self.ws)
                if message["type"] == "sample.batch":
                    self.waiting.extend(message["data"]["samples"])
            self.last = sample = self.waiting.popleft()
            self.z -= sample["d"][0]
            await self.send("pose.batch", world=self.world, poses=[{
                "seq": sample["seq"], "epoch": self.epoch, "t_dev_us": sample["t_dev_us"], "x": 0.0,
                "feet_y": 0.0, "z": self.z, "yaw": 0.0, "contact": False, "airborne": False}])
            self.poses.append((sample["seq"], self.epoch, self.world))

    async def until_the_end(self):
        """Apply samples until the runtime closes the connection; its close code."""
        try:
            while True:
                await self.samples()
        except ConnectionClosed:
            return self.ws.close_code

    async def send(self, type_, **data):
        message = {"type": type_, "t": 1, "data": data}
        assert link_errors(message) == [], message
        await send(self.ws, message)

    async def say(self, kind, **fields):
        """An event, stamped with the last sample and the world the agent is in, unless told."""
        data = {"kind": kind, "seq": self.last["seq"], "epoch": self.epoch,
                "t_dev_us": self.last["t_dev_us"], "world": self.world, **fields}
        self.said.append(data)
        await self.send("event", **data)

    async def start(self, trial, block, laps=0):
        await self.say("trial_start", trial=trial, block=block, params={"rewardMs": 70},
                       factors={"side": "left"}, variables={"laps": laps, "lastChoice": ""})

    async def end(self, trial, block, outcome, **fields):
        await self.say("trial_end", trial=trial, block=block, outcome=outcome,
                       values={"laps": 1, "contrast": None}, **fields)

    async def switch(self, to, *, left=(), transition=None, lasts_us=None):
        """The task sends the agent to another world, out of the zones `left` (V2, V3)."""
        await self.say("world_switch", **{"from": self.world}, to=to, spawn="start",
                       transition=transition or {"type": "cut"},
                       due_us=lasts_us and self.last["t_dev_us"] + lasts_us)
        old, self.world, self.epoch, self.z = self.world, to, self.epoch + 1, 0.0
        await self.say("teleport_applied", spawn="start", x=0.0, feet_y=0.0, z=0.0, yaw=0.0)
        for zone in left:
            await self.say("zone", world=old, zone=zone, edge="exit", cause="world_switch")
        for zone in left:
            await self.say("task_event", world=old, event=f"exit:{zone}", state="between",
                           transition=None, cause="world_switch")


async def two_worlds(w):
    """Four trials in two worlds: one rewarded; one in whose middle the task switches; one that
    switches as it starts and that the task never ends; and one, started the same way, that is open
    when the task has run as long as it may."""
    fade = {"type": "fade", "duration_us": 40_000, "color": "#000000", "motion": "freeze"}
    await w.samples()
    await w.say("task_state", state="run", **{"from": None})
    await w.start(1, "warmup")
    await w.samples(20)
    await w.say("zone", zone="reward", edge="enter", cause="move")
    await w.say("task_event", event="enter:reward", state="run", transition=0, cause="move")
    await w.say("reward", trial=1, duration_ms=70)
    await w.say("variables", values={"laps": 1, "lastChoice": "left"})
    await w.end(1, "warmup", "rewarded")
    await w.say("task_state", state="between", **{"from": "run"})
    await w.switch("open_field", left=["reward"], transition=fade, lasts_us=40_000)
    due_us = w.last["t_dev_us"] + 40_000
    await w.samples(10)
    await w.say("task_event", event="world:switched", state="between", transition=0, due_us=due_us)
    await w.start(2, "test", laps=1)
    await w.samples(20)
    await w.switch("hallway")
    await w.samples(5)
    await w.say("reward", trial=2, volume_ul=4.5)
    await w.end(2, "test", "timeUp", world="open_field")
    await w.samples(5)
    await w.say("reward", trial=2, duration_ms=12.5)        # between two trials: the last one's
    await w.start(3, None)
    await w.switch("open_field")
    await w.samples(5)
    await w.end(3, None, None)
    await w.start(4, None)
    await w.switch("hallway")
    await w.samples(5)
    await w.say("task_end", reason="maxDuration", trial=4)


async def watch(server, seen):
    """A monitor that keeps every session.state until it is cancelled."""
    ws, _, state = await join(server.url, hello(role="monitor", rid="m1"))
    seen.append(state["data"])
    while True:
        seen.append((await receive(ws, telemetry=True))["data"])


async def play(runtime, script, client=StandIn):
    """Run the runtime with a StandIn that plays the script and then goes on applying samples until
    the session is over; the StandIn, its close code and the exit code after a shutdown. Until that
    the runtime serves the last state."""
    running = asyncio.create_task(runtime.run())
    await runtime.until("armed")
    w = client(await runtime.client(READY, CLOCK))
    await script(w)
    code = await w.until_the_end()
    while not runtime.session.record.closed:
        await asyncio.sleep(0.01)
    late, _, state = await join(runtime.server.url, hello(role="monitor", rid="late"))
    assert state["data"]["state"] == runtime.session.state.value and not running.done()
    runtime.request_shutdown(process_module.SHUTDOWN)
    assert await closed(late) == 1001
    return w, code, await running


# --- a whole session ------------------------------------------------------------------------------

def test_task_a_session_in_two_worlds_is_told_by_its_folder(run, tmp_path, fast_rig):
    async def main():
        runtime, seen = InProcess(tmp_path, fast_rig), []

        async def script(w):
            watching.append(asyncio.create_task(watch(runtime.server, seen)))
            await two_worlds(w)

        watching = []
        w, code, exit_code = await play(runtime, script)
        await asyncio.gather(*watching, return_exceptions=True)
        return runtime, w, code, exit_code, seen

    runtime, w, code, exit_code, seen = run(main(), timeout=60)
    session = runtime.session
    record = record_of(session)
    assert (code, exit_code, record["status"]) == (4004, 0, "complete")

    # events.jsonl: every event as it was said and in that order, the task's as src task
    told = [e for e in events_of(session) if e["src"] in ("motion", "task")]
    assert [{name: e[name] for name in STAMP} | e.get("data", {}) for e in told] == w.said
    assert {e["kind"]: e["src"] for e in told} == {
        **dict.fromkeys(("zone", "teleport_applied"), "motion"),
        **dict.fromkeys(("task_state", "task_event", "reward", "variables", "trial_start",
                         "trial_end", "world_switch", "task_end"), "task")}

    # pose.tsv: one pose per sample, in the world that the start and the switches give for it
    poses = read_table(session.dir / "pose.tsv").rows
    assert [(p["seq"], p["epoch"], p["world"]) for p in poses] == w.poses
    assert [p["seq"] for p in poses] == [
        s["seq"] for s in read_table(session.dir / "samples.tsv").rows]
    switches = {e["seq"]: e["data"] for e in told if e["kind"] == "world_switch"}
    assert len(switches) == 4
    world = "hallway"
    for p in poses:
        assert p["world"] == world, p["seq"]
        if p["seq"] in switches:                 # the pose of the switching sample: the old world's
            assert switches[p["seq"]]["from"] == world
            world = switches[p["seq"]]["to"]

    # trials.tsv, whose rows wait for what came of their rewards: that of trial 2 for longer than
    # the next one, of 20 ms, lasts
    trials = sorted(read_table(session.dir / TRIALS).rows, key=lambda t: t["trial"])
    assert [[t[name] for name in ("trial", "block", "world", "outcome", "ended")]
            for t in trials] == [
        [1, "warmup", "hallway", "rewarded", True],
        [2, "test", "open_field", "timeUp", True],     # where it began, not where it ended
        [3, None, "open_field", None, True],           # the task started the next one
        [4, None, "hallway", None, False]]
    assert [t["values"] for t in trials] == [
        *[e["values"] for e in w.said if e["kind"] == "trial_end"], {}]
    assert [[t[name] for name in ("rewards_requested", "reward_requested_us", "rewards_done",
                                  "reward_delivered_us", "rewards_refused", "rewards_unresolved")]
            for t in trials] == [
        [1, 70_000, 1, 70_000, 0, 0], [2, 12_500, 1, 12_500, 1, 0], [0] * 6, [0] * 6]
    assert (trials[0]["start_seq"], trials[0]["end_seq"]) == (0, 20)

    # commands.jsonl: each reward a request with the event's trial and stamp, and then what came of
    # it. The rig file has no calibration of its valve, so one in microlitres is refused
    commands = read_log(session.dir / COMMANDS).records
    asked = [e for e in told if e["kind"] == "reward"]
    requests, came = ([c for c in commands if c["kind"] == kind] for kind in ("request", "outcome"))
    assert [c["cmd_id"] for c in requests] == [1, 2, 3]
    for e, request in zip(asked, requests):
        assert [request[name] for name in ("trial", "seq", "epoch", "t_dev_us", "t_host_ns")] == [
            e["data"]["trial"], e["seq"], e["epoch"], e["t_dev_us"], e["t_host_ns"]]
    assert [(c.get("width_us"), c.get("data")) for c in requests] == [
        (70_000, None), (None, {"volume_ul": 4.5}), (12_500, None)]
    assert {c["cmd_id"]: (c["src"], c["outcome"], c.get("width_us")) for c in came} == {
        1: ("device", "done", 70_000), 2: ("runtime", "refused", None),
        3: ("device", "done", 12_500)}
    [alarm] = record["alarms"]
    assert (alarm["source"], alarm["data"]) == ("reward", {
        "code": "reward_not_given", "cmd_id": 2, "seq": asked[1]["seq"]})
    assert "has no calibration of the valve" in alarm["reason"]

    # The valve's own log: opened for those two, and 250 ms closed in between
    valve = [json.loads(line) for line in (session.dir / "sim" / "valve.jsonl").read_text(
        encoding="utf-8").splitlines()]
    pulses = [r for r in valve if r["event"] == "pulse_off"]
    assert [(r["cmd_id"], r["width_us"], r["reason"]) for r in pulses] == [
        (1, 70_000, "done"), (3, 12_500, "done")]
    assert pulses[1]["t_on_dev_us"] - pulses[0]["t_dev_us"] >= 250_000
    recording = record["recording"]
    assert (recording["trial_warnings"], recording["rewards_outside_trials"]) == (0, 0)

    # What the control window saw: the pose with its world, where the task is, the water, and in the
    # end the state that stays
    numbers = [s["telemetry"] for s in seen if "pose" in s.get("telemetry", {})]
    shown = [n["pose"] for n in numbers]
    assert shown and all((p["seq"], p["world"]) in [(seq, world) for seq, _, world in w.poses]
                         for p in shown)
    names = ("world", "state", "trial", "block", "held_by")
    tasks = [{name: n["task"][name] for name in names if name in n["task"]}
             for n in numbers if "task" in n]
    assert tasks and all(task in places(w.said) for task in tasks)
    assert {n["water"]["rewards"] for n in numbers} <= {0, 1, 2}
    assert all(n["water"]["rewards"] <= n["rewards_commanded"] <= 3 for n in numbers)
    assert seen[-1]["state"] == "complete"
    assert session.water.telemetry() == {
        "valve": {"available": True, "open": False},
        "water": {"open_us": 82_500, "rewards": 2, "manual": 0, "refused": 1}}


def places(said):
    """Where the task was after each event: the world, the state, the trial and its block; and whether
    a switch between worlds held the agent."""
    out = []
    world = state = trial = block = held_by = None
    for e in said:
        if e["kind"] == "task_state":
            world, state = e["world"], e["state"]
        elif e["kind"] == "trial_start":
            trial, block = e["trial"], e["block"]
        elif e["kind"] == "world_switch":
            world, held_by = e["to"], e["transition"].get("motion") == "freeze" and ["transition"]
        elif e.get("event") == "world:switched":
            held_by = None
        here = {"world": world, "state": state, "trial": trial, "block": block,
                "held_by": held_by or None}
        out.append({name: value for name, value in here.items() if value is not None})
    return out


class Operated(StandIn):
    """In whose session an operator does what decides about the trials and gives the rewards."""

    DOES = {"trial_start", "trial_end", "world_switch", "teleport_applied", "zone", "reward"}

    async def say(self, kind, **fields):
        await super().say(kind, **fields, **({"source": "operator"} if kind in self.DOES else {}))


def test_task_v5_what_an_operator_does_counts_as_the_tasks_own_and_says_so(run, tmp_path, fast_rig):
    """The same session twice, once with an operator: the events say who it was, the requests for a
    reward too, and the trials table is the same but for the column that says so, and for the
    rewards: no trial has earned the operator's."""
    async def session_of(client):
        runtime = InProcess(tmp_path / client.__name__, fast_rig)
        w, code, exit_code = await play(runtime, two_worlds, client)
        assert (code, exit_code, record_of(runtime.session)["status"]) == (4004, 0, "complete")
        told = [e for e in events_of(runtime.session) if e["src"] in ("motion", "task")]
        assert [{name: e[name] for name in STAMP} | e.get("data", {}) for e in told] == w.said
        return runtime.session, told

    def trials(session):              # all but the times, which no two sessions have in common
        rows = sorted(read_table(session.dir / TRIALS).rows, key=lambda t: t["trial"])
        return [{name: value for name, value in row.items() if not name.endswith(("_ns", "dev_us"))}
                for row in rows]

    def requests(session):
        return [(c.get("width_us"), c.get("data"))
                for c in read_log(session.dir / COMMANDS).records if c["kind"] == "request"]

    (own, by_task), (operated, by_operator) = (
        run(session_of(client), timeout=60) for client in (StandIn, Operated))
    assert not any("source" in e["data"] for e in by_task)
    assert {e["kind"] for e in by_operator
            if e["data"].get("source") == "operator"} == Operated.DOES
    assert {e["src"] for e in by_operator} == {"motion", "task"}     # who reported it: the worker
    assert [[row["operator"] for row in trials(session)] for session in (own, operated)] == [
        [False] * 4, [True] * 4]

    def besides(session):
        return [{name: value for name, value in row.items() if name != "operator"
                 and not name.startswith("reward")} for row in trials(session)]

    assert besides(operated) == besides(own)
    assert [row["rewards_requested"] for row in trials(own)] == [1, 2, 0, 0]
    assert {value for row in trials(operated) for name, value in row.items()
            if name.startswith("reward")} == {0}
    assert requests(own) == [(70_000, None), (None, {"volume_ul": 4.5}), (12_500, None)]
    assert requests(operated) == [
        (70_000, {"source": "operator"}), (None, {"volume_ul": 4.5, "source": "operator"}),
        (12_500, {"source": "operator"})]
    # An operator hears why a reward is refused; for the task's somebody has to look at the record
    assert [len(record_of(session)["alarms"]) for session in (own, operated)] == [1, 0]


# --- the end of the task --------------------------------------------------------------------------

def test_task_v4_a_valve_that_hangs_does_not_keep_the_session_from_its_end(run, tmp_path, fast_rig,
                                                                          monkeypatch):
    monkeypatch.setattr(process_module, "LAST_WATER_S", 0.2)
    monkeypatch.setattr(Session, "owes_water", True)

    async def script(w):
        await w.samples(3)
        await w.say("task_end", reason="maxTrials", trial=None)

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        await play(runtime, script)
        return record_of(runtime.session)

    record = run(main(), timeout=30)
    assert (record["status"], record["alarms"]) == ("complete", [])   # nothing else has ended it


@pytest.mark.parametrize("who, outcomes", [
    ("task", ["done", "done"]), ("operator", ["truncated", "refused"]),
    ("launcher", ["truncated", "refused"])])
def test_task_v4_the_tasks_own_end_comes_after_its_last_reward(run, tmp_path, fast_rig, who,
                                                              outcomes):
    """The reward of a trial and the end of the task often come at the same sample. The end closes
    the valve at once, so the last trial of every session would lose what the animal has earned in
    it. Whoever else wants the end wants it now."""
    async def script(w):
        await w.samples(3)
        await runtime.says_running()
        await w.start(1, "a")
        for _ in range(2):              # the second waits for the first and for the rig's gap
            await w.say("reward", trial=1, duration_ms=120)
        await w.end(1, "a", "rewarded")
        await w.say("task_end", reason="maxTrials", trial=None)
        while runtime.session_end is None:
            await asyncio.sleep(0.001)
        await w.samples(5)              # it goes on applying samples meanwhile
        assert runtime.session.state.value == "running"
        if who != "task":
            await ends_it(runtime, who)

    async def main():
        nonlocal runtime
        runtime = InProcess(tmp_path, fast_rig, operator_token=TOKEN)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await script(w)
        assert await w.until_the_end() == 4004
        runtime.request_shutdown(process_module.SHUTDOWN)
        assert await running == 0

    runtime = None
    run(main(), timeout=30)
    session, record = runtime.session, record_of(runtime.session)
    came = [c for c in read_log(session.dir / COMMANDS).records if c["kind"] == "outcome"]
    assert [c["outcome"] for c in sorted(came, key=lambda c: c["cmd_id"])] == outcomes
    assert (record["status"], record["alarms"]) == ("complete", [])
    assert record["states"][-2]["reason"] == "the task has ended (maxTrials)"   # who asked first
    [trial] = read_table(session.dir / TRIALS).rows
    assert trial["rewards_done"] == outcomes.count("done") and trial["ended"]
    assert [p["seq"] for p in read_table(session.dir / "pose.tsv").rows] == [
        s["seq"] for s in read_table(session.dir / "samples.tsv").rows]



@pytest.mark.parametrize("reason", ["endSession", "maxTrials", "maxDuration", "whenBlocksDone",
                                    "stopped"])
def test_task_v4_the_end_of_the_task_completes_the_session(run, tmp_path, fast_rig, reason):
    async def script(w):
        await w.samples(3)
        await w.say("task_end", reason=reason, trial=None)

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        return runtime, *await play(runtime, script)

    runtime, w, code, exit_code = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (record["status"], code, exit_code, record["alarms"]) == ("complete", 4004, 0, [])
    assert [(s["state"], s["reason"]) for s in record["states"]] == [
        ("configured", None), ("armed", None), ("running", None),
        ("stopping", f"the task has ended ({reason})"), ("complete", None)]
    # The agent moved on until the session had ended: a pose for every sample
    assert [p["seq"] for p in read_table(runtime.session.dir / "pose.tsv").rows] == [
        s["seq"] for s in read_table(runtime.session.dir / "samples.tsv").rows]


FAULT = 'The parameter "rewardMs" has no value: no trial has started yet.'


@pytest.mark.parametrize("message, reason", [
    (FAULT, f"the task stopped: {FAULT}"), (None, "the task stopped: it did not say why")])
def test_task_v4_a_fault_of_the_task_aborts_the_session_with_its_message(run, tmp_path, fast_rig,
                                                                         message, reason):
    async def script(w):
        await w.samples(3)
        if message is not None:
            await w.say("task_fault", message=message, state="run")
        await w.say("task_end", reason="fault", trial=None)
        await w.ws.close(1000, "the task stopped")      # as src/motion/link.ts does

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        return runtime, *await play(runtime, script)

    runtime, _, _, exit_code = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (record["status"], record["abort_reason"], exit_code) == ("aborted", reason, 0)
    assert [e["data"] for e in events_of(runtime.session) if e["kind"] == "state"][-1] == {
        "state": "aborted", "reason": reason}
    # Its alarm comes before any of the link that the worker leaves then
    alarms = [(a["source"], a["reason"], a["data"]) for a in record["alarms"]]
    if message is not None:
        assert alarms.pop(0) == ("task", reason, {"code": "task_fault", "seq": 2})
    assert {source for source, *_ in alarms} <= {"link"}


class Counting(InProcess):
    """Keeps every time the session is ended."""

    def __init__(self, *args):
        super().__init__(*args)
        self.ends = []

    async def end_session(self, reason, graceful):
        if not self.session.state.final:
            self.ends.append((reason, graceful))
        await super().end_session(reason, graceful)


def test_task_v4_a_second_end_changes_nothing(run, tmp_path, fast_rig):
    async def script(w):
        await w.samples(3)
        await w.say("task_end", reason="maxTrials", trial=None)
        await w.say("task_fault", message=FAULT, state="run")
        await w.say("task_end", reason="fault", trial=None)

    async def main():
        runtime = Counting(tmp_path, fast_rig)
        return runtime, *await play(runtime, script)

    runtime, *_ = run(main(), timeout=30)
    assert len(runtime.ends) == 1 and record_of(runtime.session)["status"] == "complete"
    assert [e["data"]["reason"] for e in events_of(runtime.session) if e["kind"] == "task_end"] == [
        "maxTrials", "fault"]


def held(monkeypatch, method, of=Session):
    """Session.<method>, or that of another class, waits, once it has begun, until it is let go:
    (begun, go on)."""
    begun, go_on, real = threading.Event(), threading.Event(), getattr(of, method)

    def slowly(self, *args):
        begun.set()
        assert go_on.wait(10)
        return real(self, *args)

    monkeypatch.setattr(of, method, slowly)
    return begun, go_on


@pytest.mark.parametrize("sent", [(), (READY,)], ids=["before-ready", "after-ready"])
def test_task_v4_an_end_while_the_session_is_armed_aborts_it_before_it_runs(run, tmp_path, fast_rig,
                                                                            monkeypatch, sent):
    """No sample has gone out, so no task can have run; a session without one has nothing to do. The
    step under way finishes first."""
    begun, go_on = held(monkeypatch, "arm")

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        assert await asyncio.to_thread(begun.wait, 10)
        ws = await runtime.client(*sent, json.dumps(event("task_end", 0, 0, reason="endSession",
                                                          trial=None)))
        while runtime.session_end is None:
            await asyncio.sleep(0.01)
        during = runtime.session.state.value
        go_on.set()
        await runtime.until("aborted")
        assert await closed(ws) == 4004 and not running.done()
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, during, await running

    runtime, during, exit_code = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (during, exit_code) == ("configured", 0)
    assert [s["state"] for s in record["states"]] == ["configured", "armed", "aborted"]
    assert record["abort_reason"] == "the task has ended (endSession)"
    assert "task_end" in [e["kind"] for e in events_of(runtime.session)]


def test_task_v4_an_end_at_the_first_sample_waits_until_the_session_has_started(
        run, tmp_path, fast_rig, monkeypatch):
    """Samples flow a moment before the session is called running. Of two ends that come meanwhile
    the first counts."""
    real = Session._go
    ended = threading.Event()

    def go(session, target, reason=None):
        if target.value == "running":
            assert ended.wait(10)
        real(session, target, reason)

    monkeypatch.setattr(Session, "_go", go)

    async def main():
        runtime = InProcess(tmp_path, fast_rig)

        async def script(w):
            await w.samples()
            await w.say("task_end", reason="endSession", trial=None)
            await w.say("task_end", reason="fault", trial=None)
            while runtime.server.counts["events"] < 2:
                await asyncio.sleep(0.01)
            assert runtime.session.state.value == "armed"
            ended.set()

        return runtime, *await play(runtime, script)

    runtime, *_ = run(main(), timeout=30)
    assert [s["state"] for s in record_of(runtime.session)["states"]] == [
        "configured", "armed", "running", "stopping", "complete"]


@pytest.mark.parametrize("why, status", [(process_module.SHUTDOWN, "complete"),
                                         (process_module.PIPE_BROKE, "aborted")])
def test_task_v4_an_end_during_a_shutdown_changes_nothing(run, tmp_path, fast_rig, why, status):
    """The last samples of a session that is being ended can still end its task. If that was a
    fault, an alarm says so, since the way the session ended does not."""
    async def main():
        runtime = Counting(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        while runtime.server.stream.last_sent_seq == w.last["seq"]:
            await asyncio.sleep(0.001)         # the end of the session waits for this one's pose
        runtime.request_shutdown(why)
        while runtime.session.state.value in ("running", "armed"):
            await asyncio.sleep(0.001)
        await w.say("task_fault", message=FAULT, state="run")
        await w.say("task_end", reason="fault", trial=None)
        code = await w.until_the_end()
        return runtime, code, await running

    runtime, code, exit_code = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (record["status"], code, exit_code, runtime.ends) == (status, 4004, 0, [why])
    assert record["abort_reason"] == (None if status == "complete" else why[0])
    assert "task_end" in [e["kind"] for e in events_of(runtime.session)]
    assert [(a["source"], a["reason"]) for a in record["alarms"]] == [
        ("task", f"the task stopped: {FAULT}")]


@pytest.mark.parametrize("leaves", ["never", "at the end", "before"])
def test_task_p1_what_the_worker_does_not_say_at_the_end_raises_an_alarm(run, tmp_path, fast_rig,
                                                                         leaves):
    """It takes the samples, but no pose or event of the last ones comes, whether or not it closes
    the link then: the end of a trial may have been among them. If it left earlier, its leaving has
    raised an alarm."""
    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        runtime.server.pose_wait_s = 0.2
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        taking = asyncio.create_task(closed(w.ws))   # or its end would stand behind the samples
        while runtime.server.stream.last_sent_seq < 5:
            await asyncio.sleep(0.001)
        if leaves == "before":
            await w.ws.close()
            while runtime.server.motion is not None:
                await asyncio.sleep(0.001)
        runtime.request_shutdown(process_module.SHUTDOWN)
        while leaves == "at the end" and runtime.server._pose_wanted is None:
            await asyncio.sleep(0.001)              # until the end waits for the last pose
        if leaves == "at the end":
            await w.ws.close()
        return runtime, await taking, await running

    runtime, code, exit_code = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (record["status"], code, exit_code) == ("aborted" if leaves == "before" else "complete",
                                                   4004 if leaves == "never" else 1000, 0)
    last = read_table(runtime.session.dir / "samples.tsv").rows[-1]["seq"]
    reasons = [a["reason"] for a in record["alarms"]]
    if leaves == "before":
        assert "closed its connection (1000)" in reasons[0]
        assert not any("last pose" in reason for reason in reasons)
        return
    [alarm] = record["alarms"]
    assert (alarm["source"], alarm["data"]) == (
        "link", {"code": "last_poses_missing", "last_pose_seq": 2, "up_to_seq": last})
    assert f"last pose is that of sample 2, but it was sent samples up to {last}" in alarm["reason"]


TOKEN = "5ec4e7000000000000000000ba5eba11"


async def ends_it(runtime, who):
    """The launcher, an operator or a launcher that is gone ends the session; its reason."""
    if who != "operator":
        why = process_module.SHUTDOWN if who == "launcher" else process_module.PIPE_BROKE
        runtime.request_shutdown(why)
        return why[0]
    message = hello(role="monitor", rid="m1")
    message["data"]["operator_token"] = TOKEN
    ws, welcome, _ = await join(runtime.server.url, message)
    await send(ws, {"type": "command", "t": 1, "id": "c1", "data": {"action": {"endSession": {}}}})
    while (await receive(ws)).get("re") != "c1":
        pass
    return f"an operator ended the session ({welcome['data']['client_id']})"


@pytest.mark.parametrize("says", [None, "a frame could not be drawn: x"], ids=["crashes", "says-why"])
def test_task_r5_a_scene_that_goes_ends_its_session(run, tmp_path, fast_rig, says):
    """Its window crashes, or cannot draw any more, in the middle of a trial. The session ends by
    itself with that as the reason, which a monitor hears, and nobody can take it for one that ran to
    its end. The launcher comes too late to change that. What was recorded until then is there."""
    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        monitor, _, _ = await join(runtime.server.url, hello(role="monitor", rid="m1"))
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(5)
        await w.start(1, "a")
        await w.samples(5)
        if says is None:
            while runtime.server.counts["poses"] < len(w.poses):
                await asyncio.sleep(0.001)          # a crash throws away what is still on the way
            w.ws.transport.abort()
        else:
            await w.ws.close(1000, says)
        heard = await receive(monitor)
        while heard["type"] != "session.state" or heard["data"]["state"] != "aborted":
            heard = await receive(monitor)
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, w, heard["data"]["reason"], await running

    runtime, w, reason, exit_code = run(main(), timeout=30)
    record, how = record_of(runtime.session), "1006" if says is None else f"1000: {says}"
    assert (exit_code, record["status"]) == (0, "aborted")
    assert record["abort_reason"] == reason == (
        f"the scene has gone ({how})" if says else
        "the scene has gone without a word, as when its window crashes (close code 1006)")
    assert [s["state"] for s in record["states"]] == ["configured", "armed", "running", "stopping",
                                                      "aborted"]
    # Samples that were on the way have an alarm of their own, which may come before
    assert any(f"closed its connection ({how})" in a["reason"] for a in record["alarms"])
    [trial] = read_table(runtime.session.dir / TRIALS).rows
    assert (trial["trial"], trial["ended"], trial["values"]) == (1, False, {})
    assert [(p["seq"], p["epoch"], p["world"]) for p in
            read_table(runtime.session.dir / "pose.tsv").rows] == w.poses


def test_task_r4_an_aborted_session_says_at_once_that_it_ends_and_asks_for_the_last_frames(
        run, tmp_path, fast_rig, monkeypatch):
    """The launcher is gone, the scene is not, and the ball is slow to stop: a monitor hears that the
    session ends, and why, before that; an operator can do nothing in it any more; and the frames that
    the scene still held are in the table. But the valve is closed before anybody hears anything."""
    begun, go_on = held(monkeypatch, "stop", SimulatedDevice)

    async def main():
        runtime = InProcess(tmp_path, fast_rig, operator_token=TOKEN)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        message = hello(role="monitor", rid="m1")
        message["data"]["operator_token"] = TOKEN
        monitor, _, _ = await join(runtime.server.url, message)
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(5)
        await w.send("render.report", kind="frames", time_origin_us=1, world="hallway",
                     frames=[frame_record(0, 0, 0)])
        while runtime.server.telemetry.frames < 1:
            await asyncio.sleep(0.001)
        runtime.request_shutdown(process_module.PIPE_BROKE)
        while (heard := await receive(monitor))["data"].get("state") != "stopping":
            pass
        assert begun.is_set() and not go_on.is_set() and runtime.session.water._ending
        await send(monitor, {"type": "command", "t": 1, "id": "c1",
                             "data": {"action": {"endSession": {}}}})
        while (answer := await receive(monitor)).get("re") != "c1":
            pass
        go_on.set()
        while (await receive(w.ws))["data"].get("state") != "stopping":
            pass
        await w.send("render.report", kind="frames", time_origin_us=1, world="hallway",
                     frames=[frame_record(1, 0, 0)])
        await running
        return runtime, heard["data"]["reason"], answer

    runtime, reason, answer = run(main(), timeout=30)
    record = record_of(runtime.session)
    assert (record["status"], reason) == ("aborted", process_module.PIPE_BROKE[0])
    assert answer["data"] == {"code": "refused", "message": "The session is ending."}
    assert [r["frame"] for r in read_table(runtime.session.dir / "frames.tsv").rows] == [0, 1]
    assert "samples_silent" not in [alarm["data"].get("code") for alarm in record["alarms"]]


def test_task_an_agent_that_falls_for_ever_raises_an_alarm(run, tmp_path, fast_rig):
    """It has run off an open edge: events.jsonl has a fall without a landing, and somebody has to put it
    back."""
    async def script(w):
        await w.samples(3)
        await w.say("fall")
        for _ in range(600):                      # 2.4 s
            while not w.waiting:
                message = await receive(w.ws)
                if message["type"] == "sample.batch":
                    w.waiting.extend(message["data"]["samples"])
            w.last = sample = w.waiting.popleft()
            await w.send("pose.batch", world="hallway", poses=[{
                "seq": sample["seq"], "epoch": 0, "t_dev_us": sample["t_dev_us"], "x": 0.0,
                "feet_y": -1.0, "z": 0.0, "yaw": 0.0, "contact": False, "airborne": True}])
        await w.say("task_end", reason="maxDuration", trial=None)

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        await play(runtime, script)
        return record_of(runtime.session)

    [alarm] = run(main(), timeout=60)["alarms"]
    assert (alarm["reason"], alarm["data"]) == (
        "the agent has been falling for 2 s: it has run off an open edge of the world hallway, and there"
        " is no floor below it", {"code": "falls_on", "world": "hallway"})


@pytest.mark.parametrize("draws", [True, False], ids=["draws", "stands-still"])
def test_task_r5_thousands_of_events_at_one_sample_are_no_picture_that_stands_still(
        run, tmp_path, fast_rig, monkeypatch, draws):
    """A task leaves a long training block: it says so in thousands of events, and the reports of
    the frames wait behind them. The picture goes on meanwhile. If it stands still once the runtime
    has caught up, the session ends all the same."""
    for module in (telemetry, link_server):
        monkeypatch.setattr(module, "FRAMES_SILENT_S", 1.0)
    stamp = {"seq": 0, "epoch": 0, "t_dev_us": 4000, "world": "hallway"}
    said = [text for trial in range(1, 3001) for text in (
        {"kind": "trial_start", **stamp, "trial": trial, "block": "training", "params": {"stage": "training"},
         "factors": {}, "variables": {"learned": True}},
        {"kind": "trial_end", **stamp, "trial": trial, "block": "training", "outcome": "skipped", "values": {}},
        {"kind": "task_state", **stamp, "state": "next", "from": "next"})]
    assert link_errors({"type": "event", "t": 1, "data": said[0]}) == []
    texts = [json.dumps({"type": "event", "t": 1, "data": data}) for data in said]

    async def main():
        runtime = InProcess(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        one_at_a_time, still = asyncio.Lock(), asyncio.Event()

        async def beat():
            n = frames = 0
            while True:
                async with one_at_a_time:
                    await w.send("heartbeat", n=n, epoch=0)
                    if not still.is_set() and n % 5 == 0:
                        await w.send("render.report", kind="frames", time_origin_us=1, world="hallway",
                                     frames=[frame_record(frames + k, 0, 0) for k in range(12)])
                        frames += 12
                n += 1
                await asyncio.sleep(0.02)

        beating = asyncio.create_task(beat())
        await w.samples(5)
        async with one_at_a_time:          # as the motion worker does: nothing comes in between
            for text in texts:
                await w.ws.send(text)
        if not draws:
            still.set()
        caught_up = "never"
        with contextlib.suppress(ConnectionClosed):
            while runtime.server.counts["events"] < len(texts):
                await w.samples()
            caught_up = runtime.session_end
            for _ in range(1000 if not draws else 200):
                await w.samples()
            if draws:
                await w.say("task_end", reason="whenBlocksDone", trial=None)
            await w.until_the_end()
        beating.cancel()
        while not runtime.session.record.closed:
            await asyncio.sleep(0.01)
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime, caught_up

    runtime, caught_up = run(main(), timeout=60)
    record = record_of(runtime.session)
    assert caught_up is None
    if draws:
        assert (record["status"], [a for a in record["alarms"] if "picture stands still" in a["reason"]]) == ("complete", [])
    else:
        assert record["status"] == "aborted" and "its picture stands still" in record["abort_reason"]


class WaitsUntilItHasGone(InProcess):
    """Has been asked for the end of the session, and gets to it only once the scene has gone."""

    async def end_session(self, reason, graceful):
        while self.server.motion is not None:
            await asyncio.sleep(0.001)
        await super().end_session(reason, graceful)


@pytest.mark.parametrize("who", ["task", "launcher", "operator"])
def test_task_c3_a_scene_that_goes_once_the_end_was_asked_for_changes_nothing(run, tmp_path,
                                                                               fast_rig, who):
    """The launcher may close the window at the same time."""
    async def main():
        runtime = WaitsUntilItHasGone(tmp_path, fast_rig, operator_token=TOKEN)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        if who == "task":
            await w.say("task_end", reason="maxTrials", trial=None)
            reason = "the task has ended (maxTrials)"
            while runtime.session_end is None:
                await asyncio.sleep(0.001)
        else:
            reason = await ends_it(runtime, who)
        w.ws.transport.abort()
        await runtime.until("complete")
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, reason, await running

    runtime, reason, _ = run(main(), timeout=30)
    states = record_of(runtime.session)["states"]
    assert [(s["state"], s["reason"]) for s in states[-2:]] == [("stopping", reason),
                                                                 ("complete", None)]


def test_task_v4_a_shutdown_while_the_task_ends_the_session_waits_for_it(run, tmp_path, fast_rig,
                                                                         monkeypatch):
    begun, go_on = held(monkeypatch, "stop")

    async def main():
        runtime = Counting(tmp_path, fast_rig)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        await w.say("task_end", reason="maxTrials", trial=None)
        applying = asyncio.create_task(w.until_the_end())
        assert await asyncio.to_thread(begun.wait, 10)
        runtime.request_shutdown(process_module.PIPE_BROKE)
        await asyncio.sleep(0.1)
        assert not running.done()
        go_on.set()
        return runtime, await applying, await running

    runtime, code, exit_code = run(main(), timeout=30)
    assert (code, exit_code, len(runtime.ends)) == (4004, 0, 1)
    assert record_of(runtime.session)["status"] == "complete"


def test_task_v1_an_end_of_an_old_epoch_is_recorded_as_stale_and_ends_nothing(run, tmp_path,
                                                                               fast_rig):
    async def main():
        runtime = InProcess(tmp_path, fast_rig)

        async def script(w):
            await w.samples(3)
            runtime.server.advance_epoch(2)               # the runtime issued a teleport
            await w.say("trial_start", trial=1, block=None, params={}, factors={}, variables={})
            await w.say("reward", trial=1, duration_ms=70)
            await w.say("task_end", reason="maxTrials", trial=None)
            await w.samples(30)
            assert (runtime.session.state.value, runtime.session_end) == ("running", None)
            assert runtime.server.telemetry.task == {}    # nor do they say where the task is
            w.epoch = 2
            await w.say("task_end", reason="endSession", trial=None)

        return runtime, *await play(runtime, script)

    runtime, *_ = run(main(), timeout=30)
    session = runtime.session
    assert record_of(session)["status"] == "complete" and record_of(session)["alarms"] == []
    told = [e for e in events_of(session) if e["src"] == "task"]
    assert [(e["kind"], e.get("stale", False)) for e in told] == [
        ("trial_start", True), ("reward", True), ("task_end", True), ("task_end", False)]
    # Nor did the others count: no trial, and no reward to refuse
    assert read_table(session.dir / TRIALS).rows == read_log(session.dir / COMMANDS).records == []


# --- what is refused ------------------------------------------------------------------------------

def test_task_an_event_is_judged_by_its_own_kind_as_by_the_whole_schema(monkeypatch):
    """The runtime asks of an event what its kind has to have (validate._is_event), and the whole
    schema, which takes ten times as long, only if that is not right: the one must neither take nor
    turn away what the other does not."""
    judged = {True: 0, False: 0}
    for file in [*EXAMPLES.glob("invalid/event-*.json"), *EXAMPLES.glob("event--*.json")]:
        message = json.loads(file.read_text(encoding="utf-8"))
        for variant in [message, *mutations(message)[::3]]:
            whole = validate._validator(True).is_valid(variant)
            assert validate._is_event(variant) == whole, variant
            judged[whole] += 1
    assert min(judged.values()) > 100, judged
    # A number that is not finite is one wherever it stands, also where a later version adds fields
    assert [i.path for i in link_errors(message | {"x": [1e400]}, tolerant=True)] == ["/x/0"]
    monkeypatch.setattr(validate, "_validator", None)        # nobody asks it about a valid event
    for file in EXAMPLES.glob("event--*.json"):
        assert link_errors(json.loads(file.read_text(encoding="utf-8")), tolerant=True) == []


def event_in(world, kind, seq, **fields):
    message = event(kind, seq, 0, **fields)
    message["data"]["world"] = world
    return message


REFUSED = {
    "nan": ('{"type":"event","t":1,"data":{"kind":"variables","seq":1,"epoch":0,"t_dev_us":1,'
            '"world":"hallway","values":{"x":NaN}}}', "bad_json", None),
    "infinite": ('{"type":"event","t":1,"data":{"kind":"variables","seq":1,"epoch":0,"t_dev_us":1,'
                 '"world":"hallway","values":{"x":-1e999}}}', "bad_message", "/data/values/x"),
    "slash in a value": (event("variables", 1, 0, values={"cue": "left/right"}), "bad_message",
                         "/data/values/cue"),
    ".py name in a value": (event("trial_start", 1, 0, trial=1, block=None, params={},
                                  factors={"task": "hallway04.PY"}, variables={}), "bad_message",
                            "/data/factors/task"),
    "path in a fault": (event("task_fault", 1, 0, message="C:\\data\\two-worlds.json", state=None),
                        "bad_message", "/data/message"),
    "world that is no id": (event_in("open field", "land", 1), "bad_message", "/data/world"),
    "switch to no id": (event("world_switch", 1, 0, **{"from": "hallway"}, to="../field",
                              spawn="start", transition={"type": "cut"}, due_us=None),
                        "bad_message", "/data/to"),
}


@pytest.mark.parametrize("message, code, path", REFUSED.values(), ids=REFUSED)
def test_task_e2_e3_what_no_message_may_hold_is_refused(run, sim_rig_path, tmp_path, message, code,
                                                        path):
    """It is answered with an error and is in the link log only; the link goes on. The first message
    of the worker that does not validate raises an alarm, since the session's tables lack what it
    says. A monitor may not send an event at all, and nobody looks what is wrong with it."""
    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url)
        monitor, _, _ = await join(server.url, hello(role="monitor", rid="m1"))
        replies = []
        for sender in (monitor, ws, ws):
            await sender.send(message if isinstance(message, str) else json.dumps(message))
            replies.append(await receive(sender))
        await send(ws, event("task_state", 1, 0, state="run", **{"from": None}))
        await ws.send("flush")
        await receive(ws)
        await asyncio.to_thread(session.abort, "test over")
        await server.close()
        return session, replies

    session, replies = run(main())
    to_monitor = (code, path) if code == "bad_json" else ("not_permitted", None)
    assert [(reply["data"]["code"], reply["data"].get("path")) for reply in replies] == [
        to_monitor, (code, path), (code, path)]
    assert [e["kind"] for e in events_of(session) if e["src"] != "runtime"] == ["task_state"]
    logged = [r["event"] for r in link_log(session)]
    assert logged.count(code) >= 2 and to_monitor[0] in logged
    assert [(a["source"], a["data"]["path"]) for a in record_of(session)["alarms"]] == (
        [("link", path)] if code == "bad_message" else [])


def test_task_p3_a_world_nobody_switched_to_raises_one_alarm_and_loses_nothing(run, sim_rig_path,
                                                                               tmp_path):
    """The runtime does not know the worlds of the experiment, but it is told of every switch. Were
    such a message refused, one wrong name could cost the poses and trials of a whole session."""
    def pose_in(world, seq):
        return {"type": "pose.batch", "t": 1, "data": {"world": world, "poses": [pose(seq)]}}

    async def main():
        server, session = await serve(sim_rig_path, tmp_path)
        await asyncio.to_thread(session.arm)
        ws, _, _ = await join(server.url)
        for message in (
                pose_in("hallway", 0),
                event("world_switch", 0, 0, **{"from": "hallway"}, to="open_field", spawn="start",
                      transition={"type": "cut"}, due_us=None),
                pose_in("open_field", 1), event_in("hallway", "land", 1),    # both are known now
                pose_in("attic", 2), event_in("attic", "land", 2), pose_in("attic", 3),
                {"type": "render.report", "t": 1, "data": {
                    "kind": "frames", "time_origin_us": 1, "world": "cellar", "frames": [
                        {"frame": 0, "t_raf_us": 1, "t_start_us": 1, "t_end_us": 2, "epoch": 0,
                         "flags": 0}]}}):
            await send(ws, message)
        await ws.send("flush")
        assert (await receive(ws))["data"]["code"] == "bad_json"    # the first answer: none refused
        await asyncio.to_thread(session.abort, "test over")
        await server.close()
        return session

    session = run(main())
    assert [(a["source"], a["data"], a["reason"]) for a in record_of(session)["alarms"]] == [
        ("link", {"code": "unknown_world", "world": world},
         f"the motion client sent {what} of the world {world}, but the session has never switched to it")
        for world, what in (("attic", "poses"), ("cellar", "frames"))]
    assert [p["world"] for p in read_table(session.dir / "pose.tsv").rows] == [
        "hallway", "open_field", "attic", "attic"]
    assert [e["world"] for e in events_of(session) if e["kind"] == "land"] == ["hallway", "attic"]


# --- the recorder ---------------------------------------------------------------------------------

@pytest.fixture
def rec(tmp_path):
    recorder = SessionRecorder(FileWriter(tmp_path), n_axes=3)
    recorder.folder = tmp_path
    yield recorder
    recorder.close()


def told(recorder, kind, seq, world="hallway", stale=False, **fields):
    recorder.motion_event({"kind": kind, "seq": seq, "epoch": 0, "t_dev_us": 4000 * seq,
                           "world": world, **fields}, stale=stale)


def start(recorder, trial, seq, world="hallway", **options):
    told(recorder, "trial_start", seq, world, trial=trial, block=None, params={}, factors={},
         variables={}, **options)


def end(recorder, trial, seq, world="hallway", outcome="rewarded", **options):
    told(recorder, "trial_end", seq, world, trial=trial, block=None, outcome=outcome, values={},
         **options)


def test_task_every_kind_of_event_has_its_source_and_is_recorded_whole(rec):
    """A kind that is new in the schema must be put with the task, with the motion core or, if the
    motion worker does not send it, with the runtime."""
    known = LINK_SCHEMAS["event.schema.json"]["$defs"]["data"]["properties"]["kind"]["enum"]
    assert [kind for kind in known if kind not in (*TASK_EVENTS, *RUNTIME_EVENTS)] == [
        "zone", "fall", "land", "teleport_applied", "seq_gap", "guard", "walker"]
    assert {*TASK_EVENTS, *RUNTIME_EVENTS} < set(known)
    examples = [json.loads(path.read_text(encoding="utf-8"))["data"]
                for path in sorted(EXAMPLES.glob("event--*.json"))]
    examples = [data for data in examples if data["kind"] not in RUNTIME_EVENTS]
    for data in examples:
        rec.motion_event(data, t_host_ns=7)
    rec.close()
    logged = read_log(rec.folder / EVENTS).records
    assert [{name: e[name] for name in STAMP} | e.get("data", {}) for e in logged] == examples
    assert [e["src"] for e in logged] == ["task" if data["kind"] in TASK_EVENTS else "motion"
                                          for data in examples]


def test_task_a_trial_that_starts_twice_counts_once(rec):
    """Its row is that of the first start and the first end, whose word for the world counts."""
    start(rec, 1, seq=10)
    start(rec, 1, seq=20, world="attic")
    end(rec, 1, seq=30, world="open_field")
    start(rec, 1, seq=40)
    end(rec, 1, seq=50, outcome="timeUp")
    summary = rec.close()
    [trial] = read_table(rec.folder / TRIALS).rows
    assert (trial["start_seq"], trial["end_seq"], trial["world"], trial["outcome"]) == (
        10, 30, "open_field", "rewarded")
    assert summary["trial_warnings"] == 3
    assert len(read_log(rec.folder / EVENTS).records) == 5       # what was said stays in the log


def test_task_an_open_trial_took_place_where_it_was_sent_as_it_started(rec):
    """A later switch does not move it (link protocol, V1); nor does one that is stale."""
    def switch(seq, to, **options):
        told(rec, "world_switch", seq, **{"from": "hallway"}, to=to, spawn="start",
             transition={"type": "cut"}, due_us=None, **options)

    switch(5, "attic")                       # no trial is open yet
    start(rec, 1, seq=5)
    switch(5, "cellar")
    switch(5, "open_field")
    switch(5, "attic", stale=True)
    switch(9, "attic")
    start(rec, 2, seq=9, stale=True)
    end(rec, 1, seq=9, stale=True)
    rec.close()
    [trial] = read_table(rec.folder / TRIALS).rows
    assert (trial["trial"], trial["world"], trial["ended"]) == (1, "open_field", False)


@pytest.mark.parametrize("kind, fields, message", [
    ("trial_start", {"trial": 1, "block": "two words"}, "block"),
    ("trial_start", {"trial": 1, "block": None, "world": "open field"}, "world"),
    ("trial_start", {"trial": 1, "block": None, "world": None}, "needs the stamp"),
    ("trial_start", {"trial": 1.5, "block": None}, "data.trial"),
    ("trial_end", {"trial": 1, "block": None}, "no outcome"),
    ("trial_end", {"trial": 1, "block": None, "outcome": "a\tb"}, "outcome"),
    ("trial_end", {"trial": 1, "block": None, "outcome": None, "values": [1]}, "values"),
    ("trial_end", {"trial": 1, "block": None, "outcome": None, "values": {"x": float("inf")}},
     "not recordable"),
    ("world_switch", {"to": "a\nb"}, "world"),
    ("variables", {"values": {"x": float("nan")}}, "not recordable"),
])
def test_task_an_event_that_cannot_be_recorded_is_refused_at_once(rec, kind, fields, message):
    """The rows of trials.tsv are written later: a bad cell would then take all that are left."""
    with pytest.raises(RecordError, match=message):
        rec.motion_event({"kind": kind, "seq": 1, "epoch": 0, "t_dev_us": 4000, "world": "hallway",
                          **fields})
    assert rec.close()["files"][EVENTS]["rows"] == 0


def test_task_a_reward_before_the_session_is_armed_stops_nothing(caplog):
    """There is no valve yet, and nothing that could record it."""
    session = Session()
    asked = {"trial": 1, "seq": 2, "epoch": 0, "t_dev_us": 2, "volume_ul": 4.5}
    assert session.reward(asked, 6) == (0, "The session has not started yet.")
    assert "a reward before the session was armed is refused" in caplog.text
    assert session.alarms == []
