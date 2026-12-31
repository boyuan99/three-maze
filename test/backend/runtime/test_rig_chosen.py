"""What a person has chosen for this computer in the place of what the rig file says (Chosen in
threemaze/config/rig.py): it holds in whatever opens, tells or records something of the rig, and the
record says what the file has. The control window keeps the choice (electron/rigChoice.cjs)."""
import json
import os
import subprocess
import sys

import jsonschema
import pytest

from conftest import REPO, SIM_RIG
from test_v03_rig import CHILD, EXAMPLE, bench, events
from threemaze.config import Chosen, RigFileError, load_rig
from threemaze.config.describe import describe_file

SCHEMA = json.loads((REPO / "schema" / "session-v1.schema.json").read_text(encoding="utf-8"))
SERIAL = {"driver": "serial_lines", "profile": "v1", "outputs": 1}


@pytest.fixture
def example():
    """A rig as v0.3 has it: a ball on COM3, a valve on Dev1/ao0, its data on D:."""
    data = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    data["safety"] = {"reward": {"maxPulseMs": 100, "minIntervalMs": 0, "maxTotalMsPerSession": 10_000},
                      "prime": {"maxPulseMs": 1000}}
    return data


def test_all_of_the_rig_is_as_it_was_chosen_and_the_file_as_it_was(example, write_rig, tmp_path):
    path = write_rig(example)
    rig = load_rig(path, Chosen(str(tmp_path / "data"), "COM12", "Dev2/ao1"))
    assert rig.data_root == tmp_path / "data"
    assert rig.devices["ball"].config["port"] == rig.to_dict()["devices"]["ball"]["port"] == "COM12"
    assert (rig.devices["valve"].config["device"], rig.devices["valve"].config["channel"]) == ("Dev2", "ao1")
    assert rig.raw == path.read_bytes() and rig.sha256 == load_rig(path).sha256
    assert [dict(one) for one in rig.replaced] == [
        {"pointer": "/dataRoot", "file": "D:/three-maze-data", "value": str(tmp_path / "data")},
        {"pointer": "/devices/ball/port", "file": "COM3", "value": "COM12"},
        {"pointer": "/devices/valve/device", "file": "Dev1", "value": "Dev2"},
        {"pointer": "/devices/valve/channel", "file": "ao0", "value": "ao1"}]


def test_the_same_as_in_the_file_replaces_nothing(example, write_rig):
    path = write_rig(example)
    assert load_rig(path).replaced == ()
    rig = load_rig(path, Chosen("d:\\three-maze-data\\", "com3", "dev1/ao0"))
    assert rig.replaced == () and rig.devices["ball"].config["port"] == "COM3"


def test_what_a_rig_does_not_have_counts_for_nothing(sim_rig_data, write_rig, tmp_path):
    """The simulated rig has neither a port nor a card, and other rigs have no valve."""
    chosen = Chosen(str(tmp_path), "COM12", "Dev2/ao1")
    assert [one["pointer"] for one in load_rig(SIM_RIG, chosen).replaced] == ["/dataRoot"]
    sim_rig_data["devices"]["valve"] = {**SERIAL, "port": "COM6"}
    rig = load_rig(write_rig(sim_rig_data), chosen)
    assert rig.devices["valve"].config["port"] == "COM6"   # it is not that of the ball
    del sim_rig_data["bindings"]["reward"]
    assert load_rig(write_rig(sim_rig_data), chosen).bound_devices() == ["ball"]


def test_a_valve_on_the_device_of_the_ball_goes_with_it(sim_rig_data, write_rig):
    sim_rig_data["devices"] = {"ball": {**SERIAL, "port": "COM5", "periodUs": 50_000}}
    sim_rig_data["bindings"] = {"motion": "ball", "reward": "ball", "lick": "ball"}
    said = describe_file(write_rig(sim_rig_data), Chosen(ball_port="COM12"))
    assert [(one["role"], one["what"]) for one in said["devices"]] == [
        (role, "port COM12, profile v1") for role in ("motion", "reward", "lick")]
    assert said["canChoose"] == {"dataFolder": True, "ballPort": True, "waterOutput": False}
    assert said["problems"] == []


@pytest.mark.parametrize("chosen", ["COM6", "com6", "\\\\.\\COM6"])
def test_two_devices_on_one_port_are_told_before_a_start(sim_rig_data, write_rig, chosen):
    """With all that there is to say of the rig: whoever sees it can choose another port."""
    sim_rig_data["devices"]["ball"] = {**SERIAL, "port": "COM5", "periodUs": 50_000}
    sim_rig_data["devices"]["valve"] = {**SERIAL, "port": "COM6"}
    path = write_rig(sim_rig_data)
    assert load_rig(path).replaced == ()
    if sys.platform != "win32" and chosen != "COM6":
        return   # elsewhere these are three names
    with pytest.raises(RigFileError, match="as well, and only one of them can have it"):
        load_rig(path, Chosen(ball_port=chosen))
    said = describe_file(path, Chosen(ball_port=chosen))
    assert said["problems"] == ["/devices/valve/port: COM6 is the port of the device 'ball' as well, and only"
                                " one of them can have it"]
    assert said["devices"][0]["what"] == f"port {chosen}, profile v1" and said["inFile"] == {"ballPort": "COM5"}
    # So it is with a file that has it so by itself; one that no role uses is not opened
    sim_rig_data["devices"]["ball"]["port"] = "COM6"
    assert describe_file(write_rig(sim_rig_data))["problems"] == said["problems"]
    del sim_rig_data["bindings"]["reward"]
    assert describe_file(write_rig(sim_rig_data))["problems"] == []


