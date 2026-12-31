"""An operator acts in a running session (link protocol, C6 and section 13): their monitor sends a
command, and the runtime (threemaze/link/server.py) does it, refuses it or has the motion worker do
it.

The clients are real sockets on a free port, the rig is the simulated one, and the motion worker is
a stand-in that answers as each test wants: at once, late, wrongly, twice or never. Every message of
the runtime is validated (E4). The test names carry the rule ids of SPEC.md.
"""
import asyncio
import contextlib
import hmac
import itertools
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
from random import Random

import pytest
from websockets.exceptions import ConnectionClosed

from test_link import (EXAMPLES, WORLD, client, event, example, hello, join, link_log, pose,
                       receive, send, serve)
from test_link_recording import events_of, record_of
from test_process import CLOCK, READY, REPO, SIM_RIG, InProcess, alarms
from test_task_session import StandIn, held
from threemaze.devices.sim.model import SimDevice
from threemaze.link import LinkServer
from threemaze.link.server import ANSWER_S, MAX_WAITING
from threemaze.link.validate import link_errors
from threemaze.record import read_log, read_table
from threemaze.record.formats import COMMANDS, TRIALS
from threemaze.runtime import Session, process as process_module

TOKEN = "5ec4e7000000000000000000ba5eba11"
WRONG = "bad00000000000000000000000000bad"
TOKEN_ENV = process_module.OPERATOR_TOKEN_ENV
TELEPORT, NOTE, MARK, END = ({"teleport": "start"}, {"note": {"text": "Cable came loose."}},
                             {"mark": {}}, {"endSession": {}})
LOOK_ON = "This monitor may only look on: its hello did not bring the operator's token."
NOBODY_KNOWS = "nobody knows whether this was done."


# --- the clients ----------------------------------------------------------------------------------

def now_us():
    return time.perf_counter_ns() // 1000


class Peer:
    """A client that takes what the runtime sends as it comes."""

    def __init__(self, ws, welcome):
        self.ws, self.welcome, self.got = ws, welcome, []
        self.name = welcome["client_id"]
        self.reading = asyncio.create_task(self._read())

    async def _read(self):
        with contextlib.suppress(ConnectionClosed):
            while True:
                message = json.loads(await self.ws.recv())
                assert link_errors(message) == [], message
                self.got.append(message)

    async def until(self, wanted, timeout=5.0):
        """The first message, of those that have come or will, for which wanted(message) holds."""
        end = time.monotonic() + timeout
        while True:
            for message in self.got:
                if wanted(message):
                    return message
            if self.reading.done():
                self.reading.result()    # says what was wrong with the last message
                raise AssertionError(f"{self.name}: the connection closed")
            assert time.monotonic() < end, f"{self.name}: nothing like it in {timeout} s"
            await asyncio.sleep(0.002)

    def of(self, *types):
        return [m for m in self.got if m["type"] in types]

    async def through(self):
        """Everything it has sent has been handled: the runtime answers this, which is no JSON, last."""
        def answers():
            return sum(m["data"]["code"] == "bad_json" for m in self.of("error"))

        before = answers()
        await self.ws.send("flush")
        await self.until(lambda m: answers() > before)

    async def leave(self):
        await self.ws.close()
        await self.reading


class Monitor(Peer):
    """A monitor that asks for actions, under the ids c0, c1 and so on unless it is told one. What it
    sends has been late_us on its way."""

    asked = late_us = 0

    async def ask(self, action, rid=None, **more):
        rid, self.asked = rid or f"c{self.asked}", self.asked + 1
        await send(self.ws, {"type": "command", "t": now_us() - self.late_us, "id": rid,
                             "data": {"action": action, **more}})
        return rid

    async def answer(self, rid, timeout=5.0):
        """The answer to a request: ("done", applied_seq) or (the code, the sentence)."""
        message = await self.until(lambda m: m.get("re") == rid, timeout)
        if message["type"] == "ack":
            return "done", message["data"].get("applied_seq")
        return message["data"]["code"], message["data"]["message"]

    async def does(self, action, **more):
        return await self.answer(await self.ask(action, **more))

    def answered(self):
        """The ids of the answers it got, in the order in which they came."""
        return [m["re"] for m in self.of("ack", "error") if "re" in m]


class Worker(Peer):
    """The motion worker: it answers a command when the test says so, and not by itself."""

    async def command(self, n=0):
        """The n-th command it got."""
        await self.until(lambda m: len(self.of("command")) > n)
        return self.of("command")[n]

    async def did(self, command, seq):
        await send(self.ws, {"type": "ack", "t": 1, "re": command["id"],
                             "data": {"applied_seq": seq}})

    async def refuses(self, command, message, code="refused"):
        await send(self.ws, {"type": "error", "t": 1, "re": command["id"],
                             "data": {"code": code, "message": message}})

    async def poses(self, *seqs, epoch=0):
        await send(self.ws, {"type": "pose.batch", "t": 1, "data": {
            "world": WORLD, "poses": [pose(seq, epoch) for seq in seqs]}})


async def monitor(server, token=TOKEN):
    message = {**hello(role="monitor", rid="hello"), "t": now_us()}
    if token is not None:
        message["data"]["operator_token"] = token
    ws, welcome, _ = await join(server.url, message)
    return Monitor(ws, welcome["data"])


@contextlib.asynccontextmanager
async def running(rig, tmp_path, **options):
    """A session that runs: its link server, itself, its motion worker and an operator's monitor. It
    ends with the block, unless it has ended before."""
    server, session = await serve(rig, tmp_path, operator_token=TOKEN, **options)
    try:
        await asyncio.to_thread(session.arm)
        ws, welcome, _ = await join(server.url)
        w = Worker(ws, welcome["data"])
        await asyncio.to_thread(session.start)
        yield server, session, w, await monitor(server)
        if not session.state.final:
            await asyncio.to_thread(session.stop)
    finally:
        await server.close()


def requests(session):
    """What events.jsonl says of the requests of operators: (seq, data) of every row."""
    return [(e.get("seq"), e["data"]) for e in events_of(session)
            if (e["src"], e["kind"]) == ("operator", "command")]


def outcomes(session):
    return [(data["client"], data["id"], data["outcome"]) for _, data in requests(session)]


# --- who may operate (C6) -------------------------------------------------------------------------

def test_operator_c6_who_has_the_token_may_act_and_every_other_monitor_sees_the_same(
        run, sim_rig_path, tmp_path):
    def has_all(message):
        return {"pose", "sample_age_us"} <= message["data"].get("telemetry", {}).keys()

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await w.poses(0)
            others = [await monitor(server, token) for token in (None, WRONG)]
            answers = [await m.does(action) for m in others for action in (TELEPORT, NOTE, END)]
            for m in (operator, *others):
                await m.until(has_all)
            assert w.of("command") == [] and session.state.value == "running"
            # An answer given at once is sent before the next message is read, so that nothing piles
            # up for a page that floods the port: the one task of each is its heartbeat
            assert [len(server.clients[m.name].tasks) for m in others] == [1, 1]
            return session, operator, others, answers

    session, operator, others, answers = run(main())
    assert [m.welcome["operator"] for m in (operator, *others)] == [True, False, False]
    assert answers == [("refused", LOOK_ON)] * 6

    def seen(m):
        welcome = {name: value for name, value in m.welcome.items()
                   if name not in ("operator", "client_id")}
        state = next(s["data"] for s in m.of("session.state") if has_all(s))
        return welcome, state["state"], state["session"], state["telemetry"].keys()

    assert seen(others[0]) == seen(others[1]) == seen(operator)
    assert outcomes(session) == [(m.name, f"c{i}", "refused") for m in others for i in range(3)]


