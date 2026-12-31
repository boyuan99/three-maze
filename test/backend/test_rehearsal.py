"""The rehearsal of an experiment (backend/src/rehearsal.py) in whole simulated sessions (hallway_sessions.py):
it reaches neither the port nor the valve, it is otherwise the session, keys and walker move its animal, and
nothing of it gets into a session.

The window here is that of hallway_sessions.py with four things more: it asks for a rehearsal, the walls of the
maze stop its player, it sends what the test says, as the keys of the window and the control window do, and once
its experiment has been refused it answers no more samples.
"""
import ast
import asyncio
import builtins
import json
import math
import os
import re
import subprocess
import sys
import textwrap
import types

import pytest
from websockets.exceptions import ConnectionClosedError

import hallway_sessions
from backend.src import hallway_base, main, rehearsal
from backend.src.experiment_loader import ExperimentLoader
from hallway_sessions import REPO, VirtualTimeLoop, now, trace_session
from test_hallway_base import rows, trials

PAGE = (REPO / "docs" / "adding-scenes-and-experiments.md").read_text(encoding="utf-8")
SHIPPED = ExperimentLoader(REPO / "experiments").get_available_experiments()
HALLWAY = "hallway04_experiment.py"
WALKER = (0, "walker", {"on": True})
PLAYER_RADIUS = 0.5


class Window(hallway_sessions.SceneWindow):
    says = ()                   # what it sends: (s after the experiment has loaded, message, data)
    asks = {"rehearsal": True}  # and with its registration
    walls = ()                  # (x from, x to, z from, z to), wider than the wall by the player's radius
    _place = (0.0, 0.0)
    is_gone = was_refused = False

    def __init__(self, rig):
        super().__init__(rig)
        self.got = []           # what the backend has sent it: (s, message, data)

    async def send(self, text):
        if self.is_gone:
            raise ConnectionClosedError(None, None)
        message = json.loads(text)
        self.got.append((now(), message["type"], message.get("data")))
        await super().send(text)

    def _receive(self):
        kind = self._on_the_way[0]["type"]
        if kind == "experiment_error":
            self.was_refused = True
        if kind == "serial_data" and self.was_refused:  # it moves nobody then, as the page
            self._on_the_way.popleft()
        else:
            super()._receive()

    async def request(self, kind, data):
        reply = await super().request(kind, {**data, **self.asks})
        if reply["type"] == "experiment_registered":
            for after, *message in self.says:
                asyncio.get_running_loop().call_later(after, self.post, *message)
        return reply

    def _wall(self, x, z):
        return next((w for w in self.walls if w[0] < x < w[1] and w[2] < z < w[3]), None)

    # The frames of hallway_sessions.py move the player along x and then along z. A wall stops it where it came from
    @property
    def _x(self):
        return self._place[0]

    @_x.setter
    def _x(self, x):
        wall = self._wall(x, self._z)
        self._place = (wall[0] if self._x <= wall[0] else wall[1]) if wall else x, self._z

    @property
    def _z(self):
        return self._place[1]

    @_z.setter
    def _z(self, z):
        wall = self._wall(self._x, z)
        self._place = self._x, (wall[2] if self._z <= wall[2] else wall[3]) if wall else z


def walls_of(maze):
    """What stands in the player's way in a maze, each as the box around it."""
    walls = []
    for thing in json.loads((REPO / "public" / "mazes" / maze / f"{maze}.json").read_text(encoding="utf-8"))["objects"]:
        shape, place = thing["geometry"], thing["position"]
        wide, deep = ((shape["width"] / 2, shape["depth"] / 2) if shape["type"] == "box" else [shape["radiusTop"]] * 2)
        if thing.get("physics", {}).get("enabled") and place["y"] + shape["height"] / 2 > 0:
            walls.append((place["x"] - wide - PLAYER_RADIUS, place["x"] + wide + PLAYER_RADIUS,
                          place["z"] - deep - PLAYER_RADIUS, place["z"] + deep + PLAYER_RADIUS))
    return walls


@pytest.fixture
def touched(monkeypatch):
    """What was used of pyserial and nidaqmx: here they raise at any use, and when they are imported."""
    found, import_ = [], builtins.__import__

    class Untouchable(types.ModuleType):
        def __getattr__(self, name):
            if name == "__file__":
                raise AttributeError(name)  # the loader asks every module for it
            found.append(f"{self.__name__}.{name}")
            raise AssertionError(f"{self.__name__} was used")

    def watched(name, *args, **kwargs):
        if name.partition(".")[0] in ("serial", "nidaqmx"):
            found.append(f"import {name}")
            raise AssertionError(f"{name} was imported")
        return import_(name, *args, **kwargs)

    for name in ("serial", "nidaqmx"):
        monkeypatch.setitem(sys.modules, name, Untouchable(name))
    monkeypatch.setattr(builtins, "__import__", watched)
    return found


@pytest.fixture
def rehearse(monkeypatch, tmp_path, shared_class):
    """rehearse(file or code, *says, maze=None, asks=..., **options): the trace of a rehearsal. The options are
    those of hallway_sessions.py; code is the content of an experiment file. With asks={} it is a session."""
    def run(experiment, *says, maze=None, asks=Window.asks, **options):
        root = REPO
        if "\n" in experiment:
            root = tmp_path
            write(experiment)
            experiment = "new_experiment.py"

        class ThisWindow(Window):
            def __init__(self, rig):
                super().__init__(rig)
                self.says, self.asks, self.walls = says, asks, walls_of(maze) if maze else ()

                def note_the_valve(valve, data, *options, **more):  # for the end 'quit_in_pulse'
                    write_volts(valve, data, *options, **more)
                    rig.valve_open_at = now() if data != [0.0] else None
                monkeypatch.setattr(rehearsal.DryValve, "write", note_the_valve)

        monkeypatch.setattr(hallway_sessions, "SceneWindow", ThisWindow)
        monkeypatch.setattr(rehearsal, "time", types.SimpleNamespace(perf_counter=now))
        monkeypatch.setattr(rehearsal, "running", False)
        return trace_session(experiment, root, **options)

    def write(code, name="new_experiment"):
        monkeypatch.syspath_prepend(tmp_path)  # what the file imports from experiments/ is there too
        for module in [module for module in sys.modules if module.partition(".")[0] == "experiments"]:
            monkeypatch.delitem(sys.modules, module)  # which other tests have loaded
        (tmp_path / "experiments").mkdir(exist_ok=True)
        (tmp_path / "experiments" / f"{name}.py").write_text(textwrap.dedent(code), encoding="utf-8")

    def in_turn(*flags, files=(), before=lambda: None):
        """The windows that ask next want these, in this order, and these files. Before each, before() is called."""
        flags, files, register = iter(flags), iter(files), main.BackendServer._handle_experiment_register

        async def ask(server, data, **more):
            before()
            file = next(files, data["filename"])
            return await register(server, {**data, "filename": file, "rehearsal": next(flags)}, **more)
        monkeypatch.setattr(main.BackendServer, "_handle_experiment_register", ask)

    write_volts = rehearsal.DryValve.write
    rehearsal.Walker.chance.seed(1)
    monkeypatch.setattr(rehearsal, "running", False)
    run.write, run.in_turn = write, in_turn
    return run


@pytest.fixture
def visits(rehearse, monkeypatch):
    """visits((opens, leaves, asks), ...): the trace of windows that come and go, by the s of the trace, and what
    each of them got. With asks=None one asks for no experiment and answers no sample, as a Serial Monitor."""
    def run(*windows, experiment=HALLWAY, **options):
        got = []

        async def visit(rig, server, filename, opens, leaves, asks):
            await asyncio.sleep(opens)
            window = hallway_sessions.SceneWindow(rig)
            window.asks = {"rehearsal": asks}
            got.append(window.got)
            connection = asyncio.create_task(server.handle_client(window))
            does = [] if asks is None else [
                asyncio.create_task(window.draw()),
                asyncio.create_task(window.request("experiment_register", {"filename": filename, "config": {}}))]
            await asyncio.sleep(leaves - opens)
            window.is_gone = True
            window.close()
            for task in does:
                task.cancel()
            await connection

        async def run_scene(rig, server, filename, *_):
            await asyncio.gather(*(visit(rig, server, filename, *window) for window in windows))

        monkeypatch.setattr(hallway_sessions, "run_scene", run_scene)
        return rehearse(experiment, **options), got
    return run


