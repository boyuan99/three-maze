"""What the control window is told of a session (backend/src/operator_console.py), and that the session
notices nothing of it: who may observe, what an observer gets, and what becomes of one that hangs, floods
the backend or sends nonsense. The steps of the operator are in test_operator_steps.py.

Most tests run whole sessions in virtual time (hallway_sessions.py, control_window.py). They open at
2026-01-02 03:04:05 UTC and run from 2.5 s on.
"""
import asyncio
import json
import logging
import math
import statistics
import time
from types import SimpleNamespace

import pytest
import websockets

from backend.src import operator_console
from backend.src.hallway_base import HallwayExperiment
from backend.src.operator_console import (EVENTS_KEPT, FRAMES_IN_A_REPORT, WAITING_AT_MOST,
                                          WAITING_WITHOUT_POSITIONS, OperatorConsole, Session)
from control_window import ControlWindow, operate, sent
from hallway_sessions import REPO, SCENARIOS, TOKEN, now, straight, trace_session

HALLWAY = "hallway01_experiment.py"
OPENED = 1_767_323_045_000  # ms since 1970
OBSERVE = json.dumps({"type": "observe", "data": {"token": TOKEN}})


async def look(window):
    """The script of an operator who only looks."""


# --- Who may observe -------------------------------------------------------------------------------

class Connection:
    """The backend's end of a WebSocket: keeps what is sent."""

    def __init__(self):
        self.sent = []

    async def send(self, text):
        self.sent.append(json.loads(text))


@pytest.fixture
def server(monkeypatch, new_server):
    monkeypatch.setenv("THREEMAZE_OPERATOR_TOKEN", TOKEN)
    return new_server()


async def ask(server, connection, kind, data):
    """The answer to a request: (type, data). That to an observer comes through its queue."""
    connection.sent.clear()
    await server.handle_message(connection, json.dumps({"type": kind, "data": data, "requestId": 7}))
    await asyncio.sleep(0)
    (answer,) = connection.sent
    assert answer["requestId"] == 7
    return answer["type"], answer["data"]


def test_the_token_makes_an_observer(server, run):
    kind, data = run(ask(server, Connection(), "observe", {"token": TOKEN}))
    assert (kind, data) == ("observing", {"session": None, "events": []})


@pytest.mark.parametrize("data", [{"token": "a guess"}, {"token": None}, {"token": [TOKEN]}, {"token": "\ud800"},
                                  {}, None, 5])
def test_nobody_else_observes_or_steps_in(server, run, data):
    """Any web page on this PC can open a WebSocket to the backend, and a step can open the valve."""
    async def guess():
        connection = Connection()
        server.active_clients.add(connection)
        kind, answer = await ask(server, connection, "observe", data)
        assert (kind, answer["error"]) == ("observe_error", "The token is wrong")
        assert server.active_clients == set()  # it has said that it is no stimulus window
        return await ask(server, connection, "operator", {"action": "reward"})

    assert run(guess()) == ("operator_error", {"error": "Only a window that observes the session can step in"})
    assert not server.console.observers


def test_a_wrong_token_makes_an_observer_a_stranger_again(server, run):
    async def session():
        connection = Connection()
        for token, answer in ((TOKEN, "observing"), ("a guess", "observe_error")):
            assert (await ask(server, connection, "observe", {"token": token}))[0] == answer
        return await ask(server, connection, "operator", {"action": "mark"})

    assert run(session()) == ("operator_error", {"error": "Only a window that observes the session can step in"})


@pytest.mark.parametrize("token", [None, ""])
def test_without_a_token_nobody_observes(new_server, monkeypatch, run, token):
    """As when the backend is started by hand."""
    monkeypatch.delenv("THREEMAZE_OPERATOR_TOKEN", raising=False)
    if token is not None:
        monkeypatch.setenv("THREEMAZE_OPERATOR_TOKEN", token)
    kind, data = run(ask(new_server(), Connection(), "observe", {"token": token}))
    assert (kind, data["error"]) == (
        "observe_error", "This backend was started without a token, so nobody can observe it")


# --- The session notices nothing -------------------------------------------------------------------

NONSENSE = ["no JSON", "[]", "5", "{}", '{"type": "fly"}', '{"type": ["observe"]}', '{"type": "ping", "data": 5}',
            OBSERVE]
# What a stimulus window can do to a session
FORBIDDEN = {
    "experiment_unregister": {}, "experiment_stop": {}, "experiment_register": {"filename": HALLWAY},
    "position_update": {"seq": 1, "x": 0, "y": 0, "z": 500, "theta": 0},
    "renderer_status": {"kinds": ["rate"], "message": "x"}, "serial_init": {"port": "COM3", "baudRate": 9600}}


async def crowd(server, rig):
    """One window looks from the start to the end, one hangs and never takes a message, and one comes again
    and again, sends nonsense, and leaves."""
    looking, hanging = ControlWindow(server, rig), ControlWindow(server, rig)
    await looking.observe()
    hanging.send = lambda text: asyncio.get_running_loop().create_future()
    hanging.post(OBSERVE)
    await looking.until(lambda: server.console.session)

    while not server.console.session.is_over:
        coming = ControlWindow(server, rig)
        await coming.observe()
        for text in NONSENSE:
            coming.post(text)
        for kind, data in FORBIDDEN.items():
            assert await coming.ask(kind, data) == ("error", {
                "code": "INTERNAL_ERROR", "message": f"A window that observes cannot send {kind}"})
        await asyncio.sleep(0.7)
        await coming.leave()
        await asyncio.sleep(0.6)

    assert len(server.console.observers) == 2
    ticking = server.console._ticking
    await looking.leave()
    await hanging.leave()
    await asyncio.sleep(0)
    assert server.console.observers == {} and ticking.done()  # nobody looks: nothing is left to do


