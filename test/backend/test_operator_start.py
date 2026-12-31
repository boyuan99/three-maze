"""The start of a session as the control window sees it and with the settings that the operator has chosen for it
(backend/src/operator_console.py, main.py, and operator_begin_with() of hallway_base.py)."""
import asyncio
import json
import logging
import math
import os
import threading
import time
from types import SimpleNamespace

import pytest
import websockets
from websockets.sync.client import connect

import hallway_sessions
from backend.src import rehearsal
from backend.src.hallway_base import HallwayExperiment
from backend.src.operator_console import OperatorConsole
from control_window import operate, record_in, sent
from hallway_sessions import TOKEN, trace_session
from test_hallway_base import errors_told, trials
from test_operator_console import SELF_CONTAINED
from test_operator_steps import calls, setting
from test_rehearsal import Window

HALLWAY = "hallway01_experiment.py"
REFUSED = "It cannot begin with these settings. "


async def look(window):
    """The script of an operator who only looks."""


@pytest.fixture
def experiment(tmp_path):
    """experiment(code): the folder with an experiment new.py whose class has this content, and that offers two settings."""
    def write(code):
        (tmp_path / "experiments").mkdir(exist_ok=True)
        (tmp_path / "experiments" / "new.py").write_text(
            "from backend.src.hallway_base import HallwayExperiment\nclass Experiment(HallwayExperiment):\n"
            "    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),\n"
            f"                         'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}}\n    {code}\n", encoding="utf-8")
        return tmp_path
    return write


def begin_with(**settings):
    """The options of a session that the operator lets begin with these."""
    return {"config": {"settings": settings}}


# --- With other settings than those of the file ----------------------------------------------------

WORKED_OUT = {
    "nothing": "pass",
    "a reward by __init__": """
    def __init__(self, **given):
        super().__init__(**given)
        self.small = self.WATER_DURATION_MS / 2
    def reward_ms(self):
        return self.small if self.trial_number % 2 == 0 else self.WATER_DURATION_MS""",
    "a goal before __init__ of the base": """
    def __init__(self, **given):
        self.goal = self.TRIAL_END_Y
        super().__init__(**given)
    def trial_ended(self):
        return abs(self.position[1]) >= self.goal""",
    "the place where trials begin": """
    START = property(lambda self: (0, self.TRIAL_END_Y / 7))""",
    "nothing, but it takes that place off a list": """
    places = [(0, -n) for n in range(10)]
    START = property(lambda self: self.places.pop())""",
}


@pytest.mark.parametrize("what", WORKED_OUT)
def test_a_session_with_settings_is_that_of_a_file_which_says_the_same(what, experiment):
    """From the first sample and the first trial on, line by line: for the window, the data, the valve and the log. Also
    if the experiment works something out of them, such as another reward: else the animal would not get what the status
    says."""
    def session(more="", **options):
        return trace_session("new.py", experiment(WORKED_OUT[what] + more), seconds=9.0, **options)

    asked = session(**begin_with(WATER_DURATION_MS=120, TRIAL_END_Y=35))
    said = session("\n    WATER_DURATION_MS, TRIAL_END_Y = 120, 35")
    told = [line for line in asked if line not in said]
    assert [line for line in asked if line in said] == said and len(trials(said)) > 4
    assert trials(asked)[0][1] == 120 and -37 < trials(asked)[0][0] <= -35
    # What is there besides is the record
    assert [line.split(" ")[1:3] for line in told] == [["data", "open"], ["data", "row"], ["data", "close"]]


def test_the_status_the_record_and_the_log_have_them_from_the_beginning(caplog):
    caplog.set_level(logging.INFO, logger="backend.src.operator_console")
    window_has = lambda status: {one["name"]: one["value"] for one in status["settings"]}  # noqa: E731
    found = operate(HALLWAY, look, seconds=6.0, **begin_with(WATER_DURATION_MS=45.5, TRIAL_END_Y=70))
    statuses = found.window.messages("session_status")
    assert {tuple(window_has(status).items()) for status in statuses} == {(("WATER_DURATION_MS", 45.5), ("TRIAL_END_Y", 70))}
    assert statuses[0]["state"] == "starting" and all("waiting" not in one for status in statuses for one in status["settings"])
    # Also the one that is as in the file: the operator has chosen it
    assert found.record == [
        {"time": 1_767_323_045_000.0, "action": "set", "arguments": {"name": name, "value": value}, "trial": 1,
         "position": {"x": 0, "z": 0, "y": 0.5, "heading": 0}, "sampleUs": None, "result": {"fromTrial": 1}, "atStart": True}
        for name, value in (("WATER_DURATION_MS", 45.5), ("TRIAL_END_Y", 70))]
    logged = [message.removeprefix("Operator: ") for message in caplog.messages if message.startswith("Operator: ")]
    assert [json.loads(line) for line in logged] == found.record
    assert not found.window.events("operator", "warning")
    assert found.window.status["operatorFile"].endswith(".operator.jsonl")


