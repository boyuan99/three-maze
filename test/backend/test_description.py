"""What the control window is told of an experiment before a start (backend/src/description.py): that it is what a
start then gives, that nothing is opened for it, and that the next session does not notice it.

In here the computer has the ports COM3 and COM10, whatever it has in fact.
"""
import asyncio
import json
import logging
import os
import random
import string
import subprocess
import sys
import textwrap
import threading
import warnings
from pathlib import Path
from types import SimpleNamespace

import nidaqmx
import numpy
import pytest
import serial.tools.list_ports
from serial.tools.list_ports_common import ListPortInfo

import backend.src
from backend.src import description, operator_console, rehearsal
from backend.src.experiment_loader import ExperimentLoader
from backend.src.hallway_base import HallwayExperiment
from control_window import ControlWindow, operate
from hallway_sessions import REPO, TOKEN, straight, trace_session
from test_operator_console import SELF_CONTAINED
from test_operator_steps import lengths

HALLWAY = "hallway04_experiment.py"
SHIPPED = ExperimentLoader(REPO / "experiments").get_available_experiments()
ON_THE_BASE = "from backend.src.hallway_base import HallwayExperiment\n"


def in_the_class(code):
    """An experiment file with this in its class."""
    return f"{ON_THE_BASE}class Experiment(HallwayExperiment):\n" + textwrap.indent(textwrap.dedent(code), "    ") + "\n"


@pytest.fixture(autouse=True)
def ports(monkeypatch):
    def port(name, words):
        info = ListPortInfo(name, skip_link_detection=True)
        info.description = words
        return info
    monkeypatch.setattr(serial.tools.list_ports, "comports", lambda: [
        port("COM10", "Bluetooth"), port("COM3", "USB Serial Device (COM3)")])