@pytest.mark.parametrize("name, scenario", [
    ("hallway01", "running"), ("hallway02", "falls"), ("hallway04", "slow_window"), ("hallway02", "250_hz"),
    ("hallway01", "1000_hz"), ("hallway01", "odd_lines"), ("hallway02", "quit_in_pulse"),
    ("hallway01", "no_folder"), ("hallway04", "window_crash"), ("hallway01", "unplugged"),
])
def test_looking_changes_nothing(name, scenario):
    """The stimulus window, the data file, the valve and the log get the same, line by line."""
    # At 60 frames per second every third frame falls on a sample exactly, and so does the end. Which of the
    # two comes first then depends on the last bit of the virtual clock, and with it on every other timer
    options = {**SCENARIOS[scenario], "fps": SCENARIOS[scenario].get("fps", 60) * 0.99787}
    for name_of_time in {"seconds", "unplugged"} & options.keys():
        options[name_of_time] += 0.0137
    alone = trace_session(f"{name}_experiment.py", **options)
    trace = trace_session(f"{name}_experiment.py", beside=crowd, **options)
    assert len(trace) > 40 and [pair for pair in zip(trace, alone) if pair[0] != pair[1]][:1] == []
    assert len(trace) == len(alone)


def test_a_mistake_in_the_console_stays_in_the_log(monkeypatch, caplog):
    def mistake(self):
        raise RuntimeError("a mistake")

    async def script(window):
        monkeypatch.setattr(Session, "trial", property(mistake))  # which every event and position needs
        monkeypatch.setattr(Session, "status", mistake)

    options = dict(seconds=6.0137, fps=59.87)
    alone = trace_session(HALLWAY, **options)
    assert operate(HALLWAY, script, **options).trace == alone
    errors = [record.getMessage() for record in caplog.records if record.levelno >= logging.ERROR]
    assert sorted(errors) == [f"The operator's console failed in {name}(); the session goes on"
                              for name in ("_event", "_tell_status", "position")]


def test_a_request_for_a_session_that_makes_no_sense_leaves_the_running_one_alone():
    async def beside(server, rig):
        window, stranger = ControlWindow(server, rig), ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        for data in (None, [], {}, {"filename": ""}, {"filename": HALLWAY}):
            assert (await stranger.ask("experiment_register", data))[0] == "experiment_error"
        await window.at(5)
        assert window.status["state"] == "running" and window.status["trials"] == 1
        await stranger.leave()
        await window.session_ends()
        await window.leave()

    trace_session(HALLWAY, beside=beside, seconds=6.0)


def test_the_session_ends_with_its_stimulus_window():
    """Whoever still observes it."""
    found = operate(HALLWAY, look, end="crash", seconds=6.0)
    assert "6000.000 daq close" in found.trace and found.window.status["state"] == "ended"


def test_neither_a_serial_monitor_nor_a_control_window_that_is_still_connecting_keeps_the_session():
    """Both count as stimulus windows, the second until it asks to observe. But the session is not theirs."""
    async def beside(server, rig):
        monitor, window = ControlWindow(server, rig), ControlWindow(server, rig)
        await window.at(6.5)
        kind, data = await window.ask("observe", {"token": TOKEN})
        assert kind == "observing" and data["session"]["state"] == "ended"
        assert data["session"]["window"]["connected"] is False
        await monitor.leave()
        await window.leave()

    assert "6000.000 daq close" in trace_session(HALLWAY, beside=beside, end="crash", seconds=6.0)


def test_a_stimulus_window_that_begins_to_observe_ends_its_session():
    """It shows the stimulus no longer. Whoever else is there does not either."""
    async def beside(server, rig):
        monitor = ControlWindow(server, rig)
        await monitor.at(5)
        (stimulus,) = server.active_clients - {monitor}
        stimulus.post("observe", {"token": TOKEN})
        await monitor.at(5.01)
        assert server.console.session.is_over
        await monitor.leave()

    assert "5000.000 daq close" in trace_session(HALLWAY, beside=beside, seconds=6.0)


def test_an_observer_gets_no_samples():
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.at(4.01)
        assert window.messages("serial_data")  # as every client that has not said what it is
        window.got.clear()
        await window.observe()
        await window.session_ends()
        assert {message["type"] for message in window.got} == {
            "observing", "session_status", "session_event", "session_positions"}
        await window.leave()

    trace_session(HALLWAY, beside=beside, seconds=6.0)


# --- An observer that does not keep up ------------------------------------------------------------

