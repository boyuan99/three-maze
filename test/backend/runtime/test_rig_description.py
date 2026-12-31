"""What the control window is told of a rig file (threemaze/config/describe.py): which rig it is, its
devices, and in words what is wrong and where. The checks themselves are in test_rig_file.py."""
import contextlib
import json
import subprocess
import sys
from types import SimpleNamespace

import pytest

from conftest import REPO, SIM_RIG
from threemaze.config.describe import describe_file, problems_of
from threemaze.config.rig import RigFileError, load_rig
from threemaze.record import recorder
from threemaze.record.recorder import PreflightError, disk_preflight, estimate_bytes_per_hour


def test_a_simulated_rig_says_so(sim_rig_path):
    assert describe_file(sim_rig_path) == {
        "name": "sim",
        "isSimulated": True,
        "devices": [{"name": "ball", "role": "motion", "what": "simulated"},
                    {"name": "valve", "role": "reward", "what": "simulated"}],
        "dataRoot": str(REPO / "data"),
        "picture": {"eyeHeight": 3.7, "displayMode": "smooth", "displayDelayUs": None},
        "water": {"limits": {"maxPulseMs": 300, "minIntervalMs": 250, "maxTotalMsPerSession": 60000},
                  "flushMs": None, "points": None, "date": None},
        "roomNeeded": estimate_bytes_per_hour(period_us=50000, n_axes=3),
        "canChoose": {"dataFolder": True, "ballPort": False, "waterOutput": False},
        "inFile": {},
        "problems": [],
    }


def test_a_rig_with_hardware_says_where_its_devices_are():
    said = describe_file(REPO / "rigs" / "example-ball.json")
    assert (said["name"], said["isSimulated"]) == ("example-ball", False)
    assert said["devices"] == [{"name": "ball", "role": "motion", "what": "port COM5, profile v1"},
                               {"name": "valve", "role": "reward", "what": "port COM6, profile v1"}]


def test_one_real_device_makes_a_rig_real(sim_rig_data, write_rig):
    """Whoever takes it for simulated would not expect that it opens a port."""
    sim_rig_data["devices"]["valve"] = {"driver": "serial_lines", "port": "COM9", "profile": "v1",
                                        "outputs": 1}
    assert describe_file(write_rig(sim_rig_data))["isSimulated"] is False
    # One that no role uses is not opened
    del sim_rig_data["bindings"]["reward"]
    assert describe_file(write_rig(sim_rig_data))["isSimulated"] is True


def test_the_settings_of_the_picture_are_those_of_the_file(sim_rig_data, write_rig):
    sim_rig_data["motion"] = {"eyeHeight": 2.1, "displayMode": "latest", "displayDelayUs": 7000}
    assert describe_file(write_rig(sim_rig_data))["picture"] == {
        "eyeHeight": 2.1, "displayMode": "latest", "displayDelayUs": 7000}


def test_what_the_valve_may_give_and_has_given_is_that_of_the_file(sim_rig_data, write_rig):
    sim_rig_data["safety"] = {"reward": {"maxPulseMs": 80.5, "minIntervalMs": 0,
                                         "maxTotalMsPerSession": 9000}, "prime": {"maxPulseMs": 2000}}
    sim_rig_data["calibration"]["valve"] = {"points": [[20, 1.5], [40, 3.1]], "date": "2026-12-20"}
    assert describe_file(write_rig(sim_rig_data))["water"] == {
        "limits": {"maxPulseMs": 80.5, "minIntervalMs": 0, "maxTotalMsPerSession": 9000},
        "flushMs": 2000, "points": [[20, 1.5], [40, 3.1]], "date": "2026-12-20"}
    # Without a valve there is nothing to say, whatever limits the file has
    del sim_rig_data["bindings"]["reward"]
    assert describe_file(write_rig(sim_rig_data))["water"] is None


def test_the_room_that_a_session_needs_is_what_the_runtime_asks_for(sim_rig_data, write_rig,
                                                                   monkeypatch, tmp_path):
    needed = describe_file(write_rig(sim_rig_data))["roomNeeded"]
    for free, is_refused in ((needed - 1, True), (needed, False)):
        monkeypatch.setattr(recorder.shutil, "disk_usage",
                            lambda path, free=free: SimpleNamespace(free=free))
        with pytest.raises(PreflightError) if is_refused else contextlib.nullcontext():
            disk_preflight(tmp_path, period_us=50000, n_axes=3)


def test_nothing_chooses_the_display_mode_in_the_place_of_the_file(sim_rig_data, write_rig):
    """The runtime takes the file, but the picture of a session needs a mode, and which one a paper
    needs is open (D17)."""
    del sim_rig_data["motion"]["displayMode"]
    [problem] = describe_file(write_rig(sim_rig_data))["problems"]
    assert problem.startswith("/motion/displayMode: missing") and '"latest"' in problem


@pytest.mark.parametrize("backend, problems", [({"mode": "spawn"}, 0), ({}, 0),
                                               ({"mode": "external"}, 1),
                                               ({"command": ["python"]}, 1)])
def test_a_file_that_wants_the_runtime_started_otherwise_is_told_of(sim_rig_data, write_rig, backend,
                                                                   problems):
    sim_rig_data["backend"] = backend
    said = describe_file(write_rig(sim_rig_data))["problems"]
    assert len(said) == problems and all(problem.startswith("/backend: ") for problem in said)


def test_a_file_that_cannot_be_used_says_each_problem_with_its_place(sim_rig_data, write_rig,
                                                                    tmp_path):
    del sim_rig_data["name"]
    sim_rig_data["devices"]["ball"]["periodUs"] = 0
    path = write_rig(sim_rig_data)
    with pytest.raises(RigFileError) as excinfo:
        load_rig(path)
    said = describe_file(path)
    assert said == {"problems": ["/devices/ball/periodUs: 0 is less than the minimum of 1",
                                 "/name: missing (required)"]}
    assert said["problems"] == [str(issue) for issue in excinfo.value.issues]


@pytest.mark.parametrize("text, words", [("{", "Not valid JSON: "), ("[]", "[] is not of type")])
def test_a_file_that_is_no_rig_file_at_all(tmp_path, text, words):
    path = tmp_path / "rig.json"
    path.write_text(text, encoding="utf-8")
    [problem] = describe_file(path)["problems"]
    assert problem.startswith(words)


def test_a_file_that_cannot_be_read(tmp_path):
    assert describe_file(tmp_path / "gone.json") == {"problems": ["The file is not there"]}
    assert problems_of(PermissionError(13, "Zugriff verweigert")) == [
        "The file cannot be read: access was denied"]
    assert problems_of(OSError(5, "Input/output error")) == [
        "The file cannot be read: Input/output error"]


def test_as_a_program_it_prints_one_line_of_json(tmp_path):
    """As the main process of Electron reads it, also for a path that is not in ASCII."""
    copy = tmp_path / "实验 rig ±.json"
    copy.write_bytes(SIM_RIG.read_bytes())
    for path in (SIM_RIG, copy, tmp_path / "gone.json"):
        done = subprocess.run([sys.executable, "-m", "threemaze.config.describe", str(path)], cwd=REPO,
                              capture_output=True, timeout=60)
        assert (done.returncode, done.stderr) == (0, b"")
        [line] = done.stdout.splitlines()
        assert json.loads(line.decode("ascii")) == describe_file(path)