def test_operator_c6_without_a_token_nobody_may_act(run, sim_rig_path, tmp_path):
    async def main():
        server, _ = await serve(sim_rig_path, tmp_path)
        m = await monitor(server)
        answer = await m.does(NOTE)
        await server.close()
        return m.welcome["operator"], answer

    assert run(main()) == (False, (
        "refused", "Nobody may operate this session: the rig runtime was started without an"
                   " operator's token."))


def test_operator_c6_a_motion_client_with_the_token_is_no_operator(run, sim_rig_path, tmp_path):
    async def main():
        server, _ = await serve(sim_rig_path, tmp_path, operator_token=TOKEN)
        message = hello()
        message["data"]["operator_token"] = TOKEN
        ws, welcome, _ = await join(server.url, message)
        await send(ws, {"type": "command", "t": 1, "id": "c1", "data": {"action": TELEPORT}})
        error, operates = await receive(ws), server.motion.operator
        await ws.close()
        await server.close()
        return welcome["data"], error, operates

    welcome, error, operates = run(main())
    assert "operator" not in welcome and not operates
    assert (error["re"], error["data"]["code"]) == ("c1", "not_permitted")


def test_operator_c6_the_token_is_compared_in_constant_time(run, sim_rig_path, tmp_path,
                                                            monkeypatch):
    compared, compare = [], hmac.compare_digest

    def spy(given, wanted):
        compared.append((given, wanted))
        return compare(given, wanted)

    monkeypatch.setattr(hmac, "compare_digest", spy)

    async def main():
        server, _ = await serve(sim_rig_path, tmp_path, operator_token=TOKEN)
        for token in (TOKEN, WRONG):
            await (await monitor(server, token)).leave()
        await server.close()

    run(main())
    assert compared == [(token.encode(), TOKEN.encode()) for token in (TOKEN, WRONG)]


def test_operator_c6_nobody_writes_a_line_of_their_own_into_the_log(run, sim_rig_path, tmp_path,
                                                                    caplog):
    """The launcher reads what the runtime prints line by line, and a page can say why it leaves."""
    caplog.set_level(logging.INFO, logger="threemaze")

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            page = await monitor(server, None)
            await page.ws.close(4000, "bye\r\nWebSocket server ready on port 6666\u2028")
            while page.name in server.clients:
                await asyncio.sleep(0.01)
            return session, page

    session, page = run(main())
    assert f"link: {page.name} closed (4000: bye  WebSocket server ready on port 6666)" in [
        r.getMessage() for r in caplog.records]
    assert all(len(r.getMessage().splitlines()) == 1 for r in caplog.records)


def written(folder):
    """Every file of a session folder, as text."""
    files = [path for path in folder.rglob("*") if path.is_file()]
    assert len(files) > 10
    return {path.name: path.read_text(encoding="utf-8") for path in files}


def test_operator_c6_no_token_is_in_a_file_a_log_line_or_a_message(run, sim_rig_path, tmp_path,
                                                                   caplog):
    """Not the right one nor a wrong one, nor one with a slip in it: brought by a hello, put in the
    wrong place, in a hello that comes too late, or in what an operator writes."""
    caplog.set_level(logging.DEBUG, logger="threemaze")
    capitals = TOKEN.upper()

    def changed(rid="h", role="monitor", **fields):
        message = hello(role=role, rid=rid)
        message["data"].update(fields)
        return message

    no_tokens = (capitals, f"{TOKEN} ", [TOKEN], {"x": TOKEN})
    bad_hellos = [
        *(changed(operator_token=token) for token in no_tokens), changed(token=capitals),
        *({**hello(role="monitor"), "data": [token]} for token in (TOKEN, capitals)),
        changed(role=TOKEN), changed(client=TOKEN), changed(versions={"x": [TOKEN]}),
        changed(role="motion", session=TOKEN)]

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            said = []
            for message in bad_hellos:
                async with client(server.url) as ws:
                    await send(ws, message)
                    said.append(await receive(ws))
            also = await join(server.url, changed(token=TOKEN, operator_token=WRONG))
            await also[0].close()
            # Properties that no version knows are no mistake (E5), and may be a slip
            for slip in ({"operatorToken": TOKEN}, {"auth": {"operator_token": TOKEN}},
                         {"session": TOKEN}):
                await (await join(server.url, changed(**slip)))[0].close()
            other = await monitor(server, WRONG)
            for m in (operator, other):
                await m.ask({"note": {"text": f"my token is {TOKEN}"}})
                late = changed(rid="again", operator_token=TOKEN)
                await send(m.ws, late)                                    # not permitted
                late["data"]["version"] = 1.0
                await send(m.ws, late)                                    # does not validate
                await send(m.ws, {"type": "later", "t": 1, "id": TOKEN, "data": {}})
                await send(m.ws, {"type": "error", "t": 1, "data": {
                    "code": "internal", "message": f"what is {TOKEN}?"}})
                await m.ws.send(f"{TOKEN} is no JSON")
                await m.through()
            await other.ws.close(4000, f"bye, {TOKEN}")
            await asyncio.sleep(0.15)                                     # and some telemetry
            return session, said, also, operator, other

    session, said, also, operator, other = run(main())
    assert [m["data"]["code"] for m in said] == ["bad_message"] * 10 + ["session_mismatch"]
    assert [m["data"]["path"] for m in said[:5]] == ["/data/operator_token"] * 4 + ["/data/token"]
    texts = {**written(session.dir), "the log": caplog.text,
             "the messages": json.dumps([said, also[1:], operator.got, other.got])}
    assert "asked for note: done" in texts["the log"]
    for where, text in texts.items():
        for secret in (TOKEN, capitals, WRONG):
            assert secret not in text, where
    assert requests(session)[0][1]["action"] == {"note": {"text": f"my token is {'0' * 32}"}}


# --- what the runtime does itself (O2) ------------------------------------------------------------

def test_operator_o2_a_note_and_a_mark_are_rows_of_the_log(run, sim_rig_path, tmp_path):
    note = {"note": {"text": "It's fixed, 3 \u00b5l lost?"}}
    label = {"mark": {"label": "grooming"}}

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            answers = [await operator.does(MARK)]        # before the first pose
            await w.poses(0, 1, 2)
            await w.through()
            answers += [await operator.does(action) for action in (note, label)]
            assert w.of("command") == []
            return session, operator, answers

    session, operator, answers = run(main())
    assert answers == [("done", None), ("done", 2), ("done", 2)]
    rows = [e for e in events_of(session) if e["src"] == "operator"]
    assert rows == [{"t_host_ns": e["t_host_ns"], "src": "operator", "kind": "command", **seq,
                     "data": {"client": operator.name, "id": rid, "action": action,
                              "outcome": "done"}}
                    for e, rid, action, seq in zip(rows, ("c0", "c1", "c2"), (MARK, note, label),
                                                   ({}, {"seq": 2}, {"seq": 2}), strict=True)]
    # ... each with the time at which it reached the runtime
    assert [e["t_host_ns"] for e in rows] == [
        r["t_ns"] for r in link_log(session) if r["event"] == "command"]


