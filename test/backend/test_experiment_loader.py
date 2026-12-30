"""How the backend finds and loads an experiment file (backend/src/experiment_loader.py): which files
count, which class of a file is its experiment, what the scene window is told if there is none, and
that the file runs as it is when the scene opens."""
import hashlib
import os
import sys
import textwrap

import pytest

import backend.src
from backend.src import hallway_base
from backend.src.experiment_loader import ExperimentLoader
from hallway_sessions import trace_session
from test_hallway_base import errors_told

INTERFACE = """
    async def initialize(self, config): return {}
    def get_state(self): return {}
    async def terminate(self): return {}
"""


@pytest.fixture
def folder(tmp_path):
    """folder(**files): a loader of a folder with these files, named without .py."""
    def write(**files):
        for name, code in files.items():
            (tmp_path / f"{name}.py").write_text(textwrap.dedent(code), encoding="utf-8")
        return ExperimentLoader(str(tmp_path))
    return write


def test_files_that_start_with_an_underscore_are_not_offered(folder):
    loader = folder(a_experiment="", _helper="", b_experiment="")
    assert sorted(loader.get_available_experiments()) == ["a_experiment.py", "b_experiment.py"]


@pytest.mark.parametrize("filename", ["missing.py", "_helper.py", "../outside.py", "a_experiment"])
def test_unknown_file(folder, tmp_path, filename):
    (tmp_path.parent / "outside.py").write_text("raise SystemExit", encoding="utf-8")
    loader = folder(a_experiment="", _helper="")
    with pytest.raises(FileNotFoundError, match="^Experiment file not found: "):
        loader.load_experiment(filename)


@pytest.mark.parametrize("classes, expected", [
    # A class named Experiment, then one whose name ends in Experiment, then any other
    (["AExperiment", "Experiment", "A"], "Experiment"),
    (["A", "ZExperiment", "BExperiment"], "BExperiment"),
    (["Task", "Session"], "Session"),
])
def test_the_class_of_a_file(folder, classes, expected):
    code = "\n".join(f"class {name}:\n{INTERFACE}" for name in classes)
    assert folder(task=code).load_experiment("task.py").__name__ == expected


def test_the_name_in_the_file_counts(folder):
    code = f"class Task:\n{INTERFACE}\nclass AExperiment:\n{INTERFACE}\nExperiment = Task\n"
    assert folder(task=code).load_experiment("task.py").__name__ == "Task"


@pytest.mark.parametrize("code", [
    "",
    "from backend.src.hallway_base import HallwayExperiment as Experiment",      # not its own class
    f"class Experiment:\n{INTERFACE}".replace("def get_state", "def state"),     # a method is missing
    f"class Experiment:\n{INTERFACE}\n    get_state = 1",
], ids=["empty", "imported", "incomplete", "not-callable"])
def test_a_file_without_an_experiment(folder, code):
    with pytest.raises(ValueError) as error:
        folder(task=code).load_experiment("task.py")
    assert str(error.value) == (
        "No experiment found in task.py: it needs a class of its own with the methods initialize, "
        "get_state and terminate, for example one built on HallwayExperiment of backend/src/hallway_base.py")


@pytest.mark.parametrize("code, error", [("def (", SyntaxError), ("import no_such_module", ImportError),
                                         ("PORT = COM3", NameError)])
def test_a_mistake_in_the_file_is_reported_as_it_is(folder, code, error, caplog):
    with pytest.raises(error):
        folder(task=code).load_experiment("task.py")
    assert "Error loading experiment task.py" in caplog.text and "Traceback" in caplog.text


TASK = f"class Experiment:\n{INTERFACE}\n    REWARD_MS = 70\n"


def test_an_edited_file_counts_at_the_next_load(folder, tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "dont_write_bytecode", False)  # whatever the test run was started with
    loader = folder(task=TASK)
    path = tmp_path / "task.py"
    before = path.stat()
    assert loader.load_experiment("task.py").REWARD_MS == 70

    # The size stays the same and, as after an edit within the same second, so does the time. The
    # import system would then run the old bytecode of __pycache__
    path.write_text(TASK.replace("70", "40"), encoding="utf-8")
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert (path.stat().st_size, path.stat().st_mtime_ns) == (before.st_size, before.st_mtime_ns)
    assert loader.load_experiment("task.py").REWARD_MS == 40
    assert ExperimentLoader(str(tmp_path)).load_experiment("task.py").REWARD_MS == 40  # after a restart