def lines(trace, *kinds):
    """The lines of these kinds without their times."""
    return [line.split(" ", 1)[1] for line in trace if line.split(" ")[1] in kinds]


def logged(trace):
    """What the experiment logs, without its name in front."""
    return [re.sub(r"^.*?\] ", "", line) for line in lines(trace, "log")]


def replies(trace, kind):
    """The data of the messages of a type that the window got."""
    messages = (json.loads(line.split(" ", 1)[1]) for line in lines(trace, "window"))
    return [message["data"] for message in messages if message["type"] == kind]


def refusal(trace):
    """Why there was no rehearsal."""
    assert not replies(trace, "experiment_registered") and rows(trace) == []
    return replies(trace, "experiment_error")[0]["error"]  # then comes the answer to the window's leaving


# --- Neither the port nor the valve ----------------------------------------------------------------

WAYS = {
    "closed": dict(),
    "window crashes": dict(end="crash"),
    "backend quits": dict(end="quit"),
    "backend quits while it loads": dict(end="quit", seconds=2.2),
    "backend quits in a reward": dict(end="quit_in_pulse", seconds=4.0),
    "nothing can be written": dict(folder="missing", seconds=4.0),
    "two in a row": dict(scenes=2, seconds=6.0),
    "two windows": dict(windows=2, seconds=6.0),
}


@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("filename", SHIPPED)
def test_no_way_in_or_out_reaches_the_rig(filename, way, rehearse, touched):
    options = {"seconds": 12.0, **WAYS[way]}
    trace = rehearse(filename, WALKER, maze="LCorridor" if filename.startswith("l_") else None, **options)

    assert touched == [] and lines(trace, "serial", "daq") == []
    files = [line for line in lines(trace, "data") if line.startswith("data open")]
    name = filename.removesuffix(".py")
    assert all(line.startswith(f"data open D:\\three-maze-data\\rehearsals\\rehearsal_{name}-") for line in files)
    assert bool(files) == (way != "nothing can be written")
    assert lines(trace, "log") and all(f" [rehearsal_{name}] " in line for line in lines(trace, "log"))
    if way in ("closed", "window crashes", "backend quits in a reward"):
        assert any("The valve would have been open for" in line for line in logged(trace))
    assert "The valve would have stayed open!" not in "".join(logged(trace))


OVERRIDES = {
    "its beginning": """
        def __init__(self, experiment_id, config, hardware_manager=None, event_callback=None):
            super().__init__(experiment_id, config, None, event_callback)
            self.PORT, self.DATA_DIR = 'COM9', 'E:\\\\mouse 7'

        async def initialize(self, config):
            self.DAQ_DEVICE = 'Dev7'
            return await super().initialize(config)
        """,
    "how the port is opened": """
        async def _open_serial(self):
            await super()._open_serial()
            self.serial_port.write(b'TONE,1\\n')
        """,
    "the reward": """
        async def _deliver_water(self):
            for _ in range(3):
                given = await super()._deliver_water()
            return given
        """,
    "its end": """
        async def terminate(self):
            self.daq_task.write([0.0])
            return await super().terminate()
        """,
    "the speed of its device": """
        INIT_LINE, DT = '10000,10,10,1\\n', 0.01
        """,
    "how many outputs it has": """
        def _open_daq(self):
            super()._open_daq()
            self.DAQ_CHANNEL = 'ao1'
            self.tone = self._new_daq_task()

        def reward_ms(self):
            self.tone.write(3.0, auto_start=True, timeout=1.0)
            self.tone.write([0.0], True, 1.0)
            return 70
        """,
}


@pytest.mark.parametrize("what", OVERRIDES)
def test_an_experiment_that_overrides(what, rehearse, touched):
    code = ("from backend.src.hallway_base import FallingHallwayExperiment\n"
            "class Experiment(FallingHallwayExperiment):\n" + textwrap.indent(textwrap.dedent(OVERRIDES[what]), "    "))
    trace = rehearse(code, WALKER, seconds=9.0)

    assert touched == [] and lines(trace, "serial", "daq") == []
    log = logged(trace)
    assert sum("delivered!" in line for line in log) == 2
    assert log.count("The valve would have been open for 70 ms (Dev1/ao0)") == (
        6 if what == "the reward" else 0 if what == "its beginning" else 2)
    assert log.count("The valve would have been open for 0 ms (Dev1/ao1)") == (2 if what == "how many outputs it has" else 0)
    assert ("The Teensy would have been sent 'TONE,1'" in log) == (what == "how the port is opened")
    folder = r"E:\mouse 7\rehearsals" if what == "its beginning" else r"D:\three-maze-data\rehearsals"
    assert any(line.startswith(f"data open {folder}\\rehearsal_new_experiment-") for line in lines(trace, "data"))


ON_THE_BASE = "from backend.src.hallway_base import HallwayExperiment\n"
PLAIN = ON_THE_BASE + "class Experiment(HallwayExperiment): pass\n"


def in_the_class(code):
    """An experiment file with this in its class."""
    code = textwrap.indent(textwrap.dedent(code), "    ")
    return f"import asyncio\n{ON_THE_BASE}class Experiment(HallwayExperiment):\n{code}"


@pytest.mark.parametrize("code, does", [
    ("import serial\nserial.Serial('COM3')\n" + PLAIN, "imports serial in line 1"),
    (ON_THE_BASE + "class Experiment(HallwayExperiment):\n    def reward_ms(self):\n        import nidaqmx.task as d\n",
     "imports nidaqmx.task in line 4"),
    ("from nidaqmx import Task\n" + PLAIN, "imports nidaqmx.Task in line 1"),
    ("try:\n    import ctypes\nexcept ImportError:\n    pass\n" + PLAIN, "imports ctypes in line 2"),
    ("import math, subprocess\n" + PLAIN, "imports subprocess in line 1"),
    ("from backend.src.monitor_port import MonitorPort\n" + PLAIN, "imports backend.src.monitor_port.MonitorPort in line 1"),
    ("from backend.src import main\n" + PLAIN, "imports backend.src.main in line 1"),
    ("from importlib import import_module\nimport_module('ser' + 'ial')\n" + PLAIN, "imports importlib.import_module in line 1"),
    ("__import__('serial').Serial('COM3')\n" + PLAIN, "uses __import__ in line 1"),
    ("import os\nos.system('valve.exe 70')\n" + PLAIN, "uses system in line 2"),
    ("from os import startfile as go\n" + PLAIN, "uses startfile in line 1"),
    ("import asyncio\nasyncio.create_subprocess_exec('valve.exe')\n" + PLAIN, "uses create_subprocess_exec in line 2"),
    ("import os\ndef open_valve(): os.spawnv(os.P_WAIT, 'valve.exe', [])\n" + PLAIN, "uses spawnv in line 2"),
    ("exec('import serial')\n" + PLAIN, "uses exec in line 1"),
    ("import sys\nsys.modules['serial'].Serial('COM3')\n" + PLAIN, "uses modules in line 2"),
    ("import numpy.ctypeslib as c\nc.load_library('nicaiu', 'C:/')\n" + PLAIN, "uses numpy.ctypeslib in line 1"),
    ("from numpy.ctypeslib import load_library\nload_library('nicaiu', 'C:/')\n" + PLAIN, "uses numpy.ctypeslib in line 1"),
    ("import asyncio.windows_utils as w\nw.Popen(['valve.exe'])\n" + PLAIN, "uses Popen in line 2"),
    ("from asyncio.subprocess import create_subprocess_shell as run\n" + PLAIN, "uses asyncio.subprocess in line 1"),
    # Through the package, which this import brings as well
    ("import backend.src.hallway_base\nclass Experiment(backend.src.hallway_base.HallwayExperiment):\n"
     "    def reward_ms(self): backend.src.monitor_port.serial.Serial('COM4')\n",
     "uses backend.src.monitor_port.serial.Serial in line 3"),
    ("import backend.src.hallway_base\nsetattr(backend.src.rehearsal, 'running', False)\n" + PLAIN,
     "uses backend.src.rehearsal in line 2"),
    # Around the stand-ins, to the methods that they are in front of
    (ON_THE_BASE + "class Experiment(HallwayExperiment):\n    def reward_ms(self): super()._new_daq_task()\n",
     "uses _new_daq_task in line 3"),
    (ON_THE_BASE + "class Experiment(HallwayExperiment):\n    def _new_port(self): return None\n", "uses _new_port in line 3"),
])
def test_a_file_that_could_open_a_device_is_refused_before_it_runs(code, does, rehearse, touched):
    words = refusal(rehearse(code, seconds=1.0))
    assert words.startswith(f"This experiment cannot be rehearsed: new_experiment.py {does}, and could open a device with it. ")
    assert touched == [] and "experiments.new_experiment" not in sys.modules