@pytest.mark.parametrize("settings, words", [
    ({"WATER_DURATION_MS": 39.9}, "Reward: from 40 to 300 ms, not 39.9"),
    ({"TRIAL_END_Y": 35, "WATER_DURATION_MS": 300.1}, "Reward: from 40 to 300 ms, not 300.1"),
    *(({"WATER_DURATION_MS": value}, f"Reward: from 40 to 300 ms, not {value!r}") for value in (
        "70", True, None, [70], {}, 0, -70, math.nan, math.inf, 10**30)),
    ({"MAX_REWARD_MS": 5000}, "The experiment offers no setting 'MAX_REWARD_MS'"),
    ({"TRIAL_END_X": 55}, "The experiment offers no setting 'TRIAL_END_X'"),  # that of a file as it was before an edit
    ([{"name": "WATER_DURATION_MS", "value": 70}], "They have to be names with their values, not [{'name': 'WATER_DURATION_MS', 'value': "),
    ("WATER_DURATION_MS", "They have to be names with their values, not 'WATER_DURATION_MS'"),
    (70, "They have to be names with their values, not 70"),
])
def test_settings_that_the_step_would_not_take_begin_nothing(settings, words):
    """The operator would believe in them. Neither the port nor the card nor a file is opened."""
    found = operate(HALLWAY, look, seconds=1.0, config={"settings": settings})
    assert errors_told(found.trace)[0] == REFUSED + words
    assert calls(found.trace, "serial|daq|data|folder") == [] == found.record
    status, (failed,) = found.window.status, found.window.events("failed")
    assert (status["state"], status["error"], status["waterMs"]) == ("failed", REFUSED + words, 0) and failed["error"] == status["error"]


@pytest.mark.parametrize("ms", [40, 300])
def test_the_limits_themselves_are_allowed(ms):
    assert trials(trace_session(HALLWAY, seconds=5.0, **begin_with(WATER_DURATION_MS=ms)))[0][1] == ms


@pytest.mark.parametrize("nothing", [{}, [], {"settings": {}}, {"settings": None}])
def test_without_settings_it_is_a_session_as_ever(nothing):
    assert trace_session(HALLWAY, seconds=6.0, config=nothing) == trace_session(HALLWAY, seconds=6.0)


def test_a_task_that_draws_where_a_trial_begins_is_asked_as_often_as_ever(experiment):
    """If the control window drew a place too, all trials of the session would begin elsewhere."""
    found = operate("new.py", look, experiment("""
    places = [(0, -5 * n) for n in range(10)]
    START = property(lambda self: self.places.pop())"""), seconds=6.0)
    assert [data["z"] for _, data in sent(found.trace, "position_confirm") if data["action"] == "set"][:3] == [-40, -35, -30]
    told = [status["start"]["z"] for status in found.window.messages("session_status")]
    assert told[1] == -40 and told == sorted(told)  # the first one is told before the task begins


BY_ITSELF = {
    "as it is made": """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.WATER_DURATION_MS = 90""",
    "as it begins": """
    async def initialize(self, config):
        self.WATER_DURATION_MS = 90
        return await super().initialize(config)""",
    "when it has begun": """
    async def initialize(self, config):
        state = await super().initialize(config)
        self.WATER_DURATION_MS = 90
        return state""",
    "with its settings": """
    def __init__(self, *args, **kwargs):
        self.OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300)}
        super().__init__(*args, **kwargs)""",
    "with settings that it works out": """
    OPERATOR_SETTINGS = property(lambda self: {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300)})""",
}


@pytest.mark.parametrize("when", BY_ITSELF)
def test_what_the_operator_has_chosen_counts_also_if_the_experiment_sets_it_itself(when, experiment):
    """An action or the task may change it later on, as it may what the file says."""
    root = experiment(BY_ITSELF[when] + """
    def reward_ms(self):
        given = self.WATER_DURATION_MS
        self.WATER_DURATION_MS = 200 if self.trial_number > 1 else given
        return given""")
    found = operate("new.py", look, root, seconds=11.0, **begin_with(WATER_DURATION_MS=60))
    assert [ms for _, ms in trials(found.trace)][:4] == [60, 60, 200, 200]
    running = next(status for status in found.window.messages("session_status") if status["state"] == "running")
    assert running["settings"][0]["value"] == 60
    # Without the operator the experiment has its own way
    own = 70 if "settings" in when else 90
    assert [ms for _, ms in trials(trace_session("new.py", root, seconds=8.0))][:2] == [own, own]