@pytest.mark.parametrize("then", ["nothing", "the task ends", "the launcher shuts down"])
def test_operator_o2_ends_the_session_as_its_launcher_does(run, tmp_path, fast_rig, monkeypatch,
                                                           then):
    """Complete, and the reason names who it was; what else would end it meanwhile changes nothing.
    The runtime goes on serving the last state until it is told to shut down."""
    begun, go_on = held(monkeypatch, "stop")

    async def main():
        runtime = InProcess(tmp_path, fast_rig, operator_token=TOKEN)
        process = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        m = await monitor(runtime.server)
        answers = [await m.does(END)]
        assert await asyncio.to_thread(begun.wait, 10)
        assert runtime.session.state.value == "running"
        answers += [await m.does(MARK), await m.does(END)]
        if then == "the task ends":
            await w.say("task_end", reason="maxTrials", trial=None)
            while runtime.server.counts["events"] == 0:
                await asyncio.sleep(0.01)
        elif then == "the launcher shuts down":
            runtime.request_shutdown(process_module.SHUTDOWN)
        go_on.set()
        code = await w.until_the_end()
        if then != "the launcher shuts down":
            while not runtime.session.record.closed:
                await asyncio.sleep(0.01)
            answers.append(await m.does(TELEPORT))
            runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime.session, m, answers, code, await process

    session, m, answers, code, exit_code = run(main(), timeout=30)
    record, who = record_of(session), f"an operator ended the session ({m.name})"
    assert (record["status"], code, exit_code, record["alarms"]) == ("complete", 4004, 0, [])
    assert [(s["state"], s["reason"]) for s in record["states"]][-3:] == [
        ("running", None), ("stopping", who), ("complete", None)]
    assert [e["data"] for e in events_of(session) if e["kind"] == "state"][-2:] == [
        {"state": "stopping", "reason": who}, {"state": "complete"}]
    assert {s["data"]["reason"] for s in m.of("session.state")
            if s["data"]["state"] == "stopping"} == {who}
    # From the first request on the session is ending (O3); once its files are closed no row comes
    [(done, seq), *others] = answers
    assert done == "done" and seq >= 2
    assert others == [("refused", "The session is ending.")] * 2 + (
        [("refused", "The session has ended.")] if then != "the launcher shuts down" else [])
    assert outcomes(session) == [(m.name, "c0", "done"), (m.name, "c1", "refused"),
                                 (m.name, "c2", "refused")]
    assert session.files.late == 0
    # The agent moved on until then: a pose for every sample
    assert [p["seq"] for p in read_table(session.dir / "pose.tsv").rows] == [
        s["seq"] for s in read_table(session.dir / "samples.tsv").rows]


async def begins_a_trial(w):
    """Three samples, and the first trial at the last of them."""
    await w.poses(0, 1, 2)
    await send(w.ws, event("trial_start", 2, 0, trial=1, block=None, params={}, factors={},
                           variables={}))
    await w.through()


def ack(m, rid):
    """The whole of the answer to a request that was done."""
    [message] = [message for message in m.of("ack", "error") if message.get("re") == rid]
    return message["data"]


@pytest.fixture
def flushing_rig(sim_rig_data, write_rig):
    """rigs/sim.json with a limit for flushing the line, and with a calibration of its valve."""
    sim_rig_data["safety"]["prime"] = {"maxPulseMs": 3000}
    sim_rig_data["calibration"]["valve"] = {"points": [[30, 1.9], [70, 4.6]]}
    return write_rig(sim_rig_data)


def test_operator_o2_water_is_answered_once_the_valve_has_closed(run, flushing_rig, tmp_path):
    """With its number, how long the valve was open and the sample after which it was asked for. It
    counts as the operator's, and in no trial's own count: the trial only says that they had a hand
    in it."""
    async def main():
        async with running(flushing_rig, tmp_path) as (server, session, w, operator):
            await begins_a_trial(w)
            asked = [await operator.ask({"reward": {"durationMs": 200}})]
            # Nothing waits for the valve meanwhile, and a second pulse is refused
            assert await operator.does(NOTE) == ("done", 2)
            assert await operator.does({"reward": {"durationMs": 70}}) == (
                "refused", "The valve is busy with another pulse.")
            assert operator.answered() == ["c1", "c2"]
            for action in ({"reward": {"volumeUl": 4.6}}, {"prime": {"durationMs": 500}}):
                await operator.answer(asked[-1])
                await asyncio.sleep(0.4)                  # the rig keeps 250 ms between two
                asked.append(await operator.ask(action))
            await operator.answer(asked[-1])
            # The motion worker hears nothing of any of it, although it gets the other numbers
            told = [m["data"] for m in w.got]
            assert not [one for one in told if one.keys() & {"action", "cmd_id"}]
            numbers = set().union(*(one.get("telemetry", {}).keys() for one in told))
            assert "samples" in numbers
            assert not numbers & {"valve", "water", "water_limits", "rewards_acknowledged"}
            n = len(operator.got)
            state = await operator.until(
                lambda m: "telemetry" in m["data"] and m in operator.got[n:])
            return session, operator, asked, state["data"]["telemetry"]

    session, operator, asked, numbers = run(main())
    assert [ack(operator, rid) for rid in asked] == [
        {"applied_seq": 2, "cmd_id": cmd_id, "outcome": "done", "width_us": width_us}
        for cmd_id, width_us in ((1, 200_000), (3, 70_000), (4, 500_000))]
    assert numbers["valve"] == {"available": True, "open": False}
    # The calibration does not reach as far as 200 ms, so nobody knows how much came in all
    assert numbers["water"] == {"open_us": 270_000, "rewards": 0, "manual": 2}
    # What a person can still give: the flush counts for it, too
    assert numbers["water_limits"] == {"longest_us": 300_000, "gap_us": 250_000, "most_us": 60_000_000,
                                       "left_us": 59_230_000, "volumes_ul": [1.9, 4.6]}
    # events.jsonl: what was asked for, with its number in commands.jsonl
    rows = {data["id"]: (seq, data) for seq, data in requests(session)}
    assert [(rows[rid][0], rows[rid][1]["cmd_id"], rows[rid][1]["outcome"]) for rid in asked] == [
        (2, 1, "done"), (2, 3, "done"), (2, 4, "done")]
    commands = read_log(session.dir / COMMANDS).records
    wanted = {c["cmd_id"]: c for c in commands if c["kind"] == "request"}
    assert [(c["src"], c["action"], c["seq"], c["width_us"], c["data"], "trial" in c)
            for c in wanted.values()] == [
        ("operator", "reward", 2, 200_000, {"source": "operator"}, False),
        ("operator", "reward", 2, 70_000, {"source": "operator"}, False),
        ("operator", "reward", 2, 70_000, {"source": "operator", "volume_ul": 4.6}, False),
        ("operator", "prime", 2, 500_000, {"source": "operator"}, False)]
    assert {c["cmd_id"]: c["outcome"] for c in commands if c["kind"] == "outcome"} == {
        1: "done", 2: "refused", 3: "done", 4: "done"}
    [trial] = read_table(session.dir / TRIALS).rows
    assert trial["operator"] and [trial[name] for name in (
        "rewards_requested", "reward_requested_us", "rewards_done", "rewards_refused",
        "reward_delivered_us")] == [0] * 5
    assert numbers["rewards_acknowledged"] == 2 and alarms(record_of(session)) == []
    assert record_of(session)["recording"]["rewards_outside_trials"] == 0