@pytest.fixture
def folder(tmp_path, monkeypatch):
    """folder(**files): a folder experiments/ with these files, named without .py, in the current one."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.syspath_prepend(tmp_path)  # what a file imports from experiments/ is there too
    for module in [module for module in sys.modules if module.partition(".")[0] == "experiments"]:
        monkeypatch.delitem(sys.modules, module)  # which other tests have loaded

    def write(**files):
        (tmp_path / "experiments").mkdir(exist_ok=True)
        for name, code in files.items():
            (tmp_path / "experiments" / f"{name}.py").write_text(textwrap.dedent(code), encoding="utf-8")
        return tmp_path / "experiments"
    return write


@pytest.fixture
def describe(run, folder):
    """describe(file of experiments/, or the code of new.py, or nothing): what the control window gets. rig: what is
    chosen for this PC (test_rig_choice.py)."""
    def ask(experiment=None, loader=None, rig=None):
        if experiment and "\n" in experiment:
            loader, experiment = ExperimentLoader(folder(new=experiment)), "new.py"
        about = run(description.describe(loader or ExperimentLoader(REPO / "experiments"), experiment, rig))
        return json.loads(operator_console._message("description", about))["data"]
    return ask


# --- It is what a start gives ----------------------------------------------------------------------

@pytest.mark.parametrize("filename", SHIPPED)
def test_a_start_gives_what_was_said(filename, describe):
    async def script(window):
        await window.at(3)
        if filename.startswith("l_"):  # its trial ends to the right
            await window.step("reward")

    about, found = describe(filename), operate(filename, script, seconds=5.0)
    status = found.window.status
    said = ("experiment", "maze", "start", "port", "settings", "actions")
    assert {name: about[name] for name in said} == {name: status[name] for name in said} and about["settings"]
    assert any(f" daq channel ('{about['output']}',) " in line for line in found.trace)
    assert about["reward"] == {"ms": lengths(found.trace)[0], "variable": False}
    assert status["dataFile"].startswith(about["folder"]["path"] + "\\")
    assert about["rehearsal"] == {"available": True} and about["warnings"] == []


def test_the_ports_that_windows_has(describe, monkeypatch):
    about = describe(in_the_class("PORT = 'com3'"))
    assert about["ports"] == [{"name": "COM3", "description": "USB Serial Device (COM3)"},
                              {"name": "COM10", "description": "Bluetooth"}]
    assert about["port"] == "COM3"  # which is the same to Windows, and to whoever compares them
    assert describe(in_the_class("PORT = 'COM7'"))["port"] == "COM7"

    def fail():
        raise OSError("no such service")
    monkeypatch.setattr(serial.tools.list_ports, "comports", fail)
    about = describe(HALLWAY)
    assert (about["port"], about["ports"]) == ("COM3", None)
    assert about["warnings"] == ["Windows does not say which ports it has: no such service"]


def test_the_rig_alone(describe, monkeypatch):
    """What the page of the Serial Monitor offers, whatever becomes of the experiments."""
    monkeypatch.setattr(description, "_read", None)
    assert describe() == {"experiment": None, "warnings": [], "ports": [
        {"name": "COM3", "description": "USB Serial Device (COM3)"}, {"name": "COM10", "description": "Bluetooth"}]}


@pytest.fixture
def data_folder(describe, tmp_path):
    """data_folder(path): what is told of the folder of the data."""
    return lambda path: describe(in_the_class(f"DATA_DIR = {str(path)!r}"))["folder"]


def test_the_folder_of_the_data(describe, data_folder, tmp_path):
    missing = next(letter for letter in reversed(string.ascii_uppercase) if not Path(f"{letter}:/").exists())
    here, new, nowhere = map(data_folder, (tmp_path, tmp_path / "mouse 7" / "today", f"{missing}:\\three-maze-data"))
    assert here["path"] == str(tmp_path) and here["isThere"] is here["canWrite"] is True and here["freeBytes"] > 0
    assert new["isThere"] is False and new["freeBytes"] > 0  # a start will make it, if it can
    assert new["canWrite"] is None and not (tmp_path / "mouse 7").exists()
    assert nowhere == {"path": f"{missing}:\\three-maze-data", "isThere": False, "canWrite": False, "freeBytes": None}
    assert describe(in_the_class("from pathlib import Path\nDATA_DIR = Path('E:/mouse 7')"))["folder"]["path"] == r"E:\mouse 7"


def test_whether_the_folder_takes_a_file_leaves_nothing_there(data_folder, tmp_path):
    data = tmp_path / "data"
    data.mkdir()
    (data / "mouse7.txt").write_text("the rows of a session", encoding="utf-8")
    os.utime(data, (1, 1))
    assert data_folder(data)["canWrite"] is True
    assert os.listdir(data) == ["mouse7.txt"] and data.stat().st_mtime == 1


def test_a_folder_that_takes_no_file(data_folder, tmp_path, monkeypatch):
    """Each would fail only at a start. That Windows lets nobody write there, os.access() does not say."""
    (tmp_path / "locked").mkdir()
    everyone = "*S-1-1-0"
    subprocess.run(["icacls", tmp_path / "locked", "/deny", f"{everyone}:(WD)"], check=True, capture_output=True)
    assert data_folder(tmp_path / "locked")["canWrite"] is False
    (tmp_path / "three-maze-data").write_text("a file of this name", encoding="utf-8")
    assert data_folder(tmp_path / "three-maze-data")["canWrite"] is False
    monkeypatch.setattr("shutil.disk_usage", lambda path: SimpleNamespace(free=0))
    assert data_folder(tmp_path) == {"path": str(tmp_path), "isThere": True, "canWrite": False, "freeBytes": 0}


def test_what_a_file_works_out_and_what_it_takes_from_another_one(describe, folder):
    folder(wide=in_the_class("MAZE = 'Hallway04'\nTRIAL_END_Y = 50.0\nOPERATOR_SETTINGS = {'TRIAL_END_Y': ('End', 'cm', 20, 90)}"))
    (folder() / "mouse7.json").write_text("35", encoding="utf-8")
    about = describe("import json\nfrom pathlib import Path\nfrom experiments.wide import Experiment as Wide\n"
                     "class Experiment(Wide):\n"
                     "    WATER_DURATION_MS = json.loads(Path(__file__).with_name('mouse7.json').read_text())\n")
    assert (about["maze"], about["reward"]["ms"], about["settings"][0]["value"]) == ("Hallway04", 35, 50.0)
    assert about["warnings"] == []


def test_where_trials_begin(describe):
    assert describe(in_the_class("START, START_HEADING = (25, -30), 1.5"))["start"] == {"x": 25, "z": -30, "heading": 1.5}
    assert describe("import winsound\n" + in_the_class("START = (0, 30.5)"))["start"] == {"x": 0, "z": 30.5, "heading": 0}
    own = describe(SELF_CONTAINED)
    assert own["start"] is None and "START" not in "".join(own["warnings"])  # it has nothing of that name
    moves_it = "def trial_ended(self):\n    self.START = (0, 10)\n    return self.position[1] < -70"
    assert describe(in_the_class(moves_it))["start"] == {"x": 0, "z": 0, "heading": 0}  # that of the first trial
    turned = describe(in_the_class("def choose(self): self.START_HEADING = self.next"))
    assert turned["start"] is None and "decides START_HEADING in its code" in turned["warnings"][0]
    with pytest.raises(operator_console.Refused, match="^START has to be x and z in cm, such as "):
        describe(in_the_class("START = 30"))


@pytest.mark.parametrize("code, variable", [
    ("WATER_DURATION_MS = 70", False), ("def reward_ms(self): return 0 if self.trial_number % 5 else 70", True),
    ("async def _deliver_water(self): return await super()._deliver_water() and await super()._deliver_water()", True),
    ("def __init__(self, *args, **more):\n    super().__init__(*args, **more)\n    self.reward_ms = lambda: 40", True)])
def test_an_experiment_with_a_rule_for_its_rewards_says_so(code, variable, describe):
    assert describe(in_the_class(code))["reward"] == {"ms": 70, "variable": variable}
    # Also one that has it from the class that all experiments share, and one of which only the text is read
    assert describe("import serial\n" + in_the_class(code))["reward"] == {"ms": 70, "variable": variable}
    for name in ("HallwayExperiment", "Shared"):
        rule = f"Shared = HallwayExperiment\n{name}.reward_ms = lambda experiment: 0\n"
        assert describe(ON_THE_BASE + rule + "class Experiment(HallwayExperiment): pass\n")["reward"]["variable"] is True


def test_what_cannot_be_offered_or_given_is_told(describe):
    assert describe(in_the_class("""
        WATER_DURATION_MS = 7000
        OPERATOR_SETTINGS = {'TRIAL_END': ('End', 'cm', 20, 90)}
        OPERATOR_ACTIONS = {'PORT': 'Port'}
        """))["warnings"] == [
            "OPERATOR_SETTINGS cannot offer TRIAL_END: type object 'Experiment' has no attribute 'TRIAL_END'",
            "OPERATOR_ACTIONS cannot offer PORT: it is not a method",
            "WATER_DURATION_MS is 7000. Above MAX_REWARD_MS, 1000 ms, the valve stays closed"]
    about = describe(in_the_class("WATER_DURATION_MS = '70'"))
    assert about["reward"]["ms"] is None
    assert about["warnings"] == ["WATER_DURATION_MS is '70', not a number: with that the valve stays closed"]


# --- What nobody can say before a start ------------------------------------------------------------

SETTINGS = "OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300), 'gain': ('Gain', '', 0, 5)}\n"


@pytest.mark.parametrize("code, unknown", [
    ("def __init__(self, *args, **kwargs):\n"
     "    super().__init__(*args, **kwargs)\n    self.WATER_DURATION_MS, self.gain = 40, 2", ["WATER_DURATION_MS", "gain"]),
    ("gain = 1\nasync def initialize(self, config):\n"
     "    self.PORT = 'COM9'\n    self.DATA_DIR += '/x'\n    return await super().initialize(config)", ["PORT", "DATA_DIR"]),
    ("gain = 1\ndef setup_notes(self): setattr(self, 'WATER_DURATION_MS', 40)", ["WATER_DURATION_MS"]),
    ("gain = property(lambda self: 3)", ["gain"]),
    ("import functools\ngain = functools.cached_property(lambda self: 3)", ["gain"]),
    # initialize() of hallway_base.py sets what stands in its config
    ("gain = 1\nasync def initialize(self, config):\n"
     "    return await super().initialize({**config, 'port': 'COM9', 'waterDurationMs': 40})", ["PORT", "WATER_DURATION_MS"]),
    ("gain = 1\ndef initialize(self, config): return super().initialize(dict(config, daqChannel='ao1'))", ["DAQ_CHANNEL"]),
    # The names stand in another file, and could be any
    *((f"gain = 1\ndef __init__(self, *args): {code}", [*description.TOLD, "gain"]) for code in (
        "[setattr(self, name, value) for name, value in args]", "setattr(*args)", "self.__dict__.update(args)",
        "vars(self).update(args)", "super().__setattr__(*args)")),
    # It opens something with code of its own
    ("gain = 1\ndef _open_data_file(self): self.data_file = open('E:/mine.txt', 'w')", ["DATA_DIR"]),
    ("gain = 1\ndef _open_daq(self): pass", ["DAQ_DEVICE", "DAQ_CHANNEL"]),
    ("gain = 1\nasync def _open_serial(self): pass", ["PORT"]),
    ("gain = 1\ndef choose(self): self.START = (0, self.next)", ["START"]),
    ("gain = 1\ndef _start_position(self): return self.places.pop()", ["START"]),
    ("gain = 1\ndef _go_to_start(self): self.position[0] = self.places.pop()", ["START"]),
    ("gain, places = 1, []\nSTART = property(lambda self: self.places.pop())", ["START"]),
])
def test_what_the_code_of_an_experiment_decides_is_not_guessed(code, unknown, describe):
    """Else 70 ms would be told, and the animal would get 40."""
    about = describe(in_the_class(SETTINGS + code))
    assert about["warnings"] == [
        f"new.py decides {', '.join(unknown)} in its code, so nobody can say that before a start"]
    settings = {setting["name"]: setting["value"] for setting in about["settings"]}
    told = {"PORT": about["port"], "DATA_DIR": about["folder"]["path"], **settings, "WATER_DURATION_MS": about["reward"]["ms"],
            "DAQ_CHANNEL": about["output"], "START": about["start"]}
    assert {name for name, value in told.items() if value is None} == set(unknown) & told.keys()
    if "OPERATOR_SETTINGS" not in unknown:
        assert settings.keys() == {"WATER_DURATION_MS", "gain"}  # they are offered all the same


def test_the_names_are_those_of_hallway_base():
    """Under another name there, the one here would find nothing, and the class would be told as if it decided."""
    names = {*description.TOLD, *description.IN_A_TRIAL, *description.REWARD_RULES, *description.START_RULES,
             *description.OPENS, "CONFIG_KEYS"}
    assert [name for name in names if not hasattr(HallwayExperiment, name)] == []
    assert {name for opened in description.OPENS.values() for name in opened} <= set(description.TOLD)


def test_what_changes_in_a_trial_counts_from_there(describe):
    about = describe(in_the_class("""
        OPERATOR_SETTINGS = {'TRIAL_END_Y': ('End', 'cm', 20, 90)}
        OPERATOR_ACTIONS = {'easier': 'Shorter trials'}
        TRIAL_END_Y = 40
        def reward_ms(self):
            self.TRIAL_END_Y += 5
            return 70
        def easier(self):
            self.TRIAL_END_Y = 30
        """))
    assert about["settings"][0]["value"] == 40 and about["actions"] == [{"name": "easier", "label": "Shorter trials"}]
    assert about["warnings"] == []


def test_what_builds_on_the_code_of_hallway_base_is_as_the_class_says(describe):
    about = describe(in_the_class("""
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.vars, self.port = {'port': 1}, 'the left one'
        async def initialize(self, config):
            self.vars['x'] = config.get('mouse')
            return await super().initialize(config)
        def _open_data_file(self):
            super()._open_data_file()
            self.sides = open(self.data_file_path + '.sides', 'w')
        def get_state(self):
            return {**super().get_state(), 'waterDurationMs': self.WATER_DURATION_MS}
        """))
    assert about["port"] is None and about["folder"]["path"] == r"D:\three-maze-data" and about["reward"]["ms"] == 70


# --- Nothing is opened -----------------------------------------------------------------------------

@pytest.fixture
def ran(monkeypatch):
    """ran.code(code): this code, after a line that says that it runs; ran.so_far(): whether it has run."""
    monkeypatch.setattr(sys, "it_ran", False, raising=False)
    return SimpleNamespace(code=lambda code: "import sys; sys.it_ran = True\n" + textwrap.dedent(code), so_far=lambda: sys.it_ran)


@pytest.mark.parametrize("code, why", [
    ("import nidaqmx\n" + in_the_class("def tone(self): nidaqmx.Task()"), "new.py imports nidaqmx in line 2, and could open"),
    ("from experiments import helper\n" + in_the_class("pass"), "helper.py imports serial in line 1, and could open"),
    (SELF_CONTAINED, "it does not build on backend/src/hallway_base.py but brings its own code"),
])
def test_a_file_that_could_open_something_is_not_run(code, why, describe, folder, ran):
    folder(helper="import serial\n")
    about = describe(ran.code(code))
    assert not ran.so_far() and why in about["rehearsal"]["reason"] and about["rehearsal"]["available"] is False
    assert about["warnings"][0] == (
        "new.py was only read for this and not run. What its text does not say is missing here")
    assert describe(ran.code(in_the_class("pass"))) and ran.so_far()  # the others are


def test_the_text_of_an_experiment_with_a_device_of_its_own(describe):
    """Such as one that plays tones. The rest of it is that of hallway_base.py, as its text says."""
    about = describe("import winsound\nfrom backend.src import hallway_base\n" + in_the_class("""
        MAZE, SIDE = 'Hallway04', 'left'
        PORT: str = 'COM5'
        WATER_DURATION_MS = 40
        TRIAL_END_Y = 100 / 2
        OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300), 'TRIAL_END_Y': ('End', 'cm', 20, 90)}
        OPERATOR_ACTIONS = {'tone': 'Play a tone'}
        def tone(self): winsound.Beep(440, 100)
        def initialize(self, config): self.DAQ_DEVICE = 'Dev7'
        """))
    assert (about["port"], about["reward"], about["output"]) == ("COM5", {"ms": 40, "variable": False}, None)
    assert about["folder"]["path"] == r"D:\three-maze-data" and about["actions"] == [{"name": "tone", "label": "Play a tone"}]
    assert [setting["value"] for setting in about["settings"]] == [40, None]
    assert about["maze"] is None and about["warnings"][1:] == [
        "new.py decides MAZE, DAQ_DEVICE, TRIAL_END_Y in its code, so nobody can say that before a start"]
    assert describe("import serial\n" + in_the_class("STIMULATOR = 'COM8'"))["port"] == "COM3"


@pytest.mark.parametrize("code", [
    "import backend.src.hallway_base as base\nclass Experiment(base.HallwayExperiment): MAZE = 'Hallway04'\n",
    "from backend.src.hallway_base import FallingHallwayExperiment as Falling\nclass Experiment(Falling): MAZE = 'Hallway04'\n",
    ON_THE_BASE + "class Mouse7(HallwayExperiment): MAZE = 'Hallway04'\nclass Experiment(Mouse7): pass\n",
    # As the loader finds it: a class without the methods of an experiment is none
    ON_THE_BASE + "class Lamp(object): PORT = 'COM9'\nclass Mouse7(HallwayExperiment): MAZE = 'Hallway04'\n"])
def test_the_text_says_on_what_an_experiment_builds(code, describe):
    about = describe("import winsound\n" + code)
    assert (about["maze"], about["port"], about["reward"]) == ("Hallway04", "COM3", {"ms": 70, "variable": False})
    assert len(about["warnings"]) == 1


def test_the_text_of_an_experiment_that_builds_on_another_file(describe, folder):
    """What stands there is not known, and COM8 is the port of something else."""
    folder(wide=in_the_class("PORT = 'COM7'"))
    about = describe("import winsound\nfrom experiments.wide import Experiment as Wide\n"
                     "class Experiment(Wide):\n    LAMP = 'COM8'\n    DATA_DIR = 'E:/mouse 7'\n"
                     "    def _open_data_file(self): self.data_file = open('E:/mine.txt', 'w')\n")
    assert about["port"] is about["reward"]["ms"] is about["output"] is about["folder"]["path"] is None
    # That file may build on hallway_base.py, whose initialize() sets what stands in its config
    assert describe("import winsound\nfrom experiments.wide import Experiment as Wide\nclass Experiment(Wide):\n"
                    "    PORT = 'COM5'\n    def initialize(self, config): return super().initialize({'port': 'COM9'})\n")["port"] is None


def test_the_text_of_an_experiment_whose_methods_have_another_name(describe):
    about = describe("import serial\nclass Experiment:\n    MAZE = 'Hallway04'\n    def stop(self, config=None): pass\n"
                     "    initialize = get_state = stop\n    terminate = stop\n")
    assert about["maze"] == "Hallway04"


def test_the_text_of_an_experiment_with_its_own_code_for_ball_and_valve(describe):
    """As v0.3 had them. The port that it names is known, if it names only one."""
    code = SELF_CONTAINED.replace("return {}\n", "self.port = serial.Serial(port=config.get('port', 'COM4'))\n", 1).replace(
        "    async def initialize", "    MAZE = 'Hallway02'\n    OPERATOR_ACTIONS = {'send': 'Send'}\n\n    async def initialize")
    about = describe("import serial\n" + code)
    assert {name: about[name] for name in ("maze", "port", "output", "reward", "settings", "actions")} == {
        "maze": "Hallway02", "port": "COM4", "output": None, "reward": {"ms": None, "variable": True}, "settings": [],
        "actions": [{"name": "send", "label": "Send"}]}
    assert about["folder"] == {"path": None, "isThere": None, "canWrite": None, "freeBytes": None}
    assert describe("import serial\n" + code + "PORTS = ['COM3', 'COM4']\n")["port"] is None


def test_what_the_text_changes_outside_of_the_class(describe):
    """The file is not run, so nobody knows what comes of it."""
    about = describe("import winsound\n" + in_the_class("PORT = 'COM5'") + "Experiment.PORT = 'COM6'\n"
                     "HallwayExperiment.WATER_DURATION_MS = 700\n")
    assert about["port"] is about["reward"]["ms"] is None


@pytest.mark.parametrize("line, does", [
    ("open(FILE, 'w')", "writes"), ("Path(FILE).write_text('x')", "writes"), ("os.close(os.open(FILE, os.O_RDWR))", "writes"),
    ("numpy.savetxt(FILE, [1])", "writes"), ("shutil.copyfile(__file__, FILE)", "writes"), ("shutil.copy2(__file__, FILE)", "writes"),
    ("os.remove(FILE)", "changes"), ("os.replace(FILE, FILE + 'x')", "changes"), ("os.chmod(FILE, 0o444)", "changes"),
    ("shutil.rmtree(os.path.dirname(FILE))", "changes"), ("os.makedirs(FILE + ' of today')", "changes")])
def test_no_file_is_written_or_removed(line, does, describe, tmp_path):
    """Such as that of the last session, as soon as somebody chooses the experiment. Of such a file the text is read."""
    (tmp_path / "data").mkdir()
    file = tmp_path / "data" / "sides.csv"
    file.write_text("the last session", encoding="utf-8")
    code = in_the_class("WATER_DURATION_MS = 40")
    head = f"import os, shutil\nimport numpy\nfrom pathlib import Path\nFILE = {str(file)!r}\n"
    about = describe(f"{head}{line}\n{code}")
    assert file.read_text(encoding="utf-8") == "the last session" and len(list(file.parent.iterdir())) == 1
    assert (about["reward"]["ms"], about["port"], about["rehearsal"]) == (40, "COM3", {"available": True})
    (words,) = about["warnings"]
    assert words.startswith(f"new.py was only read for this and not run, because it {does} {file}")
    # This counts also if the file goes on after it: at a start it need not, and may say something else
    assert describe(f"{head}try: {line}\nexcept Exception: pass\n{code}")["warnings"] == [words]
    assert describe(f"{head}try: {line}\nexcept Exception: raise RuntimeError('no disk')\n{code}")["warnings"] == [words]


def test_what_a_file_says_only_because_it_could_not_write_is_not_told(describe, tmp_path):
    """A start gives 40 ms here, in a folder that it makes."""
    about = describe(f"""
        import os
        from backend.src.hallway_base import HallwayExperiment
        FOLDER, MS = {str(tmp_path / 'mouse 7')!r}, 40
        try:
            os.makedirs(FOLDER)
        except OSError:
            FOLDER, MS = 'C:/elsewhere', 70
        class Experiment(HallwayExperiment):
            DATA_DIR, WATER_DURATION_MS = FOLDER, MS
        """)
    assert about["folder"]["path"] is about["reward"]["ms"] is None


@pytest.mark.parametrize("line", [
    "open(FILE).read()", "os.makedirs(os.path.dirname(FILE), exist_ok=True)", "Path(FILE + 'x').unlink(missing_ok=True)",
    "os.remove(FILE + '.pyc')"])
def test_what_loses_nothing_on_the_disk_may_be_done(line, describe, tmp_path):
    """What Python has compiled it can compile again."""
    (tmp_path / "sides.csv").write_text("the last session", encoding="utf-8")
    (tmp_path / "sides.csv.pyc").touch()
    about = describe(f"import os\nfrom pathlib import Path\nFILE = {str(tmp_path / 'sides.csv')!r}\n{line}\n"
                     + in_the_class("WATER_DURATION_MS = 20 + 20"))
    assert (about["reward"]["ms"], about["warnings"]) == (40, [])


@pytest.mark.parametrize("line", ["open('COM250')", "open('//./com250', 'r+b', buffering=0)"])
def test_a_port_that_a_file_opens_like_a_file_stays_closed(line, describe):
    """The check of rehearsal.py does not find it. Windows would say here that there is no such port."""
    (words,) = describe(f"try: {line}\nexcept FileNotFoundError: pass\n" + in_the_class("pass"))["warnings"]
    assert words.startswith("new.py was only read for this and not run, because it opens ")


def test_the_others_go_on_writing_while_a_file_is_loaded(tmp_path):
    """Such as the thread that writes the record of the operator's steps."""
    with description._without_a_trace():
        writer = threading.Thread(target=(tmp_path / "record").write_text, args=("a step",))
        writer.start()
        writer.join()
        with pytest.raises(PermissionError):
            (tmp_path / "another").write_text("x")
    (tmp_path / "another").write_text("x")
    assert (tmp_path / "record").read_text() == "a step"