def test_one_that_does_not_read_loses_positions_first_and_its_connection_last(run, caplog):
    class Hanging(Connection):
        closed = None

        def __init__(self):
            super().__init__()
            self.reads = asyncio.Event()

        async def send(self, text):
            await self.reads.wait()
            await super().send(text)

        async def close(self, code, reason):
            self.closed = code
            self.transport = SimpleNamespace(abort=self.reads.set)

    async def session():
        console = OperatorConsole(TOKEN, None, None)
        slow, hanging = Hanging(), Hanging()
        for connection in (slow, hanging):
            console.observe(connection, {"token": TOKEN})
        console.begin(HALLWAY)
        console.running()

        async def go_on(first, last):
            for n in range(first, last):
                console.position({"x": 0, "y": 0, "z": n, "theta": 0})
                console.session.next_row_at = 0  # the next one is not too early
                console._tell_news()
                console.warning(f"warning {n}")
                await asyncio.sleep(0)

        await go_on(0, 100)
        slow.reads.set()
        await asyncio.sleep(0.01)
        kinds = [message["type"] for message in slow.sent]
        assert kinds.count("session_event") == 101  # all of them, and the start
        assert 10 < kinds.count("session_positions") < WAITING_WITHOUT_POSITIONS

        await go_on(100, WAITING_AT_MOST)
        assert (slow.closed, hanging.closed) == (None, 1013)
        assert slow.sent[-1]["data"]["text"] == f"warning {WAITING_AT_MOST - 1}"
        for connection in (slow, hanging):
            console.leave(connection)

    run(session())
    assert [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING] == [
        "A control window does not read what it is sent; closing its connection"]


def test_a_flood_of_messages_leaves_the_experiment_its_turns(server, run):
    """Messages that have arrived together are read without a pause otherwise."""
    class Flood(Connection):
        remote_address = ("127.0.0.1", 50001)

        async def __aiter__(self):
            yield OBSERVE
            for _ in range(200):
                yield '{"type": "ping", "data": {}}'

    async def session():
        turns = 0
        flood = asyncio.create_task(server.handle_client(Flood()))
        while not flood.done():
            turns += 1
            await asyncio.sleep(0)
        return turns

    assert run(session()) >= 200


def test_a_window_that_hangs_does_not_hold_up_the_samples(server, run):
    """With real connections: the computer's buffers fill up, and then the backend's."""
    # The page of the control window is stuck: it reads nothing any more
    stuck = dict(compression=None, max_queue=1, ping_interval=None, close_timeout=0.1)

    async def session():
        async with websockets.serve(server.handle_client, "127.0.0.1", 0) as listening:
            url = f"ws://127.0.0.1:{listening.sockets[0].getsockname()[1]}"
            async with websockets.connect(url) as stimulus, websockets.connect(url, **stuck) as hanging:
                await hanging.send(OBSERVE)
                while not server.console.observers:
                    await asyncio.sleep(0.001)
                server.console.begin(HALLWAY)
                server.console.running()
                latest = 0
                for n in range(1500):
                    server.console.warning(f"{n} " + "x" * 5000)  # 7.5 MB in all
                    pushed = time.perf_counter()
                    server._push(server.client_queues, "serial_data", {"seq": n})
                    while json.loads(await stimulus.recv())["data"].get("seq") != n:
                        pass
                    latest = max(latest, time.perf_counter() - pushed)
                while server.console.observers:  # until it is closed
                    await asyncio.sleep(0.01)
                assert server.active_clients
                return latest

    assert run(session()) < 0.9  # s; closing the connection of the stuck one takes 1 s


def test_a_long_session_that_nobody_watches_keeps_little():
    console = OperatorConsole(TOKEN, None, None)
    console.begin(HALLWAY)
    for n in range(10_000):
        console.sample({"timestamp": n})
        console.position({"x": 0, "y": 0, "z": n, "theta": 0})
        console.warning(f"warning {n}")
    session = console.session
    kept = session.sample_times, session.rows, session.track, session.warnings, session.events
    assert [len(one) for one in kept] == [4000, 0, 0, 100, EVENTS_KEPT]


# --- What an observer gets -------------------------------------------------------------------------

def test_the_rate_of_samples_in_a_burst(monkeypatch):
    """After a time in which the backend hung, the samples that waited come within a few steps of the clock."""
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr("backend.src.operator_console.time", SimpleNamespace(time=lambda: clock.now, monotonic=lambda: clock.now))
    console = OperatorConsole(TOKEN, None, None)
    console.begin(HALLWAY)
    rates = []
    for step in range(200):  # of 1/64 s: two samples in each of the first 20, then one in every third
        clock.now += 1 / 64
        for _ in range(2 if step < 20 else step % 3 == 0):
            console.sample({})
        rates.append(console.session.status()["samples"]["perSecond"])
    assert rates[0] == 0 and 0 <= min(rates) and max(rates) < 150
    assert rates[-1] == pytest.approx(64 / 3, abs=0.5)


def test_the_states_of_a_session():
    found = operate(HALLWAY, look, seconds=8.0)
    told = [message for message in found.window.got if message["type"] == "session_status"]
    states = [message["data"]["state"] for message in told]
    assert sorted(set(states), key=states.index) == ["starting", "running", "ended"]
    assert len({message["data"]["sessionId"] for message in told}) == 1
    at = {state: told[states.index(state)]["timestamp"] - OPENED for state in states}
    assert at == pytest.approx({"starting": 0, "running": 2500, "ended": 8000}, abs=1)  # at once
    times = [message["timestamp"] for message in told]
    assert max(after - before for before, after in zip(times, times[1:])) <= 1100
    assert ["endedAt" in message["data"] for message in told] == [state == "ended" for state in states]


