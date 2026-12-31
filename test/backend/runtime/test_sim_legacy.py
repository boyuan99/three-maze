"""The two simulated Teensies of a v0.3 rig. That of the end-to-end sim (test/e2e/sim) with a
trajectory, and its device file (plan item DPR-02, revisions B1 and B2): distinct non-zero x, y, theta
and lick values in fields 7 to 10 that hallway04's own parser reads back; the default stream
unchanged; misconfiguration refused. And that of the driver "simulated" (threemaze/devices/sim), which
is written apart from it: it sends the same lines, and its faults reach the profile as they should."""
import json
import math
from pathlib import Path
from types import SimpleNamespace

import pytest

from fakeports import VirtualSimPort
from test_serial_lines import make_context, samples, wait_for
from threemaze.config import RigFileError, load_rig
from threemaze.core.records import DeviceEvent
from threemaze.devices.sim import config_from_entry, sim_device
from threemaze.devices.simulated import SimulatedDevice
from threemaze_sim import config, devicecfg
from threemaze_sim.teensy import legacy_line

SENSOR = {"cmPerCount": 0.0349, "radPerCount": 0.05}  # v0.3's mapping (hallway04_experiment.py:84, :288)
# At 20 Hz: x = 6.98 * 0.05 / 0.0349 = 10 counts, y = 11.168 * 0.05 / 0.0349 = 16,
# theta = (180 / pi deg/s = 1 rad/s) * 0.05 / 0.05 = 1
TRAJECTORY = {"kind": "segments", "segments": [
    {"durationS": 0.1, "forwardCmPerS": 11.168, "leftCmPerS": 6.98, "yawDegPerS": 57.29577951308232,
     "lick": 1},
    {"durationS": 0.1, "forwardCmPerS": -5.584, "leftCmPerS": -3.49}]}


def settings(tmp_path, device=None, **env):
    env = {"THREEMAZE_SIM_DIR": str(tmp_path / "sim"), **env}
    if device is not None:
        path = tmp_path / "device.json"
        path.write_text(json.dumps(device), encoding="utf-8")
        env["THREEMAZE_SIM_DEVICE"] = str(path)
    s = config.from_env(env)
    s.device = devicecfg.load(s)
    return s


def test_default_stream_is_unchanged():
    # v0.3's simulated running: k*P,0,c,P,0,c,P,0,c,0,0,0,k (test/e2e/sim/threemaze_sim/teensy.py)
    assert legacy_line(1, 50000, 0, 16, 0, 0) == "50000,0,16,50000,0,16,50000,0,16,0,0,0,1"


def test_no_device_file_means_default_motion(tmp_path):
    s = settings(tmp_path)
    assert s.device is None and devicecfg.legacy_motion(s, 50000) is None


def test_fields_7_to_10_parse_through_hallway04(tmp_path, experiment_class):
    s = settings(tmp_path, {"sensor": SENSOR, "trajectory": TRAJECTORY})
    motion = devicecfg.legacy_motion(s, 50000)
    parse = experiment_class("hallway04_experiment.py")._parse_serial_line
    rows = []
    for k in range(1, 9):
        (x, y, theta), lick = motion.next()
        parsed = parse(SimpleNamespace(experiment_id="test"), legacy_line(k, 50000, x, y, theta, lick))
        rows.append((parsed["x"], parsed["y"], parsed["theta"], parsed["water"], parsed["frameCount"]))
    run, back = (10.0, 16.0, 1.0, 1), (-5.0, -8.0, 0.0, 0)
    assert rows == [(*fields, k) for k, fields in enumerate([run, run, back, back] * 2, 1)]


def test_the_period_of_the_init_line_sets_the_counts(tmp_path):
    s = settings(tmp_path, {"sensor": SENSOR, "trajectory": TRAJECTORY})
    # 250 Hz: 0.8 lateral and 1.28 forward counts, 0.08 yaw counts in the first sample, rounded half up
    assert devicecfg.legacy_motion(s, 4000).next() == ((1, 1, 0), 1)


@pytest.mark.parametrize("device, env, text", [
    ({"sensor": SENSOR, "trajectory": TRAJECTORY, "periodUs": 4000}, {}, "periodUs not used by the legacy-v0.3"),
    ({"sensor": SENSOR, "trajectory": TRAJECTORY}, {"THREEMAZE_SIM_SPEED": "2"}, "THREEMAZE_SIM_SPEED applies"),
    ({"trajectory": TRAJECTORY}, {}, "/sensor: missing"),
    ({"sensor": SENSOR, "trajectory": {"kind": "replay", "file": "missing.tsv"}}, {}, "cannot read"),
    (None, {"THREEMAZE_SIM_PROTOCOL": "v1"}, "needs THREEMAZE_SIM_DEVICE"),
    ({"periodUs": 50000}, {"THREEMAZE_SIM_PROTOCOL": "v1"}, "/deviceId: missing"),
    ({"deviceId": "d", "driver": "serial"}, {"THREEMAZE_SIM_PROTOCOL": "v1"}, "driver must be 'simulated'"),
])
def test_misconfiguration_refused(tmp_path, device, env, text):
    """Refused when the sim activates; sitecustomize then exits with code 86 (fail closed)."""
    with pytest.raises(config.SimConfigError, match=text):
        settings(tmp_path, device, **env)