@pytest.mark.parametrize("action, why", [
    ({"reward": {"volumeUl": 4.5}}, "The rig file has no calibration of the valve, so nobody "),
    ({"reward": {"durationMs": {"param": "rewardMs"}}}, 'Only the task knows its value "rewardMs"'),
    ({"reward": {"durationMs": 60_000}}, "A pulse of 60 s is too long for this rig, whose valve "),
    ({"reward": {"durationMs": 1e308}}, "A pulse of 9007199254.74"),
    ({"prime": {"durationMs": 1}}, "The rig file does not say how long the line may be flushed: "),
])
def test_operator_o3_water_that_the_rig_does_not_give_is_refused_in_words(run, sim_rig_path,
                                                                        tmp_path, action, why):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await begins_a_trial(w)
            return session, await operator.does(action)

    session, (code, said) = run(main())
    assert code == "refused" and said.startswith(why)
    [(_, row)] = requests(session)
    assert (row["outcome"], row["reason"], row["cmd_id"]) == ("refused", said, 1)
    assert "pulse" not in (session.dir / "sim" / "valve.jsonl").read_text(encoding="utf-8")
    assert not [a for a in record_of(session)["alarms"] if a["source"] != "link"]


def test_operator_o3_water_before_the_first_sample_is_refused(run, sim_rig_path, tmp_path):
    """Nobody could say later where in the session it was."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            return session, await operator.does({"reward": {"durationMs": 70}})

    session, answer = run(main())
    assert answer == ("refused", "The first sample has not come yet, and nobody could say later"
                                 " when this was.")
    assert read_log(session.dir / COMMANDS).records == []
    assert outcomes(session)[0][-1] == "refused"


def test_operator_the_end_of_the_session_cuts_their_water_short_and_says_so(run, sim_rig_path,
                                                                          tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await begins_a_trial(w)
            rid = await operator.ask({"reward": {"durationMs": 300}})
            await operator.until(
                lambda m: m["data"].get("telemetry", {}).get("valve", {}).get("open"))
            await asyncio.to_thread(session.stop)
            await operator.answer(rid)
            return session, ack(operator, rid)

    session, answer = run(main())
    assert answer["outcome"] == "truncated" and 0 < answer["width_us"] < 299_000
    [(seq, row)] = requests(session)
    assert (seq, row["outcome"]) == (2, "done")
    assert row["reason"] == "The session ended during the pulse."
    assert session.water.telemetry() == {
        "valve": {"available": True, "open": False},
        "water": {"open_us": answer["width_us"], "rewards": 0, "manual": 0}}


def test_operator_o5_nobody_knows_what_became_of_it(run, sim_rig_path, tmp_path, monkeypatch):
    """The device says nothing of the pulse. It closes the valve when it is told to, so that is not
    in doubt, but how much water came is."""
    monkeypatch.setattr(SimDevice, "_finish_pulse",
                        lambda self, channel, t_off, reason: self._pulses.pop(channel))

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await begins_a_trial(w)
            rid = await operator.ask({"reward": {"durationMs": 20}})
            # Its id is taken until the answer has come (O4)
            await operator.ask(NOTE, rid=rid)
            answer = await operator.answer(rid)
            return session, operator, answer

    session, operator, answer = run(main())
    assert answer == ("no_answer", "Nobody knows how much water came: the device did not say what"
                                   " became of it.")
    [taken] = [m["data"] for m in operator.of("error") if "re" not in m]
    assert taken["message"] == "A request with the id c0 still waits for its answer."
    assert [(c, o) for c, _, o in outcomes(session)] == [(operator.name, "refused"),
                                                         (operator.name, "no_answer")]
    assert [(a["reason"], a["data"]) for a in record_of(session)["alarms"]
            if a["source"] == "reward"] == [
        (answer[1], {"code": "water_unknown", "cmd_id": 1, "seq": 2})]


def test_operator_the_worker_that_goes_takes_no_answer_of_the_valve_with_it(run, sim_rig_path,
                                                                          tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await begins_a_trial(w)
            water = await operator.ask({"reward": {"durationMs": 200}})
            step = await operator.ask(TELEPORT)
            await w.command()
            await w.leave()
            return await operator.answer(step), await operator.answer(water)

    step, water = run(main())
    assert step[0] == "no_answer" and water == ("done", 2)


def test_operator_only_the_runtime_says_what_came_of_an_output(run, sim_rig_path, tmp_path):
    """The event of kind output goes to monitors. The motion worker cannot say that water came."""
    said = example("event--output.json")

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await send(w.ws, said)
            error = await w.until(lambda m: m["type"] == "error")
            return session, error["data"]

    session, error = run(main())
    assert (error["code"], error["message"]) == (
        "not_permitted", "a motion client does not send what the runtime alone can say")
    assert not [e for e in events_of(session) if e["kind"] == "output"]


def test_operator_o2_what_the_runtime_does_itself_waits_for_nothing(run, sim_rig_path, tmp_path):
    """The end of the session, say, would come now and not after that sample, or in another trial."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            return [await operator.does(action, **when)
                    for action in (END, NOTE, {"reward": {"durationMs": 70}},
                                   {"prime": {"durationMs": 70}})
                    for when in ({"apply_seq": 10**6}, {"trial": 1})], session.state.value

    answers, state = run(main())
    assert answers == [("refused", "Only what the motion worker does can wait for a sample or be"
                                   " meant for one trial.")] * 8
    assert state == "running"


def test_operator_o2_a_note_is_recorded_as_it_was_typed(run, sim_rig_path, tmp_path):
    """A person's own words, which the runtime only writes down: no character of them is refused or
    replaced, half an emoji included."""
    typed = ['1/2 dose', '\u6362\u4e86 A/B \u55b7\u5634', 'D:\\\\data\\\\setup.py', '"slow" \U0001f42d', 'cut \ud83d']

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            return session, [await operator.does({"note": {"text": words}}) for words in typed]

    session, answers = run(main())
    assert [answer for answer, _ in answers] == ["done"] * len(typed)
    notes = [e["data"]["action"]["note"]["text"] for e in events_of(session)
             if e["src"] == "operator"]
    assert notes == typed


def test_operator_o2_the_end_is_for_whoever_runs_the_session(run, sim_rig_path, tmp_path):
    """The link server ends no session itself (on_link_end). Where nobody listens it does not say
    that it did."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            return await operator.does(END), await operator.does(MARK)

    assert run(main()) == (("refused", "Nothing here can end the session."), ("done", None))


# --- what the motion worker does (O2) -------------------------------------------------------------

def test_operator_o2_the_motion_worker_gets_the_others_as_they_were_asked_for(run, sim_rig_path,
                                                                              tmp_path):
    """Every action of the protocol's examples, in the order in which they came, under ids of the
    runtime's own; each answer goes back to its request, in whichever order they come."""
    asked = [example(path.name)["data"] for path in sorted(EXAMPLES.glob("command--*.json"))]
    asked = [data for data in asked
             if not {"note", "mark", "reward", "prime", "endSession", "drive", "walker"} & set(data["action"])]
    assert len({name for data in asked for name in data["action"]}) == 8

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            answers = []
            for first in range(0, len(asked), MAX_WAITING):
                rids = [await operator.ask(**data) for data in asked[first:first + MAX_WAITING]]
                for i in reversed(range(first, first + len(rids))):
                    await w.did(await w.command(i), 100 + i)
                answers += [await operator.answer(rid) for rid in rids]
            return session, operator, w.of("command"), answers

    session, operator, got, answers = run(main())
    assert [m["data"] for m in got] == asked
    assert [m["id"] for m in got] == [f"op-{i}" for i in range(1, len(asked) + 1)]
    assert answers == [("done", 100 + i) for i in range(len(asked))]
    assert sorted(requests(session), key=lambda row: row[0]) == [
        (100 + i, {"client": operator.name, "id": f"c{i}", **data, "outcome": "done"})
        for i, data in enumerate(asked)]
    # The link log has both ends of the way
    assert [(r["client"], r["message"]["id"], r["sent_as"]) for r in link_log(session)
            if r["event"] == "command"] == [
        (operator.name, f"c{i}", f"op-{i + 1}") for i in range(len(asked))]