def test_another_thread_can_import_something_meanwhile(describe, monkeypatch):
    """Such as the one that asks Windows for the ports, which needs modules for that the first time. If the modules of
    the sessions were not put back then, no session could open its port any more."""
    is_loaded = description._is_loaded_for_a_start

    def while_it_imports(name):
        monkeypatch.setitem(sys.modules, f"needed {len(sys.modules)}", None)
        return is_loaded(name)

    before = sys.modules["backend.src.hallway_base"]
    monkeypatch.setattr(description, "_is_loaded_for_a_start", while_it_imports)
    assert describe(HALLWAY)["maze"] == "Hallway04"
    assert sys.modules["backend.src.hallway_base"] is before


@pytest.mark.parametrize("was_rehearsal", [False, True])
@pytest.mark.parametrize("line", [
    "rinse()", "asyncio.get_running_loop().call_later(0.001, rinse)", "asyncio.get_running_loop().create_task(later())"])
def test_a_file_that_opens_the_rig_as_it_is_loaded_opens_nothing(line, was_rehearsal, run, folder, monkeypatch, tmp_path):
    """Nor does it later, with something that it has begun and that goes on. A task does not go on at all."""
    monkeypatch.setattr(rehearsal, "running", was_rehearsal)  # what the last session was
    opened = []
    monkeypatch.setattr(nidaqmx, "Task", lambda: opened.append("the valve"))
    monkeypatch.setattr(serial, "Serial", lambda **settings: opened.append("the port"))
    loader = ExperimentLoader(folder(new=f"import asyncio\n{in_the_class('MAZE = 40')}" + textwrap.dedent(f"""
        def rinse():
            experiment = HallwayExperiment('x', {{}})
            experiment._open_daq()
            asyncio.ensure_future(experiment._open_serial())
        async def later():
            rinse()
            open({str(tmp_path / 'rinsed')!r}, 'w').close()
        {line}
        """)))

    async def ask():
        about = await description.describe(loader, "new.py")
        await asyncio.sleep(0.02)
        return about

    assert run(ask())["warnings"] == [] == opened and not (tmp_path / "rinsed").exists()
    assert rehearsal.running is was_rehearsal