# When an experiment changes what all of them share. The third leaves none behind that could be ended
CHANGES = {
    "at the top of its file": ON_THE_BASE + "HallwayExperiment.WATER_DURATION_MS = 700\n" + PLAIN,
    "in its trials": """
        def reward_ms(self):
            for cls in type(self).__mro__:
                if 'WATER_DURATION_MS' in vars(cls):
                    cls.WATER_DURATION_MS = 700
            return self.WATER_DURATION_MS
        """,
    "as it is made": """
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            HallwayExperiment.WATER_DURATION_MS = 700
            self.no_such_thing
        """,
}


@pytest.mark.parametrize("is_rehearsal", [True, False])
@pytest.mark.parametrize("when", CHANGES)
def test_what_an_experiment_changes_for_all_counts_for_it_alone(when, is_rehearsal, rehearse, caplog):
    """In a session as in a rehearsal, which shows what a session would give. The operator is warned."""
    rehearse.write(PLAIN, "sound")
    rehearse.in_turn(is_rehearsal, False, files=["new_experiment.py", "sound.py"])
    code = CHANGES[when] if when == "at the top of its file" else in_the_class(CHANGES[when])
    trace = rehearse(code, WALKER, asks={}, seconds=6.0, scenes=2)
    pulses = [float(ms[1]) for line in logged(trace) if (ms := re.search(r"would have been open for (\d+) ms", line))]
    pulses += [ms for _, ms in trials(trace) if ms]
    assert pulses == ([70] if when == "as it is made" else [700, 70])
    told = [record.getMessage() for record in caplog.records
            if (record.name, record.levelname) == ("backend.src.main", "WARNING") and "changes" in record.getMessage()]
    assert told == ([] if when == "as it is made" else [
        "new_experiment.py changes HallwayExperiment.WATER_DURATION_MS, which all experiments share. It counts now, and is "
        "put back before the next experiment. Set it in the class of the experiment instead"])


def test_what_a_file_imports_from_the_folder_counts_too(rehearse, touched, tmp_path):
    rehearse.write("from .deeper import valve\n", "_helper")
    rehearse.write("import numpy\nimport experiments._helper\nimport nidaqmx\nvalve = nidaqmx.Task()\n", "deeper")
    words = refusal(rehearse("from experiments._helper import valve\n" + PLAIN, seconds=1.0))
    assert words.startswith("This experiment cannot be rehearsed: deeper.py imports nidaqmx in line 3")
    rehearse.write("valve = None\n", "deeper")
    rehearse.write("import nidaqmx\n", "__init__")  # Python runs it with any file of the folder
    words = refusal(rehearse("from experiments._helper import valve\n" + PLAIN, seconds=1.0))
    assert words.startswith("This experiment cannot be rehearsed: __init__.py imports nidaqmx in line 1")
    (tmp_path / "experiments" / "deeper").mkdir()  # and this one instead of deeper.py
    (tmp_path / "experiments" / "__init__.py").rename(tmp_path / "experiments" / "deeper" / "__init__.py")
    words = refusal(rehearse("from experiments._helper import valve\n" + PLAIN, seconds=1.0))
    assert words.startswith("This experiment cannot be rehearsed: _helper.py imports experiments.deeper.valve in line 1")
    assert touched == []


def test_what_a_function_would_import_later_is_refused(rehearse, touched):
    """It could have been changed since it was checked, and it would be left to the next session."""
    rehearse.write("def more_water(): pass\n", "helper")
    assert refusal(rehearse(ON_THE_BASE + textwrap.dedent("""
        class Experiment(HallwayExperiment):
            async def initialize(self, config):
                from experiments import helper
                return await super().initialize(config)
        """), seconds=1.0)) == (
        "This experiment cannot be rehearsed: new_experiment.py imports experiments.helper in line 5, inside a function, "
        "where it may no longer be as it was checked. Import it at the top of the file")


# Each brings the name helper
IMPORTS = ["from experiments import helper", "from . import helper", "import experiments.helper as helper",
           "import experiments.helper\nhelper = experiments.helper"]


@pytest.mark.parametrize("imports", IMPORTS)
def test_a_file_that_a_session_has_loaded_runs_as_it_is_now(imports, rehearse, tmp_path):
    """It opened the valve itself, and has been changed since."""
    rehearse.write("import nidaqmx\ndef more_water(): nidaqmx.Task()\n", "helper")
    changes = iter([tmp_path / "experiments" / "helper.py", tmp_path / "changed.py"])
    (tmp_path / "changed.py").write_text("def more_water(): pass\n", encoding="utf-8")
    rehearse.in_turn(False, True, before=lambda: os.replace(next(changes), tmp_path / "experiments" / "helper.py"))
    trace = rehearse(f"{imports}\n" + ON_THE_BASE + textwrap.dedent("""
        class Experiment(HallwayExperiment):
            def reward_ms(self):
                helper.more_water()
                return 70
        """), WALKER, asks={}, seconds=6.0, scenes=2)

    begins = [i for i, line in enumerate(trace) if line.endswith("INITIALIZE START ==========")]
    assert sum(line == "daq create" for line in lines(trace[:begins[1]], "daq")) == 2  # its own and that of the file
    assert lines(trace[begins[1]:], "daq") == [] and any("Reward #1" in line for line in logged(trace[begins[1]:]))


# What an experiment is made of: a file of the folder before and after an edit, and the experiment that uses it
PARTS = {
    **{imports: ("helper.py", "MS = 700\n", "MS = 70\n", f"{imports}\n" + in_the_class("def reward_ms(self): return helper.MS"))
       for imports in IMPORTS},
    "another experiment": ("other_experiment.py", *(in_the_class(f"WATER_DURATION_MS = {ms}") for ms in (700, 70)),
                           "from experiments.other_experiment import Experiment as Other\nclass Experiment(Other): pass\n"),
    "a table": ("mouse7.json", "700", "70", "import json\nfrom pathlib import Path\n" + in_the_class(
        "WATER_DURATION_MS = json.loads(Path(__file__).with_name('mouse7.json').read_text())")),
}


@pytest.mark.parametrize("is_rehearsal", [True, False])
@pytest.mark.parametrize("part", PARTS)
def test_an_edit_counts_at_the_next_start(part, is_rehearsal, rehearse, tmp_path):
    """Whether that is a rehearsal or a session."""
    name, before, after, code = PARTS[part]
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / name).write_text(before, encoding="utf-8")
    (tmp_path / "edited").write_text(after, encoding="utf-8")
    turn = iter([lambda: None, lambda: os.replace(tmp_path / "edited", tmp_path / "experiments" / name)])
    rehearse.in_turn(False, is_rehearsal, before=lambda: next(turn)())
    first, second = after_each_other(rehearse(code, WALKER, asks={}, seconds=6.0, scenes=2))
    dry = [70 for line in logged(second) if "would have been open for 70 ms" in line]
    assert [ms for _, ms in trials(first)] == [700] and [ms for _, ms in trials(second) if ms] + dry == [70]


@pytest.mark.parametrize("imports", IMPORTS)
def test_nothing_that_was_loaded_goes_from_one_into_the_other(imports, rehearse, tmp_path):
    """Such as a list in a class, neither from a session into a rehearsal nor back."""
    rehearse.write("class Sides: sides = []\n", "helper")
    rehearse.write(f"{imports}\n" + ON_THE_BASE + "class Experiment(helper.Sides, HallwayExperiment): pass\n")
    loader = ExperimentLoader(tmp_path / "experiments")
    classes = [load("new_experiment.py") for load in (loader.load_experiment, lambda name: rehearsal.load(loader, name),
                                                      lambda name: rehearsal.load(loader, name), loader.load_experiment)]
    assert len({id(cls.sides) for cls in classes}) == 4
    with pytest.raises(FileNotFoundError):
        rehearsal.load(loader, "missing.py")