def test_operator_o2_half_a_character_in_a_text_reaches_the_motion_worker(run, sim_rig_path,
                                                                          tmp_path):
    """JavaScript cuts a text in the middle of an emoji, and JSON can say so. UTF-8 cannot, and
    websockets drops the connection of whom it is to send such a text to."""
    cut = {"set": {"word": "all well \ud83d"}}

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            rid = await operator.ask(cut)
            command = await w.command()
            await w.did(command, 3)
            return session, command["data"]["action"], await operator.answer(rid)

    session, got, answer = run(main())
    assert got == cut and answer == ("done", 3)
    assert [data["action"] for _, data in requests(session)] == [cut]
    assert alarms(record_of(session)) == []


def test_operator_o2_what_an_action_caused_is_recorded_before_its_row_whatever_the_epoch(
        run, sim_rig_path, tmp_path):
    """The task moves the agent between the request and its answer, and the action does so again:
    the epochs go on, nothing of it is stale, and the row stands behind what came of it."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await w.poses(0, 1)
            rid = await operator.ask(TELEPORT)
            command = await w.command()
            place = {"x": 0.0, "feet_y": 0.0, "z": 0.0, "yaw": 0.0, "spawn": "start"}
            await send(w.ws, event("teleport_applied", 1, 1, **place))
            await w.poses(2, epoch=1)
            await send(w.ws, event("teleport_applied", 2, 2, source="operator", **place))
            await w.did(command, 2)
            return session, server, await operator.answer(rid)

    session, server, answer = run(main())
    assert answer == ("done", 2) and (server.epoch, server.counts["stale_events"]) == (2, 0)
    told = [(e["src"], e["seq"], e.get("epoch"), e["data"].get("source"))
            for e in events_of(session) if e["src"] in ("motion", "operator")]
    assert told == [("motion", 1, 1, None), ("motion", 2, 2, "operator"),
                    ("operator", 2, None, None)]


@pytest.mark.parametrize("code, sentence, outcome", [
    ("refused", 'The world "hallway" has no spawn "roof".', "refused"),
    ("unknown_type", "this motion client does not know the type command", "refused"),
    ("internal", "a bug", "no_answer"), ("internal", "a long bug " * 45, "no_answer")])
def test_operator_q1_what_the_motion_worker_says_against_it_reaches_who_asked(
        run, sim_rig_path, tmp_path, code, sentence, outcome):
    """A worker that failed on it does not know how far it came, so nobody does (O5)."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            rid = await operator.ask({"teleport": "roof"})
            await w.refuses(await w.command(), sentence, code)
            return session, server, await operator.answer(rid)

    session, server, answer = run(main())
    if outcome == "no_answer":
        sentence = f"The motion worker failed on it ({sentence[:300]}): {NOBODY_KNOWS}"
    assert answer == (outcome, sentence)
    [(seq, data)] = requests(session)
    assert (seq, data["outcome"], data["reason"]) == (None, outcome, sentence)
    assert server.counts["client_errors"] == 0


# --- no answer (O5), and never twice (O4) ---------------------------------------------------------

def test_operator_o5_o4_no_answer_in_time_says_that_nobody_knows_and_a_late_one_is_recorded(
        run, sim_rig_path, tmp_path, caplog):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            assert server.answer_s == ANSWER_S == 1.0
            began = time.monotonic()
            rid = await operator.ask(TELEPORT)
            command = await w.command()
            answer = await operator.answer(rid)
            took = time.monotonic() - began
            await w.poses(40)
            await w.did(command, 40)
            await w.through()
            await operator.through()
            after = await operator.ask(TELEPORT)            # it is back: all goes on as before
            await w.did(await w.command(1), 41)
            assert await operator.answer(after) == ("done", 41)
            await asyncio.sleep(1.1)                        # its second passes without another word
            return session, w, operator, answer, took

    session, w, operator, answer, took = run(main())
    assert answer == ("no_answer", f"The motion worker has not answered within 1 s: {NOBODY_KNOWS}")
    assert 0.95 < took < 3.0                                  # Windows' timers tick every 15.6 ms
    assert len(w.of("command")) == 2 and operator.answered() == ["c0", "c1"]
    assert not [r for r in caplog.records if r.exc_info]
    first = {"client": operator.name, "id": "c0", "action": TELEPORT}
    assert requests(session) == [
        (None, {**first, "outcome": "no_answer", "reason": answer[1]}),
        (40, {**first, "outcome": "done", "late": True}),
        (41, {**first, "id": "c1", "outcome": "done"})]
    # The time of a late answer is its own
    asked, late = [e["t_host_ns"] for e in events_of(session) if e["src"] == "operator"][:2]
    assert late - asked > 0.9e9


def test_operator_o5_a_motion_worker_that_goes_leaves_no_request_waiting(run, sim_rig_path,
                                                                         tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path, answer_s=60.0) as (server, session, w, operator):
            rids = [await operator.ask(TELEPORT) for _ in range(2)]
            await w.command(1)
            await w.leave()
            answers = [await operator.answer(rid) for rid in rids]
            return session, answers, await operator.does(TELEPORT), await operator.does(NOTE)

    session, answers, then, note = run(main())
    assert answers == [
        ("no_answer", f"The motion worker has gone without an answer: {NOBODY_KNOWS}")] * 2
    # What needs it is refused from then on (O3); the others are not its business
    assert then == ("refused", "The motion worker is not connected.") and note == ("done", None)
    assert [data["outcome"] for _, data in requests(session)] == [
        "no_answer", "no_answer", "refused", "done"]


@pytest.mark.parametrize("answers", [True, False])
def test_operator_o5_the_session_ends_between_a_request_and_its_answer(run, sim_rig_path, tmp_path,
                                                                       answers):
    """The motion worker may still answer until its connection closes. After that nobody can, and
    the row is written before the files close."""
    async def main():
        async with running(sim_rig_path, tmp_path, answer_s=60.0) as (server, session, w, operator):
            await w.poses(0)
            # The end waits 1 s for the pose of this sample (P1), which leaves time for the answer
            await w.until(lambda m: m["type"] == "sample.batch"
                          and m["data"]["samples"][-1]["seq"] > 0)
            rid = await operator.ask(TELEPORT)
            command = await w.command()
            end = asyncio.create_task(asyncio.to_thread(session.stop))
            await w.until(lambda m: m["data"].get("state") == "stopping")
            if answers:
                await w.did(command, 0)
            await end
            return session, await operator.answer(rid)

    session, answer = run(main())
    assert answer == (("done", 0) if answers else (
        "no_answer", f"The motion worker has gone without an answer: {NOBODY_KNOWS}"))
    assert [data["outcome"] for _, data in requests(session)] == [answer[0]]
    assert (record_of(session)["status"], session.files.late) == ("complete", 0)


