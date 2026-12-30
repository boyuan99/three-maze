"""Rig file v1: validation with field-level errors (JSON pointers), defaults from the schema, and
a read-only result that keeps the exact bytes validated (plan item DPR-06a)."""
import hashlib
import json
import re

import jsonschema
import pytest

from threemaze.api import DeviceError
from threemaze.api.registry import driver_names
from threemaze.config import RigFileError, load_rig
from threemaze.config.rig import SCHEMA_PATH, load_schema
from threemaze.devices.serial_lines import PROFILE_FIELDS, SerialLinesDevice


def pointers(excinfo):
    return [issue.pointer for issue in excinfo.value.issues]


def messages(excinfo):
    return {issue.pointer: issue.message for issue in excinfo.value.issues}


def test_sim_rig_is_valid(sim_rig_path):
    rig = load_rig(sim_rig_path)
    raw = sim_rig_path.read_bytes()
    assert rig.name == "sim"
    assert rig.raw == raw
    assert rig.sha256 == hashlib.sha256(raw).hexdigest()
    assert dict(rig.bindings) == {"motion": "ball", "reward": "valve"}
    assert rig.bound_devices() == ["ball", "valve"]
    assert rig.devices["ball"].driver == "simulated"
    assert rig.data_root == (sim_rig_path.parent.parent / "data")
    assert rig.motion.eye_height == 3.7


def test_defaults_come_from_the_schema(sim_rig_data, write_rig):
    del sim_rig_data["motion"]
    rig = load_rig(write_rig(sim_rig_data))
    # ADR-0001 R3 (eye height 3.7) and Decision driver 2 (141 units/s); MOT-13 display modes
    assert rig.motion.eye_height == 3.7
    assert rig.motion.max_speed == 141
    assert dict(rig.backend) == {"mode": "spawn"}
    assert rig.to_dict()["motion"] == {"eyeHeight": 3.7, "maxSpeed": 141}


def test_display_mode_has_no_default(sim_rig_data, write_rig):
    """The mode for the paper's data is open (D17), so nothing chooses one for a file without."""
    del sim_rig_data["motion"]
    rig = load_rig(write_rig(sim_rig_data))
    assert rig.motion.display_mode is None and rig.motion.display_delay_us is None
    assert "default" not in load_schema()["properties"]["motion"]["properties"]["displayMode"]


def test_the_page_gives_each_motion_setting_the_default_that_the_schema_has():
    page = (SCHEMA_PATH.parents[2] / "docs" / "rig-file-v1.md").read_text(encoding="utf-8")
    given = dict(re.findall(r"^\| `motion\.(\w+)` \| no \| (.*?) \|", page, re.MULTILINE))
    settings = load_schema()["properties"]["motion"]["properties"]
    assert given == {name: f"`{setting['default']}`" if "default" in setting else "none"
                     for name, setting in settings.items()}


def test_given_values_override_defaults(sim_rig_data, write_rig):
    sim_rig_data["motion"] = {"eyeHeight": 2.1, "displayMode": "latest", "displayDelayUs": 0}
    rig = load_rig(write_rig(sim_rig_data))
    motion = rig.motion
    assert (motion.eye_height, motion.display_mode, motion.display_delay_us) == (2.1, "latest", 0)
    assert rig.motion.max_speed == 141


def test_no_speed_clamp_field(sim_rig_data, write_rig):
    """D10 (owner, 2026-10-09): no running-speed clamp, so the rig file has no field for one."""
    sim_rig_data["motion"]["speedClamp"] = 100
    with pytest.raises(RigFileError) as excinfo:
        load_rig(write_rig(sim_rig_data))
    assert pointers(excinfo) == ["/motion/speedClamp"]
    assert "unknown field" in messages(excinfo)["/motion/speedClamp"]
    max_speed = load_schema()["properties"]["motion"]["properties"]["maxSpeed"]
    assert "Not a clamp" in max_speed["description"]


def _set(data, path, value):
    *parents, last = path
    for key in parents:
        data = data[key]
    if value is DELETE:
        del data[last]
    else:
        data[last] = value


DELETE = object()