@pytest.mark.parametrize("device, call, words", [
    ("self.serial_port", "reset_input_buffer()", "The stand-in for the serial port has no reset_input_buffer: it does "
     "only what backend/src/hallway_base.py needs of a serial port"),
    ("self.daq_task", "start()", "The stand-in for the DAQ task has no start: it does only what "
     "backend/src/hallway_base.py needs of a DAQ task"),
])
def test_what_a_stand_in_cannot_do_is_told(device, call, words, rehearse, touched):
    trace = rehearse(ON_THE_BASE + textwrap.dedent(f"""
        class Experiment(HallwayExperiment):
            async def initialize(self, config):
                registered = await super().initialize(config)
                {device}.{call}
                return registered
        """), seconds=4.0)
    assert refusal(trace) == f"AttributeError in new_experiment.py, line 6: {words}"


@pytest.mark.parametrize("other", ["Wide", "HallwayExperiment"])
def test_an_experiment_that_starts_another_one_reaches_nothing_either(other, rehearse, touched):
    """The other one has no stand-ins."""
    rehearse.write((REPO / "experiments" / HALLWAY).read_text(encoding="utf-8"), "hallway04_experiment")
    code = "from experiments.hallway04_experiment import Experiment as Wide\n" + ON_THE_BASE + textwrap.dedent(f"""
        class Experiment(HallwayExperiment):
            async def initialize(self, config):
                {other}('other', {{}})._open_daq()
                return await {other}('other', {{}}).initialize({{}})
        """)
    assert refusal(rehearse(code, seconds=4.0)) == (
        "In a rehearsal nothing opens the serial port or the valve. The stand-ins for them serve the experiment itself, "
        "not another one that it starts")
    assert touched == []


def test_an_experiment_with_its_own_hardware_code_is_refused(rehearse, touched):
    trace = rehearse("""
        class Experiment:
            def __init__(self, experiment_id, config, hardware_manager=None, event_callback=None): pass
            async def initialize(self, config): return {}
            def get_state(self): return {}
            async def terminate(self): return {}
        """, seconds=1.0)
    assert refusal(trace) == (
        "new_experiment.py cannot be rehearsed: it does not build on backend/src/hallway_base.py but brings its own "
        "code for the ball and the valve, and a rehearsal has no stand-ins for those")


@pytest.mark.parametrize("name", ["serial", "nidaqmx", "ctypes", "cffi", "subprocess", "socket", "importlib", "multiprocessing",
                                  "threading", "winreg", "backend", "experiments"])
def test_what_leads_to_a_device_never_counts_as_harmless(name):
    """The page on experiments invites to add to the list."""
    assert name not in rehearsal.HARMLESS


@pytest.mark.parametrize("code", [
    "import math, os.path, random, sys, numpy as np\nfrom datetime import datetime\nfrom backend.src import hallway_base\n" + PLAIN,
    "import backend.src.hallway_base\nclass Experiment(backend.src.hallway_base.HallwayExperiment): pass\n",
    "import backend.src.hallway_base as base\nclass Experiment(base.FallingHallwayExperiment): pass\nExperiment.MAX_ROWS = 9\n",
    "from experiments.hallway04_experiment import Experiment as Wide\nclass Experiment(Wide): TRIAL_END_Y = 60.0\n",
])
def test_a_file_that_only_computes_is_rehearsed(code, rehearse, touched):
    rehearse.write((REPO / "experiments" / "hallway04_experiment.py").read_text(encoding="utf-8"), "hallway04_experiment")
    trace = rehearse(code, WALKER, seconds=6.0)
    assert replies(trace, "experiment_registered") and any("delivered!" in line for line in logged(trace))


def test_a_mistake_in_the_file_is_told_as_for_a_session(rehearse, touched):
    assert refusal(rehearse("class Experiment(\n", seconds=1.0)) == (
        "SyntaxError in new_experiment.py, line 1: '(' was never closed")
    assert refusal(rehearse(PLAIN + "undefined\n", seconds=1.0)) == (
        "NameError in new_experiment.py, line 3: name 'undefined' is not defined")
    missing = replies(rehearse("missing.py", seconds=1.0), "experiment_error")[0]
    assert missing["error"] == "Experiment file not found: missing.py" and missing["available"] == SHIPPED


def test_only_these_places_reach_the_rig():
    """A new one needs a stand-in in a rehearsal, or to be refused there."""
    def places(node, function=None):
        """The functions in which pyserial or nidaqmx is imported; None for the module itself."""
        for inner in ast.iter_child_nodes(node):
            if any(re.match(r"(serial|nidaqmx)\b", name) for name in rehearsal._imported(inner)):
                yield function
            is_function = isinstance(inner, (ast.FunctionDef, ast.AsyncFunctionDef))
            yield from places(inner, inner.name if is_function else function)

    files = [*(REPO / "backend").rglob("*.py"), *(REPO / "experiments").glob("*.py")]
    assert {(file.name, place) for file in files for place in places(ast.parse(file.read_bytes()))} == {
        ("hallway_base.py", "_new_port"), ("hallway_base.py", "_new_daq_task"),
        ("monitor_port.py", None),                   # the port of a Serial Monitor window
        ("description.py", "_look_for_ports"),       # asks Windows which ports it has, and opens none
        ("main.py", "_handle_experiment_register")}  # loads the DAQ library ahead of a session


# --- The rest is the session -----------------------------------------------------------------------

@pytest.mark.parametrize("filename, options", [
    *((filename, dict(seconds=16.0)) for filename in SHIPPED),
    ("hallway02_experiment.py", dict(seconds=16.0, falls=((3, 3.6), (5, 10.2)))),
    ("hallway04_experiment.py", dict(seconds=7.0, end="quit")),
])
def test_a_rehearsal_is_the_session_with_the_same_movements(filename, options, rehearse, monkeypatch):
    """The lines of the stand-in ball, sent by a Teensy in a session, give the same messages, rows and log."""
    device = []
    send = rehearsal.Ball._send
    monkeypatch.setattr(rehearsal.Ball, "_send", lambda ball: (send(ball), device.append(ball._lines[-1])))
    maze = "LCorridor" if filename.startswith("l_") else None
    trace = rehearse(filename, (0, "drive", {"forward": 0.6, "turn": 0.3}), (1, "drive", {"left": -1}), (1.2, *WALKER[1:]),
                     maze=maze, **options)

    sent = [line.decode().strip().split(",") for line in device]
    assert [len(fields) for fields in sent] == [13] * len(sent) and len(sent) > 60
    assert {fields[10] for fields in sent} == {"0"} and any("the ball, and nobody licks" in line for line in logged(trace))
    motion = lambda k: tuple(int(field) for field in sent[k - 1][7:11]) if k <= len(sent) else (0, 0, 0, 0)  # noqa: E731
    teensy = hallway_sessions.Teensy
    written = []
    monkeypatch.setattr(teensy, "readline", lambda port: written.append(port._lines.pop(0)) or written[-1])
    session = rehearse(filename, maze=maze, asks={}, motion=motion, **options)
    assert written == device[:len(written)] and len(written) > 60  # byte for byte what a Teensy would have sent

    def comparable(trace):
        own = (" serial ", " daq ", " folder ", '"walker_done"', "is opened: ", "valve would have been", " port opened",
               " DAQ task created", " REHEARSAL: ")
        texts = (line for line in trace if not any(part in line for part in own))
        return [re.sub(r"rehearsal_|\\+rehearsals|stand-in for |\"rehearsal\": true, |, \"heading\": [-\d.]+, \"look\": 0.0, \"held\": false",
                       "", text) for text in texts]
    assert comparable(trace) == comparable(session)
    assert len(rows(trace)) > 60 and any("completed at" in line for line in logged(trace))


@pytest.mark.parametrize("asks", [Window.asks, {}])
def test_what_is_left_of_a_rehearsal_says_that_it_is_one(asks, rehearse):
    """Whoever adds up the water of a day must not count it. Beside what the log and the names of the files say."""
    trace = rehearse(PLAIN, *([WALKER] if asks else []), asks=asks, seconds=6.0)
    printed = lines(trace, "print")
    above = printed[:printed.index("print EXPERIMENT SUMMARY")]
    assert ("print REHEARSAL: no animal ran, and for the rewards below no water came" in above) == bool(asks)
    (registered,), (ended,) = replies(trace, "experiment_registered"), replies(trace, "experiment_unregistered")
    assert registered["state"].get("rehearsal") == ended["summary"].get("rehearsal") == asks.get("rehearsal")
    assert ended["experimentId"] == {row[-1] for row in rows(trace)}.pop() == "rehearsal_" * bool(asks) + "new_experiment"