@pytest.mark.parametrize("token", [TOKEN, None])
def test_operator_o6_what_a_monitor_asked_for_before_it_left_is_recorded(run, sim_rig_path,
                                                                         tmp_path, token):
    """All that has reached the runtime, also what has to wait for its turn (C8)."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            m = await monitor(server, token)
            for _ in range(12):
                await m.ask(NOTE)
            await m.leave()
            while m.name in server.clients:
                await asyncio.sleep(0.01)
            return session, m

    session, m = run(main())
    assert outcomes(session) == [
        (m.name, f"c{i}", "done" if token else "refused") for i in range(12)]


def test_operator_o6_a_monitor_that_goes_before_the_answer_loses_only_the_answer(
        run, sim_rig_path, tmp_path, caplog):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await operator.ask(TELEPORT)
            command = await w.command()
            await operator.leave()
            while operator.name in server.clients:
                await asyncio.sleep(0.01)
            await w.did(command, 7)
            await w.through()
            return session, operator

    session, operator = run(main())
    assert requests(session) == [(7, {"client": operator.name, "id": "c0", "action": TELEPORT,
                                      "outcome": "done"})]
    assert not [r for r in caplog.records if r.exc_info]


# --- several requests at once, and their ids (O4) -------------------------------------------------

def test_operator_o4_two_monitors_ask_at_once_under_the_same_id(run, sim_rig_path, tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            other = await monitor(server)
            await asyncio.gather(operator.ask({"freeze": True}, rid="x"),
                                 other.ask({"display": "blank"}, rid="x"))
            for command in (await w.command(1), await w.command(0)):
                await w.did(command, 5 if "freeze" in command["data"]["action"] else 6)
            return session, operator, other, [await m.answer("x") for m in (operator, other)]

    session, operator, other, answers = run(main())
    assert answers == [("done", 5), ("done", 6)]
    assert operator.answered() == other.answered() == ["x"]
    assert sorted(outcomes(session)) == sorted([(operator.name, "x", "done"),
                                                (other.name, "x", "done")])


def test_operator_o4_an_id_that_still_waits_is_not_taken_again(run, sim_rig_path, tmp_path):
    """An answer with that id could be meant for either: the first request keeps it, and what comes
    in between is told without one. Once it is answered the id is free."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await operator.ask(TELEPORT, rid="x")
            await operator.ask(MARK, rid="x")
            await operator.ask({"run": "flush"}, rid="x")               # not valid either
            await send(operator.ws, {"type": "later", "t": 1, "id": "x", "data": {}})
            await operator.until(lambda m: m["data"].get("code") == "unknown_type")
            between = [(m["data"]["code"], m["data"].get("path"), m.get("re"))
                       for m in operator.of("error")]
            assert operator.answered() == []
            await w.did(await w.command(), 3)
            answer = await operator.answer("x")
            await operator.ask(MARK, rid="x")
            await operator.until(lambda m: len(operator.answered()) == 2)
            return session, w, between, answer

    session, w, between, answer = run(main())
    assert between == [("bad_message", "/id", None), ("bad_message", "/data/action", None),
                       ("unknown_type", None, None)]
    assert answer == ("done", 3) and len(w.of("command")) == 1
    assert [(data["action"], data["outcome"]) for _, data in requests(session)] == [
        (MARK, "refused"), (TELEPORT, "done"), (MARK, "done")]