@pytest.mark.parametrize("message", ["experiment_stop", "experiment_unregister"])
def test_a_session_that_a_window_ends_has_ended(message):
    async def beside(server, rig):
        window, other = ControlWindow(server, rig), ControlWindow(server, rig)
        await window.observe()
        await window.at(5)
        await other.ask(message, {})
        assert (window.status["state"], window.status["summary"]["trialNumber"]) == ("ended", 1)
        await window.leave()
        await other.leave()

    trace_session(HALLWAY, beside=beside, seconds=6.0)


@pytest.mark.parametrize("end, ended_by", [("close", "window"), ("crash", "window"), ("quit", None)])
def test_a_session_that_ended_by_itself_says_so(end, ended_by):
    window = operate(HALLWAY, look, end=end, seconds=4.0).window
    assert window.status["state"] == "ended" and window.status.get("endedBy") == ended_by
    assert [event.get("endedBy") for event in window.events("end")] == [ended_by]


def test_what_a_status_says(monkeypatch):
    data_file = "D:\\three-maze-data\\hallway02_experiment-20260102-030407.txt"
    monkeypatch.setattr("os.path.getsize", lambda path: {data_file: 5120}[path])

    async def script(window):
        await window.at(9.02)
        script.message = [message for message in window.got if message["type"] == "session_status"][-1]
        script.trial_end, script.reward = window.events("trial_end")[-1], window.events("reward")[-1]
        script.row = [row for row in window.rows if row[0] <= script.message["timestamp"]][-1]
        await window.step("mark")

    found = operate("hallway02_experiment.py", script, falls=((3, 3.6),), seconds=11.5)
    x, z, y, heading = script.row[1:5]
    assert -50 < z < -30
    assert script.message["data"] == {
        "state": "running", "sessionId": f"hallway02_experiment-{OPENED}", "startedAt": OPENED,
        "experiment": "hallway02_experiment.py", "maze": "Hallway02", "start": {"x": 0, "z": 0, "heading": 0},
        "trials": 2, "rewards": 2, "falls": 1, "manualRewards": 0, "waterMs": 140,
        "lastTrialAt": script.trial_end["t"], "lastRewardAt": script.reward["t"],
        "samples": {"count": 134, "perSecond": 20.0, "ageMs": pytest.approx(25, abs=25)},
        "port": "COM3", "valve": {"available": True}, "dataFile": data_file, "dataBytes": 5120,
        "window": {"connected": True, "ageMs": pytest.approx(25, abs=25), "picture": "shown", "warnings": [],
                   "lateFrames": 0},
        "position": {"x": x, "z": z, "y": y, "heading": heading, "speed": pytest.approx(33.5, abs=0.2)},
        "frozen": False, "blank": False,
        "steps": ["reward", "teleport", "freeze", "display", "set", "note", "mark", "endSession"],
        "settings": [{"name": "WATER_DURATION_MS", "label": "Reward", "unit": "ms", "min": 40, "max": 300,
                      "value": 70},
                     {"name": "TRIAL_END_Y", "label": "Trial ends at", "unit": "cm", "min": 20, "max": 90,
                      "value": 70.0}],
        "actions": []}

    end = found.window.status
    assert end["state"] == "ended" and end["endedAt"] == pytest.approx(OPENED + 11_500, abs=1)
    assert end["summary"]["numRewards"] == end["rewards"] == 3 and end["steps"] == []
    assert end["operatorFile"] == data_file.replace(".txt", ".operator.jsonl")


@pytest.mark.parametrize("options, error", [
    (dict(port="missing"), "could not open port 'COM3': not found"),
    (dict(folder="missing"), "[Errno 3] The system cannot find the path specified: 'D:\\\\'"),
])
def test_a_session_that_cannot_start(options, error):
    window = operate(HALLWAY, look, seconds=4.0, **options).window
    assert (window.status["state"], window.status["error"], window.status["steps"]) == ("failed", error, [])
    assert [event["error"] for event in window.events("failed")] == [error] and window.status["port"] == "COM3"
    assert not window.events("start", "end")


@pytest.mark.parametrize("name, error", [("broken.py", "NameError in broken.py, line 1: name 'COM3' is not defined"),
                                         ("missing.py", "Experiment file not found: missing.py")])
def test_an_experiment_that_cannot_be_loaded(tmp_path, name, error):
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "broken.py").write_text("PORT = COM3", encoding="utf-8")
    status = operate(name, look, tmp_path, seconds=1.0).window.status
    assert (status["state"], status["error"], status["experiment"]) == ("failed", error, name)
    assert (status["maze"], status["trials"]) == (None, 0)


def test_one_that_comes_later_gets_the_session_so_far():
    async def beside(server, rig):
        first, second = ControlWindow(server, rig), ControlWindow(server, rig)
        await first.observe()
        await second.at(7)
        kind, data = await second.ask("observe", {"token": TOKEN})
        assert kind == "observing" and data["session"]["trials"] == 2
        assert [event["kind"] for event in data["events"]] == ["start", *["reward", "trial_end", "reset"] * 2]
        assert data["events"] == first.events()
        await first.session_ends()
        assert data["events"] + second.events() == first.events()  # none is lost and none comes twice
        await first.leave()
        await second.leave()

    trace_session(HALLWAY, beside=beside, seconds=9.0)