INVALID = [
    # (what is changed, value, pointer reported, part of the message)
    (["name"], DELETE, "/name", "missing"),
    (["format"], "rig", "/format", "was expected"),
    (["version"], 2, "/version", "was expected"),
    (["name"], "my rig", "/name", "does not match"),
    (["devices", "ball", "periodUs"], 0, "/devices/ball/periodUs", "less than the minimum"),
    (["devices", "ball", "periodUs"], "50000", "/devices/ball/periodUs", "is not of type 'integer'"),
    # jsonschema alone counts 50000.0 as an integer; a device would receive "50000.0"
    (["devices", "ball", "periodUs"], 50000.0, "/devices/ball/periodUs", "is not of type 'integer'"),
    (["devices", "valve", "outputs"], 1.0, "/devices/valve/outputs", "is not of type 'integer'"),
    (["version"], 1.0, "/version", "is not of type 'integer'"),
    (["devices", "ball", "port"], "COM9", "/devices/ball/port", "unknown field"),
    (["devices", "ball", "driver"], "teensy_ball", "/devices/ball/driver", "is not one of"),
    (["devices", "ball"], {"driver": "serial_lines", "port": "COM9", "profile": "v2",
                           "periodUs": 4000}, "/devices/ball/profile", "'v2' is not one of ['v1', 'legacy-v0.3']"),
    (["devices", "ball", "deviceId"], DELETE, "/devices/ball/deviceId", "missing"),
    (["devices", "Ball"], {"driver": "simulated", "deviceId": "x", "outputs": 1}, "/devices/Ball",
     "invalid name"),
    (["devices", "spare"], {"driver": "simulated", "deviceId": "spare"}, "/devices/spare",
     "needs periodUs"),
    (["bindings", "motion"], "wheel", "/bindings/motion", "no device named 'wheel'"),
    (["bindings", "motion"], "valve", "/bindings/motion", "cannot serve the motion role"),
    (["bindings", "reward"], "ball", "/bindings/reward", "cannot serve the reward role"),
    (["bindings", "motion"], DELETE, "/bindings/motion", "missing"),
    (["bindings", "camera"], "ball", "/bindings/camera", "unknown field"),
    (["bindings", "lick"], "ball", "/bindings/lick", "cannot serve the lick role"),   # it has none
    (["bindings", "lick"], "valve", "/bindings/lick", "has to be the motion device, 'ball'"),
    (["calibration", "ball"], DELETE, "/calibration/ball", "needs its calibration"),
    (["calibration", "ball", "matrix"], [[0, 1, 0], [1, 0, 0]], "/calibration/ball/matrix",
     "too short"),
    (["calibration", "ball", "matrix"], [[0, 1, 0], [1, 0], [0, 0, 1]], "/calibration/ball/matrix",
     "rows have [3, 2, 3] columns"),
    (["calibration", "ball", "matrix"], [[0, 1, 0, 0], [1, 0, 0, 0], [0, 0, 1, 0]],
     "/calibration/ball/matrix", "has 4 columns, but device 'ball' has 3 sensor axes"),
    (["calibration", "ball", "matrix"], [[0, "k", 0], [1, 0, 0], [0, 0, 1]],
     "/calibration/ball/matrix/0/1", "is not of type 'number'"),
    (["calibration", "ghost"], {"matrix": [[1], [0], [0]]}, "/calibration/ghost", "no device named"),
    (["calibration", "ball", "matrix"], DELETE, "/calibration/ball/matrix", "its calibration"),
    (["calibration", "valve"], {"note": "tomorrow"}, "/calibration/valve", "nothing measured"),
    (["calibration", "valve"], {"points": []}, "/calibration/valve/points", "should be non-empty"),
    (["calibration", "valve"], {"points": [[70]]}, "/calibration/valve/points/0", "too short"),
    (["calibration", "valve"], {"points": [[0, 0], [70, 4.6]]}, "/calibration/valve/points/0",
     "0 ms and 0 µl are no measured pulse: leave this point out"),
    (["calibration", "valve"], {"points": [[70, 4.6], [30, 1.9]]}, "/calibration/valve/points/1",
     "[30, 1.9] stands behind [70, 4.6]: write the points in rising order"),
    (["calibration", "valve"], {"points": [[30, 2], [50, 3], [70, 3]]},
     "/calibration/valve/points/2", "each longer than the one before and with more water"),
    (["safety"], DELETE, "/safety/reward", '"safety": {"reward": {"maxPulseMs": <longest pulse>, '),
    (["safety", "reward", "maxPulseMs"], DELETE, "/safety/reward/maxPulseMs", "missing"),
    (["safety", "reward", "maxPulseMs"], 0, "/safety/reward/maxPulseMs", "less than or equal to"),
    (["safety", "prime"], {}, "/safety/prime/maxPulseMs", "missing"),
    (["safety", "prime"], {"maxPulseMs": 0}, "/safety/prime/maxPulseMs", "less than or equal to"),
    (["dataRoot"], "", "/dataRoot", "should be non-empty"),
    (["motion", "eyeHeight"], 0, "/motion/eyeHeight", "less than or equal to"),
    (["motion", "displayMode"], "fast", "/motion/displayMode", "is not one of"),
    (["motion", "displayDelayUs"], 1.5, "/motion/displayDelayUs", "is not of type 'integer'"),
    (["motion", "displayDelayUs"], 2000.0, "/motion/displayDelayUs", "is not of type 'integer'"),
    (["backend"], {"mode": "auto"}, "/backend/mode", "is not one of"),
    (["backend"], {"mode": "spawn", "command": []}, "/backend/command", "should be non-empty"),
]


