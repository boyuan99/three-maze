"""What becomes of a session in which the motion worker or the ball falls silent (plan item DPR-11;
link protocol, B2 and S4; ADR-0002, Validation 5): which trials are void, what the record, the monitors
and the valve are told, and when the session ends. The guard that closes the valve has its own tests
(test_guard.py).

The runtime is the real one on the simulated rig, a StandIn plays the motion worker (test_task_session.py).
The limits are a thousand times as long as in a session, and a silence is made by moving the session's
clock on by some minutes: so no test hangs on how busy the computer is, which can only add a second or
two to them.
"""
import asyncio
import json
import threading
import time
from dataclasses import replace

import pytest

from test_link import hello, join, receive, send
from test_link_recording import events_of, frame_record, record_of
from test_process import CLOCK, READY, InProcess
from test_task_session import TOKEN, StandIn
from threemaze.core.clock import SessionClock
from threemaze.core.records import DeviceSample
from threemaze.devices.simulated import SimulatedDevice
from threemaze.link import LinkServer, server as link_server, telemetry
from threemaze.record import read_log, read_session, read_table
from threemaze.record.formats import COMMANDS, TRIALS
from threemaze.runtime import Session, TaskSource, guard, process as process_module
from threemaze.runtime.guard import SENTENCES

S = 1_000_000_000