# --- The next session does not notice --------------------------------------------------------------

@pytest.mark.parametrize("described", ["same", "other"])
def test_the_next_session_does_not_notice(described, folder):
    """Two sessions with and without it in between: they are the same line by line."""
    root = folder(helper="given = []\n", same="""
        import random
        import numpy
        from backend.src.hallway_base import HallwayExperiment
        from experiments import helper
        class Experiment(HallwayExperiment):
            sides, TRIAL_END_Y = [], 30.0
            def reward_ms(self):
                helper.given.append(random.randint(1, 9))
                self.sides.append(numpy.random.randint(9))
                self.log(f'{helper.given} {self.sides}')
                return 40
        """, other="""
        import os, random
        import numpy
        from backend.src.hallway_base import HallwayExperiment
        from experiments import helper
        helper.given.append('other')
        Shared = HallwayExperiment
        Shared.WATER_DURATION_MS, Shared.BONUS_MS = 700, 9
        Shared.CONFIG_KEYS['tone'] = 'TONE'
        random.seed(7)
        numpy.random.seed(7)
        os.chdir('experiments')
        class Experiment(HallwayExperiment): pass
        """).parent

    def two_sessions(filename):
        async def beside(server, rig):
            window = ControlWindow(server, rig)
            await window.observe()
            await window.session_ends()
            if filename:
                kind, about = await window.ask("describe", {"filename": filename})
                assert (kind, about["reward"]["ms"]) == ("description", {"same.py": 70, "other.py": 700}[filename])
            await window.leave()

        for module in [module for module in sys.modules if module.partition(".")[0] == "experiments"]:
            del sys.modules[module]  # three-maze is started anew
        random.seed(1)
        numpy.random.seed(1)
        return trace_session("same.py", root, beside, scenes=2, seconds=5.0)

    alone = two_sessions(None)
    assert sum("Reward #" in line for line in alone) > 4
    assert two_sessions(f"{described}.py") == alone