def test_an_output_that_is_none_is_refused_as_in_the_file(example, write_rig):
    for output, place in (("Dev1/port0", "channel"), ("a card/ao0", "device"), ("ao0", "device")):
        with pytest.raises(RigFileError) as refused:
            load_rig(write_rig(example), Chosen(water_output=output))
        assert [issue.pointer for issue in refused.value.issues] == [f"/devices/valve/{place}"]


def test_the_control_window_hears_what_holds_and_what_the_file_has(example, write_rig, tmp_path):
    path = write_rig(example)
    said = describe_file(path)
    assert said["canChoose"] == {"dataFolder": True, "ballPort": True, "waterOutput": True}
    assert (said["inFile"], said["dataRoot"].replace("/", "\\")) == ({}, "D:\\three-maze-data")
    done = subprocess.run([sys.executable, "-m", "threemaze.config.describe", str(path), "--ball-port=COM12",
                           f"--data-root={tmp_path / '小鼠'}", "--water-output=Dev1/ao1"], cwd=REPO,
                          capture_output=True, timeout=60)
    said = json.loads(done.stdout)
    assert said["dataRoot"] == str(tmp_path / "小鼠")
    assert [one["what"] for one in said["devices"]] == [
        "port COM12, profile legacy-v0.3", "device Dev1, channel ao1", "port COM12, profile legacy-v0.3"]
    assert {**said["inFile"], "dataFolder": said["inFile"]["dataFolder"].replace("/", "\\")} == {
        "dataFolder": "D:\\three-maze-data", "ballPort": "COM3", "waterOutput": "Dev1/ao0"}
    # The simulated rig has a folder only, and names it from its own place
    said = describe_file(SIM_RIG, Chosen(str(tmp_path), "COM12", "Dev1/ao1"))
    assert said["canChoose"] == {"dataFolder": True, "ballPort": False, "waterOutput": False}
    assert (said["inFile"], said["isSimulated"]) == ({"dataFolder": str(REPO / "data")}, True)


def test_a_session_opens_what_was_chosen_and_its_record_says_so(runtimes, tmp_path, example, write_rig):
    """On the ports and the card of the end-to-end bench. The file names a drive that is not there."""
    path = write_rig(example)
    runtime = runtimes(tmp_path / "chosen", "--ball-port", "COM12", "--water-output", "Dev2/ao1", rig=path,
                       child=CHILD, env=bench(tmp_path / "bench"))
    runtime.wait_for(": running")
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = runtime.record()
    jsonschema.validate(record, SCHEMA, jsonschema.Draft202012Validator)
    assert [one["port"] for one in events(tmp_path / "bench", "open")] == ["COM12"]
    opened = {one["channel"] for one in events(tmp_path / "bench", "add_channel", "daq.jsonl")}
    assert opened == {"Dev2/ao1"}
    assert (record["devices"]["ball"]["port"], record["devices"]["valve"]["output"]) == ("COM12", "Dev2/ao1")
    rig = record["rig"]
    assert (rig["data_root"], rig["sha256"]) == (str(tmp_path / "chosen"), load_rig(path).sha256)
    assert rig["replaced"] == [
        {"pointer": "/dataRoot", "file": "D:/three-maze-data", "value": str(tmp_path / "chosen")},
        {"pointer": "/devices/ball/port", "file": "COM3", "value": "COM12"},
        {"pointer": "/devices/valve/device", "file": "Dev1", "value": "Dev2"},
        {"pointer": "/devices/valve/channel", "file": "ao0", "value": "ao1"}]
    # The copy of the file is the file
    assert (runtime.folder / "rig.json").read_bytes() == path.read_bytes()


def test_a_flush_opens_the_valve_that_was_chosen(tmp_path, example, write_rig):
    done = subprocess.run([sys.executable, "-c", (
        "import sys, serial\n"
        "assert serial.Serial.__module__ == 'threemaze_sim.teensy', 'the real ports'\n"
        "from threemaze.runtime import flush; sys.exit(flush.main(sys.argv[1:]))"),
        "--rig", str(write_rig(example)), "--ms", "20", "--water-output", "Dev2/ao1"], cwd=REPO, timeout=60,
        env={**os.environ, **bench(tmp_path / "bench")}, capture_output=True, input=b"")
    assert done.returncode == 0, done.stderr
    assert {one["channel"] for one in events(tmp_path / "bench", "add_channel", "daq.jsonl")} == {"Dev2/ao1"}