def test_a_file_runs_anew_at_every_load(folder):
    """So a list in a class goes from no session into the next."""
    loader = folder(task=TASK + "    seen = []\n")
    loader.load_experiment("task.py").seen.append(1)
    assert loader.load_experiment("task.py").seen == []


@pytest.fixture
def package(tmp_path, monkeypatch):
    """package(**files): a loader of the folder experiments/ with these files, which can import each other."""
    def write(**files):
        (tmp_path / "experiments").mkdir(exist_ok=True)
        for name, code in files.items():
            (tmp_path / "experiments" / f"{name}.py").write_text(textwrap.dedent(code), encoding="utf-8")
        return ExperimentLoader(tmp_path / "experiments")
    monkeypatch.syspath_prepend(tmp_path)
    monkeypatch.setattr(sys, "dont_write_bytecode", False)  # whatever the test run was started with
    return write


# Each brings the name helper
IMPORTS = ["from experiments import helper", "from . import helper", "import experiments.helper as helper",
           "import experiments.helper\nhelper = experiments.helper", "from experiments.between import helper",
           "import os, sys\nsys.path.append(os.path.dirname(__file__))\nimport helper"]


@pytest.mark.parametrize("imports", IMPORTS)
def test_an_edit_of_a_file_that_the_experiment_imports_counts_too(imports, package, tmp_path):
    """Its size and its time stay the same, as when the file of one mouse is copied over that of another."""
    loader = package(helper="MS = 70\n", between="from experiments import helper\n",
                     task=f"{imports}\nclass Experiment:\n{INTERFACE}\n    REWARD_MS = helper.MS\n")
    assert loader.load_experiment("task.py").REWARD_MS == 70
    path = tmp_path / "experiments" / "helper.py"
    before = path.stat()
    path.write_text("MS = 40\n", encoding="utf-8")
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert loader.load_experiment("task.py").REWARD_MS == 40
    path.write_text("MS = 55\n", encoding="utf-8")
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert package().load_experiment("task.py").REWARD_MS == 55  # after a restart


def test_files_added_and_deleted_after_the_start(folder, tmp_path):
    loader = folder()
    (tmp_path / "task.py").write_text(TASK, encoding="utf-8")
    assert loader.load_experiment("task.py").REWARD_MS == 70
    assert loader.get_available_experiments() == ["task.py"]

    (tmp_path / "task.py").unlink()
    with pytest.raises(FileNotFoundError):
        loader.load_experiment("task.py")


def test_a_mistake_in_an_edit_does_not_run_the_old_version(folder, tmp_path):
    loader = folder(task=TASK)
    loader.load_experiment("task.py")
    (tmp_path / "task.py").write_text(TASK.replace("70", "forty"), encoding="utf-8")
    for _ in range(2):  # also when the scene is opened once more
        with pytest.raises(NameError):
            loader.load_experiment("task.py")
    (tmp_path / "task.py").write_text(TASK.replace("70", "40"), encoding="utf-8")
    assert loader.load_experiment("task.py").REWARD_MS == 40


def test_a_mistake_in_a_file_reaches_an_experiment_that_extends_it(package):
    """It would otherwise run with what the file was at some time before."""
    loader = package(task=TASK, more="from experiments.task import Experiment as Task\n"
                                     "class Experiment(Task): REWARD_MS = 80")
    assert loader.load_experiment("more.py").REWARD_MS == 80
    package(task="PORT = COM3")
    for filename in ("task.py", "more.py"):  # which must not find half of the first
        with pytest.raises(NameError):
            loader.load_experiment(filename)


def test_the_log_names_the_version_that_runs(folder, tmp_path, caplog):
    caplog.set_level("INFO", logger="backend.src.experiment_loader")
    loader = folder(task=TASK)
    for code in (TASK, TASK, TASK.replace("70", "40")):
        caplog.clear()
        (tmp_path / "task.py").write_text(code, encoding="utf-8", newline="\n")
        loader.load_experiment("task.py")
        assert hashlib.sha256(code.encode()).hexdigest() in caplog.text and "task.py" in caplog.text