@pytest.fixture
def clock(monkeypatch):
    """clock[0]: how far the session's clock is ahead, and that of the ball with it, ns. clock[1]: how
    long the samples that come now were on their way, ns."""
    ahead, records = [0, 0], SimulatedDevice._records
    monkeypatch.setattr(SessionClock, "now_ns", lambda self: time.perf_counter_ns() + ahead[0])
    monkeypatch.setattr(SimulatedDevice, "_records", lambda device, what: records(device, [
        replace(one, t_dev_us=one.t_dev_us + (ahead[0] - ahead[1]) // 1000)
        if type(one) is DeviceSample else one for one in what]))
    monkeypatch.setattr(link_server, "SILENCE_US", 100_000_000)
    monkeypatch.setattr(link_server, "LATE_S", 100_000)       # of an operator's request
    monkeypatch.setattr(guard, "LIMIT_NS", 100 * S)
    return ahead


class Worker(StandIn):
    """Beats as well, when the test says so."""

    def __init__(self, ws, server):
        super().__init__(ws)
        self.server, self.beats = server, 0

    async def beat(self):
        """One heartbeat, which the runtime has taken when this returns, with all that was said before."""
        await self.send("heartbeat", n=self.beats, epoch=self.epoch)
        self.beats += 1
        while self.server.motion.heartbeats < self.beats:
            await asyncio.sleep(0.001)

    async def trial(self, number, *, reward=False, outcome="rewarded"):
        await self.start(number, "a")
        await self.samples(3)
        if reward:
            await self.say("reward", trial=number, duration_ms=20)
        await self.end(number, "a", outcome)
        await self.beat()
        while self.server.session.owes_water:
            await asyncio.sleep(0.001)


async def begin(tmp_path, rig, **options):
    """A session that runs, with its worker and a monitor that may operate."""
    runtime = InProcess(tmp_path, rig, operator_token=TOKEN, **options)
    running = asyncio.create_task(runtime.run())
    await runtime.until("armed")
    message = hello(role="monitor", rid="m1")
    message["data"]["operator_token"] = TOKEN
    monitor, _, _ = await join(runtime.server.url, message)
    w = Worker(await runtime.client(), runtime.server)
    await w.beat()                     # as the motion worker's comes before its ready report
    for report in (READY, CLOCK):
        await w.ws.send(report)
    await w.samples(3)
    return runtime, running, w, monitor


async def finish(runtime, running, w):
    await w.say("task_end", reason="maxTrials", trial=None)
    await w.until_the_end()
    while not runtime.session.record.closed:
        await asyncio.sleep(0.01)
    runtime.request_shutdown(process_module.SHUTDOWN)
    assert await running == 0
    return runtime.session


async def draws(w):
    """The page has drawn frames: from now on the runtime waits for more."""
    await w.send("render.report", kind="frames", time_origin_us=1, world="hallway",
                 frames=[frame_record(frame, 0, 0) for frame in range(20)])


async def told(monitor, kind):
    """The next event of this kind that the monitor hears of."""
    while True:
        data = (await receive(monitor, telemetry=True))["data"]
        for event in data.get("events", ()):
            if event.get("event", {}).get("kind") == kind:
                return event


def trials_of(session):
    return read_session(session.dir).trials.rows


def requests_of(session):
    """Every reward: its trial, what came of it, and why."""
    commands = read_log(session.dir / COMMANDS).records
    came = {c["cmd_id"]: c for c in reversed(commands) if c["kind"] == "outcome"}
    return [(c["trial"], came[c["cmd_id"]]["outcome"], came[c["cmd_id"]]["data"].get("reason"))
            for c in commands if c["kind"] == "request"]


def runtime_events(session, kind):
    return [e for e in events_of(session) if (e["src"], e["kind"]) == ("runtime", kind)]


def codes(session):
    return [alarm["data"].get("code") for alarm in record_of(session)["alarms"]]


# --- the motion worker ----------------------------------------------------------------------------

def test_silence_of_the_worker_voids_the_trial_that_is_open_however_it_ends(run, tmp_path, fast_rig,
                                                                            clock):
    """The animal has run in front of a picture that stood still. The task knows nothing of it: it ends
    the trial and asks for its reward, which is refused. The trials before and after it count."""
    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.trial(1, reward=True)
        await w.start(2, "a")
        await w.samples(2)
        await w.beat()
        clock[0] += 300 * S
        await w.beat()
        heard = await told(monitor, "trial_void")
        await w.samples(2)
        await w.say("reward", trial=2, duration_ms=20)
        await w.end(2, "a", "rewarded")
        await w.samples(500)                      # past those that came during the silence
        await w.trial(3, reward=True)
        return await finish(runtime, running, w), heard, w

    session, heard, w = run(main(), timeout=60)
    assert [(t["trial"], t["void"], t["outcome"], t["ended"]) for t in trials_of(session)] == [
        (1, None, "rewarded", True), (2, "worker_silent", "rewarded", True),
        (3, None, "rewarded", True)]
    [(_, *first), (_, *second), (_, *third)] = requests_of(session)
    assert first[0] == third[0] == "done"
    assert second[0] == "refused" and second[1].startswith(
        "Trial 2 does not count: nothing was heard of the motion worker for 300.")
    # When, why and how long, for the record and for whoever looks on
    [void] = runtime_events(session, "trial_void")
    data = void["data"]
    assert (data["trial"], data["reason"]) == (2, "worker_silent") and data["silent_us"] >= 300 * 10**6
    assert void["world"] == "hallway" and {"seq", "epoch", "t_dev_us"} < void.keys()
    assert (heard["event"]["trial"], heard["event"]["reason"]) == (2, "worker_silent")
    [silence] = runtime_events(session, "silence")
    assert (silence["data"]["of"], silence["data"]["trial"]) == ("worker", 2)
    assert codes(session) == ["worker_late", "reward_not_given"]
    assert record_of(session)["status"] == "complete"
    assert read_session(session.dir).problems[-1] == "1 trial does not count (void): 2"


def test_silence_the_task_is_told_nothing_of_it(run, tmp_path, fast_rig, clock):
    """Or the session would not run again from its samples as it did."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        clock[0] += 300 * S
        await w.beat()
        said = []
        while len(said) < 20:
            said.append(await asyncio.wait_for(w.ws.recv(), 10))
        assert runtime.server._void == {1}
        while not any('"telemetry"' in text for text in said[-3:]):
            said.append(await asyncio.wait_for(w.ws.recv(), 10))
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return said

    said = run(main(), timeout=60)
    assert not any(word in text for text in said for word in ("void", "silent", "silence"))


def test_silence_that_is_shorter_than_the_limit_is_none(run, tmp_path, fast_rig, clock):
    """A hiccup, as any computer has now and then."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        for _ in range(3):
            await w.beat()
            clock[0] += 80 * S
        await w.say("reward", trial=1, duration_ms=20)
        await w.end(1, "a", "rewarded")
        await w.beat()
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    [trial] = trials_of(session)
    assert (trial["void"], trial["rewards_done"]) == (None, 1)
    assert runtime_events(session, "silence") == runtime_events(session, "trial_void") == []
    assert codes(session) == []


@pytest.mark.parametrize("whose", ["worker", "runtime"])
def test_silence_voids_the_trials_that_begin_in_it(run, tmp_path, fast_rig, clock, whose):
    """What the ball did meanwhile is applied at once when the worker is back, and by that a trial can
    end and the next one begin: nobody has seen that one either. So it is, too, when the runtime itself
    stood still, and reads these samples after it has heard of the worker again. One that begins shortly
    before the end has no more of the silence than any trial may have."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()

        def ahead_us(sample):   # the ball's clock, of what it was without this test
            return sample["t_dev_us"] - 4000 * sample["seq"]

        async def taken(before_the_end_s):
            clock[1] = before_the_end_s * S
            while True:
                while not w.waiting:
                    message = await receive(w.ws)
                    if message["type"] == "sample.batch":
                        w.waiting.extend(message["data"]["samples"])
                sample = w.waiting.popleft()
                if ahead_us(sample) == was_us + (300 - before_the_end_s) * 10**6:
                    return sample

        was_us = ahead_us(w.last)
        clock[0] += 300 * S
        if whose == "runtime":
            await w.beat()
        samples = [await taken(s) for s in (299, 130, 70, 0)]
        if whose == "worker":
            await w.beat()
        for trial, sample in enumerate(samples, 2):
            w.waiting.appendleft(sample)
            await w.samples()
            await w.end(trial - 1, "a", "x")
            await w.start(trial, "a")
        await w.samples()
        await w.end(5, "a", "x")
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    assert [t["void"] for t in trials_of(session)] == ["worker_silent"] * 3 + [None] * 2
    assert [e["data"]["trial"] for e in runtime_events(session, "trial_void")] == [1, 2, 3]


def test_silence_that_the_session_ends_in_voids_what_comes_after(run, tmp_path, fast_rig, clock):
    """The worker may say more of it before the link closes, and nobody has seen any of that."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        clock[0] += 300 * S
        while runtime.session.water._held is None:
            await asyncio.sleep(0.001)
        runtime.request_shutdown(process_module.SHUTDOWN)
        while runtime.server.state != "stopping":   # which the link hears a moment after the session
            await asyncio.sleep(0.001)
        await w.samples()
        await w.end(1, "a", "x")
        await w.start(2, "a")
        assert await w.until_the_end() == 4004
        await running
        return runtime.session

    session = run(main(), timeout=60)
    assert [(t["void"], t["ended"]) for t in trials_of(session)] == [("worker_silent", True),
                                                                     ("worker_silent", False)]


def test_silence_every_one_is_recorded_and_the_alarm_is_raised_once(run, tmp_path, fast_rig, clock):
    """Its words say what to do, which is the same each time."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        for _ in range(3):
            clock[0] += 300 * S
            await w.beat()
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    silences = [e["data"] for e in runtime_events(session, "silence")]
    assert [(s["of"], "trial" in s) for s in silences] == [("worker", False)] * 3
    assert codes(session) == ["worker_late"]


def test_silence_that_does_not_end_ends_the_session(run, tmp_path, fast_rig, clock, monkeypatch):
    """R5: no frame comes any more either, since the worker hands them on. The runtime is not behind: it
    hears nothing at all."""
    monkeypatch.setattr(telemetry, "FRAMES_SILENT_S", 0.3)

    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await draws(w)
        await w.start(1, "a")
        await w.beat()
        clock[0] += 300 * S
        await runtime.until("aborted")
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime.session

    session = run(main(), timeout=60)
    assert record_of(session)["abort_reason"].startswith("the scene has reported fewer than 10 frames")
    [trial] = trials_of(session)
    assert (trial["void"], trial["ended"]) == ("worker_silent", False)


def test_silence_before_the_session_runs_is_none_in_it(run, tmp_path, fast_rig, clock, monkeypatch):
    """The devices took their time to start, and the scene was loading: no trial had begun."""
    start = Session.start

    def slowly(session):
        clock[0] += 300 * S
        start(session)

    monkeypatch.setattr(Session, "start", slowly)

    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        await w.end(1, "a", "x")
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    assert runtime_events(session, "silence") == [] and codes(session) == []
    assert [t["void"] for t in trials_of(session)] == [None]


def test_silence_counts_from_the_first_sample_on_though_the_disk_is_slow(run, tmp_path, fast_rig, clock,
                                                                        monkeypatch):
    """That the session runs is told once it is written down. The first trial begins before that, and its
    picture can stand still as in any other."""
    is_written, go = threading.Event(), Session._go

    def slowly(session, target, reason=None):
        if target.value == "running":
            assert is_written.wait(20)
        go(session, target, reason)

    monkeypatch.setattr(Session, "_go", slowly)

    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        clock[0] += 300 * S
        await w.beat()
        assert runtime.server.state == "armed"
        is_written.set()
        await runtime.until("running")
        await w.end(1, "a", "rewarded")
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    assert [t["void"] for t in trials_of(session)] == ["worker_silent"]
    assert len(runtime_events(session, "silence")) == 1


def test_silence_water_that_was_earned_in_it_comes_too_late(run, tmp_path, fast_rig, clock):
    """Between two trials, too, where no trial is void for it: it would come minutes after the animal has
    done something for it. What it has earned shortly before the end comes a moment late."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.trial(1, reward=True)
        clock[0] += 300 * S
        await w.beat()
        await w.say("reward", trial=1, duration_ms=20)   # by the last sample before it
        clock[1] = 0
        while w.last["t_dev_us"] - 4000 * w.last["seq"] < 300 * 10**6:
            await w.samples()
        await w.say("reward", trial=1, duration_ms=20)
        await w.beat()
        while runtime.session.owes_water:
            await asyncio.sleep(0.001)
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    assert [t["void"] for t in trials_of(session)] == [None]
    came = requests_of(session)
    assert [outcome for _, outcome, _ in came] == ["done", "refused", "done"]
    assert came[1][2].startswith("It has waited 300.") and "no longer know" in came[1][2]


def test_silence_of_an_earlier_session_is_forgotten(run, tmp_path, fast_rig, clock):
    """One link server may serve one session after the other."""
    async def main():
        server, sessions = LinkServer(check_outgoing=True), []
        await server.start()
        for name in ("ses-one", "ses-two"):
            session = Session(loop=asyncio.get_running_loop())
            session.configure(fast_rig, data_root=tmp_path / "data", session_id=name)
            session.set_task(TaskSource("declarative", "x"))
            server.attach(session, world="hallway")
            await asyncio.to_thread(session.arm)
            ws, _, _ = await join(server.url, hello(session=name))
            w = Worker(ws, server)
            await w.beat()
            await asyncio.to_thread(session.start)
            await w.samples(3)
            await w.start(1, "a")
            await w.beat()
            clock[0] += 300 * S
            await w.beat()
            await w.end(1, "a", "x")
            stopping = asyncio.create_task(asyncio.to_thread(session.stop))
            await w.until_the_end()
            await stopping
            await asyncio.wait_for(server.finished.wait(), 10)
            sessions.append(session)
        await server.close()
        return sessions

    for session in run(main(), timeout=60):
        assert [t["void"] for t in trials_of(session)] == ["worker_silent"]
        assert len(runtime_events(session, "silence")) == 1 and codes(session) == ["worker_late"]
    deadline = time.monotonic() + 20       # and no guard outlives its session
    while any(thread.name == "guard" for thread in threading.enumerate()):
        assert time.monotonic() < deadline
        time.sleep(0.01)


def test_silence_is_told_while_it_lasts(run, tmp_path, fast_rig, clock):
    """Whoever looks on hears at once that the trial does not count, and not when the worker is back.
    Until then an operator gets no water either."""
    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        clock[0] += 300 * S
        heard = await told(monitor, "trial_void")
        while runtime.session.water._held is None:
            await asyncio.sleep(0.001)
        await send(monitor, {"type": "command", "t": 1, "id": "c1",
                             "data": {"action": {"reward": {"durationMs": 20}}}})
        while (answer := await receive(monitor)).get("re") != "c1":
            pass
        for _ in range(3):             # the runtime has looked again
            await receive(monitor, telemetry=True)
        assert w.beats == 2 and runtime.session.state.value == "running"
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime.session, heard, answer

    session, heard, answer = run(main(), timeout=60)
    assert heard["event"]["reason"] == "worker_silent"
    assert answer["data"] == {"code": "refused", "message": SENTENCES["worker_silent"]}
    [trial] = trials_of(session)
    assert (trial["void"], trial["ended"]) == ("worker_silent", False)
    # Both once: the silence ends with the session
    assert len(runtime_events(session, "silence")) == len(runtime_events(session, "trial_void")) == 1


class Slow:
    """The runtime takes a second of the session's clock for every message that it gets."""

    def __init__(self, monkeypatch, clock):
        on_frame = link_server.LinkServer._on_frame

        async def slowly(server, client, frame):
            await on_frame(server, client, frame)
            if client.role == "motion":
                clock[0] += self.costs_ns

        self.costs_ns = 0
        monkeypatch.setattr(link_server.LinkServer, "_on_frame", slowly)


def test_silence_is_not_taken_for_one_while_the_runtime_is_behind(run, tmp_path, fast_rig, clock,
                                                                  monkeypatch):
    """A task that passes over the trials of a block says so in thousands of events at one sample. Its
    heartbeats wait behind them, and the picture goes on: no trial is void, the valve stays as it is,
    and an operator is not told that the worker is silent (O3)."""
    monkeypatch.setattr(link_server, "SILENT_S", 100)
    slow = Slow(monkeypatch, clock)

    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.beat()
        slow.costs_ns = S
        for trial in range(1, 301):
            await w.start(trial, "training")
            await w.end(trial, "training", "skipped")
        await w.start(301, "test")
        while runtime.server.counts["events"] < 300:
            await asyncio.sleep(0)
        await send(monitor, {"type": "command", "t": 1, "id": "c1",
                             "data": {"action": {"freeze": True}}})
        while (command := await receive(w.ws))["type"] != "command":
            pass
        behind_s = (runtime.server.clock.now_ns() - runtime.server.motion.last_heartbeat_ns) / S
        await w.ws.send(json.dumps({"type": "ack", "t": 1, "re": command["id"],
                                    "data": {"applied_seq": w.last["seq"]}}))
        await w.beat()
        slow.costs_ns = 0
        await w.end(301, "test", "rewarded")
        return await finish(runtime, running, w), behind_s

    session, behind_s = run(main(), timeout=60)
    assert behind_s > 250
    assert {t["void"] for t in trials_of(session)} == {None} and len(trials_of(session)) == 301
    assert runtime_events(session, "silence") == [] and codes(session) == []


# --- the ball -------------------------------------------------------------------------------------

@pytest.fixture
def ball(monkeypatch):
    """ball["is_silent"] = True: nothing comes of what it sends."""
    said = {"is_silent": False}
    records = SimulatedDevice._records
    monkeypatch.setattr(SimulatedDevice, "_records", lambda device, what: None if (
        said["is_silent"] and device.streaming) else records(device, what))
    monkeypatch.setattr(telemetry, "SAMPLES_SILENT_S", 0.3)
    return said


def test_silence_of_the_ball_closes_the_valve_and_voids_the_trial(run, tmp_path, fast_rig, clock, ball,
                                                                 monkeypatch):
    """S4: the animal runs, and the picture stands still. When the ball is back the session goes on."""
    monkeypatch.setattr(telemetry, "BALL_LOST", 1000)

    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.samples(3)
        ball["is_silent"] = True
        heard = await told(monitor, "trial_void")
        while runtime.session.water._held is None:
            await asyncio.sleep(0.001)
        held = runtime.session.water._held
        ball["is_silent"] = False
        while runtime.session.water._held is not None:
            await asyncio.sleep(0.001)
        await w.samples(3)
        await w.say("reward", trial=1, duration_ms=20)
        await w.end(1, "a", "rewarded")
        await w.trial(2, reward=True)
        return await finish(runtime, running, w), heard, held

    session, heard, held = run(main(), timeout=60)
    assert (heard["event"]["trial"], heard["event"]["reason"]) == (1, "samples_silent")
    assert held == SENTENCES["samples_silent"]
    assert [(t["void"], t["outcome"]) for t in trials_of(session)] == [
        ("samples_silent", "rewarded"), (None, "rewarded")]
    assert [outcome for _, outcome, _ in requests_of(session)] == ["refused", "done"]
    [silence] = runtime_events(session, "silence")
    assert silence["data"]["of"] == "samples" and silence["data"]["lasted_us"] > 200_000
    assert codes(session) == ["samples_silent", "reward_not_given"]
    assert record_of(session)["status"] == "complete"


def test_silence_of_the_ball_voids_a_trial_that_begins_in_it(run, tmp_path, fast_rig, clock, ball,
                                                             monkeypatch):
    """The worker may still have samples from before to apply, or an operator starts one: nobody has seen
    anything move in it either until the ball is back."""
    monkeypatch.setattr(telemetry, "BALL_LOST", 1000)

    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.samples(3)
        ball["is_silent"] = True
        await told(monitor, "trial_void")
        await w.end(1, "a", "x")
        await w.start(2, "a")
        await w.beat()
        ball["is_silent"] = False
        while runtime.session.water._held is not None:
            await asyncio.sleep(0.001)
        await w.samples(3)
        await w.end(2, "a", "x")
        await w.trial(3)
        return await finish(runtime, running, w)

    session = run(main(), timeout=60)
    assert [t["void"] for t in trials_of(session)] == ["samples_silent", "samples_silent", None]


@pytest.mark.parametrize("has_failed", [False, True], ids=["silent", "failed"])
def test_silence_of_the_ball_that_does_not_end_ends_the_session(run, tmp_path, fast_rig, clock, ball,
                                                                has_failed):
    """S4: no sample for T_fault. A cable that was pulled out is the reason, if it is known."""
    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.samples(3)
        if has_failed:
            device = runtime.session.inputs["motion"]
            device.reader._fail("the cable is out", OSError("gone"))
        ball["is_silent"] = True
        await runtime.until("aborted")
        assert await w.until_the_end() == 4004
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime.session, await running

    session, code = run(main(), timeout=60)
    record = record_of(session)
    why = ("the stream of the motion device failed: the cable is out" if has_failed else
           "the motion device has sent no sample for 0.9 s")
    assert (code, record["status"], record["abort_reason"]) == (0, "aborted", why)
    assert [s["state"] for s in record["states"]][-3:] == ["running", "stopping", "aborted"]
    [trial] = trials_of(session)
    assert (trial["void"], trial["ended"]) == ("samples_silent", False)
    [silence] = runtime_events(session, "silence")
    assert silence["data"]["of"] == "samples" and silence["data"]["lasted_us"] > 700_000
    assert codes(session)[0] == ("stream_failed" if has_failed else "samples_silent")


# --- the picture ----------------------------------------------------------------------------------

@pytest.mark.parametrize("how", ["gone", "still"])
def test_silence_of_the_picture_voids_the_trial_in_which_it_is_lost(run, tmp_path, fast_rig, clock,
                                                                   monkeypatch, how):
    """ADR-0002: also if the renderer exits. Or its page hangs, and the worker goes on without it."""
    monkeypatch.setattr(telemetry, "FRAMES_SILENT_S", 0.3)

    async def main():
        runtime, running, w, monitor = await begin(tmp_path, fast_rig)
        await w.trial(1)
        await w.start(2, "a")
        await w.beat()
        if how == "gone":
            w.ws.transport.abort()
        else:
            await draws(w)
        hears = asyncio.create_task(told(monitor, "trial_void"))
        while how == "still" and not hears.done():
            await w.beat()
        heard = await hears
        await runtime.until("aborted")
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime.session, heard

    session, heard = run(main(), timeout=60)
    assert heard["event"]["reason"] == "picture_lost" and "silent_us" not in heard["event"]
    assert [t["void"] for t in trials_of(session)] == [None, "picture_lost"]


def test_silence_a_scene_that_goes_once_the_end_was_asked_for_voids_nothing(run, tmp_path, fast_rig, clock,
                                                                           monkeypatch):
    """R5: the animal had its picture up to the end."""
    has_gone, stop = threading.Event(), SimulatedDevice.stop

    def slowly(device):
        assert has_gone.wait(20)
        stop(device)

    monkeypatch.setattr(SimulatedDevice, "stop", slowly)

    async def main():
        runtime, running, w, _ = await begin(tmp_path, fast_rig)
        await w.start(1, "a")
        await w.beat()
        runtime.request_shutdown(process_module.SHUTDOWN)
        while runtime.server.state != "stopping":
            await asyncio.sleep(0.001)
        known = runtime.server.stream.pushed
        while runtime.server.stream.pushed < known + 3:   # the ball goes on until it is stopped
            await asyncio.sleep(0.001)
        w.ws.transport.abort()
        while not runtime.server.motion_gone:
            await asyncio.sleep(0.001)
        has_gone.set()
        await running
        return runtime.session

    session = run(main(), timeout=60)
    assert [(t["void"], t["ended"]) for t in trials_of(session)] == [(None, False)]


def test_silence_is_not_what_a_scene_leaves_that_has_gone(run, tmp_path, fast_rig, clock, monkeypatch):
    """The end of the session may take its time. Nobody is told meanwhile to close other programs. A scene
    that had said nothing for long before it went was silent, though."""
    abort = Session.abort

    def slowly(session, *why):
        clock[0] += 300 * S
        abort(session, *why)

    monkeypatch.setattr(Session, "abort", slowly)

    async def main(name, was_silent):
        runtime, running, w, _ = await begin(tmp_path / name, fast_rig)
        await w.start(1, "a")
        await w.beat()
        clock[0] += was_silent * 300 * S
        w.ws.transport.abort()
        await runtime.until("aborted")
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime.session

    session = run(main("gone", False), timeout=60)
    assert "scene_gone" in codes(session) and "worker_late" not in codes(session)
    assert runtime_events(session, "silence") == []
    assert [t["void"] for t in trials_of(session)] == ["picture_lost"]
    session = run(main("silent", True), timeout=60)
    assert {"scene_gone", "worker_late"} < set(codes(session))
    assert [t["void"] for t in trials_of(session)] == ["worker_silent"]


# --- the event loop that is held up ---------------------------------------------------------------

@pytest.mark.parametrize("computes", [False, True], ids=["waits", "computes"])
def test_silence_the_valve_closes_while_the_event_loop_is_held_up(run, tmp_path, sim_rig_data,
                                                                 write_rig, computes):
    """ADR-0002, Validation 5: a handler blocks, and with it all that the runtime hears and does on its
    event loop. The valve is open for a pulse of a minute, and closes all the same, by the limit that a
    session has. How soon, on a computer that is busy or not, is no question for a test; the handler here
    waits for it."""
    sim_rig_data["safety"]["reward"].update(maxPulseMs=60_000, maxTotalMsPerSession=600_000)
    sim_rig_data["devices"]["ball"]["periodUs"] = 4000

    class Blocks(InProcess):
        was_held_up = None

        def on_link_event(self, server, message, t_ns):
            super().on_link_event(server, message, t_ns)
            if message["data"]["kind"] != "reward":
                return
            water, until = self.session.water, time.monotonic() + 20
            while water._running is None and water._sums.open_us == 0 and time.monotonic() < until:
                time.sleep(0.001)                          # until the valve is open
            while water._sums.open_us == 0 and time.monotonic() < until:
                if not computes:
                    time.sleep(0.001)
            self.was_held_up = water._sums.open_us > 0     # until it was closed

    async def main():
        runtime = Blocks(tmp_path, write_rig(sim_rig_data))
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        w = Worker(await runtime.client(), runtime.server)
        await w.beat()
        for report in (READY, CLOCK):
            await w.ws.send(report)
        await w.samples(3)
        await w.start(1, "a")
        await w.beat()
        await w.say("reward", trial=1, duration_ms=60_000)
        while runtime.was_held_up is None:
            await asyncio.sleep(0.01)
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return runtime

    runtime = run(main(), timeout=60)
    assert runtime.was_held_up
    [(trial, outcome, reason)] = requests_of(runtime.session)
    assert (trial, outcome, reason) == (1, "truncated", SENTENCES["worker_silent"])
    # The device's own log: it was told to close, and was open for less than the runtime was held up
    valve = [json.loads(line) for line in (runtime.session.dir / "sim" / "valve.jsonl").read_text(
        encoding="utf-8").splitlines()]
    [pulse] = [row for row in valve if row["event"] == "pulse_off"]
    assert pulse["width_us"] < 20_000_000 and pulse["reason"] == "stop"
