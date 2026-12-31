"""What a person has chosen for this PC in the place of the port, the folder and the output of an experiment
(backend/src/rig_choice.py): in whole simulated sessions and rehearsals, whatever the file does with these names, and in
what the control window is told before a start. Nothing of it is left for the next session."""
import os
import re

import pytest

from backend.src import rehearsal, rig_choice
from backend.src.experiment_loader import ExperimentLoader
from backend.src.hallway_base import HallwayExperiment
from control_window import operate
from hallway_sessions import trace_session
from test_description import HALLWAY, SHIPPED, describe, folder, in_the_class, ports  # noqa: F401  (fixtures)
from test_operator_console import SELF_CONTAINED
from test_operator_start import look
from test_operator_steps import calls
from test_rehearsal import Window

CHOSEN = {"PORT": "COM12", "DATA_DIR": "E:\\mice", "DAQ_DEVICE": "Dev2", "DAQ_CHANNEL": "ao1"}


@pytest.fixture
def experiment(tmp_path):
    """experiment(code): the folder with an experiment new.py of this code."""
    def write(code, **others):
        (tmp_path / "experiments").mkdir(exist_ok=True)
        for name, its in {"new": code, **others}.items():
            (tmp_path / "experiments" / f"{name}.py").write_text(its, encoding="utf-8")
        return tmp_path
    return write


def opened(trace):
    """The port, the output and the folder of the data file that a session has opened."""
    text = "\n".join(trace)
    return (re.search(r"serial open .*?'port': '([^']+)'", text)[1], re.search(r"daq channel \('([^']+)',", text)[1],
            re.search(r"data open (.+)[\\/][^\\/]+\.txt ", text)[1])


# --- A session -------------------------------------------------------------------------------------

@pytest.mark.parametrize("filename", SHIPPED)
def test_a_session_opens_what_was_chosen_and_is_the_same_otherwise(filename):
    asked = trace_session(filename, seconds=6.0, config={"rig": CHOSEN})
    assert opened(asked) == ("COM12", "Dev2/ao1", "E:\\mice")
    # The console log, the reports of the window and the record lie beside it
    assert {os.path.dirname(line.split(" data open ")[1].split(" (")[0]) for line in asked if " data open " in line} == {"E:\\mice"}

    def plain(trace):
        words = {"COM12": "COM3", "Dev2/ao1": "Dev1/ao0", "E:\\\\mice": "D:\\\\three-maze-data", "E:\\mice": "D:\\three-maze-data"}
        return [re.sub("|".join(map(re.escape, words)), lambda found: words[found[0]], line) for line in trace]
    assert plain(asked) == trace_session(filename, seconds=6.0)


WAYS = {
    "in its class": "PORT, DATA_DIR, DAQ_DEVICE, DAQ_CHANNEL = 'COM5', 'D:/mine', 'Dev7', 'ao3'",
    "in __init__": """
    def __init__(self, **given):
        super().__init__(**given)
        self.PORT, self.DATA_DIR = 'COM5', 'D:/mine'
        self.__dict__.update(DAQ_DEVICE='Dev7', DAQ_CHANNEL='ao3')""",
    "as it begins": """
    async def initialize(self, config):
        self.PORT, self.DATA_DIR, self.DAQ_DEVICE, self.DAQ_CHANNEL = 'COM5', 'D:/mine', 'Dev7', 'ao3'
        return await super().initialize(config)""",
    "by a rule": """
    PORT, DAQ_DEVICE, DAQ_CHANNEL = property(lambda self: 'COM5'), property(lambda self: 'Dev7'), property(lambda self: 'ao3')
    DATA_DIR = property(lambda self: 'D:/mine')""",
    "in methods of its own that ask for them": """
    async def _open_serial(self):
        self.INIT_LINE = '10000,50,10,1\\n'
        self.log(f'my own way to {Experiment.PORT}')
        self.serial_port = self._new_port()
        self.serial_port.write(self.INIT_LINE.encode())
        import asyncio
        self.serial_read_task = asyncio.create_task(self._serial_read_loop())
    def _open_data_file(self):
        self.data_file_path = f'{self.DATA_DIR}\\\\my-{self.experiment_id}.txt'
        self.data_file = open(self.data_file_path, 'w')""",
    "in a class that several share": "pass",
}


