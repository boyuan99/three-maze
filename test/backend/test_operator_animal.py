"""Which animal a session is with, as somebody has said it before the start (backend/src/main.py, operator_console.py): the
status names it, the operator's record has all that was said, and the data and the log know nothing of it."""
import asyncio
import json
import logging
import math

import pytest

import hallway_sessions
from backend.src import operator_console, rehearsal
from control_window import operate
from hallway_sessions import trace_session
from test_hallway_base import errors_told, trials
from test_operator_console import SELF_CONTAINED
from test_operator_steps import calls
from test_rehearsal import Window

HALLWAY = "hallway01_experiment.py"
SUBJECT = {"id": "M0417 (li)", "sex": "female", "birth": "2025-08-31", "weight_g": 23.4, "notes": "tr\u00e4ge, \u5c0f\u767d\nleft ear"}
UNUSABLE = "what is said of the animal cannot be used: "


async def look(window):
    """The script of an operator who only looks."""


def with_animal(subject, **settings):
    """The options of a session that begins with it."""
    return {"config": {"animal": subject, **({"settings": settings} if settings else {})}}


@pytest.fixture
def written(tmp_path):
    """written(code): the folder with an experiment new.py that is this."""
    def write(code):
        (tmp_path / "experiments").mkdir()
        (tmp_path / "experiments" / "new.py").write_text(code, encoding="utf-8")
        return tmp_path
    return write


def test_the_status_names_it_and_the_record_has_all_of_it_once(caplog):
    caplog.set_level(logging.DEBUG)

    async def script(window):
        await window.at(4)
        await window.step("note", text="drinks well")

    found = operate(HALLWAY, script, seconds=6.0, **with_animal(SUBJECT, WATER_DURATION_MS=45))
    statuses = found.window.messages("session_status")
    assert {status["animal"] for status in statuses} == {SUBJECT["id"]} and statuses[0]["state"] == "starting"
    assert (statuses[-1]["state"], statuses[-1]["operatorFile"][-15:]) == ("ended", ".operator.jsonl")
    assert found.record[0] == {
        "time": 1_767_323_045_000.0, "action": "animal", "arguments": SUBJECT, "trial": 1,
        "position": {"x": 0, "z": 0, "y": 0.5, "heading": 0}, "sampleUs": None, "result": {}, "atStart": True}
    assert [line["action"] for line in found.record] == ["animal", "set", "note"]
    # What the log has, anybody may read who is asked for it
    said = caplog.text + "".join(map(str, (record.args for record in caplog.records)))
    assert "Operator: " in said and not [word for word in ("M0417", "23.4", "2025-08", "ear") if word in said]


def test_the_data_are_those_of_a_session_without_one():
    """The file, its name, its rows and all that the stimulus window gets, line by line."""
    without, found = trace_session(HALLWAY, seconds=9.0), trace_session(HALLWAY, seconds=9.0, **with_animal(SUBJECT))
    told = [line for line in found if line not in without]
    assert [line for line in found if line in without] == without and len(trials(without)) > 1
    assert [line.split(" ")[1:3] for line in told] == [["data", "open"], ["data", "row"], ["data", "close"]]
    assert ".operator.jsonl" in told[0] and json.dumps(SUBJECT["id"]) in told[1]


@pytest.mark.parametrize("nothing", [{}, {"animal": None}])
def test_without_one_it_is_a_session_as_ever(nothing):
    """That is also how an older window asks for it."""
    found = operate(HALLWAY, look, seconds=4.0, config=nothing)
    assert found.record == [] and "animal" not in found.window.status and "operatorFile" not in found.window.status


@pytest.mark.parametrize("subject, why", [
    ({"sex": "female"}, "'id' is a required property"),
    ({"id": "M04\n17"}, "id is not a name in one line, as in the books of the lab, for example m12"),
    ({"id": 417}, "id is not of type 'string'"),
    ({"id": "M0417", "weight_g": 0}, "weight_g has to be more than 0"),
    ({"id": "M0417", "weight_g": "23.4", "sex": "f"}, "sex is none of female, male, unknown; weight_g is not of type 'number'"),
    ({"id": "M0417", "weight_g": math.nan}, "Out of range float values are not JSON compliant: nan"),
    ("M0417", "it is not of type 'object'"),
    ([], "it is not of type 'object'"),
])
def test_one_that_cannot_be_used_begins_nothing(subject, why, caplog):
    """Nor would the runtime of v1 take it. Neither the port nor the card nor a file is opened."""
    caplog.set_level(logging.DEBUG)
    found = operate(HALLWAY, look, seconds=1.0, **with_animal(subject))
    status, (failed,) = found.window.status, found.window.events("failed")
    assert errors_told(found.trace)[0] == status["error"] == failed["error"] == UNUSABLE + why
    assert status["state"] == "failed" and "animal" not in status
    assert calls(found.trace, "serial|daq|data|folder") == [] == found.record
    assert "M04" not in caplog.text and "23.4" not in caplog.text


def test_a_rehearsal_has_none(monkeypatch):
    monkeypatch.setattr(hallway_sessions, "SceneWindow", Window)
    monkeypatch.setattr(rehearsal, "running", False)
    found = operate(HALLWAY, look, seconds=1.0, **with_animal(SUBJECT))
    assert errors_told(found.trace)[0] == found.window.status["error"] == "A rehearsal has no animal, so none can be named for it"


def test_a_field_that_is_not_on_the_list_is_recorded_as_it_is():
    assert operate(HALLWAY, look, seconds=3.0, **with_animal({"id": "m12", "cage": 7})).record[0]["arguments"] == {"id": "m12", "cage": 7}


def test_the_experiment_gets_nothing_of_it(written):
    """Its file could write it into the log, or into the data."""
    found = operate("new.py", look, written("""
from backend.src.hallway_base import HallwayExperiment
class Experiment(HallwayExperiment):
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300)}
    async def initialize(self, config):
        self.log(f"given {self.config} and {config}")
        return await super().initialize(config)
"""), seconds=3.0, **with_animal(SUBJECT, WATER_DURATION_MS=60))
    settings = "{'settings': {'WATER_DURATION_MS': 60}}"
    assert any(f"given {settings} and {settings}" in line for line in found.trace)
    assert found.window.status["animal"] == SUBJECT["id"]


def test_the_next_session_is_with_nobody():
    """Also after a start that has failed."""
    told, later = [], iter([{"animal": {"id": "M1", "sex": 1}}, {"animal": {"id": "M2"}}, {}, {}])

    async def beside(server, rig):
        rig.config = next(later)  # of the next one
        await asyncio.sleep(2.9)
        told.append(server.console.session.status().get("animal"))

    trace_session(HALLWAY, beside=beside, scenes=4, seconds=3.0, **with_animal({"id": "M0"}))
    assert told == ["M0", None, "M2", None]


def test_one_whose_data_file_nobody_knows_says_so(written):
    """What was said of the animal would be nowhere but in the list of the control window, and nobody would notice."""
    window = operate("new.py", look, written(SELF_CONTAINED), seconds=2.0, **with_animal(SUBJECT)).window
    assert window.status["animal"] == SUBJECT["id"]
    assert [event["text"] for event in window.events("warning")] == [operator_console.NOWHERE_TO_RECORD]