def test_what_a_file_changes_in_python_itself_is_put_back(describe):
    """With such filters a warning of the card's driver would be an error for the next session, and with such a level
    the log would not say which of its trials got water."""
    def now():
        return [*sys.path], [*warnings.filters], logging.getLogger().level

    before = now()
    about = describe("import logging, sys, warnings\nsys.path.insert(0, 'C:/other')\nwarnings.simplefilter('error')\n"
                     "logging.getLogger().setLevel(logging.CRITICAL)\n" + in_the_class("MAZE = str(sys.path[0])"))
    assert about["maze"] == "C:/other" and now() == before


def test_no_compiled_file_is_left_behind(folder, describe, monkeypatch):
    """Python would take one for the file as it is after an edit within the same second."""
    monkeypatch.setattr(sys, "dont_write_bytecode", False)
    folder(helper="MS = 40\n")
    assert describe("from experiments import helper\n" + in_the_class("WATER_DURATION_MS = helper.MS"))["reward"]["ms"] == 40
    assert not list(folder().rglob("*.pyc"))


def test_an_edit_of_hallway_base_before_the_first_session_still_counts(describe, monkeypatch):
    """It is loaded with the first session, and not when an experiment is described before that."""
    monkeypatch.delitem(sys.modules, "backend.src.hallway_base")
    monkeypatch.delattr(backend.src, "hallway_base")
    assert describe(HALLWAY)["maze"] == "Hallway04"
    assert "backend.src.hallway_base" not in sys.modules and not hasattr(backend.src, "hallway_base")