def test_operator_q1_an_answer_to_nothing_and_a_forged_one_change_nothing(run, sim_rig_path,
                                                                          tmp_path, caplog):
    """The motion worker answers twice, and what nobody asked; and a monitor without the token, any
    web page say, passes itself off as the worker."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            page = await monitor(server, None)
            rid = await operator.ask(TELEPORT)
            command = await w.command()
            await send(page.ws, {"type": "error", "t": 1, "re": command["id"],
                                 "data": {"code": "refused", "message": "not today"}})
            await send(page.ws, {"type": "ack", "t": 1, "re": command["id"], "data": {}})
            await page.through()
            assert operator.answered() == []
            await w.did(command, 4)
            await w.did(command, 5)
            await w.refuses({"id": "op-99"}, "never heard of it")
            await w.did({"id": "op-99"}, 6)
            await w.through()
            return session, server, operator, page, await operator.answer(rid)

    session, server, operator, page, answer = run(main())
    assert answer == ("done", 4) and operator.answered() == ["c0"]
    assert [m["data"]["code"] for m in page.of("error")] == ["not_permitted", "bad_json"]
    assert outcomes(session) == [(operator.name, "c0", "done")]
    assert server.counts["client_errors"] == 2                       # the page's, and one of op-99
    assert caplog.text.count("for which nobody waits") == 2


# --- refused at once (O3) -------------------------------------------------------------------------

def test_operator_o3_only_so_many_requests_wait(run, sim_rig_path, tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path, answer_s=60.0) as (server, session, w, operator):
            waiting = [await operator.ask({"freeze": True}) for _ in range(MAX_WAITING)]
            too_many = await operator.does({"freeze": False})
            note = await operator.does(NOTE)                          # needs no motion worker
            await w.did(await w.command(), 1)
            first = await operator.answer(waiting[0])
            await operator.ask({"freeze": False})
            await w.command(MAX_WAITING)
            return w, too_many, note, first

    w, too_many, note, first = run(main())
    assert too_many == ("refused", "8 requests still wait for the motion worker's answer.")
    assert (note, first) == (("done", None), ("done", 1))
    assert [m["data"]["action"]["freeze"] for m in w.of("command")] == [
        *[True] * MAX_WAITING, False]


def test_operator_o3_requests_for_samples_far_ahead_lock_nobody_out(run, sim_rig_path, tmp_path):
    """They have had their no_answer (O5) and wait on, perhaps to the end of the session. Meanwhile the
    agent can still be held."""
    async def main():
        async with running(sim_rig_path, tmp_path, answer_s=0.1) as (server, session, w, operator):
            far = [await operator.ask({"display": "blank"}, apply_seq=10**6)
                   for _ in range(MAX_WAITING)]
            assert {(await operator.answer(rid))[0] for rid in far} == {"no_answer"}
            rid = await operator.ask({"freeze": True})
            await operator.through()
            assert operator.answered()[MAX_WAITING:] == []                     # it was not refused
            await w.did(await w.command(MAX_WAITING), 7)
            return await operator.answer(rid)

    assert run(main()) == ("done", 7)


def test_operator_o3_nothing_piles_up_for_a_motion_worker_that_is_silent(run, sim_rig_path,
                                                                         tmp_path):
    """Without a heartbeat for half a second it gets nothing: what an operator asks for again and
    again would all be done at once when it is back. The first request is sent before that is
    known."""
    async def beat(w, n):
        await send(w.ws, {"type": "heartbeat", "t": 1, "data": {"n": n}})
        await w.through()

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await beat(w, 0)
            answers = [await operator.does(TELEPORT) for _ in range(3)]
            await beat(w, 1)
            rid = await operator.ask({"freeze": True})
            await w.did(await w.command(1), 9)
            return w, answers, await operator.answer(rid)

    w, answers, back = run(main())
    assert answers[0] == ("no_answer",
                          f"The motion worker has not answered within 1 s: {NOBODY_KNOWS}")
    for code, sentence in answers[1:]:
        assert code == "refused" and sentence.startswith("The motion worker has been silent for 1.")
        assert sentence.endswith(" s, and gets nothing to do until it is back.")
    assert back == ("done", 9)
    assert [m["data"]["action"] for m in w.of("command")] == [TELEPORT, {"freeze": True}]


def test_operator_o7_what_has_waited_for_too_long_is_not_done(run, sim_rig_path, tmp_path):
    """As after a standstill of the runtime, which finds the commands of that time in the connection.
    What is kept or ended is right also later. Whoever sent it has a clock of their own."""
    ahead_us = 86_400_000_000

    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await w.poses(0)
            operator.late_us = -ahead_us       # its clock is a day ahead, as its first message shows
            quick = await operator.does(MARK)
            operator.late_us = 2_000_000 - ahead_us
            rid = await operator.ask({"freeze": True})
            await w.did(await w.command(), 0)
            in_time = await operator.answer(rid)
            operator.late_us = 4_000_000 - ahead_us
            late = [await operator.does(action) for action in (
                TELEPORT, {"reward": {"durationMs": 40}}, {"freeze": False}, NOTE, MARK)]
            assert len(w.of("command")) == 1
            return session, quick, in_time, late, await operator.does(END)

    session, quick, in_time, late, end = run(main())
    assert (quick, in_time, end) == (("done", 0), ("done", 0), ("refused",
            "Nothing here can end the session."))          # that is for whoever runs the session
    assert read_log(session.dir / COMMANDS).records == []   # and nobody asked for the water
    for code, sentence in late[:3]:
        assert code == "refused" and re.fullmatch(
            r"This was sent \d\.\d s ago\. After 3 s a step is not done any more\.", sentence)
    assert late[3:] == [("done", 0)] * 2
    # Longer than the first took: that is what the runtime can know
    waited = [data.get("waited_us", 0) / 1e6 for _, data in requests(session)]
    assert waited[0] == 0 and 1 < waited[1] < 3 and all(seconds > 3 for seconds in waited[2:])


def test_operator_o3_nothing_is_done_unless_the_session_runs(run, sim_rig_path, tmp_path,
                                                             monkeypatch):
    """Refused at once in every other state, with the reason, and recorded if there is a log for it:
    a request that came before the session was armed is in it once it is."""
    begun, go_on, shutdown = threading.Event(), threading.Event(), Session._shutdown

    def slowly(session):
        begun.set()
        assert go_on.wait(10)
        return shutdown(session)

    async def main():
        idle = LinkServer(check_outgoing=True, operator_token=TOKEN)
        await idle.start()
        answers = {"idle": {await (await monitor(idle)).does(NOTE)}}
        await idle.close()

        server, session = await serve(sim_rig_path, tmp_path, operator_token=TOKEN)
        m = await monitor(server)

        async def ask_all():
            state = session.state.value
            for action in (TELEPORT, NOTE, END, {"reward": {"durationMs": 70}}):
                answers.setdefault(state, set()).add(await m.does(action))

        await ask_all()                                                # configured
        await asyncio.to_thread(session.arm)
        await ask_all()                                                # armed
        await asyncio.to_thread(session.start)
        monkeypatch.setattr(Session, "_shutdown", slowly)
        end = asyncio.create_task(asyncio.to_thread(session.stop))
        await asyncio.to_thread(begun.wait, 10)
        await m.until(lambda m: m["data"].get("state") == "stopping")
        await ask_all()                                                # stopping
        go_on.set()
        await end
        await ask_all()                                                # complete
        await server.close()
        return session, answers

    session, answers = run(main(), timeout=20)
    assert answers == {state: {("refused", sentence)} for state, sentence in (
        ("idle", "No session is running."), ("configured", "The session has not started yet."),
        ("armed", "The session has not started yet."), ("stopping", "The session is ending."),
        ("complete", "The session has ended."))}
    assert [data["outcome"] for _, data in requests(session)] == ["refused"] * 12
    assert read_log(session.dir / COMMANDS).records == [] and session.files.late == 0


def test_operator_o3_a_session_runs_from_its_first_sample_on(run, tmp_path, fast_rig, monkeypatch):
    """Its state says so only once that is on the disk, which can take a second. Who ends the session
    before then must not hear that it has not started, while the animal runs in it."""
    go_on, notify = threading.Event(), Session._notify

    def slowly(self, method, *args):
        if method == "on_session_state" and self.state.value == "running":
            go_on.wait(10)
        notify(self, method, *args)

    async def main():
        runtime = InProcess(tmp_path, fast_rig, operator_token=TOKEN)
        running_ = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = StandIn(await runtime.client(READY, CLOCK))
        await w.samples(3)
        m = await monitor(runtime.server)
        states = [runtime.server.state]
        answers = [(await m.does(action))[0] for action in (NOTE, END)]
        states.append(runtime.server.state)
        go_on.set()
        await w.until_the_end()
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, states, answers, await running_

    monkeypatch.setattr(Session, "_notify", slowly)
    runtime, states, answers, code = run(main(), timeout=20)
    assert (states, answers, code) == (["armed"] * 2, ["done"] * 2, 0)
    assert (record_of(runtime.session)["status"], runtime.session.ended_by) == ("complete", "operator")
    assert [data["outcome"] for _, data in requests(runtime.session)] == ["done"] * 2


# --- all of it or nothing (O1) --------------------------------------------------------------------

@pytest.mark.parametrize("data, path", [
    ({"action": {"run": "flush"}}, "/data/action"),                       # of a later version
    ({"action": {"teleport": "start", "freeze": True}}, "/data/action"),
    ({"action": {"reward": {"durationMs": 70, "volumeUl": 4}}}, "/data/action/reward"),
    ({"action": {"reward": {"durationMs": 70, "limitPerHour": 30}}}, "/data/action/reward"),
    ({"action": TELEPORT, "only_if_epoch": 3}, "/data"),
    ({"action": {"note": {"text": "two\nlines"}}}, "/data/action/note/text"),
    ({}, "/data")])
def test_operator_o1_a_command_with_anything_unknown_in_it_is_not_done(run, sim_rig_path, tmp_path,
                                                                       data, path):
    """Unlike other messages (E5): without the part that is ignored it would be another action."""
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            await send(operator.ws, {"type": "command", "t": 1, "id": "x", "data": data})
            error = await operator.until(lambda m: m.get("re") == "x")
            await operator.does(NOTE)
            return session, w, error["data"]

    session, w, error = run(main())
    assert (error["code"], error["path"]) == ("bad_message", path)
    assert w.of("command") == []
    assert [data["action"] for _, data in requests(session)] == [NOTE]
    [bad] = [r for r in link_log(session) if r["event"] == "bad_message"]
    assert bad["message"]["data"] == data


# --- in any order ---------------------------------------------------------------------------------

UNKNOWN = {"run": "flush"}
ANY = [TELEPORT, {"freeze": True}, {"set": {"n": 1}}, {"trial": "start"}, NOTE, MARK,
       {"reward": {"durationMs": 5}}, UNKNOWN]


async def ask_at_random(m, random):
    asked = []
    for _ in range(50):
        action = random.choice(ANY)
        asked.append((await m.ask(action), action))
        await asyncio.sleep(random.choice([0, 0, 0, 0.01, 0.04]))
    return asked


async def work_at_random(w, random, did):
    """Does each command or refuses it, and says so at once, late, twice or not at all. did gets the
    sample after which it did each."""
    for n in itertools.count():
        await w.until(lambda m: len(w.of("command")) > n, timeout=60)
        command = w.of("command")[n]
        await asyncio.sleep(random.choice([0, 0, 0, 0, 0.05, 0.2, 0.3]))
        if random.random() < 0.2:
            await w.refuses(command, f"No {command['id']}.")
            continue
        seq = did[command["id"]] = max(did.values(), default=0) + random.randrange(3)
        await send(w.ws, event("freeze", seq, 0, source="operator", freeze=True))
        mood = random.random()
        if mood < 0.1:
            await w.refuses(command, "a bug", "internal")
        elif mood > 0.2:
            await w.did(command, seq)
        if mood > 0.8:
            await w.did(command, seq + 1)


@pytest.mark.parametrize("seed", range(2))
@pytest.mark.parametrize("ending", ["all is said", "the session ends", "the worker goes"])
def test_operator_in_any_order_each_request_has_one_answer_and_one_row_that_is_true(
        run, sim_rig_path, tmp_path, caplog, seed, ending):
    """Two operators and a monitor that may only look on ask for this and that, a motion worker
    answers as it likes, and in the middle of it the session ends or the worker goes."""
    random, did = Random(f"{seed} {ending}"), {}

    async def main():
        async with running(sim_rig_path, tmp_path, answer_s=0.2) as (server, session, w, operator):
            monitors = [operator, await monitor(server), await monitor(server, None)]
            await w.poses(0)                        # without one there is no water
            await w.through()
            working = asyncio.create_task(work_at_random(w, random, did))
            asking = [asyncio.create_task(ask_at_random(m, random)) for m in monitors]
            await asyncio.sleep(random.uniform(0.2, 0.6))
            if ending == "the session ends":
                await asyncio.to_thread(session.stop)
            elif ending == "the worker goes":
                await w.leave()
            all_asked = zip(monitors, await asyncio.gather(*asking))
            told = [(m, rid, action, *await m.answer(rid))
                    for m, asked in all_asked for rid, action in asked]
            await asyncio.sleep(0.5)                                       # for what is late
            working.cancel()
            await asyncio.gather(working, return_exceptions=True)
            return session, w, monitors, told

    session, w, monitors, told = run(main(), timeout=60)
    # No action is given twice, and they are given in the order in which they were asked for
    sent = {(r["client"], r["message"]["id"]): r["sent_as"] for r in link_log(session)
            if r["event"] == "command"}
    given = [m["id"] for m in w.of("command")]
    assert len(given) == len(set(given))
    assert given == [op for op in sent.values() if op][:len(given)]
    assert [len(m.answered()) for m in monitors] == [50, 50, 50]
    seen, recorded = set(), requests(session)
    for m, rid, action, code, said in told:
        rows = [(seq, data) for seq, data in recorded
                if (data["client"], data["id"]) == (m.name, rid)]
        op, seen = sent.get((m.name, rid)), seen | {code}
        if (m.name, rid) not in sent:   # not valid, or it came once the session's logs were closed
            assert rows == [] and code == ("bad_message" if action == UNKNOWN else "refused")
            continue
        (seq, data), *late = rows
        assert (data["action"], data["outcome"]) == (action, code)
        assert (said == LOOK_ON) == (m is monitors[2])
        assert said == (seq if code == "done" else data["reason"])
        assert (op is None or seq == did[op]) if code == "done" else (
            op is not None if code == "no_answer" else op not in did)
        for seq, data in late:
            assert code == "no_answer" and data["late"] and late == [(seq, data)]
            assert seq == (did[op] if data["outcome"] == "done" else None)
    assert did and {"done", "refused", "bad_message"} <= seen
    assert not [r for r in caplog.records if r.exc_info] and session.files.late == 0


# --- nothing waits meanwhile ----------------------------------------------------------------------

def test_operator_o5_a_request_that_waits_holds_nothing_up(run, fast_rig, tmp_path):
    """Samples at 250 per second, the heartbeats, and what another monitor does go on while the
    motion worker does not answer."""
    async def main():
        async with running(fast_rig, tmp_path) as (server, session, w, operator):
            other = await monitor(server)
            await w.until(lambda m: m["type"] == "sample.batch")
            rid = await operator.ask(TELEPORT)
            await w.command()
            peers, marks = (w, operator, other), 0
            before = [len(m.got) for m in peers]
            while operator.answered() == []:
                assert (await other.does(MARK))[0] == "done"
                marks += 1
                await asyncio.sleep(0.05)
            during = [m.got[n:] for m, n in zip(peers, before)]
            assert (await operator.answer(rid))[0] == "no_answer"
            return during, marks

    during, marks = run(main())
    assert marks > 5
    seqs = [s["seq"] for m in during[0] if m["type"] == "sample.batch"
            for s in m["data"]["samples"]]
    assert len(seqs) > 200 and seqs == list(range(seqs[0], seqs[0] + len(seqs)))
    for got in during:
        assert sum(m["type"] == "heartbeat" for m in got) > 30       # of 50


# --- the token on its way into the process (C6) ---------------------------------------------------

def test_operator_c6_the_token_is_taken_out_of_the_environment():
    environ = {TOKEN_ENV: TOKEN, "PATH": "x"}
    assert process_module.take_operator_token(environ) == TOKEN and environ == {"PATH": "x"}
    assert process_module.take_operator_token(environ) is None
    assert process_module.take_operator_token({TOKEN_ENV: ""}) is None
    for bad in (TOKEN.upper(), TOKEN[:-1], TOKEN + "\n", "secret"):
        environ = {TOKEN_ENV: bad}
        with pytest.raises(ValueError) as caught:
            process_module.take_operator_token(environ)
        assert environ == {} and bad.strip() not in str(caught.value)


PROBE = """
import os, subprocess, sys
from threemaze.runtime import process