def test_the_first_sample_has_them_too(experiment):
    """Though the experiment sets its own as it begins, before anything comes from the ball."""
    trace = trace_session("new.py", experiment("""OPERATOR_SETTINGS = {'ENCODER_TO_CM': ('Gain', 'cm', 0.01, 0.1)}
    async def initialize(self, config):
        self.ENCODER_TO_CM = 0.05
        return await super().initialize(config)"""), seconds=3.0, **begin_with(ENCODER_TO_CM=0.02))
    assert {data["velocity"]["z"] for _, data in sent(trace, "serial_data")} == {-48 * 0.02 / 0.05}


def test_a_setting_that_refuses_its_value_begins_nothing(experiment):
    root = experiment("OPERATOR_SETTINGS = {'GAIN': ('Gain', '', 1, 10)}\n    GAIN = property(lambda self: 3)")
    trace = trace_session("new.py", root, seconds=1.0, **begin_with(GAIN=5))
    assert errors_told(trace)[0] == REFUSED + "property 'GAIN' of 'Experiment' object has no setter"
    assert calls(trace, "serial|daq|data") == []


def test_settings_with_which_every_trial_would_end_at_once_begin_nothing(experiment):
    trace = trace_session("new.py", experiment("START = (0, 50)"), seconds=1.0, **begin_with(TRIAL_END_Y=40))
    assert errors_told(trace)[0].startswith("Every trial would end where it begins, with water each time")
    assert calls(trace, "serial|daq|data") == []


def test_where_the_first_trial_begins_can_be_a_setting(experiment):
    found = operate("new.py", look, experiment("""
    START, OPERATOR_SETTINGS = (10, -5), {'START_HEADING': ('Looks to', 'rad', -3, 3)}"""), seconds=4.0, **begin_with(START_HEADING=1))
    assert {status["start"]["heading"] for status in found.window.messages("session_status")} == {1}
    assert found.record[0]["position"] == {"x": 10, "z": -5, "y": 0.5, "heading": 1}
    ahead = sent(found.trace, "serial_data")[0][1]["velocity"]
    assert math.atan2(-ahead["x"], -ahead["z"]) == pytest.approx(1)
    assert sent(found.trace, "position_confirm")[0][1]["theta"] == 1


def test_an_experiment_with_code_of_its_own_for_ball_and_valve_takes_none(tmp_path):
    """Nobody knows what it would make of them. It is refused before it is made, which could open its port."""
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "new.py").write_text(SELF_CONTAINED.replace(
        "self.trials = self.rewards = 0", "open('D:/made', 'w')") + "    OPERATOR_SETTINGS = {'trials': ('Trials', '', 1, 9)}\n",
        encoding="utf-8")
    found = operate("new.py", look, tmp_path, seconds=1.0, **begin_with(trials=2))
    assert found.window.status["error"] == (
        REFUSED + "new.py offers none: it does not build on backend/src/hallway_base.py") == errors_told(found.trace)[0]
    assert calls(found.trace, "data") == []


def test_nothing_of_a_start_goes_into_the_next_one():
    """Also of one that failed, or with other values."""
    later = iter([{}, {"WATER_DURATION_MS": 5000}, {"TRIAL_END_Y": 35}, {}, {}])

    async def beside(server, rig):
        rig.config = {"settings": next(later)}  # of the next one

    trace = trace_session(HALLWAY, beside=beside, scenes=5, seconds=5.0, **begin_with(WATER_DURATION_MS=120))
    assert [(round(y / 5) * 5, ms) for y, ms in trials(trace)] == [(-70, 120), (-70, 70), (-35, 70), (-35, 70), (-70, 70)]
    assert [line["arguments"]["value"] for line in record_in(trace)] == [120, 35]


def test_a_rehearsal_begins_with_them_too(monkeypatch):
    monkeypatch.setattr(hallway_sessions, "SceneWindow", Window)
    monkeypatch.setattr(rehearsal, "time", SimpleNamespace(perf_counter=hallway_sessions.now))
    monkeypatch.setattr(rehearsal, "running", False)

    async def script(window):
        await window.at(2.6)
        assert await window.ask("walker", {"on": True}) == ("walker_done", {"on": True})

    found = operate(HALLWAY, script, seconds=8.0, **begin_with(WATER_DURATION_MS=120, TRIAL_END_Y=20))
    assert any("The valve would have been open for 120 ms" in line for line in found.trace)
    first = found.window.messages("session_status")[0]
    assert first["rehearsal"] is True and setting(SimpleNamespace(status=first), "TRIAL_END_Y")["value"] == 20
    assert [line["atStart"] for line in found.record] == [True, True] and found.window.status["trials"] > 2