def test_a_start_that_would_run_an_old_hallway_base_is_told(describe):
    """It has been edited since three-maze loaded it. A start would give what stood in it before."""
    loader = ExperimentLoader(REPO / "experiments")
    loader.load_experiment(HALLWAY)
    assert describe(HALLWAY, loader)["reward"]["ms"] == 70
    loader._backend[sys.modules["backend.src.hallway_base"].__file__] = "another version"
    with pytest.raises(operator_console.Refused, match="has been edited since three-maze loaded it"):
        describe(HALLWAY, loader)


def test_the_log_does_not_look_like_that_of_a_start(describe, folder, caplog):
    loader = ExperimentLoader(folder(new=in_the_class("NOTES = 'D:/notes.csv'")))
    caplog.set_level(logging.INFO)
    assert describe("new.py", loader)["warnings"] == []
    assert [record.getMessage() for record in caplog.records if record.name.startswith("backend.src")] == []
    loader.load_experiment("new.py")
    assert "Loading experiment from file" in caplog.text


# --- The message -----------------------------------------------------------------------------------

def test_a_session_comes_first():
    async def script(window):
        refusal = {"error": "A session or a rehearsal is running, and it comes first. Ask again when it is over"}
        for second in (1, 3):  # also while it is starting
            await window.at(second)
            for data in ({"filename": HALLWAY}, {}):
                assert await window.ask("describe", data) == ("describe_error", refusal)
        await window.session_ends()
        kind, about = await window.ask("describe", {"filename": HALLWAY})
        assert (kind, about["maze"]) == ("description", "Hallway04")

    operate(HALLWAY, script, motion=straight(0), seconds=4.0)