def test_the_log_says_which_hallway_base_runs(folder, tmp_path_factory, monkeypatch, caplog):
    """It holds most settings of a hallway experiment and is loaded once per start of three-maze."""
    caplog.set_level("INFO", logger="backend.src.experiment_loader")
    source = tmp_path_factory.mktemp("src") / "hallway_base.py"  # stands for the file that was loaded
    source.write_text("70 ms", encoding="utf-8")
    monkeypatch.setattr(hallway_base, "__file__", str(source))
    loader = folder(task="from backend.src.hallway_base import HallwayExperiment\n"
                         "class Experiment(HallwayExperiment): pass",
                    too_new="from backend.src.hallway_base import AddedSince")

    def warnings(filename):
        caplog.clear()
        try:
            loader.load_experiment(filename)
            assert f"hallway_base.py (sha256 {hashlib.sha256(b'70 ms').hexdigest()})" in caplog.text
        except ImportError:
            pass
        return [r.getMessage() for r in caplog.records if r.levelname == "WARNING"]

    assert warnings("too_new.py") == []  # a file that fails has loaded hallway_base.py as well
    source.write_text("40 ms", encoding="utf-8")
    for filename in ("task.py", "task.py", "too_new.py"):
        (warning,) = warnings(filename)  # 70 ms still runs
        assert "hallway_base.py has been edited" in warning and "restart" in warning
    source.unlink()
    assert len(warnings("task.py")) == 1
    source.write_text("70 ms", encoding="utf-8")
    assert warnings("task.py") == []


# --- What all experiments share --------------------------------------------------------------------

ON_THE_BASE = "from backend.src.hallway_base import HallwayExperiment\n"
SOUND = ON_THE_BASE + "class Experiment(HallwayExperiment): pass\n"


@pytest.mark.parametrize("code, change", [
    (ON_THE_BASE + "HallwayExperiment.WATER_DURATION_MS = 700\nclass Experiment(HallwayExperiment): pass\n",
     "HallwayExperiment.WATER_DURATION_MS"),
    (ON_THE_BASE + "for name in ('WATER_DURATION_MS', 'BONUS_MS'): setattr(HallwayExperiment, name, 700)\n"
     "class Experiment(HallwayExperiment): pass\n", "HallwayExperiment.WATER_DURATION_MS, HallwayExperiment.BONUS_MS"),
    (ON_THE_BASE + "HallwayExperiment.CONFIG_KEYS['tone'] = 'TONE'\nclass Experiment(HallwayExperiment): pass\n",
     "HallwayExperiment.CONFIG_KEYS"),
    # Things that cannot be compared: an array, and one that cannot even say what it is
    ("import numpy\n" + ON_THE_BASE + "HallwayExperiment.table = numpy.zeros(2)\n"
     "class Experiment(HallwayExperiment): pass\n", "HallwayExperiment.table"),
    (ON_THE_BASE + "class Camera: __repr__ = lambda self: self.name\nHallwayExperiment.camera = Camera()\n"
     "class Experiment(HallwayExperiment): pass\n", "HallwayExperiment.camera"),
    (ON_THE_BASE + "HallwayExperiment.reward_ms = lambda self: 700\nclass Experiment(HallwayExperiment): pass\n",
     "HallwayExperiment.reward_ms"),
    ("from backend.src.hallway_base import FallingHallwayExperiment as Base\ndel Base.FALL_RESET_TIME\n"
     "class Experiment(Base): pass\n", "FallingHallwayExperiment.FALL_RESET_TIME"),
    ("from backend.src import hallway_base\nhallway_base.SKIP_PATTERNS = ()\n" + SOUND, "hallway_base.SKIP_PATTERNS"),
])
def test_what_a_file_changes_for_all_experiments_is_told_once_and_put_back(code, change, folder, shared_class):
    """The next experiment would give ten times the water."""
    def held():
        base, falling = hallway_base.HallwayExperiment, hallway_base.FallingHallwayExperiment
        return (base.WATER_DURATION_MS, dict(base.CONFIG_KEYS), base.reward_ms, hasattr(base, "BONUS_MS"),
                falling.FALL_RESET_TIME, hallway_base.SKIP_PATTERNS)

    before, loader = held(), folder(changing=code, sound=SOUND, broken=code + "undefined\n")
    for filename in ("changing.py", "broken.py"):
        try:
            loader.load_experiment(filename)
        except NameError:
            pass  # a file that has changed something and then fails
        assert loader.changes() == (
            f"{filename} changes {change}, which all experiments share. It counts now, and is put back before the next "
            "experiment. Set it in the class of the experiment instead")
        assert loader.changes() is None
        loader.load_experiment("sound.py")
        assert held() == before and loader.changes() is None