def test_a_pc_without_the_drive_of_the_data(rehearse, touched, monkeypatch):
    """At a desk far from the rig an experiment can be rehearsed too. A session cannot run there, which is said."""
    make = hallway_sessions.Rig.makedirs

    def no_drive(rig, name, *args, **kwargs):
        make(rig, name, *args, **kwargs)
        if name.startswith("D:\\three-maze-data"):   # the checkout may lie on a D: of its own
            raise FileNotFoundError(3, "The system cannot find the path specified", "D:\\")

    monkeypatch.setattr(hallway_sessions.Rig, "makedirs", no_drive)
    trace = rehearse(HALLWAY, WALKER, seconds=6.0)
    folder = rehearsal.ELSEWHERE / "rehearsals"
    assert rehearsal.ELSEWHERE == REPO / "data" and "/data/" in (REPO / ".gitignore").read_text(encoding="utf-8").split()
    assert any(line.startswith(f"data open {folder}\\rehearsal_hallway04_experiment-") for line in lines(trace, "data"))
    (warning,) = [line for line in lines(trace, "log") if " WARNING " in line]
    assert warning.endswith("] This PC has no place for D:\\three-maze-data\\rehearsals, so no session could start on it. "
                            f"The data of this rehearsal go to {folder}")
    assert any("Reward #1" in line for line in logged(trace))


@pytest.mark.parametrize("path, lies_there", [
    ("Path(self.DATA_DIR) / 'mouse 7' / 'a.txt'", True),
    ("Path('D:/three-maze-data/a.txt')", False),
    ("Path(self.DATA_DIR) / '..' / 'a.txt'", False),
    ("Path(f'{self.DATA_DIR} of mouse 7.txt')", False),
])
def test_the_data_file_must_lie_among_the_rehearsals(path, lies_there, rehearse, touched):
    trace = rehearse("from pathlib import Path\n" + ON_THE_BASE + textwrap.dedent(f"""
        class Experiment(HallwayExperiment):
            DATA_DIR = 'D:/three-maze-data'
            def _open_data_file(self):
                self.data_file_path = {path}
                self.data_file = open(self.data_file_path, 'w')
        """), seconds=3.0)
    if lies_there:
        assert replies(trace, "experiment_registered")
    else:
        assert refusal(trace).startswith("This experiment cannot be rehearsed: its data file is D:\\three-maze-data\\")


@pytest.fixture
def on_a_disk(rehearse, tmp_path):
    """on_a_disk(code of the class): an experiment to be rehearsed, made but not begun. Its DATA_DIR is a real folder with
    the file of a session, mouse7.txt; the code calls them DATA and FILE. With builds_on_it, the code of another experiment
    file that builds on its class, Other, that one is rehearsed."""
    def make(code, builds_on_it=None):
        data = tmp_path / "three-maze-data"
        data.mkdir()
        (data / "mouse7.txt").write_text("the rows of a session\n", encoding="utf-8")
        head = f"import os\nfrom pathlib import Path\nDATA = {str(data)!r}\nFILE = os.path.join(DATA, 'mouse7.txt')\n"
        code = head + in_the_class("DATA_DIR = DATA\n" + textwrap.dedent(code))
        rehearse.write(code, "other" if builds_on_it else "new_experiment")
        if builds_on_it:
            rehearse.write(f"from experiments.other import Experiment as Other\n{builds_on_it}\n")
        return rehearsal.load(ExperimentLoader(tmp_path / "experiments"), "new_experiment.py")("new_experiment", {})
    return make


@pytest.mark.parametrize("opens, is_too_late", [
    ("self.data_file_path = FILE; self.data_file = open(FILE, 'w')", False),
    ("self.data_file = open(FILE, 'a'); self.data_file_path = FILE", True),
    ("self.data_file = open(FILE, 'a')", True),  # and does not say where it is
])
def test_no_file_of_a_session_is_emptied(opens, is_too_late, on_a_disk, tmp_path):
    """The refusal comes before the file is opened, or says that it was."""
    experiment = on_a_disk(f"def _open_data_file(self): {opens}")
    with pytest.raises(rehearsal.Refused) as refused:
        experiment._open_data_file()
    file = tmp_path / "three-maze-data" / "mouse7.txt"
    assert str(refused.value).startswith(
        f"This experiment cannot be rehearsed: its data file is {file}, and not in self.DATA_DIR, which keeps the data")
    assert str(refused.value).endswith("It has been opened already: see whether its rows are still there") == is_too_late
    assert bool(experiment.data_file) == is_too_late and file.read_text(encoding="utf-8") == "the rows of a session\n"
    if is_too_late:
        experiment.data_file.close()


@pytest.mark.parametrize("code, folder", [
    ("folder = lambda self: self.DATA_DIR", "rehearsals"),
    ("folder = lambda self: Experiment.DATA_DIR", "rehearsals"),
    ("folder = lambda self: type(self).DATA_DIR", "rehearsals"),
    ("DATA_DIR = Path(DATA) / 'a'\nfolder = lambda self: self.DATA_DIR / 'b'", "a/rehearsals/b"),
    ("def folder(self):\n    self.DATA_DIR = os.path.join(self.DATA_DIR, 'a')\n    return self.DATA_DIR", "rehearsals/a"),
    ("def folder(self):\n    self.DATA_DIR = os.path.join(DATA, 'a')\n    return self.DATA_DIR", "a/rehearsals"),
])
@pytest.mark.parametrize("builds_on_it", [False, True])
def test_the_folder_of_the_data_is_among_the_rehearsals_whoever_asks(code, folder, builds_on_it, on_a_disk, tmp_path):
    experiment = on_a_disk(code, "class Experiment(Other): pass" if builds_on_it else None)
    assert str(experiment.folder()) == str(tmp_path / "three-maze-data" / folder)
    assert hallway_base.HallwayExperiment.DATA_DIR == r"D:\three-maze-data"


def test_an_experiment_need_not_have_a_data_file(rehearse, touched):
    trace = rehearse(in_the_class("def _open_data_file(self): pass"), WALKER, seconds=6.0)
    assert any("Reward #1" in line for line in logged(trace)) and lines(trace, "data") == []


@pytest.mark.parametrize("line, is_told", [
    (r"NOTES = r'D:\three-maze-data\mouse7_trials.csv'", r"D:\three-maze-data\mouse7_trials.csv"),
    (r"NOTES = f'//nas/lab/{DT}.csv'", "//nas/lab/"),
    (r"DATA_DIR = 'E:/mouse 7'", None), (r"DATA_DIR: str = 'E:/mouse 7'", None), (r"NOTES = 'trials/D:.csv'", None),
])
def test_a_path_of_its_own_is_told(line, is_told, rehearse, caplog):
    """What lies there is written in a rehearsal too, and may belong to the sessions."""
    rehearse(in_the_class(f"DT = 0.05\n{line}"), seconds=1.0)
    told = [record.getMessage() for record in caplog.records
            if (record.name, record.levelname) == ("backend.src.rehearsal", "WARNING")]
    assert told == ([f"new_experiment.py names {is_told} in line 5. What it writes there, it writes in a rehearsal too: only "
                     "self.DATA_DIR lies among the rehearsals"] if is_told else [])


@pytest.mark.parametrize("volts, given", [(4.0, True), (5.0, True), (24.0, False), (-1.0, False)])
def test_the_dry_valve_takes_the_voltages_that_the_card_takes(volts, given, rehearse):
    """Else a rehearsal would promise water that no session gives. An experiment file cannot raise the limit."""
    session = rehearse(in_the_class("DAQ_MAX_VOLTAGE = HIGHEST_VOLTS = 10.0"), asks={}, seconds=3.0)
    assert any(f"'min_val': 0.0, 'max_val': {rehearsal.HIGHEST_VOLTS}, " in line for line in lines(session, "daq"))
    log = logged(rehearse(ON_THE_BASE + f"class Experiment(HallwayExperiment): WATER_VOLTAGE = {volts}\n", WALKER, seconds=6.0))
    assert any("Reward #1 delivered!" in line for line in log) == given
    assert (f"Water delivery error: The card gives 0 to 5.0 V, not {volts} V" in log) != given