class Probe(process.RuntimeProcess):
    async def run(self):
        ask = "import os; print('its child', os.environ.get('THREEMAZE_OPERATOR_TOKEN'))"
        subprocess.run([sys.executable, "-c", ask], check=True)
        print("the runtime", self.operator_token, "THREEMAZE_OPERATOR_TOKEN" in os.environ)
        return 0

sys.exit(process.main(sys.argv[1:], Probe))
"""


@pytest.mark.parametrize("program, token, code, last", [
    (("-c", PROBE), TOKEN, 0, ["its child None", f"the runtime {TOKEN} False"]),
    (("-m", "threemaze.runtime.process"), "open sesame", process_module.EXIT_USAGE,
     [f"{TOKEN_ENV} is not 32 lower-case hexadecimal digits"])],
    ids=["no program it starts inherits it", "one that no hello can bring is no token"])
def test_operator_c6_the_process_and_its_token(program, token, code, last):
    env = {name: value for name, value in os.environ.items()
           if not name.upper().startswith("THREEMAZE_")}
    done = subprocess.run(
        [sys.executable, *program, "--rig", str(SIM_RIG), "--experiment", "proc", "--world",
         "hallway", "--port", "0"], cwd=REPO, env={**env, TOKEN_ENV: token}, timeout=60, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    assert done.returncode == code
    lines = [line for line in done.stdout.splitlines() if not line.startswith("Rig: ")]
    assert len(lines) == len(last) and all(line.endswith(end) for line, end in zip(lines, last))


def test_operator_the_runtime_as_its_launcher_starts_it(run, runtimes, tmp_path):
    """The whole way, with a motion worker that is not there: a note, what is refused, the end of
    the session; and nothing that the process wrote has the token."""
    runtime = runtimes(tmp_path, env={TOKEN_ENV: TOKEN})
    url = f"ws://127.0.0.1:{runtime.port()}"
    runtime.wait_for(": running")

    async def main():
        message = hello(role="monitor", rid="hello")
        message["data"]["operator_token"] = TOKEN
        ws, welcome, _ = await join(url, message)
        m = Monitor(ws, welcome["data"])
        answers = [await m.does(action) for action in (
            NOTE, TELEPORT, {"reward": {"durationMs": 70}}, END)]
        await m.until(lambda m: m["data"].get("state") == "complete", timeout=10)
        return m, answers

    m, answers = run(main(), timeout=30)
    runtime.wait_for(f"stopping (an operator ended the session ({m.name}))")
    runtime.shutdown()
    assert runtime.exit_code() == 0
    assert [code for code, _ in answers] == ["done", "refused", "refused", "done"]
    assert runtime.record()["status"] == "complete"
    output = runtime.raw.decode()
    assert "a monitor that has the operator's token may operate the session" in output
    for where, text in {**written(runtime.folder), "its output": output}.items():
        assert TOKEN not in text, where