def test_what_python_writes_into_the_module_is_no_change(folder, monkeypatch):
    """A warning of numpy leaves its mark there, for example after a line of the treadmill that turns by infinity."""
    monkeypatch.delitem(vars(hallway_base), "__warningregistry__", raising=False)
    loader = folder(sound=SOUND)
    experiment = loader.load_experiment("sound.py")("test", {})
    experiment.realtime_theta = float("inf")
    with pytest.warns(RuntimeWarning):
        experiment._motion({"x": 0, "y": 0, "theta": 0})
    assert "__warningregistry__" in vars(hallway_base) and loader.changes() is None


def test_the_first_experiment_after_a_start_can_change_something(folder, monkeypatch):
    """hallway_base.py is loaded for it."""
    monkeypatch.delitem(sys.modules, "backend.src.hallway_base")
    monkeypatch.delattr(backend.src, "hallway_base")
    loader = folder(changing=ON_THE_BASE + "HallwayExperiment.WATER_DURATION_MS = 700\n" + SOUND, sound=SOUND)
    assert loader.load_experiment("changing.py").WATER_DURATION_MS == 700
    assert loader.load_experiment("sound.py").WATER_DURATION_MS == 70


# An experiment that brings everything itself, without hallway_base.py. Nothing needs its HARDWARE_MODE
# and process_serial_data() any more, but older files have them
SELF_CONTAINED = """
class Experiment:
    HARDWARE_MODE = 'standalone'

    def __init__(self, experiment_id, config, hardware_manager=None, event_callback=None):
        self.experiment_id = experiment_id

    async def initialize(self, config):
        return {'state': 'running'}

    async def process_serial_data(self, data):
        return None

    async def process_position_update(self, data):
        return {'action': 'update', 'x': data['x'] + 1}

    def get_state(self):
        return {}

    async def terminate(self):
        return {'trialNumber': 3}
"""


def test_a_self_contained_file_runs_also_if_hallway_base_has_a_mistake(folder, monkeypatch):
    monkeypatch.setitem(sys.modules, "backend.src.hallway_base", None)  # importing it fails
    loader = folder(old_experiment=SELF_CONTAINED, sound=SOUND)
    assert loader.load_experiment("old_experiment.py").HARDWARE_MODE == "standalone"
    with pytest.raises(ImportError):
        loader.load_experiment("sound.py")


@pytest.mark.parametrize("code", [SELF_CONTAINED, SELF_CONTAINED.replace("HARDWARE_MODE", "OTHER")])
def test_a_self_contained_file_runs(folder, new_server, run, code):
    server = new_server()
    server.experiment_loader = folder(old_experiment=code)

    async def session():
        return [await server._handle_experiment_register({"filename": "old_experiment.py", "config": {}}),
                await server._handle_position_update({"x": 1}),
                await server._handle_experiment_unregister({})]

    registered, confirmed, unregistered = run(session())
    assert registered["type"] == "experiment_registered"
    assert registered["data"]["experimentId"] == "old_experiment"
    assert registered["data"]["state"] == {"state": "running"}
    assert confirmed["data"] == {"action": "update", "x": 2}
    assert unregistered["data"] == {"experimentId": "old_experiment", "summary": {"trialNumber": 3}}


@pytest.mark.parametrize("filename, error", [
    ("missing.py", "Experiment file not found: missing.py"),
    ("empty.py", "No experiment found in empty.py: it needs a class"),
    ("broken.py", "NameError in broken.py, line 1: name 'COM3' is not defined"),
    ("reads.py", "FileNotFoundError in reads.py, line 1: [Errno 2] No such file or directory: 'mouse7.json'"),
    ("ends.py", "SystemExit in ends.py, line 2"),  # which would end the backend
])
def test_what_the_window_is_told(folder, new_server, run, filename, error):
    """It shows this after its own words 'Failed to load experiment: ' (PythonCustomScene.vue)."""
    server = new_server()
    server.experiment_loader = folder(empty="", broken="PORT = COM3", reads="open('mouse7.json')",
                                      ends="import sys\nsys.exit()")

    reply = run(server._handle_experiment_register({"filename": filename, "config": {}}))
    assert reply["type"] == "experiment_error"
    assert reply["data"]["error"].startswith(error)
    assert server.active_experiment is None
    if filename == "missing.py":
        assert sorted(reply["data"]["available"]) == ["broken.py", "empty.py", "ends.py", "reads.py"]


# --- Where a mistake is ----------------------------------------------------------------------------

def in_the_class(method):
    """An experiment file with this method in its class, from line 3 on."""
    return ON_THE_BASE + "class Experiment(HallwayExperiment):\n" + textwrap.indent(method, "    ") + "\n"