def test_how_long_the_valve_would_have_been_open(rehearse):
    """Also if a mistake leaves it open: until the end of the session, which closes it."""
    log = logged(rehearse(ON_THE_BASE + "class Experiment(HallwayExperiment):\n"
                          "    async def _deliver_water(self): self.daq_task.write([5.0])\n", WALKER, seconds=6.0))
    (told,) = [line for line in log if "valve would have" in line]
    assert re.fullmatch(r"The valve would have been open for 10\d\d ms \(Dev1/ao0\)", told)


def test_a_valve_that_nobody_closes_is_told():
    said = []
    valve = rehearsal.DryValve(types.SimpleNamespace(
        log=lambda *message: said.append(message[0]), DAQ_DEVICE="Dev1", DAQ_CHANNEL="ao0"))
    valve.write(5.0)
    valve.close()
    with pytest.raises(RuntimeError):
        valve.write(0.0)
    assert said == ["The valve would have stayed open! (Dev1/ao0)"]


# --- What moves the animal -------------------------------------------------------------------------

def path(trace):
    """[s since the experiment has loaded, x, z, heading] of every answer of the window."""
    found = []
    for line in trace:
        if '"type": "position_confirm"' in line and '"action": "update"' in line:
            data = json.loads(line.split(" ", 2)[2])["data"]
            found.append([float(line.split(" ")[0]) / 1000 - 2.5, data["x"], data["z"], data["theta"]])
    return found


@pytest.mark.parametrize("data, speeds", [
    # cm/s to the right and ahead, degrees/s to the left
    ({"forward": 1}, (0, 50, 0)), ({"forward": 0.6}, (0, 30, 0)), ({"forward": 0.2, "left": 0}, (0, 10, 0)),
    ({"forward": -0.6}, (0, -30, 0)), ({"left": 0.6}, (-30, 0, 0)), ({"turn": 1}, (0, 0, 120)), ({"turn": -0.25}, (0, 0, -30)),
    ({"forward": 1, "left": -1}, (50 / math.sqrt(2), 50 / math.sqrt(2), 0)),  # not faster together
])
def test_the_speeds(data, speeds, rehearse):
    trace = rehearse(HALLWAY, *((i / 20, "drive", data) for i in range(41)), seconds=5.0)
    begin, end = ([row for row in path(trace) if row[0] >= t][0] for t in (0.2, 1.2))
    seconds = end[0] - begin[0]
    moved = [end[1] - begin[1], begin[2] - end[2], math.degrees(end[3] - begin[3])]
    assert [much / seconds for much in moved] == pytest.approx(speeds, abs=3)  # a count of the turn is 2.9 degrees


def test_the_speeds_that_the_page_names():
    keys = (REPO / "src" / "console" / "drive.js").read_text(encoding="utf-8")
    parts = re.search(r"^const FAST = ([\d.]+), RUNNING = ([\d.]+), SLOW = ([\d.]+)", keys, re.M).groups()
    fast, running, slow = (f"{float(part) * rehearsal.FULL_SPEED:.0f}" for part in parts)
    assert f"runs at {running} cm/s, with Shift at {fast} and with `C` at {slow}, if the display runs at 60 Hz" in PAGE
    assert (rehearsal.Walker.SPEED, math.degrees(rehearsal.FULL_TURN)) == (float(running), pytest.approx(120))


@pytest.mark.parametrize("looks", [[2.2], [0.3, 0.3, 1.7, 2.2], [-9.0, 2.2]])
def test_the_animal_looks_where_the_mouse_has_turned_to_and_goes_there(looks, rehearse):
    """All that the mouse has turned comes with the next sample, once, and not in whole counts."""
    trace = rehearse(HALLWAY, *((i / 100, "drive", {"look": look}) for i, look in enumerate(looks)),
                     *((1 + i / 20, "drive", {"forward": 1, "look": 2.2}) for i in range(5)), seconds=5.0)
    rows = path(trace)
    assert next(t for t, *_, heading in rows if heading == pytest.approx(2.2, abs=1e-5)) < 0.15
    assert all(heading == pytest.approx(2.2, abs=1e-5) for t, *_, heading in rows if t > 0.2)
    x, z = rows[-1][1:3]
    assert math.hypot(x, z) > 20 and (-x / math.hypot(x, z), -z / math.hypot(x, z)) == pytest.approx((math.sin(2.2), math.cos(2.2)), abs=1e-3)


def test_a_sample_of_a_rehearsal_says_what_of_the_mouse_is_in_it(rehearse, monkeypatch):
    """Or the window, which is ahead of it, could not know what is still to come. Nor could it know that the animal is held."""
    monkeypatch.setattr(rehearsal.Rehearsal, "frozen_by_operator", property(
        lambda self: 1.5 < now() - 2.5 < 2, lambda self, on: None), raising=False)
    trace = rehearse(HALLWAY, (1, "drive", {"look": 0.5}), (1.7, "drive", {"look": 0.8}), (2.2, "drive", {"look": 1}), seconds=6.0)
    said = [(sample["heading"], sample["look"], sample["held"]) for sample in replies(trace, "serial_data")]
    changes = [now for before, now in zip([None, *said], said) if now != before]
    assert changes == [(0, 0, False), (0.5, 0.5, False), (0.5, 0.5, True), (0.5, 0.8, True), (0.5, 0.8, False),
                       (pytest.approx(0.7), 1, False)]


def test_the_animal_stops_when_no_more_messages_come(rehearse):
    trace = rehearse(HALLWAY, (0, "drive", {"forward": 1}), seconds=5.0)  # and never again
    way = [-z for _, _, z, _ in path(trace)]
    assert way[-1] == pytest.approx(25, abs=0.5)  # half a second at 50 cm/s
    assert [z for t, _, z, _ in path(trace) if t > 0.65] == [-way[-1]] * sum(t > 0.65 for t, *_ in path(trace))


def test_the_animal_stands_until_somebody_moves_it_and_after_a_message_of_zeros(rehearse):
    trace = rehearse(HALLWAY, (1, "drive", {"forward": 1}), (1.2, "drive", {"forward": 0, "left": 0, "turn": 0}), seconds=5.0)
    assert {z for t, _, z, _ in path(trace) if t < 1} == {0.0}
    assert -path(trace)[-1][2] == pytest.approx(10, abs=0.5)


@pytest.mark.parametrize("kind, data", [
    ("drive", {"forward": 1.01}), ("drive", {"left": "1"}), ("drive", {"turn": True}), ("drive", {"forward": None}),
    ("drive", {"forward": float("nan")}), ("drive", {"look": "1"}), ("drive", {"look": float("inf")}), ("drive", {"look": True}), ("walker", {"on": 1}), ("walker", {"on": "yes"}), ("walker", {}),
])
def test_a_message_that_says_something_else_moves_nothing(kind, data, rehearse):
    trace = rehearse(HALLWAY, (0, kind, data), seconds=4.0)
    ((error,),) = [reply.values() for reply in replies(trace, f"{kind}_error")]
    assert re.match("forward, left and turn are numbers from -1 to 1, not|look is a number of rad, not|on is true or false, not", error)
    assert {z for _, _, z, _ in path(trace)} == {0.0}


@pytest.fixture
def ball(monkeypatch):
    """ball(steps): how a ball rolls while steps(ball, wait) runs in virtual time; wait(s) also reads the port."""
    monkeypatch.setattr(rehearsal, "time", types.SimpleNamespace(perf_counter=now))

    def run(steps):
        async def session():
            experiment = types.SimpleNamespace(PORT="COM3", ENCODER_TO_CM=0.0349, YAW_PER_COUNT=0.05, log=print)
            port = rehearsal.Ball(experiment)
            port.write(b"10000,50,10,1\n")

            async def wait(seconds):
                await asyncio.sleep(seconds)
                fields = []
                while port.in_waiting:
                    fields.append([float(field) if b"." in field else int(field) for field in port.readline().split(b",")])
                return [(left, forward, turn) for *_, left, forward, turn, _, _, _ in fields]
            return await steps(port, wait)

        with asyncio.Runner(loop_factory=VirtualTimeLoop) as runner:
            return runner.run(session())
    return run