# --- What the control window hears of a start ------------------------------------------------------

def test_every_step_of_a_start_is_told_as_it_happens():
    found = operate(HALLWAY, look, seconds=4.0)
    told = [(message["timestamp"] - 1_767_323_045_000, message["data"]) for message in found.window.got
            if message["type"] == "session_status"]
    first = told[0][1]
    assert (first["state"], first["maze"], first["port"], first["window"]["connected"]) == ("starting", "Hallway01", "COM3", True)
    assert first["valve"] == {"available": False} and "dataFile" not in first and first["samples"]["count"] == 0

    def since(is_there):
        return next(at for at, status in told if is_there(status))
    assert [since(lambda status: status["window"]["connected"]), since(lambda status: status["samples"]["count"])] == [
        0, pytest.approx(2100, abs=51)]  # the first sample comes at 2050
    assert since(lambda status: status["valve"]["available"]) == since(lambda status: "dataFile" in status) == 2500


def test_a_valve_that_is_not_there_has_a_reason_also_if_the_card_gives_none(experiment):
    """Without one the control window takes it for not known, and raises no alarm that no water comes."""
    root = experiment("def _new_daq_task(self): raise NotImplementedError")
    window = operate("new.py", look, root, seconds=3.0).window
    assert window.status["valve"] == {"available": False, "reason": "NotImplementedError"}
    assert [event["text"] for event in window.events("warning")] == ["DAQ not available: NotImplementedError"]


def test_what_an_experiment_declares_wrongly_is_told_after_its_first_status(experiment):
    """A page puts an event to the session of which it has the status."""
    for code, kinds in (("OPERATOR_ACTIONS = {'no_such': 'x'}", ["session_status", "session_event"]),
                        ("PORT = unknown", ["session_status", "session_event", "session_status"])):
        window = operate("new.py", look, experiment(code), seconds=1.0).window
        assert [message["type"] for message in window.got[1:]][:len(kinds)] == kinds
        assert len({status["sessionId"] for status in window.messages("session_status")}) == 1


def test_the_look_at_the_data_folder_leaves_the_event_loop_as_it_was(monkeypatch):
    """Of two things that are due at the same moment another one came first with a timer more: in one of a hundred
    simulated sessions the last sample then had a row, or the last trial got no water."""
    monkeypatch.setattr("backend.src.hallway_base.asyncio.wait", None)  # which sets one
    assert len(trials(trace_session(HALLWAY, seconds=5.0))) == 1


def test_a_folder_that_does_not_answer_holds_up_no_start(monkeypatch, run):
    """Such as DATA_DIR on a network that is gone, if the experiment writes its data elsewhere."""
    class Experiment(HallwayExperiment):
        async def _open_serial(self): pass
        def _open_daq(self): pass
        def _open_data_file(self): pass

    async def start():
        begun = time.perf_counter()
        await Experiment("new", {}).initialize({})
        answers.set()
        return time.perf_counter() - begun

    answers = threading.Event()
    monkeypatch.setattr("os.path.isdir", lambda path: answers.wait(4))
    assert run(start()) < 2


def test_two_windows_that_ask_at_once_begin_one_session():
    """While the news of the first go out, the second is not taken."""
    found = operate(HALLWAY, look, windows=2, seconds=4.0)
    statuses = found.window.messages("session_status")
    assert len({status["sessionId"] for status in statuses}) == 1
    assert {status["state"] for status in statuses} == {"starting", "running", "ended"}
    assert errors_told(found.trace)[0] == "Another experiment is already active"
    assert calls(found.trace, "serial open|daq create|data open") == calls(
        trace_session(HALLWAY, seconds=4.0), "serial open|daq create|data open")