@pytest.fixture
def words_of_a_start(package, tmp_path):
    """words_of_a_start(code of task.py, **options of a session): with which it fails."""
    def start(code, **options):
        package(task=code, helper="\nMS = 1 / 0\n", typo="\n\n1 +\n")
        return errors_told(trace_session("task.py", tmp_path, seconds=3.0, **options))[0]
    return start


@pytest.mark.parametrize("code, words", [
    ("\nPORT = COM3", "NameError in task.py, line 2: name 'COM3' is not defined"),
    ("def (", "SyntaxError in task.py, line 1: invalid syntax"),
    ("import json\njson.loads('{')", "JSONDecodeError in task.py, line 2: Expecting property name enclosed in double "
     "quotes: line 1 column 2 (char 1)"),
    # In what the file imports from the folder
    ("from experiments import helper\n", "ZeroDivisionError in helper.py, line 2: division by zero"),
    ("from experiments import typo\n", "SyntaxError in typo.py, line 3: invalid syntax"),
    # As the experiment begins, also in what the backend calls of it, and where the backend fails with what it is given
    (in_the_class("def __init__(self, **more):\n    self.side = [][0]"), "IndexError in task.py, line 4: list index out of range"),
    (in_the_class("async def initialize(self, config):\n    assert config"), "AssertionError in task.py, line 4"),
    (in_the_class("def setup_notes(self): return 1 + 'a'"), "TypeError in task.py, line 3: unsupported operand type(s) for "
     "+: 'int' and 'str'"),
    (in_the_class("async def initialize(self, config): self._motion(None)"), "TypeError in task.py, line 3: 'NoneType' object "
     "is not subscriptable"),
    # Here none of its lines runs when it shows
    (in_the_class("TRIAL_END_Y = None"), "TypeError: '>=' not supported between instances of 'float' and 'NoneType'"),
])
def test_a_mistake_in_a_file_says_where_to_look(code, words, words_of_a_start):
    """Whoever wrote the file reads it in the window, and may not have the log at hand."""
    assert words_of_a_start(code) == words


BEGINS = "async def initialize(self, config):\n    await super().initialize(config)"


@pytest.mark.parametrize("code, options, words", [
    (BEGINS, dict(port="missing"), "could not open port 'COM3': not found"),
    (BEGINS, dict(folder="missing"), "[Errno 3] The system cannot find the path specified: 'D:\\\\'"),
    ("START = (0, 90)\n" + BEGINS, {}, "Every trial would end where it begins, with water each time: START is at z = 90, and "
     "a trial ends beyond -70 and 70 (TRIAL_END_Y)"),
])
def test_what_is_no_mistake_of_a_line_is_told_as_it_is(code, options, words, words_of_a_start):
    """Though one of the file has led there. The cable is out, or the disk; and what the backend refuses says why."""
    assert words_of_a_start(in_the_class(code), **options) == words


def test_an_error_without_words_says_at_least_what_it_is(folder):
    assert folder().words_of(TimeoutError()) == "TimeoutError"


# The start of a file for a mode in which the backend had the hardware. Such an experiment could not
# move the player, but an old description of three-maze still teaches it
MANAGED = """
from backend.src.experiment_base import ExperimentBase

class LinearTrackExperiment(ExperimentBase):
    HARDWARE_MODE = 'managed'

    def __init__(self, experiment_id, config, hardware_manager):
        super().__init__(experiment_id, config, hardware_manager)
"""


@pytest.mark.parametrize("code", [
    MANAGED,
    MANAGED.replace("from backend.src.experiment_base import ExperimentBase",
                    "from backend.src import experiment_base"),
    SELF_CONTAINED.replace("standalone", "managed"),
    SELF_CONTAINED.replace("standalone", "autonomous"),
], ids=["ExperimentBase", "experiment_base", "managed", "autonomous"])
def test_a_file_for_a_mode_that_is_gone(folder, new_server, run, code):
    server = new_server()
    server.experiment_loader = folder(linear_track=code)

    reply = run(server._handle_experiment_register({"filename": "linear_track.py", "config": {}}))
    assert reply["type"] == "experiment_error" and server.active_experiment is None
    assert reply["data"]["error"] == (
        "linear_track.py builds on ExperimentBase or sets HARDWARE_MODE to 'managed' or 'autonomous', which "
        "three-maze can no longer run. Build its class on HallwayExperiment of backend/src/hallway_base.py "
        "instead; docs/adding-scenes-and-experiments.md shows how")