def test_the_last_events_are_kept(run):
    async def session():
        console, connection = OperatorConsole(TOKEN, None, None), Connection()
        console.begin(HALLWAY)
        for n in range(EVENTS_KEPT + 100):
            console.warning(f"warning {n}")
        console.observe(connection, {"token": TOKEN})
        await asyncio.sleep(0)
        console.leave(connection)
        return [event["text"] for event in connection.sent[0]["data"]["events"]]

    assert run(session()) == [f"warning {n}" for n in range(100, EVENTS_KEPT + 100)]


# --- Positions -------------------------------------------------------------------------------------

@pytest.mark.parametrize("period_ms, fps, at_least", [(50, 60, 19), (4, 60, 17), (1, 144, 17), (50, 15, 14)])
def test_positions_are_at_most_20_a_second_in_10_messages(period_ms, fps, at_least):
    def most_in_a_second(times):
        return max(sum(t <= u < t + 1000 for u in times) for t in times)

    window = operate(HALLWAY, look, period_ms=period_ms, fps=fps, motion=lambda k: (0, period_ms * 0.1, 0, 0),
                     seconds=8.5).window
    assert most_in_a_second([m["timestamp"] for m in window.got if m["type"] == "session_positions"]) <= 10
    times = [row[0] for row in window.rows]
    assert most_in_a_second(times) <= 21  # one more where the first is a little late
    assert at_least <= len(times) / 6


@pytest.mark.parametrize("period_ms", [50, 4])
def test_the_way_of_a_trial_goes_on_to_its_end(period_ms):
    """Also when the position that ended it comes too soon after the last row to be one."""
    rows = operate(HALLWAY, look, period_ms=period_ms, fps=144, motion=straight(48), seconds=9.0).window.rows
    ends = [before[2] for before, after in zip(rows, rows[1:]) if after[5] > before[5]]
    assert len(ends) > 3 and max(ends) <= -70


def test_the_window_lives_while_its_positions_are_still_late(server, run):
    async def session():
        server.console.begin(HALLWAY)
        server.active_experiment = HallwayExperiment("test", {})
        server._late_samples = range(1, 3)  # after the end of a trial
        assert await server._handle_position_update({"seq": 1, "x": 0, "y": 0, "z": 70, "theta": 0}) is None
        assert server.console.session.status()["window"]["ageMs"] is not None

    run(session())


def test_a_row_is_a_position_that_the_experiment_took():
    """The late ones, which still come from the end of the trial during its reward, are none."""
    found = operate(HALLWAY, look, delay_ms=60, seconds=7.0)
    taken = [data["z"] for _, data in sent(found.trace, "position_confirm") if data["action"] == "update"]
    rows = found.window.rows
    ends = [row for row in rows if abs(row[2]) >= 70]
    assert len(rows) > 60 and [row[5] for row in ends] == [1, 2]
    for _, x, z, y, heading, _ in rows:
        assert abs(z) >= 70 or min(abs(z - other) for other in taken) < 0.001
        assert (x, y, heading) == (0, 0.5, 0)
    # The number of the trial changes with the return to the start
    for before, after in zip(rows, rows[1:]):
        assert (after[5] > before[5]) == (after[2] > before[2]) == (before in ends)


@pytest.mark.parametrize("task", ["START, START_HEADING = (25, -30), 1.0", """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.START, self.START_HEADING = (25, -30), 1.0
    """])
def test_the_position_before_the_first_one_is_the_start(task, experiment):
    """While the session is starting, and after a return to the start until the window answers."""
    async def script(window):
        await window.at(1.5)
        assert window.status["state"] == "starting"
        assert window.status["position"] == {"x": 25, "z": -30, "y": 0.5, "heading": 1, "speed": 0}
        await window.until(lambda: window.events("reset"))
        assert window.server.console.session.place() == {"x": 25, "z": -30, "y": 0.5, "heading": 1}

    found = operate("new.py", script, experiment(BASE + task), seconds=6.0)
    assert found.window.rows[0][1:3] == pytest.approx([25, -30], abs=5)


@pytest.mark.parametrize("hours", [-1, 1])
def test_a_clock_that_is_set_changes_no_age_and_no_rate(hours):
    """Windows sets the clock of the PC when it has asked for the time. The control window goes on hearing of the
    session, and nothing in it looks an hour old."""
    async def script(window):
        await window.at(4)
        script.before, wall = window.status, operator_console.time.time
        window.got.clear()
        operator_console.time = SimpleNamespace(time=lambda: wall() + 3600 * hours, monotonic=now)
        await window.at(7)
        script.statuses, script.rows = window.messages("session_status"), window.rows
        for _ in range(2):  # which goes on, so it is told once
            window.server.console.warning("The bottle is nearly empty")
        await window.at(7.5)

    window = operate(HALLWAY, script, motion=straight(10), seconds=8.0).window  # no trial ends, so nothing happens
    assert len(script.statuses) == 3 and len(script.rows) == pytest.approx(60, abs=2)
    for status in script.statuses:
        assert status["samples"]["perSecond"] == pytest.approx(20, abs=1)
        assert 0 <= status["samples"]["ageMs"] <= 60 and 0 <= status["window"]["ageMs"] <= 80
        assert status["position"]["speed"] == pytest.approx(script.before["position"]["speed"], abs=0.5) != 0
    assert script.rows[-1][0] - OPENED == pytest.approx(7000 + 3_600_000 * hours, abs=200)  # the time of day is new
    assert len(window.events("warning")) == 1