@pytest.mark.parametrize("has_begun", [False, True])
def test_a_start_that_is_ended_while_its_news_go_out_opens_nothing(has_begun, experiment, monkeypatch):
    """The step had waited while the file of the experiment was loaded. For 2.5 s nobody else could have the port."""
    ending = []

    async def end(console):
        ending.append(asyncio.create_task(console._end_session()))
        if not has_begun:  # else it comes while the stimulus window hears where trials begin
            await ending[0]

    monkeypatch.setattr(OperatorConsole, "opening", end)
    found = operate("new.py", look, experiment("START = (0, -10)"), seconds=1.0)
    assert (found.window.status["state"], found.window.status["endedBy"]) == ("ended", "operator")
    assert errors_told(found.trace)[0] == "Experiment was stopped while it was loading"
    assert calls(found.trace, "serial|daq|data|folder") == []
    assert any("INITIALIZE START" in line for line in found.trace) is has_begun


def test_a_data_file_that_cannot_be_opened_is_not_told_as_one(monkeypatch, caplog):
    """The page would tick it off, though the start has failed for it. Nor does a record go beside it."""
    class Locked(hallway_sessions.DataFile):
        def __init__(self, rig, path, *args, **kwargs):
            raise PermissionError(13, "Permission denied", path)

    monkeypatch.setattr(hallway_sessions, "DataFile", Locked)
    status = operate(HALLWAY, look, seconds=3.0, **begin_with(WATER_DURATION_MS=120)).window.status
    assert status["state"] == "failed" and status["error"].startswith("[Errno 13] Permission denied: 'D:")
    assert "dataFile" not in status and "Cannot write" not in caplog.text


@pytest.mark.parametrize("seconds", [0, 1, 2.3])
def test_a_window_that_leaves_during_the_start(seconds):
    found = operate(HALLWAY, look, end="crash", seconds=seconds)
    status = found.window.status
    assert (status["state"], status["endedBy"], status["window"]["connected"]) == ("ended", "window", False)
    opened = calls(found.trace, "serial (?:open|close)")
    assert [call.split(" ")[1] for call in opened] in (["open", "close"], []) and calls(found.trace, "daq|data") == []


class Watching(threading.Thread):
    """A control window with a real connection, in a thread: it reads also while the event loop of the backend is held
    up. got: [(time, message)]"""

    def __init__(self, url):
        super().__init__(daemon=True)
        self.url, self.got, self.is_there = url, [], threading.Event()
        self.start()

    def run(self):
        with connect(self.url) as connection:
            connection.send(json.dumps({"type": "observe", "data": {"token": TOKEN}}))
            for text in connection:
                self.got.append((time.perf_counter(), json.loads(text)))
                self.is_there.set()


def test_what_is_known_goes_out_before_something_holds_up_the_event_loop(new_server, monkeypatch, run, tmp_path):
    """The port, and a disk that sleeps. With real connections: only there one can hold the messages up."""
    monkeypatch.setenv("THREEMAZE_OPERATOR_TOKEN", TOKEN)
    server, at = new_server(), {}

    class Experiment(HallwayExperiment):
        MAZE, DATA_DIR = "Hallway01", str(tmp_path)
        OPERATOR_ACTIONS = {"wrong": "Not there", "as_well": "Nor this"}

        async def _open_serial(self):
            time.sleep(0.3)
            at["port"] = time.perf_counter()
            await asyncio.sleep(0.11)  # then a status has just gone out, and the next one is due in 0.09 s

        def _new_daq_task(self):
            raise RuntimeError("no card")

        def _open_data_file(self):
            super()._open_data_file()
            at["file"] = time.perf_counter()

    is_there = os.path.isdir

    def wakes_up(path):
        if str(path) == str(tmp_path) and "file" not in at:
            time.sleep(0.25)
        return is_there(path)

    async def start():
        server.experiment_loader.load_experiment = lambda filename: Experiment
        async with websockets.serve(server.handle_client, "127.0.0.1", 0) as listening:
            url = f"ws://127.0.0.1:{listening.sockets[0].getsockname()[1]}"
            window = Watching(url)
            while not window.is_there.is_set():
                await asyncio.sleep(0.005)
            monkeypatch.setattr("os.path.isdir", wakes_up)
            async with websockets.connect(url) as stimulus:
                await stimulus.send(json.dumps({"type": "experiment_register", "data": {"filename": "new.py"}}))
                while (reply := json.loads(await stimulus.recv()))["type"] != "experiment_registered":
                    assert reply["type"] != "experiment_error", reply
                return window.got

    got = run(start())
    before_the_port = [message for when, message in got if when < at["port"]]
    assert before_the_port[1]["data"]["window"]["connected"] is True and before_the_port[1]["data"]["maze"] == "Hallway01"
    assert [message["type"] for message in before_the_port] == ["observing", "session_status", "session_event", "session_event"]
    valve = next(when for when, message in got if message["data"].get("valve") == {"available": False, "reason": "no card"})
    assert at["port"] < valve < at["file"] - 0.05