@pytest.mark.parametrize("path, value, pointer, text", INVALID,
                         ids=["/".join(map(str, case[0])) + f"={case[1]!r}"[:30] for case in INVALID])
def test_invalid_field_reported_with_its_pointer(sim_rig_data, write_rig, path, value, pointer, text):
    _set(sim_rig_data, path, value)
    with pytest.raises(RigFileError) as excinfo:
        load_rig(write_rig(sim_rig_data))
    assert pointer in pointers(excinfo), excinfo.value
    assert text in messages(excinfo)[pointer], excinfo.value
    assert pointer in str(excinfo.value)


def test_every_schema_problem_is_reported_at_once(sim_rig_data, write_rig):
    sim_rig_data["devices"]["ball"]["periodUs"] = -1
    sim_rig_data["motion"]["eyeHeight"] = "high"
    del sim_rig_data["dataRoot"]
    with pytest.raises(RigFileError) as excinfo:
        load_rig(write_rig(sim_rig_data))
    assert pointers(excinfo) == ["/dataRoot", "/devices/ball/periodUs", "/motion/eyeHeight"]


def test_duplicate_key_reported(write_rig, sim_rig_path, tmp_path):
    text = sim_rig_path.read_text(encoding="utf-8")
    text = text.replace('"name": "sim",', '"name": "sim", "name": "sim2",')
    path = tmp_path / "dup.json"
    path.write_text(text, encoding="utf-8")
    with pytest.raises(RigFileError) as excinfo:
        load_rig(path)
    assert pointers(excinfo) == ["/name"]
    assert "twice" in messages(excinfo)["/name"]


@pytest.mark.parametrize("text, part", [
    ("{\n  \"format\": \"three-maze-rig\",\n", "line 3"),
    ('{"version": NaN}', "NaN is not a JSON number"),
    ('{"motion": {"eyeHeight": 1e400}}', "1e400 is beyond the range of a number"),
    ("[]", "is not of type 'object'"),
])
def test_unreadable_file_reported(tmp_path, text, part):
    path = tmp_path / "bad.json"
    path.write_text(text, encoding="utf-8")
    with pytest.raises(RigFileError) as excinfo:
        load_rig(path)
    assert excinfo.value.issues[0].pointer == ""
    assert part in excinfo.value.issues[0].message


def test_byte_order_mark_accepted_and_hashed(sim_rig_path, tmp_path):
    raw = b"\xef\xbb\xbf" + sim_rig_path.read_bytes()
    path = tmp_path / "bom.json"
    path.write_bytes(raw)
    rig = load_rig(path)
    assert rig.raw == raw and rig.sha256 == hashlib.sha256(raw).hexdigest()


def test_data_root_relative_to_the_rig_file(sim_rig_data, write_rig, tmp_path):
    sim_rig_data["dataRoot"] = "sessions"
    path = write_rig(sim_rig_data)
    assert load_rig(path).data_root == path.parent / "sessions"
    sim_rig_data["dataRoot"] = str(tmp_path / "abs")
    assert load_rig(write_rig(sim_rig_data)).data_root == tmp_path / "abs"


def test_a_calibration_may_have_one_point_or_many(sim_rig_data, write_rig):
    for points in ([[70, 4.6]], [[30, 1.9], [50.5, 3.3], [70, 4.6]]):
        sim_rig_data["calibration"]["valve"] = {"points": points, "date": "2026-12-20"}
        rig = load_rig(write_rig(sim_rig_data))
        assert rig.to_dict()["calibration"]["valve"]["points"] == points


def test_no_limit_of_the_water_has_a_default(sim_rig_data, write_rig):
    """What is right depends on the valve and the animals: nothing may stand in for a number that
    somebody forgot, not in the schema and not in what the file is refused with."""
    del sim_rig_data["safety"]
    with pytest.raises(RigFileError) as excinfo:
        load_rig(write_rig(sim_rig_data))
    assert not re.search(r"\d", messages(excinfo)["/safety/reward"])
    schema = load_schema()
    of_reward, of_prime = (schema["$defs"]["pulseEnvelope"],
                           schema["properties"]["safety"]["properties"]["prime"])
    limits = [*of_reward["properties"].values(), *of_prime["properties"].values()]
    assert len(limits) == 4 and not any("default" in limit for limit in limits)