def test_the_start_is_that_of_the_trial_that_runs(experiment):
    """The page measures from it how far the animal is ahead. A task moves that of the next trial, also in the middle of
    one; and here the first one is not where the class says."""
    async def script(window):
        await window.at(3)
        assert window.status["start"] == {"x": 0, "z": -10, "heading": 0.5}
        window.server.active_experiment.START = (5, 20)
        await window.at(4.1)
        assert window.status["start"] == {"x": 0, "z": -10, "heading": 0.5}
        await window.step("teleport", to="start")
        assert window.status["start"] == {"x": 5, "z": 20, "heading": 0.5}
        window.server.active_experiment.START = None  # a slip: no trial can begin any more
        await window.at(5.2)
        assert window.status["start"] == {"x": 5, "z": 20, "heading": 0.5}

    found = operate("new.py", script, experiment(BASE + """
    START_HEADING = 0.5
    async def initialize(self, config):
        self.START = (0, -10)
        return await super().initialize(config)
    """), seconds=6.0)
    assert found.window.status["start"] == {"x": 5, "z": 20, "heading": 0.5}  # also after the end


def test_the_start_is_where_a_task_puts_the_animal_by_itself(experiment):
    async def script(window):
        await window.until(lambda: window.events("reset"))
        assert window.server.console.session.place() == {"x": 7, "z": -8, "y": 0.5, "heading": 0}
        await window.at(5)
        assert window.status["start"] == {"x": 7, "z": -8, "heading": 0}

    operate("new.py", script, experiment(BASE + """
    def _reset_player(self):
        self.position[:] = 7, -8, 2, 0
    """), seconds=5.5)


def test_a_late_position_only_shows_that_the_window_lives(monkeypatch):
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr("backend.src.operator_console.time", SimpleNamespace(time=lambda: clock.now, monotonic=lambda: clock.now))
    console = OperatorConsole(TOKEN, None, None)
    console.begin(HALLWAY)
    console.position({"x": 1, "y": 2, "z": 3, "theta": 4})
    clock.now += 5
    console.position({"x": 5, "y": 6, "z": 70, "theta": 8}, is_late=True)
    status = console.session.status()
    assert status["window"]["ageMs"] == 0
    assert status["position"] == {"x": 1, "z": 3, "y": 2, "heading": 4, "speed": 0}


def test_whoever_comes_next_gets_no_old_positions(run):
    async def session():
        console, first, second = OperatorConsole(TOKEN, None, None), Connection(), Connection()
        console.begin(HALLWAY)
        console.observe(first, {"token": TOKEN})
        console.position({"x": 0, "y": 0, "z": 1, "theta": 0})
        console.leave(first)
        console.observe(second, {"token": TOKEN})
        console._tell_news()
        await asyncio.sleep(0)
        console.leave(second)
        return [message["type"] for message in second.sent]

    assert "session_positions" not in run(session())


# --- Events ----------------------------------------------------------------------------------------

def test_the_events_of_trials_and_falls():
    window = operate("hallway02_experiment.py", look, falls=((4.5, 12),), seconds=12.5).window
    assert [(event["kind"], event["trial"]) for event in window.events()] == [
        ("start", 1), ("reward", 1), ("trial_end", 1), ("reset", 1), ("fall", 2), ("reset", 2), ("fall", 2),
        ("end", 2)]
    (reward,), (trial_end,), (end,) = (window.events(kind) for kind in ("reward", "trial_end", "end"))
    assert (reward["n"], reward["ms"], reward["manual"]) == (1, 70, False)
    assert trial_end["rewarded"] is True and trial_end["durationS"] == pytest.approx(1.67, abs=0.05)
    assert [event["cause"] for event in window.events("reset")] == ["trial", "fall"]
    assert end["summary"]["fallCount"] == 2


@pytest.fixture
def experiment(tmp_path):
    """experiment(code): the folder with an experiment new.py of this content."""
    def write(code):
        (tmp_path / "experiments").mkdir(exist_ok=True)
        (tmp_path / "experiments" / "new.py").write_text(code, encoding="utf-8")
        return tmp_path
    return write


BASE = "from backend.src.hallway_base import HallwayExperiment\nclass Experiment(HallwayExperiment):\n    "


def test_a_trial_without_water_and_one_that_is_aborted(experiment):
    window = operate("new.py", look, experiment(BASE + """
    def reward_ms(self):
        return 0
    def trial_aborted(self):
        return self.trial_number == 1 and self.position[1] < -30
    """), seconds=7.0).window
    assert window.events("trial_end")[0]["rewarded"] is False and not window.events("reward")
    assert [event["cause"] for event in window.events("reset")][:3] == ["trial", "abort", "abort"]


# --- Warnings --------------------------------------------------------------------------------------

def warnings(window):
    return [event["text"] for event in window.events("warning")]


def test_a_warning_that_goes_on_is_told_once():
    """An unplugged treadmill is an error in the log a thousand times a second."""
    found = operate(HALLWAY, look, unplugged=6.0, seconds=9.0)
    assert sum("Serial read error" in line for line in found.trace) > 1000
    assert warnings(found.window) == ["Serial read error: ClearCommError failed"]
    samples = found.window.status["samples"]
    assert samples["ageMs"] > 2900 and samples["perSecond"] == 0