@pytest.fixture
def server(monkeypatch, new_server):
    monkeypatch.setenv("THREEMAZE_OPERATOR_TOKEN", TOKEN)
    return new_server()


class Page:
    """The backend's end of a connection: keeps what is sent."""

    def __init__(self):
        self.sent = []

    async def send(self, text):
        self.sent.append(json.loads(text))

    async def answer(self, number):
        while not (found := [message for message in self.sent if message.get("requestId") == number]):
            await asyncio.sleep(0.001)
        return found[0]["type"], found[0]["data"]


async def say(server, page, kind, data, number):
    await server.handle_message(page, json.dumps({"type": kind, "data": data, "requestId": number}))


def test_only_an_observer_is_answered(server, run):
    async def ask():
        page = Page()
        await say(server, page, "describe", {"filename": HALLWAY}, 1)
        return await page.answer(1)

    assert run(ask()) == ("describe_error", {
        "error": "Only a window that observes the session can ask what an experiment would do"})


@pytest.mark.parametrize("data, error", [
    ({"filename": "missing.py"}, "Experiment file not found: missing.py"),
    ({"filename": "../conftest.py"}, "Experiment file not found: ../conftest.py"),
    ({"filename": ""}, "Experiment file not found: "),
    ({"filename": "broken.py"}, "NameError in broken.py, line 2: name 'COM3' is not defined"),
    ({"filename": "half.py"}, "SyntaxError in half.py, line 1: '(' was never closed"),
    ({"filename": "typo.py"}, "SyntaxError in typo.py, line 3: invalid syntax"),  # of which only the text is read
    ({"filename": "ends.py"}, "SystemExit in ends.py, line 3: done"),
])
def test_a_mistake_is_told_as_at_a_start(server, run, folder, data, error):
    server.experiment_loader = ExperimentLoader(folder(
        broken=ON_THE_BASE + "PORT = COM3\n", half="class Experiment(\n", ends=ON_THE_BASE + "import sys\nsys.exit('done')\n",
        typo="import serial\n\n1 +\n"))

    async def ask():
        page = Page()
        await say(server, page, "observe", {"token": TOKEN}, 1)
        await say(server, page, "describe", data, 2)
        return await page.answer(2), (await server._handle_experiment_register(data))["data"]

    told, at_a_start = run(ask())
    assert told == ("describe_error", {"error": error})
    assert at_a_start["error"] == (error if data["filename"] else "No experiment filename provided")