@pytest.mark.parametrize("way", WAYS)
def test_it_holds_whatever_the_file_does_with_these_names(way, experiment, describe):
    """Also in what was said before the start, which names what the file has as far as anybody can know it."""
    code, others = in_the_class("    " + WAYS[way].lstrip() if way == "in its class" else WAYS[way]), {}
    if way == "in a class that several share":
        others = {"_lab": in_the_class(WAYS["in its class"]).replace("class Experiment", "class Lab")}
        code = "from experiments._lab import Lab\nclass Experiment(Lab):\n    PORT = 'COM6'\n"
    root, chooses_the_valve = experiment(code, **others), way in ("in __init__", "as it begins", "by a rule")
    # An output that the code chooses may be one of several valves. All of their water would come from the chosen one
    output = "Dev7/ao3" if chooses_the_valve else "Dev2/ao1"
    assert opened(trace_session("new.py", root, seconds=4.0, config={"rig": CHOSEN})) == ("COM12", output, "E:\\mice")

    about = describe("new.py", ExperimentLoader(root / "experiments"), rig=CHOSEN)
    assert (about["port"], about["folder"]["path"]) == ("COM12", "E:\\mice")
    assert about["output"] == (None if chooses_the_valve else "Dev2/ao1")
    assert about["canChoose"] == {"ballPort": True, "waterOutput": not chooses_the_valve, "dataFolder": True}
    file = {"ballPort": "COM5", "waterOutput": "Dev7/ao3", "dataFolder": "D:/mine"}
    if way == "in a class that several share":
        file["ballPort"] = "COM6"
    elif way.startswith("in methods"):
        file = {"ballPort": None, "waterOutput": "Dev1/ao0", "dataFolder": None}  # what they would open nobody knows
    elif way != "in its class":
        file = dict.fromkeys(["ballPort", "dataFolder"])
    assert about["inFile"] == file


def test_a_folder_that_is_a_path_stays_one(experiment):
    code = in_the_class("from pathlib import Path\nDATA_DIR = Path('D:/mine')\n"
                        "def _open_data_file(self):\n    self.log((self.DATA_DIR / 'x').name)\n    super()._open_data_file()")
    assert opened(trace_session("new.py", experiment(code), seconds=3.0, config={"rig": CHOSEN}))[2] == "E:\\mice"
    code = in_the_class("def __init__(self, **given):\n    super().__init__(**given)\n    from pathlib import Path\n"
                        "    self.DATA_DIR = Path(self.DATA_DIR)\n    self.first = self.DATA_DIR / 'x'")
    assert opened(trace_session("new.py", experiment(code), seconds=3.0, config={"rig": CHOSEN}))[2] == "E:\\mice"


def test_nothing_of_it_is_left_for_the_next_session(experiment):
    """All experiments share the classes of hallway_base.py."""
    before = dict(vars(HallwayExperiment))
    asked, after = (trace_session("new.py", experiment(in_the_class("PORT = 'COM5'")), seconds=3.0, config=config)
                    for config in ({"rig": CHOSEN}, {}))
    assert (opened(asked)[0], opened(after)) == ("COM12", ("COM5", "Dev1/ao0", "D:\\three-maze-data"))
    assert dict(vars(HallwayExperiment)) == before
    # One chosen by itself leaves the others as in the file
    assert opened(trace_session(HALLWAY, seconds=3.0, config={"rig": {"PORT": "COM12"}})) == (
        "COM12", "Dev1/ao0", "D:\\three-maze-data")


@pytest.mark.parametrize("rig", [
    {"PORT": 12}, {"PORT": ""}, {"MAZE": "Hallway01"}, {"DAQ_DEVICE": "Dev2"}, ["COM12"], "COM12", {"DATA_DIR": "mice"}])