def test_a_warning_that_comes_again_is_told_again():
    async def script(window):
        for at in (3, 11, 19, 30):
            await window.at(at)
            window.server.active_experiment.log("The spout is clogged", logging.WARNING)

    window = operate(HALLWAY, script, motion=lambda k: (0, 0, 0, 0), seconds=31.0).window
    assert [round((event["t"] - OPENED) / 1000) for event in window.events("warning")] == [3, 30]


def test_whatever_an_experiment_logs_is_told_as_a_text():
    """An error itself, which is a new object each time, and what cannot be a key of a dict."""
    async def script(window):
        for _ in range(3):
            window.server.active_experiment.log(ValueError("no such arm: 7"), logging.ERROR)
        for message in (["left", 3], None, AssertionError()):
            window.server.active_experiment.log(message, logging.WARNING)
        await window.at(1)

    window = operate(HALLWAY, script, seconds=1.0).window
    assert warnings(window) == ["no such arm: 7", "['left', 3]", "None", ""]


def test_without_a_valve_the_operator_is_told_why():
    window = operate(HALLWAY, look, daq="missing", seconds=6.0).window
    reason = "Could not find an installation of NI-DAQmx"
    assert window.status["valve"] == {"available": False, "reason": reason}
    assert warnings(window) == [
        f"DAQ not available: {reason}", "DAQ not available for water delivery", "Water delivery failed"]


def test_an_error_of_the_experiment_reaches_the_operator(experiment):
    root = experiment(BASE + "def trial_ended(self): return self.position[1] < -20 and unknown\n")
    assert warnings(operate("new.py", look, root, seconds=5.0).window) == [
        "Error in the backend: name 'unknown' is not defined"]


def test_an_experiment_that_changes_what_all_experiments_share_is_told_once(experiment, shared_class):
    """As it begins, and not again at its end. What it changes while it runs is told then."""
    root = experiment(BASE.replace("class", "HallwayExperiment.WATER_DURATION_MS = 700\nclass") + """
    def reward_ms(self):
        HallwayExperiment.TRIAL_END_Y = 71
        return 70
    """)
    window = operate("new.py", look, root, seconds=14.0).window
    assert [text.split(", ")[0] for text in warnings(window)] == [
        "new.py changes HallwayExperiment.WATER_DURATION_MS", "new.py changes HallwayExperiment.TRIAL_END_Y"]
    assert [event["kind"] for event in window.events()][:2] == ["start", "warning"]
    assert [event["kind"] for event in window.events()][-2:] == ["warning", "end"]


def test_an_end_that_fails_tells_of_such_changes_too(experiment, shared_class):
    window = operate("new.py", look, experiment(BASE + """
    async def terminate(self):
        await super().terminate()
        HallwayExperiment.WATER_DURATION_MS = 700
        raise OSError("the disk is full")
    """), seconds=4.0).window
    assert [text.split(", ")[0] for text in warnings(window)] == ["new.py changes HallwayExperiment.WATER_DURATION_MS"]


def test_what_the_backend_loses_is_told(server, run, tmp_path):
    async def session():
        server.console.begin(HALLWAY)
        server.client_queues["a window"] = asyncio.Queue(maxsize=1)
        for _ in range(3):
            server._push(["a window"], "serial_data", {})
        server.active_experiment = SimpleNamespace(data_file_path=str(tmp_path / "missing" / "data.txt"))
        await server._handle_renderer_status({"kinds": []})
        return [event["text"] for event in server.console.session.events]

    lost, unwritten = run(session())
    assert lost == "A window does not read what it is sent: a message serial_data is lost"
    assert unwritten.startswith("Cannot write to ") and "data.renderer.jsonl" in unwritten


FINE = {"kinds": [], "message": "Frame clock OK", "details": {"effectiveHz": 60.0, "droppedFrames": 0}}
LATE = {"kinds": ["drops", "primary"], "message": "3 frames were dropped | not the primary display",
        "details": {"effectiveHz": 59.41, "droppedFrames": 3}}


def test_the_frame_clock_of_the_stimulus_window(server, run):
    """Its reports come every five seconds; the warnings are told when they change."""
    async def session():
        server.console.begin(HALLWAY)
        for report in (FINE, LATE, LATE):
            await server._handle_renderer_status(report)
        window = server.console.session.status()["window"]
        assert (window["fps"], window["lateFrames"]) == (59.4, 6)
        assert window["warnings"] == ["3 frames were dropped", "not the primary display"]
        assert [event["text"] for event in server.console.session.events] == window["warnings"]
        await server._handle_renderer_status(FINE)
        assert server.console.session.status()["window"]["warnings"] == []

    run(session())


FRAME = 1000 / 60  # ms