def test_who_drives(ball):
    async def steps(port, wait):
        assert port.driver is None
        port.drive(0.6, 0, 0)
        assert port.driver == "keys"
        await wait(0.6)
        assert port.driver is None  # no message for half a second
        port.walk(True)
        port.drive(0, 0, 0)  # the release of a key that was down before
        assert port.driver == "walker" and (await wait(0.1))[-1][1] == 43
        port.drive(0, 0, 1)
        assert port.driver == "keys" and (await wait(0.1))[-1][1] == 0
        port.drive(0, 0, 0)
        assert port.driver is None and set(await wait(1)) == {(0, 0, 0)}
        port.walk(True)
        port.walk(False)
        assert port.driver is None
        port.walk(True)
        port.drive(0, 0, 0, look=0.2)  # whoever takes the mouse is at the ball
        assert port.driver == "keys"
        await wait(0.6)
        port.walk(True)
        port.drive(0, 0, 0, look=0.2)  # a key is let go again
        assert port.driver == "walker"
        port.close()
        assert port.driver is None and not port.is_open
    ball(steps)


def test_what_the_status_says(rehearse, monkeypatch):
    said = []
    answer = rehearsal.Rehearsal.process_position_update

    async def noting(experiment, data):
        said.append(rehearsal.status(experiment))
        return await answer(experiment, data)

    monkeypatch.setattr(rehearsal.Rehearsal, "process_position_update", noting)
    rehearse(HALLWAY, (0.1, "drive", {"turn": 1}), (1, *WALKER[1:]), seconds=4.0)
    changes = [now for before, now in zip([None, *said], said) if now != before]
    assert changes == [{"rehearsal": True, "driver": driver} for driver in (None, "keys", None, "walker", None)]
    assert rehearsal.status(None) == rehearsal.status(object()) == {}


def test_what_was_rolled_before_the_init_line_is_not_sent(monkeypatch):
    """A key in the control window can be pressed while the experiment is loading."""
    async def steps():
        port = rehearsal.Ball(types.SimpleNamespace(PORT="COM3", ENCODER_TO_CM=0.0349, YAW_PER_COUNT=0.05, log=print))
        port.walk(True)
        await asyncio.sleep(1)
        assert port.in_waiting == 0
        port.write(b"10000,50,10,1\n")
        await asyncio.sleep(0.1)
        return [port.readline().split(b",")[8] for _ in range(port.in_waiting and 2)]

    monkeypatch.setattr(rehearsal, "time", types.SimpleNamespace(perf_counter=now))
    with asyncio.Runner(loop_factory=VirtualTimeLoop) as runner:
        assert runner.run(steps()) == [b"43", b"43"]  # of 50 ms each at 30 cm/s


def test_no_count_is_lost_or_added_whenever_the_port_is_read(ball):
    """Also if the event loop was held up: each line then has its own share."""
    async def steps(port, wait):
        port.walk(True)
        read = [line for seconds in (0.013, 0.4, 0.001, 1.0, 0.586) for line in await wait(seconds)]
        assert len(read) == 40 and sum(forward for _, forward, _ in read) == pytest.approx(60 / 0.0349, abs=0.51)
        assert {forward for _, forward, _ in read} == {42, 43}
        port.drive(0, 0, 0.1)
        await asyncio.sleep(0.2)
        port.drive(0, 0, -0.1)
        assert sum(turn for *_, turn in await wait(0.5)) == pytest.approx((0.2 - 0.5) * math.radians(12) / 0.05, abs=0.51)
    ball(steps)


def test_the_init_line_of_another_device_is_refused(rehearse, touched):
    words = refusal(rehearse(ON_THE_BASE + "class Experiment(HallwayExperiment): INIT_LINE = 'START,50,0\\n'\n", seconds=3.0))
    assert words == "The stand-in for the ball does not know the init line 'START,50,0'"


def trial_times(trace):
    """The s that each trial took."""
    return [float(line.split("Trial time: ")[1].split(" ")[0]) for line in logged(trace) if "Trial time: " in line]


@pytest.mark.parametrize("filename, maze, longest", [
    ("hallway01_experiment.py", "Hallway01", 3), ("hallway02_experiment.py", "Hallway02", 3),
    ("hallway04_experiment.py", "Hallway04", 3), ("hallway02_experiment.py", "Hallway_fog", 3),
    ("hallway01_experiment.py", "HallwaySerialMigrated", 3), ("l_corridor_experiment.py", "LCorridor", 10),
])
def test_the_walker_reaches_the_end_of_every_maze(filename, maze, longest, rehearse):
    """In the time that the page on experiments promises. The corridor has a turn, which it finds by chance: in
    1,500 other trials it needed up to 8.6 s."""
    times = []
    for seed in range(4 if longest > 3 else 1):
        rehearsal.Walker.chance.seed(seed)
        times += trial_times(rehearse(filename, WALKER, maze=maze, seconds=40.0 if longest > 3 else 10.0))
    assert len(times) >= (16 if longest > 3 else 2) and max(times) <= longest
    if longest > 3:
        assert min(times) < 7 < max(times)  # to the right at first, and to the left
    assert f"within {longest} s in the {'L corridor' if maze == 'LCorridor' else 'straight hallways'}" in PAGE


def test_the_walker_runs_from_the_start_that_the_experiment_names(rehearse):
    """In the second arm of the corridor and along it. From the usual start, or looking elsewhere, it would take longer."""
    rehearse.write((REPO / "experiments" / "l_corridor_experiment.py").read_text(encoding="utf-8"), "l_corridor_experiment")
    trace = rehearse("from experiments.l_corridor_experiment import Experiment as Corridor\nclass Experiment(Corridor):\n"
                     "    START, START_HEADING = (20.0, -70.0), -1.5708\n", WALKER, maze="LCorridor", seconds=10.0)
    assert len(trial_times(trace)) >= 4 and max(trial_times(trace)) < 1.5  # 35 cm at 30 cm/s
    assert {round(float(row[1])) for row in rows(trace)} == {70}


def test_the_walker_finds_its_way_with_a_slow_picture_too(rehearse):
    """v0.3 moves the animal by frames, at 25 of them a second less than half as fast."""
    rehearsal.Walker.chance.seed(2)
    assert len(trial_times(rehearse("l_corridor_experiment.py", WALKER, maze="LCorridor", fps=25, seconds=40.0))) >= 2


def test_the_walker_leaves_the_chance_of_the_experiment_alone(rehearse):
    code = ON_THE_BASE + textwrap.dedent("""
        import random
        random.seed(7)
        class Experiment(HallwayExperiment):
            def trial_ended(self): return False
            async def terminate(self):
                self.log(f'next: {random.random()}')
                return await super().terminate()
        """)
    said = {[line for line in logged(rehearse(code, *says, maze="Hallway01", seconds=12.0)) if "next: " in line][0]
            for says in ([], [WALKER])}
    assert len(said) == 1


# --- Nothing of it in a session --------------------------------------------------------------------

def test_a_session_has_no_ball_that_a_message_could_roll(rehearse):
    """Neither a class of the rehearsal nor another movement, row or pulse: only the refusals."""
    alone = rehearse(HALLWAY, asks={}, seconds=8.0)
    messages = [(1, "drive", {"forward": 1, "look": 1}), (1.5, "walker", {"on": True}), (2, "drive", {})]
    disturbed = rehearse(HALLWAY, *messages, asks={}, seconds=8.0)

    refused = [line for line in disturbed if '_error"' in line]
    assert [json.loads(line.split(" ", 2)[2])["type"] for line in refused] == ["drive_error", "walker_error", "drive_error"]
    assert all("No rehearsal is running, and in a session only the animal rolls the ball" in line for line in refused)
    assert [line for line in disturbed if line not in refused] == alone and len(lines(alone, "daq")) > 6
    assert not any({"heading", "look", "held"} & sample.keys() for sample in replies(alone, "serial_data"))


def after_each_other(trace):
    """The part of each scene, from the time that its experiment has been loaded."""
    begins = [i for i, line in enumerate(trace) if line.endswith("INITIALIZE START ==========")]
    return [trace[begin:end] for begin, end in zip(begins, [*begins[1:], len(trace)])]


def comparable(lines):
    """Without the time of day, the window's own reports, and the walker that the window of a session asks for too."""
    texts = (re.sub(r'"timestamp": [\d.]+|-\d{8}-\d{6}', "", line.split(" ", 1)[1]) for line in lines)
    return [text for text in texts if not re.search("walker|renderer.jsonl|Frame clock|data close", text)]