def test_what_is_no_choice_begins_nothing(rig):
    found = operate(HALLWAY, look, seconds=1.0, config={"rig": rig})
    assert calls(found.trace, "serial|daq|data|folder") == []
    assert found.window.status["state"] == "failed"
    assert re.match("What was chosen for this PC cannot be read|The folder of the data has to be a whole path",
                    found.window.status["error"])
    with pytest.raises(ValueError):
        rig_choice.checked(rig)


@pytest.mark.parametrize("rig", [{}, None])
def test_without_a_choice_it_is_a_session_as_ever(rig):
    assert trace_session(HALLWAY, seconds=4.0, config={"rig": rig}) == trace_session(HALLWAY, seconds=4.0)


# --- An experiment that opens something with code of its own ---------------------------------------

PASSES_BY = in_the_class("""
    async def _open_serial(self):
        import asyncio, serial
        self.serial_port = serial.Serial(port='COM4')
        self.serial_port.write(self.INIT_LINE.encode())
        self.serial_read_task = asyncio.create_task(self._serial_read_loop())

    def _open_data_file(self):
        self.data_file_path = 'D:/mine/today.txt'
        self.data_file = open(self.data_file_path, 'w')
""")


def test_one_that_does_not_ask_for_them_says_so_before_the_start_and_during_it(experiment, describe):
    """It runs as its file says, and the page shows that and no other port."""
    about = describe(PASSES_BY, rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": False, "waterOutput": True, "dataFolder": False}
    assert (about["port"], about["output"], about["folder"]["path"]) == (None, "Dev2/ao1", None)
    assert about["inFile"] == {"waterOutput": "Dev1/ao0"}
    assert [words.partition(",")[0] for words in about["warnings"] if "does not count for new.py" in words] == [
        "COM12", "E:\\mice"]
    found = operate("new.py", look, experiment(PASSES_BY), seconds=4.0, config={"rig": CHOSEN})
    assert found.window.status["port"] == "COM4"
    assert [event["text"] for event in found.window.events("warning")] == [
        "It has opened COM4: COM12, which is chosen for this PC, does not count for it",
        "Its data go to D:\\mine: E:\\mice, which is chosen for this PC, does not count for it"]
    # Without a choice nothing is said
    assert not operate("new.py", look, experiment(PASSES_BY), seconds=4.0).window.events("warning")


@pytest.mark.parametrize("owner", ["Experiment", "type(self)"])
def test_one_that_sets_them_in_its_class_as_it_begins(owner, experiment, describe):
    """That takes the place of whatever is held there, so the page must not name the chosen port."""
    code = in_the_class(f"""
        def __init__(self, **given):
            {owner}.PORT, {owner}.DATA_DIR = 'COM5', 'D:/mine'
            super().__init__(**given)""")
    assert opened(trace_session("new.py", experiment(code), seconds=3.0, config={"rig": CHOSEN})) == (
        "COM5", "Dev2/ao1", "D:/mine")
    about = describe(code, rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": False, "waterOutput": True, "dataFolder": False}
    assert (about["port"], about["folder"]["path"]) == (None, None)


def test_one_that_has_nothing_of_these_names(experiment, describe):
    about = describe(SELF_CONTAINED, rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": False, "waterOutput": False, "dataFolder": False} and about["inFile"] == {}
    found = operate("new.py", look, experiment(SELF_CONTAINED), seconds=3.0, config={"rig": CHOSEN})
    assert [event["text"].partition(":")[0] for event in found.window.events("warning")] == [
        f"The experiment decides by itself {what}" for what in (
            "which port it opens", "which output opens the valve", "where its data go")]


def test_a_self_contained_one_that_asks_for_them_has_them(describe):
    own = SELF_CONTAINED.replace("class Experiment:\n", "class Experiment:\n    PORT = 'COM5'\n    DATA_DIR = 'D:/mine'\n")
    opens = "        self.log = open(f'{self.DATA_DIR}/x.txt', 'w')\n        return {}\n"
    about = describe(own.replace("        return {}\n", opens, 1), rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": False, "waterOutput": False, "dataFolder": True}  # PORT it asks for nowhere
    assert (about["port"], about["folder"]["path"], about["inFile"]) == ("COM5", "E:\\mice", {"dataFolder": "D:/mine"})
    # Of one that builds on a class of another file, and is only read, nobody can say it
    about = describe("import serial\nfrom somewhere import Lab\nclass Experiment(Lab):\n    PORT = 'COM5'\n", rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": False, "waterOutput": None, "dataFolder": None}
    assert sum("shows at the start" in words for words in about["warnings"]) == 2


@pytest.mark.parametrize("code", [
    "def _open_data_file(self):\n    self.data_file_path = self.DATA_DIR + '\\\\m7\\\\today.txt'\n"
    "    self.data_file = open(self.data_file_path, 'w')",
    "def __init__(self, **given):\n    super().__init__(**given)\n    self.DATA_DIR += '\\\\m7'"])
def test_a_folder_for_each_animal_is_one_in_the_chosen_folder(code, experiment):
    found = operate("new.py", look, experiment(in_the_class(code)), seconds=3.0, config={"rig": CHOSEN})
    assert os.path.dirname(found.window.status["dataFile"]) == "E:\\mice\\m7" and not found.window.events("warning")


TWO_VALVES = """
    def _open_daq(self):
        super()._open_daq()
        self.left, self.DAQ_CHANNEL = self.daq_task, 'ao1'
        super()._open_daq()"""
BY_ITS_NAME = """
    def _new_daq_task(self):
        self.log(f'{self.DAQ_DEVICE} has a second valve on ao1' if 'ao1' else '')
        return super()._new_daq_task()"""


def second_valve(names, output):
    """The code of an experiment that opens a valve of its own besides, with names of its class."""
    return f"""
    {names}
    def _open_daq(self):
        super()._open_daq()
        import nidaqmx
        self.left = nidaqmx.Task()
        self.left.ao_channels.add_ao_voltage_chan({output})"""


@pytest.mark.parametrize("code", [
    TWO_VALVES, BY_ITS_NAME, "def pick(self): setattr(self, self.which, 'ao1')",
    second_valve("LEFT_CHANNEL = 'ao1'", "f'{self.DAQ_DEVICE}/{self.LEFT_CHANNEL}'"),
    second_valve("DAQ_CHANNEL, LEFT = 'ao0', 'Dev2/ao1'", "self.LEFT"), second_valve("VALVES = ('ao0', 'ao1')", "f'Dev1/{self.VALVES[1]}'"),
    second_valve("LEFT = 1", "f'{self.DAQ_DEVICE}/ao{self.LEFT}'"), second_valve("LEFT = 1", "f'Dev2/ao{self.LEFT}'"),
    second_valve("LEFT = 'Dev2/ao%d'", "self.LEFT % 1"), second_valve("LEFT = 'ao{}'", "'Dev2/' + self.LEFT.format(1)"),
    second_valve("LEFT_CARD = 'Dev2'", "f'{self.LEFT_CARD}/{self.DAQ_CHANNEL}'")])
def test_the_output_is_not_chosen_for_an_experiment_that_may_have_several(code, experiment, describe):
    """Each of its valves stays where its file has it, and that is told: two on one output would give the water twice."""
    outputs = [re.findall(r"daq channel \('([^']+)',", "\n".join(trace_session(
        "new.py", experiment(in_the_class(code)), seconds=3.0, config=config))) for config in ({"rig": CHOSEN}, {})]
    assert outputs[0] == outputs[1] and outputs[0][0] == "Dev1/ao0"
    about = describe(in_the_class(code), rig=CHOSEN)
    assert about["canChoose"] == {"ballPort": True, "waterOutput": False, "dataFolder": True}
    assert sum("Dev2/ao1, which is chosen for this PC, does not count" in words for words in about["warnings"]) == 1
    found = operate("new.py", look, experiment(in_the_class(code)), seconds=3.0, config={"rig": CHOSEN})
    assert [event["text"] for event in found.window.events("warning")] == [
        "The experiment decides by itself which output opens the valve: Dev2/ao1, which is chosen for this PC, does not "
        "count for it"]


@pytest.mark.parametrize("code", [
    "DAQ_DEVICE, DAQ_CHANNEL = 'Dev7', 'ao3'", "VALVE = 'ao3'\nDAQ_CHANNEL = VALVE",
    """
    def _open_daq(self):
        import nidaqmx
        self.daq_task = nidaqmx.Task()
        self.daq_task.ao_channels.add_ao_voltage_chan(f'{self.DAQ_DEVICE}/{self.DAQ_CHANNEL}')"""])
def test_it_is_for_one_that_names_the_output_of_its_only_valve(code, experiment, describe):
    code = in_the_class(code)
    assert opened(trace_session("new.py", experiment(code), seconds=3.0, config={"rig": CHOSEN}))[1] == "Dev2/ao1"
    assert describe(code, rig=CHOSEN)["canChoose"]["waterOutput"] is True
    # A class on which it builds may have had another one
    others = {"_lab": in_the_class("DAQ_CHANNEL = 'ao5'").replace("class Experiment", "class Lab")}
    code = "from experiments._lab import Lab\nclass Experiment(Lab):\n    DAQ_CHANNEL = 'ao0'\n"
    assert opened(trace_session("new.py", experiment(code, **others), seconds=3.0, config={"rig": CHOSEN}))[1] == "Dev2/ao1"


# --- What the control window is told ---------------------------------------------------------------

def test_the_description_has_what_holds_and_what_the_file_has(describe, tmp_path):
    rig = {**CHOSEN, "DATA_DIR": str(tmp_path)}
    about = describe(HALLWAY, rig=rig)
    assert (about["port"], about["output"]) == ("COM12", "Dev2/ao1")
    assert about["folder"]["path"] == str(tmp_path) and about["folder"]["canWrite"] is True
    assert about["inFile"] == {"ballPort": "COM3", "waterOutput": "Dev1/ao0", "dataFolder": "D:\\three-maze-data"}
    assert about["warnings"] == [] and about["rehearsal"] == {"available": True}
    without = describe(HALLWAY)
    assert without["inFile"] == {} and without["canChoose"] == about["canChoose"] == dict.fromkeys(rig_choice.CHOICE, True)
    # What is as in the file is no change, however it is written
    same = {"PORT": "\\\\.\\com3", "DATA_DIR": "d:/three-maze-data/", "DAQ_DEVICE": "dev1", "DAQ_CHANNEL": "ao0"}
    assert describe(HALLWAY, rig=same)["inFile"] == {}


def test_the_control_window_asks_with_the_choice(experiment):
    async def script(window):
        await window.at(0.5)  # new.py has failed
        window.answer = await window.ask("describe", {"filename": "other.py", "rig": CHOSEN})

    root = experiment("raise ValueError", other=in_the_class("PORT = 'COM5'"))
    kind, about = operate("new.py", script, root, seconds=1.0).window.answer
    assert (kind, about["port"], about["inFile"]["ballPort"]) == ("description", "COM12", "COM5")


# --- A rehearsal -----------------------------------------------------------------------------------

@pytest.mark.parametrize("code", [WAYS["in its class"], WAYS["in __init__"], WAYS["as it begins"], "pass"])
def test_a_rehearsal_goes_among_the_rehearsals_of_the_chosen_folder(code, experiment, monkeypatch):
    monkeypatch.setattr("hallway_sessions.SceneWindow", Window)
    code = in_the_class("    " + code.lstrip() if not code.startswith("\n") else code)
    trace = trace_session("new.py", experiment(code), seconds=4.0, config={"rig": CHOSEN})
    assert calls(trace, "serial|daq") == []  # as ever, neither the port nor the card
    [file] = [line.split(" data open ")[1].split(" (")[0] for line in trace if " data open " in line and ".txt " in line]
    assert file.startswith("E:\\mice\\rehearsals\\rehearsal_new-")


def test_a_rehearsal_on_a_pc_without_the_chosen_drive(experiment, monkeypatch, tmp_path):
    monkeypatch.setattr("hallway_sessions.SceneWindow", Window)
    monkeypatch.setattr(rehearsal, "ELSEWHERE", tmp_path / "data")
    trace = trace_session("new.py", experiment(in_the_class("pass")), seconds=4.0, folder="missing", config={"rig": CHOSEN})
    assert any("This PC has no place for E:\\mice\\rehearsals" in line for line in trace)