def report_of(frames, display_hz=60, kinds=(), hz=60):
    """What src/utils/frameClock.js makes of 300 frames, each this many refreshes of the display after the last."""
    intervals = sorted(1000 / hz * refreshes for refreshes in frames * (300 // len(frames)))
    on_time = [ms for ms in intervals if abs(ms - intervals[150]) < 0.25 * intervals[150]]
    most = statistics.fmean(on_time)
    return {"kinds": list(kinds), "message": "", "details": {
        "effectiveHz": 1000 / statistics.fmean(intervals), "vsyncHz": 1000 / most, "displayHz": display_hz,
        "droppedFrames": sum(max(0, math.floor(ms / most + 0.5) - 1) for ms in intervals)}}


@pytest.mark.parametrize("frames, options, late", [
    ([1], {}, 0), ([1] * 99 + [2], {}, 3), ([1, 1, 1, 2, 2], {}, 120),  # as the clock counts
    ([1, 2], {}, 150), ([1, 2, 2], {}, 200), ([2], {}, 300), ([3], {}, 600), ([1, 2, 2, 3, 3], {}, 360),
    ([1, 2], dict(hz=59.94, display_hz=59), 150), ([2], dict(hz=144, display_hz=144), 300),
    ([1, 2], dict(display_hz=None), 150), ([1, 2], dict(display_hz=0), 150),  # nobody knows its rate
    # These frames are on time: that of a timer, on a slow display, or by a primary display that is slower
    ([1], dict(hz=56.5), 0), ([1], dict(hz=30, display_hz=30), 0), ([1], dict(display_hz=144, kinds=["primary"]), 0),
])
def test_late_frames_are_counted_however_many_they_are(server, run, frames, options, late):
    """The frame clock takes the rate of most frames for that of the display."""
    async def session():
        server.console.begin(HALLWAY)
        for _ in range(2):
            await server._handle_renderer_status(report_of(frames, **options))
        return server.console.session.status()["window"]["lateFrames"]

    assert run(session()) == 2 * late


def test_a_report_has_as_many_frames_as_the_console_thinks():
    clock = (REPO / "src" / "utils" / "frameClock.js").read_text(encoding="utf-8")
    assert f"constructor({{ windowFrames = {FRAMES_IN_A_REPORT}, " in clock


@pytest.mark.parametrize("report", [
    {"kinds": ["drops"]}, {"kinds": ["drops"], "message": 5}, {"kinds": [], "details": [1]},
    {"kinds": [], "details": {"effectiveHz": "fast"}}, {"kinds": [], "details": {"droppedFrames": "many"}},
    {"kinds": [], "details": {"vsyncHz": 30}}, {"kinds": [], "details": {"vsyncHz": 30, "effectiveHz": 0}}])
def test_a_report_that_nobody_understands_leaves_the_status_as_it_is(server, run, report):
    """Any client can send one."""
    async def session():
        server.console.begin(HALLWAY)
        for sent_first in (LATE, report):
            await server._handle_renderer_status(sent_first)
        window = server.console.session.status()["window"]
        assert (window["fps"], window["lateFrames"], len(window["warnings"])) == (59.4, 3, 2)

    run(session())


# --- An experiment without hallway_base.py --------------------------------------------------------

SELF_CONTAINED = """
import asyncio, math

class Experiment:
    def __init__(self, experiment_id, config, hardware_manager=None, event_callback=None):
        self.experiment_id, self.event_callback = experiment_id, event_callback
        self.trials = self.rewards = 0

    async def initialize(self, config):
        self.sending = asyncio.create_task(self.send())
        return {}

    async def send(self):
        for n in range(1000):
            speed = {'x': 0, 'z': -60}
            await self.event_callback('serial_data', {'velocity': speed, 'deltaTheta': 0, 'seq': n + 1})
            await self.event_callback('lamp', {'on': True})  # is no sample
            await asyncio.sleep(0.05)

    async def process_position_update(self, data):
        if data['z'] > -70:
            return {'action': 'update', **data}
        self.trials += 1
        self.rewards += self.trials % 2 == 0
        return {'action': 'set', 'x': 0, 'y': 2, 'z': 0, 'theta': 0}

    def get_state(self):
        return {'experiment': {'trialNumber': self.trials, 'numRewards': self.rewards}}

    async def terminate(self):
        self.sending.cancel()
        return {'trials': self.trials, 'rate': math.nan}
"""


def test_a_self_contained_experiment_shows_what_it_can(experiment):
    async def script(window):
        await window.at(4.7)
        status = window.status
        assert (status["state"], status["trials"], status["rewards"]) == ("running", 3, 1)
        assert (status["maze"], status["port"], status["waterMs"], status["start"]) == (None, None, None, None)
        assert status["valve"] == {"available": False} and "dataFile" not in status
        assert status["samples"]["perSecond"] == pytest.approx(20, abs=0.5)
        assert status["position"]["speed"] == pytest.approx(60, abs=5)
        assert status["position"]["z"] in {row[2] for row in window.rows} - {0}  # as its window says

    window = operate("new.py", script, experiment(SELF_CONTAINED), seconds=5.0).window
    ends = window.events("trial_end")
    assert [event["rewarded"] for event in ends] == [False, True, False, True]
    assert [event["trial"] for event in ends] == [1, 2, 3, 4]
    assert [event["durationS"] for event in ends[:2]] == pytest.approx([1.2, 1.2], abs=0.1)
    assert [(event["trial"], event["cause"]) for event in window.events("reset")] == [
        (trial, "trial") for trial in (1, 2, 3, 4)]
    assert {row[5] for row in window.rows} == {1, 2, 3, 4, 5}
    assert window.status["summary"] == {"trials": 4, "rate": None}  # NaN is no JSON


@pytest.mark.parametrize("count", ["'3'", "None"])
def test_a_step_is_answered_whatever_an_experiment_counts(experiment, count):
    async def script(window):
        await window.at(1)
        assert window.status["trials"] is None
        assert await asyncio.wait_for(window.step("note", text="x"), 1) == {}
        assert window.events("note")[0]["trial"] == 1

    code = SELF_CONTAINED.replace("'trialNumber': self.trials", f"'trialNumber': {count}")
    operate("new.py", script, experiment(code), seconds=2.0)