def test_reward_device_optional(sim_rig_data, write_rig):
    del sim_rig_data["bindings"]["reward"], sim_rig_data["safety"]
    rig = load_rig(write_rig(sim_rig_data))
    assert dict(rig.bindings) == {"motion": "ball"}
    assert rig.bound_devices() == ["ball"]  # the unbound valve is never opened


def test_result_is_read_only(sim_rig_path):
    rig = load_rig(sim_rig_path)
    with pytest.raises(TypeError):
        rig.data["name"] = "other"
    with pytest.raises(TypeError):
        rig.devices["ball"].config["periodUs"] = 1
    with pytest.raises(AttributeError):
        rig.calibration["ball"]["matrix"][0].append(1)
    assert json.loads(json.dumps(rig.to_dict()))["calibration"]["ball"]["matrix"][1][0] == 0.0349


def test_schema_is_valid_draft_2020_12():
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    assert schema["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    jsonschema.Draft202012Validator.check_schema(schema)


def test_schema_lists_exactly_the_registered_drivers():
    assert load_schema()["$defs"]["device"]["properties"]["driver"]["enum"] == driver_names()


def test_the_documented_example_is_rigs_sim_json(sim_rig_data):
    """docs/rig-file-v1.md shows rigs/sim.json without its description and note."""
    import re
    from pathlib import Path
    doc = (Path(__file__).resolve().parents[3] / "docs" / "rig-file-v1.md").read_text(encoding="utf-8")
    example = json.loads(re.search(r"```json\n(.*?)```", doc, re.S).group(1))
    del sim_rig_data["description"], sim_rig_data["calibration"]["ball"]["note"]
    assert example == sim_rig_data


def test_the_example_of_a_rig_with_hardware_fits_the_protocols_devices(sim_rig_path):
    """rigs/example-ball.json is valid, and the two devices of the device protocol's golden lines
    (device-v1.md, section 11.1) would pass its hello check. No port is opened."""
    rig = load_rig(sim_rig_path.with_name("example-ball.json"))
    assert dict(rig.bindings) == {"motion": "ball", "reward": "valve"}
    assert {spec.driver for spec in rig.devices.values()} == {"serial_lines"}
    for name, line in (
            ("ball", b"H,threemaze-device,1.0,ball-01,4000,4,fw=demo-1.2,flags=1,lick=1,fclk=1*D6"),
            ("valve", b"H,threemaze-device,1.0,valve-01,0,0,out=1,ack=1,hb=300*2C")):
        profile = SerialLinesDevice.profile_for(rig.devices[name].config,
                                                rig.calibration.get(name))
        [hello] = profile.parse(line, 0)
        assert profile.check_hello(hello) == []


def test_the_serial_driver_refuses_a_profile_it_does_not_have():
    """The rig file's own list comes first. No other check knows the names: the link protocol and the
    session record take any."""
    config = {"driver": "serial_lines", "port": "loop://", "profile": "v2", "periodUs": 4000}
    with pytest.raises(DeviceError, match="profile 'v2' is not available"):
        SerialLinesDevice.profile_for(config, None)


def test_the_page_gives_each_field_of_the_serial_driver_its_profile_and_its_default():
    page = (SCHEMA_PATH.parents[2] / "docs" / "rig-file-v1.md").read_text(encoding="utf-8")
    section = page.split("### Driver `serial_lines`")[1].split("\n## ")[0]
    rows = re.findall(r"^\| `(\w+)` \| (.+?) \| (.*?) \| ", section, re.MULTILINE)
    fields = load_schema()["$defs"]["serialLinesDevice"]["properties"]
    assert {name for name, *_ in rows} == set(fields) - {"driver"} and len(rows) == len(fields) - 1
    for name, profile, given in rows:
        only = [f"`{of}`" for of, names in PROFILE_FIELDS.items() if name in names]
        assert profile == (only[0] if only else "both"), name
        default = json.dumps(fields[name]["default"]) if "default" in fields[name] else None
        assert given in ((f"`{default}`",) if default else ("required", "none", "`0`")), name


def test_the_documented_errors_are_the_real_ones(sim_rig_data, write_rig):
    """docs/rig-file-v1.md, Validation: the example output is what the runtime reports."""
    import re
    from pathlib import Path
    doc = (Path(__file__).resolve().parents[3] / "docs" / "rig-file-v1.md").read_text(encoding="utf-8")
    documented = re.search(r"```text\ninvalid rig file .*?\n(.*?)```", doc, re.S).group(1).splitlines()
    sim_rig_data["devices"]["ball"]["periodUs"] = 0
    sim_rig_data["devices"]["ball"]["port"] = "COM9"
    sim_rig_data["motion"]["speedClamp"] = 100
    with pytest.raises(RigFileError) as excinfo:
        load_rig(write_rig(sim_rig_data))
    assert documented == [f"  {issue}" for issue in excinfo.value.issues]