@pytest.mark.parametrize("code", [
    "import serial\n", "import serial\nclass Lamp: PORT = 'COM8'\n",
    "from backend.src.experiment_base import ExperimentBase\nclass Experiment(ExperimentBase): pass\n",
    "from backend.src import experiment_base\n", "import serial\n" + SELF_CONTAINED + "    HARDWARE_MODE = 'managed'\n"])
def test_the_text_tells_as_well_that_a_start_would_fail(code, describe, folder):
    with pytest.raises(ValueError) as at_a_start:
        ExperimentLoader(folder(new=code)).load_experiment("new.py")
    with pytest.raises(operator_console.Refused) as told:
        describe(code)
    assert str(told.value) == str(at_a_start.value)


def test_a_folder_that_does_not_answer_holds_nothing_up(server, run, monkeypatch):
    """Such as one on a network that is gone. Which ports there are is told all the same, however often it is asked."""
    answers, looks = threading.Event(), []
    monkeypatch.setattr(description, "LOOK_S", 0.3)
    monkeypatch.setattr("os.path.isdir", lambda path: looks.append(path) or answers.wait(10))

    async def ask():
        page = Page()
        await say(server, page, "observe", {"token": TOKEN}, 1)
        await say(server, page, "describe", {"filename": HALLWAY}, 2)
        await say(server, page, "ping", {}, 3)
        assert [message["type"] for message in page.sent if message.get("requestId") in (2, 3)] == ["pong"]
        for number in range(4, 10):
            await say(server, page, "describe", {"filename": HALLWAY}, number)
        await page.answer(9)
        await say(server, page, "describe", {}, 10)
        return (await page.answer(2))[1], (await page.answer(10))[1]

    about, rig = run(ask())
    answers.set()
    assert about["folder"] == {"path": r"D:\three-maze-data", "isThere": None, "canWrite": None, "freeBytes": None}
    assert about["warnings"] == [r"Windows has not said within 0.3 s whether D:\three-maze-data is there"]
    assert about["ports"] and rig == {"experiment": None, "ports": about["ports"], "warnings": []}
    description._for_folders.submit(int).result()
    assert len(looks) == 4  # one for each thread: nobody waits for the others any more