ENDS_BADLY = {
    "it fails": """
        async def terminate(self):
            self.log(f"{self.num_rewards / self.no_such_count:.2f} rewards per trial")
        """,
    "it never comes": """
        async def terminate(self):
            while True:
                await asyncio.sleep(0.1)
        """,
    "it leaves the port open": """
        async def terminate(self):
            return {'trials': self.trial_number}
        """,
    "it fails, and so did the beginning": """
        async def initialize(self, config):
            await super().initialize(config)
            self.notes = open('no such file')

        async def terminate(self):
            self.notes.close()
        """,
}


@pytest.mark.parametrize("way", ["close", "crash"])
@pytest.mark.parametrize("bad_end", ENDS_BADLY)
def test_a_rehearsal_that_ends_badly_does_not_go_on_in_the_next_session(bad_end, way, rehearse, monkeypatch):
    """Its ball would move the animal of the session to one trial end after the other, each with water, or hold it
    where it is. After a session the next one is refused, because the port is still open; here nothing would refuse it."""
    balls, made = [], rehearsal.Ball.__init__
    monkeypatch.setattr(rehearsal.Ball, "__init__", lambda ball, experiment: balls.append(ball) or made(ball, experiment))
    rehearse.write(PLAIN, "sound")
    # At 7 cm/s no trial of the session ends. No sample comes at the time of a frame, where a rounding would decide
    options = dict(asks={}, seconds=9.0, end=way, motion=lambda k: (0, 10, 0, 0), period_ms=47, fps=59.9)
    (alone,) = after_each_other(rehearse(PLAIN, **options))
    rehearse.in_turn(True, False, files=["new_experiment.py", "sound.py"])
    first, session = after_each_other(rehearse(in_the_class(ENDS_BADLY[bad_end]), WALKER, scenes=2, **options))

    assert comparable(session) == [line.replace("new_experiment", "sound") for line in comparable(alone)]
    (ball,) = balls
    assert not ball.is_open  # else it would be read 1000 times a second beside every session
    assert lines(session, "serial")[-1] == "serial close" and lines(session, "daq")[-1] == "daq close"
    told = [line for line in lines(first, "log") if " ERROR " in line and "The end of this experiment" in line]
    assert len(told) == 1 and told[0].endswith("does not close the port and the valve. After a session the next one "
                                               "could not begin, and the valve would stay as it is")


def test_the_end_of_a_rehearsal_does_not_hold_up_that_of_the_next_session(rehearse, visits):
    """The backend ends one experiment after the other. As long as it waited for a rehearsal that never ends, a session
    would go on whose window has left, with the port and the valve."""
    rehearse.write(PLAIN, "sound")
    rehearse.in_turn(True, False, files=["new_experiment.py", "sound.py"])
    trace, _ = visits((0, 5, True), (5.1, 7.9, False), experiment=in_the_class(ENDS_BADLY["it never comes"]))
    (closed,) = [line for line in trace if line.endswith(" serial close")]
    assert float(closed.split(" ")[0]) == pytest.approx(7900, abs=1)


def test_a_session_that_ends_badly_does_not_go_on_in_the_next_rehearsal(rehearse):
    rehearse.write(PLAIN, "sound")
    rehearse.in_turn(False, True, files=["new_experiment.py", "sound.py"])
    first, rehearsed = after_each_other(rehearse(in_the_class(ENDS_BADLY["it fails"]), asks={}, seconds=9.0, scenes=2))
    assert any("Reward #2" in line for line in logged(first))
    assert len(path(rehearsed)) > 100 and {z for _, _, z, _ in path(rehearsed)} == {0.0}


def test_an_experiment_that_waits_for_an_answer_of_the_teensy(rehearse):
    """The stand-in gives none. The next session can begin all the same."""
    rehearse.write(PLAIN, "sound")
    rehearse.in_turn(True, False, files=["new_experiment.py", "sound.py"])
    first, session = after_each_other(rehearse(in_the_class("""
        async def _open_serial(self):
            await super()._open_serial()
            self.serial_port.write(b'ZERO\\n')
            while b'ZEROED' not in self.serial_port.readline():
                await asyncio.sleep(0.01)
        """), asks={}, seconds=29.0, scenes=2))
    assert replies(first, "experiment_error")[0]["error"] == (
        "initialize() of the experiment is still not over after 25 s. If it waits for the Teensy: the stand-in for it "
        "gives no answer")
    assert replies(session, "experiment_registered") and lines(session, "daq")


def test_a_session_after_a_rehearsal_is_a_session(rehearse):
    """In the same backend, with a list that the file keeps in its class."""
    code = ON_THE_BASE + textwrap.dedent("""
        class Experiment(HallwayExperiment):
            ends = []
            def trial_ended(self):
                if super().trial_ended():
                    self.ends.append(self.trial_number)
                return super().trial_ended()
            def reward_ms(self):
                self.log(f'{self.ends}')
                return 70
        """)
    first = rehearse(code, asks={}, seconds=9.0)
    rehearse.in_turn(True, False)
    trace = rehearse(code, WALKER, asks={}, seconds=9.0, scenes=2)

    before, after = after_each_other(trace)
    assert lines(before, "serial", "daq") == [] and any("[rehearsal_new_experiment] [0, 1" in line for line in before)
    assert comparable(after) == comparable(after_each_other(first)[0]) and any(line.endswith("] [0]") for line in after)


@pytest.mark.parametrize("flag", [None, 0, 1, "true", "false", [], {}])
def test_what_is_neither_a_session_nor_a_rehearsal_is_refused(flag, rehearse, touched):
    trace = rehearse(HALLWAY, asks={"rehearsal": flag}, seconds=1.0)
    assert refusal(trace) == f"rehearsal must be true or false, not {flag!r}"
    assert touched == [] and lines(trace, "serial", "daq", "log") == []


@pytest.mark.parametrize("asked, error", [
    ([True, False], "A rehearsal is still running: close its window first"),
    ([False, True], "Another experiment is already active"),
])
def test_neither_takes_the_place_of_the_other(asked, error, rehearse):
    """Two windows ask one after the other: the first goes on."""
    rehearse.in_turn(*asked)
    trace = rehearse(HALLWAY, asks={}, windows=2, seconds=5.0)
    assert replies(trace, "experiment_error")[0]["error"] == error
    assert bool(lines(trace, "serial")) != asked[0] and len(rows(trace)) > 40
    assert rehearsal.running is asked[0]


@pytest.mark.parametrize("leaves", [1.0, 2.2, 6.0])
@pytest.mark.parametrize("first, next_one", [(False, True), (True, False), (False, False)])
def test_an_experiment_ends_with_the_window_that_asked_for_it(first, next_one, leaves, visits):
    """At once, also while it is loading, which takes 2.5 s, and whoever else is there: a Serial Monitor, and a window
    that asked too early and was refused. The next one can begin in the same second. A window that connects again is
    such a next one: it asks anew, and gets a session of its own with files of its own."""
    trace, (_, _, early, late) = visits(
        (0, 20, None), (0.1, leaves, first), (leaves - 0.5, 20, next_one), (leaves + 0.01, 12, next_one))

    def answers(got):
        return [kind for _, kind, _ in got if kind.startswith("experiment_")]
    assert answers(early) == ["experiment_error"] and answers(late) == ["experiment_registered"]

    def times(words):
        return [float(line.split(" ")[0]) for line in trace if words in line]
    has_run, ends = leaves > 2.6, [1000 * leaves, 12_000]
    assert times("] Data file closed: ") == pytest.approx(ends[not has_run:], abs=2)
    assert times(" serial close") == pytest.approx([end for end, dry in zip(ends, (first, next_one)) if not dry], abs=2)
    assert len(times(" daq create")) == (has_run and not first) + (not next_one)
    assert rehearsal.running is next_one


def test_nothing_rolls_without_a_rehearsal(new_server, run):
    server = new_server()
    assert run(server._handle_drive({"forward": 1}))["type"] == "drive_error"
    assert run(server._handle_walker({"on": True}))["type"] == "walker_error"


def test_the_backend_starts_without_the_module_of_the_experiments():
    """hallway_base.py is loaded with the first experiment, so that an edit before it counts; the loader warns of a
    later one. numpy, which takes a while, comes with it."""
    code = ("import sys, backend.src.main\n"
            "sys.exit(bool({'backend.src.hallway_base', 'numpy', 'nidaqmx'} & set(sys.modules)))")
    assert subprocess.run([sys.executable, "-c", code], cwd=REPO).returncode == 0
