"""docs/operator-console.md is what the author of an experiment and the reader of a record have: its example
does what it says, and its tables name what the code sends."""
import json
import re

import pytest

from backend.src import description, hallway_base, operator_console
from backend.src.experiment_loader import ExperimentLoader
from backend.src.main import BackendServer
from control_window import operate
from hallway_sessions import REPO
from test_hallway_base import trials
from test_operator_steps import MAY_BE_OPEN

PAGE = (REPO / "docs" / "operator-console.md").read_text(encoding="utf-8")


def named_in(heading):
    """What the first table below a heading names in its first column, without the arguments behind a name."""
    table = PAGE.split(f"\n{heading}\n")[1].split("\n|---")[1].split("\n\n")[0]
    return [name for row in table.split("\n")[1:] for name in re.findall(r"`(\w+)[^`]*`", row.split(" | ")[0])]


@pytest.fixture(scope="module")
def session():
    """A session in which everything happens that a status or an event can tell."""
    async def script(window):
        await window.at(3)
        for step, arguments in (("reward", {}), ("teleport", {"to": "start"}), ("freeze", {"on": False}),
                                ("display", {"blank": False}), ("set", {"name": "TRIAL_END_Y", "value": 30}),
                                ("note", {"text": "x"}), ("mark", {})):
            await window.step(step, **arguments)
        await window.refused("fly")
        window.server.active_experiment.log("x", 30)
        await window.at(14)
        await window.step("endSession")

    return operate("hallway02_experiment.py", script, falls=((3.5, 9),), seconds=14.5)


def test_the_example_does_what_it_says(tmp_path):
    (example,) = re.findall(r"^```python\n(.*?)^```$", PAGE, re.M | re.S)
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "probes_experiment.py").write_text(example, encoding="utf-8")

    async def script(window):
        await window.at(3)
        assert window.status["actions"] == [{"name": "start_probes", "label": "Five trials without water"}]
        await window.step("set", name="TRIAL_END_Y", value=20)
        await window.step("set", name="WATER_DURATION_MS", value=100)
        await window.until(lambda: len(window.events("trial_end")) == 2)
        await window.step("run", name="start_probes")

    found = operate("probes_experiment.py", script, tmp_path, seconds=11.0)
    ends = trials(found.trace)
    assert [ms for _, ms in ends] == [70, 100, *[None] * 5, *[100] * (len(ends) - 7)] and len(ends) > 8
    assert [event["rewarded"] for event in found.window.events("trial_end")] == [ms is not None for _, ms in ends]
    assert not found.window.events("warning")


def test_the_table_of_the_status(session):
    of_the_window = re.search(r"^\| `window` \| .*?`{(.*?)}`", PAGE, re.M)[1]
    assert set(re.findall(r"\w+", of_the_window)) == {*session.window.status["window"], "fps"}
    keys = {key for message in session.window.messages("session_status") for key in message}
    keys |= {"error", "dataBytes", "rehearsal", "driver", "animal"}  # not in every session
    assert set(named_in("### session_status")) == keys


def test_the_table_of_the_events(session):
    kinds = {event["kind"] for event in session.window.events()} | {"failed"}
    assert set(named_in("### session_event")) == kinds == {
        "start", "end", "failed", "trial_end", "reward", "reset", "fall", "operator", "note", "mark", "warning"}
    assert {operator_console.VALVE_MAY_BE_OPEN, operator_console.PICTURE_LOST} <= set(re.findall(r"`([A-Z_]+)`", PAGE))
    causes = {event["cause"] for event in session.window.events("reset")} | {"abort"}
    row = next(line for line in PAGE.split("\n") if line.startswith("| `reset`"))
    assert causes <= set(re.findall(r"`(\w+)`", row)) and causes == {"trial", "fall", "operator", "abort"}


def test_the_table_of_the_description(run):
    about = run(description.describe(ExperimentLoader(REPO / "experiments"), "hallway01_experiment.py"))
    assert set(named_in("### description")) == about.keys()
    text = PAGE.split("\n### description\n")[1].split("\n## ")[0]
    assert "{path, isThere, canWrite, freeBytes}" in text and list(about["folder"]) == ["path", "isThere", "canWrite", "freeBytes"]
    assert "{ms, variable}" in text and list(about["reward"]) == ["ms", "variable"]
    assert all(f"`{name}`" in text for name in description.IN_A_TRIAL)
    rig = run(description.describe(None))
    assert f"`description {{{', '.join(rig)}}}`" in PAGE


def test_the_table_of_the_steps():
    assert named_in("## The steps") == list(operator_console.STEPS)


def test_the_messages(session):
    told = {message["type"] for message in session.window.got}
    text = PAGE.split("\n## Messages\n")[1].split("\n### ")[0]
    named = set(re.findall(r"`(\w+)", text))
    assert told <= named and {"observe", "operator", "observe_error"} <= named
    assert set(BackendServer.OBSERVER_MESSAGES) - {"ping", "connect", "disconnect"} <= named


def test_the_line_of_the_record(session):
    example, _ = re.findall(r"^```json\n(.*?)^```$", PAGE, re.M | re.S)
    assert list(json.loads(example)) == list(session.record[0]) and session.record[0]["action"] == "reward"
    assert list(json.loads(example)["position"]) == list(session.record[0]["position"])
    refused = next(line for line in session.record if line["action"] == "fly")
    assert list(refused) == [*list(json.loads(example))[:-1], "error"]


def test_the_line_of_the_animal():
    async def script(window):
        await window.at(3)

    _, example = (json.loads(text) for text in re.findall(r"^```json\n(.*?)^```$", PAGE, re.M | re.S))
    found = operate("hallway01_experiment.py", script, seconds=4.0, config={"animal": example["arguments"]})
    assert [list(line) for line in found.record] == [list(example)] and found.record == [example]
    assert found.window.status["animal"] == example["arguments"]["id"]


def test_the_lines_of_the_settings_with_which_a_session_began():
    async def script(window):
        await window.at(3)
        await window.step("set", name="TRIAL_END_Y", value=40)

    assert "config: {settings: {name: value}}" in PAGE and '`"atStart": true`' in PAGE
    config = {"settings": {"TRIAL_END_Y": 35}}
    at_start, later = operate("hallway01_experiment.py", script, seconds=4.0, config=config).record
    assert at_start.pop("atStart") is True and list(at_start) == list(later)


def test_the_numbers_and_the_warning_are_those_of_the_code():
    code = operator_console
    assert MAY_BE_OPEN in PAGE
    for words in (f"no more positions once {code.WAITING_WITHOUT_POSITIONS} messages wait",
                  f"With {code.WAITING_AT_MOST} its connection is closed", f"the last {code.EVENTS_KEPT} events",
                  f"every {code.TICK_S} s, with the positions", f"at most {1000 // code.ROW_MS} a second",
                  f"the rate over the last {code.SAMPLES_MS // 1000} s",
                  f"a note of more than {code.NOTE_CHARACTERS:,} characters",
                  f"If more than {code.LATE_MS // 1000} s have passed since the `timestamp` of a step",
                  f"less than {hallway_base.MANUAL_REWARD_GAP_S} s after the last one",
                  f"no position for {hallway_base.HallwayExperiment.MAX_REWARD_MS // 1000 + 1} s"):
        assert words in PAGE, words