def test_v1_device_file_accepted(tmp_path):
    s = settings(tmp_path, {"deviceId": "sim-1", "periodUs": 4000, "outputs": 1}, THREEMAZE_SIM_PROTOCOL="v1")
    assert s.protocol == "v1" and devicecfg.v1_entry(s)["driver"] == "simulated"


# --- the driver "simulated" with the profile legacy-v0.3 -------------------------------------------

INIT = b"10000,50,10,1\n"


def teensy_entry(period_us=50000, **more):
    return {"driver": "simulated", "profile": "legacy-v0.3", "deviceId": "sim-teensy",
            "periodUs": period_us, "sensor": SENSOR, "trajectory": TRAJECTORY, **more}


def test_both_simulated_teensies_send_the_same_lines(tmp_path):
    """Silent until the init line, whatever else they are told, and started afresh by the next one."""
    motion = devicecfg.legacy_motion(settings(tmp_path, {"sensor": SENSOR, "trajectory": TRAJECTORY}), 50000)
    bench = []
    for k in range(1, 21):
        (x, y, theta), lick = motion.next()
        bench.append(legacy_line(k, 50000, x, y, theta, lick))
    device = sim_device(config_from_entry(teensy_entry(lineEnding="crlf"), Path))
    for said in (b"hello*92\n", b"start*3F\n", b"START,50,0\n", b"10000,50,10,0\n"):
        device.write(said, 0)
    assert device.advance(5_000_000) == []
    device.write(INIT, 5_000_000)
    sent = [d.data for d in device.advance(6_000_000)]
    assert sent == [f"{line}\r\n".encode() for line in bench]
    device.write(INIT, 6_010_000)
    assert [d.data for d in device.advance(6_110_000)] == sent[:2]


FAULTS = [
    ({"type": "drop", "seq": 20, "count": 2}, 2), ({"type": "silence", "seq": 20, "durationMs": 300}, None),
    ({"type": "split", "seq": 20, "pieces": 4, "gapUs": 200}, 0), ({"type": "burst", "seq": 20, "count": 5}, 0),
    ({"type": "wrap", "seq": 20}, 0)]


@pytest.mark.parametrize("period", [50000, 4000, 1000], ids=["20Hz", "250Hz", "1000Hz"])
@pytest.mark.parametrize("fault, lost", FAULTS, ids=[fault["type"] for fault, _ in FAULTS])
def test_faults_of_the_simulated_teensy_reach_the_profile(tmp_path, period, fault, lost):
    """In virtual time. The first 5 lines come while the session is armed, and are no samples. What a
    lost line said of the ball and of the spout is gone: the counts are those of each sample."""
    lost = math.ceil(300_000 / period) if lost is None else lost
    n, before, got, log = 60 + lost, 5, [], []
    entry = teensy_entry(period, faults=[fault])
    port = VirtualSimPort(sim_device(config_from_entry(entry, Path), lambda event, **f: log.append((event, f))),
                          until_us=before * period)
    device = SimulatedDevice("ball", entry, make_context(tmp_path, on_batch=lambda name, r: got.extend(r)))
    device.open_port = lambda: port
    device.open()
    wait_for(lambda: device.profile.counters["lines"] == before)
    device.start()
    port.until_us = n * period + period // 2
    counters = device.profile.counters
    wait_for(lambda: counters["samples"] + counters["samples_lost"] == n - before)
    device.stop()
    device.close()
    s = samples(got)
    assert counters == {"lines": len(s), "samples": len(s), "seq_gaps": int(lost > 0), "samples_lost": lost,
                        "parse_errors": 0, "overflow": 0, "ignored": 0}
    assert [x.seq for x in s] == list(range(n - before - lost))
    assert [x.gap for x in s if x.gap] == ([lost] if lost else [])
    # The device's own sample numbers, by its clock, which does not begin at 0 if it is to wrap
    windows = [before + (x.t_dev_us - s[0].t_dev_us) // period for x in s]
    assert windows == [k for k in range(before, n) if not 20 <= k < 20 + lost]
    # ... whose counts and licks are those that the device had at them
    truth = devicecfg.legacy_motion(SimpleNamespace(device={"sensor": SENSOR, "trajectory": TRAJECTORY},
                                                    device_file=str(tmp_path / "none")), period)
    truth = [truth.next() for _ in range(n)]
    assert [x.raw for x in s] == [truth[k][0] for k in windows]
    levels, level = {e.seq: e.level for e in got if isinstance(e, DeviceEvent)}, 0
    for x, k in zip(s, windows):
        level = levels.get(x.seq, level)
        assert level == truth[k][1], x.seq
    assert [e for e, _ in log if e == "fault"] == ["fault"]


@pytest.mark.parametrize("more, pointer, text", [
    ({"lick": 1}, "/lick", "v0.3's Teensy has nothing like it"),
    ({"outputs": 1}, "/outputs", "v0.3's Teensy has nothing like it"),
    ({"faults": [{"type": "badCrc", "seq": 1}]}, "/faults/0", "has no checksum"),
    ({"profile": "v0"}, "/profile", "is not one of"),
    ({"periodUs": None}, "", "needs periodUs"),
])
def test_what_the_simulated_teensy_does_not_have_is_refused(sim_rig_data, write_rig, more, pointer, text):
    entry = {k: v for k, v in {**teensy_entry(), **more}.items() if v is not None}
    sim_rig_data["devices"]["ball"] = entry
    with pytest.raises(RigFileError) as caught:
        load_rig(write_rig(sim_rig_data))
    assert text in {i.pointer: i.message for i in caught.value.issues}[f"/devices/ball{pointer}"]
