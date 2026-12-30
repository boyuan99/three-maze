"""A rig as v0.3 uses it, from its rig file on: rigs/example-v03-rig.json against v0.3's own constants, and
whole sessions of the rig runtime with it, as at the rig (docs/rig-file-v1.md, "The first session on the
rig").

What stands on COM3 there is the end-to-end bench's Teensy (test/e2e/sim), which logs every line that it
sends and gets, and the bench's NI-DAQ card has the valve. The process does not start with the real ones
(v03_rig_child.py), a session in the process of the tests gets the simulated valve, and D: is not touched.
"""
import json
import math
import re
import threading
import time
from pathlib import Path

import jsonschema
import pytest
import serial

from test_link import serve
from test_serial_lines import wait_for
from threemaze.config import RigFileError, load_rig
from threemaze.devices.sim import SimPort, config_from_entry, sim_device
from threemaze.record import read_table
from threemaze.record.formats import LICKS, LICKS_SPEC, SAMPLES, samples_spec
from threemaze.runtime import Session, TaskSource

REPO = Path(__file__).resolve().parents[3]
EXAMPLE = REPO / "rigs" / "example-v03-rig.json"
CHILD = Path(__file__).with_name("v03_rig_child.py")
P = 50_000
SENSOR = {"cmPerCount": 0.0349, "radPerCount": 0.05}
NO_CARD = {"driver": "simulated", "deviceId": "valve", "outputs": 1}


@pytest.fixture
def example():
    """The example with the limits that it leaves to its owner."""
    data = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    data["safety"] = {"reward": {"maxPulseMs": 100, "minIntervalMs": 500, "maxTotalMsPerSession": 10_000}}
    return data


# --- the example ------------------------------------------------------------------------------------------

def test_the_example_has_the_constants_of_v03s_experiments():
    from backend.src.hallway_base import HallwayExperiment as V03
    data = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    ball, valve = data["devices"]["ball"], data["devices"]["valve"]
    assert (ball["port"], ball["baud"], ball["periodUs"]) == (V03.PORT, V03.BAUD_RATE, round(V03.DT * 1e6))
    assert (ball["profile"], ball["initLines"]) == ("legacy-v0.3", V03.INIT_LINE.splitlines())
    assert valve == {"driver": "nidaq_ao", "device": V03.DAQ_DEVICE, "channel": V03.DAQ_CHANNEL,
                     "openV": V03.WATER_VOLTAGE, "closedV": 0}
    k, y = V03.ENCODER_TO_CM, V03.YAW_PER_COUNT
    assert data["calibration"]["ball"]["matrix"] == [[0, k, 0], [k, 0, 0], [0, 0, y]]
    assert data["dataRoot"].replace("/", "\\") == V03.DATA_DIR
    assert data["bindings"] == {"motion": "ball", "reward": "valve", "lick": "ball"}


def test_the_example_is_refused_until_its_owner_writes_the_limits(example, write_rig):
    data = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    assert "safety" not in data and "every rig states its own" in data["description"]
    rig = load_rig(write_rig(example))
    assert rig.motion.display_mode == "smooth"        # a session with a picture needs one
    del example["safety"]
    with pytest.raises(RigFileError) as refused:
        load_rig(write_rig(example))
    [issue] = refused.value.issues
    assert issue.pointer == "/safety/reward" and issue.message.startswith("missing")


# --- a session on COM3 --------------------------------------------------------------------------------------

#: The five things that the page asks for, each after a rest
DOING = [{}, {"forwardCmPerS": 55.84}, {"leftCmPerS": 55.84}, {"yawDegPerS": 720}, {"lick": 1}]
LONG_S = [0.2, 0.3, 0.3, 0.5, 0.2]
REST_S = 0.1


def bench(folder, mode="ok", trajectory=None):
    """The environment of a process whose COM3 is the bench's."""
    env = {"THREEMAZE_SIM": "1", "THREEMAZE_SIM_DIR": str(folder), "THREEMAZE_SIM_SERIAL": mode,
           "PYTHONPATH": str(REPO / "test" / "e2e" / "sim")}
    if trajectory:
        device = folder.with_suffix(".json")
        device.write_text(json.dumps({"sensor": SENSOR, "trajectory": trajectory}), encoding="utf-8")
        env["THREEMAZE_SIM_DEVICE"] = str(device)
    return env


def events(folder, name, log="serial.jsonl"):
    """The records of one kind in a log of the bench; its last line may still be on its way, and a device
    that nobody opened has no log."""
    path = folder / log
    lines = path.read_text(encoding="utf-8").split("\n")[:-1] if path.exists() else []
    return [record for record in map(json.loads, lines) if record["event"] == name]


def the_pages_table():
    """[(columns that move, what is right)] for each row of the page's table, and all names of columns
    there."""
    section = (REPO / "docs" / "rig-file-v1.md").read_text(encoding="utf-8").split(
        "## The first session on the rig")[1].split("\n## ")[0]
    rows = [line.strip("| ").split(" | ") for line in section.splitlines() if line.startswith("| ")][1:]
    return [re.findall(r"`(\w+)`", row[1]) if len(row) == 3 else [] for row in rows], section


def test_a_session_with_v03s_teensy_on_com3_shows_what_the_page_says(runtimes, tmp_path, example, write_rig):
    segments = [part for doing, long_s in zip(DOING, LONG_S)
                for part in ({"durationS": REST_S}, {"durationS": long_s, **doing})]
    n_loop = round(sum(s["durationS"] for s in segments) * 1e6 / P)
    runtime = runtimes(tmp_path / "data", rig=write_rig(example), child=CHILD,
                       env=bench(tmp_path / "bench", trajectory={"kind": "segments", "segments": segments}))
    runtime.wait_for(": running")
    until = len(events(tmp_path / "bench", "read")) + 2 * n_loop + 5
    deadline = time.monotonic() + 60
    while len(events(tmp_path / "bench", "read")) < until:
        assert time.monotonic() < deadline, "the Teensy's lines are not read"
        time.sleep(0.1)
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = runtime.record()
    ball = record["devices"]["ball"]

    # The port: opened once, and the one line that v0.3 sent, as long after that as v0.3 did
    [opened], [asked] = events(tmp_path / "bench", "open"), events(tmp_path / "bench", "received")
    assert (opened["port"], opened["baudrate"], asked["data"]) == ("COM3", 115200, "10000,50,10,1\n")
    assert asked["t"] - opened["t"] >= 2.0 - 0.016
    assert len(events(tmp_path / "bench", "close")) == 1

    # Every line that it sent from the start on is a sample, and none from before
    sent = [r["line"].split(",") for r in events(tmp_path / "bench", "sent")]
    rows = read_table(runtime.folder / SAMPLES).rows
    first = rows[0]["t_dev_us"] // P                     # it counts its lines from 1
    counts = ("raw_0_counts", "raw_1_counts", "raw_2_counts")
    assert first > 1 and len(rows) >= 2 * n_loop and [r["seq"] for r in rows] == list(range(len(rows)))
    assert [(r["t_dev_us"], *(r[c] for c in counts), r["lick_0"]) for r in rows] == [
        (int(f[0]), *map(int, f[7:11])) for f in sent[first - 1:first - 1 + len(rows)]]
    raw = [line.split(b"\t")[1].decode().split(",") for line in
           (runtime.folder / "raw" / "ball.tsv").read_bytes().splitlines() if not line.startswith(b"#")]
    assert raw[:len(raw) - 1] == sent[:len(raw) - 1]     # the last may have been cut by the end
    assert [(r["seq"], r["level"]) for r in read_table(runtime.folder / LICKS).rows] == [
        (now["seq"], bool(now["lick_0"])) for before, now in zip([{"lick_0": 0}, *rows], rows)
        if bool(before["lick_0"]) != bool(now["lick_0"])]

    # "Nothing opens the valve in it", whichever of the two it has
    assert not [r for r in events(tmp_path / "bench", "write", "daq.jsonl") if r["value"] != 0]
    assert not events(runtime.folder / "sim", "pulse_on", "valve.jsonl")

    # What session.json says of it, as the page tells its reader
    jsonschema.validate(record, json.loads((REPO / "schema" / "session-v1.schema.json").read_text("utf-8")),
                        jsonschema.Draft202012Validator)
    errors = [line for line in runtime.raw.decode("utf-8").splitlines() if " ERROR " in line]
    assert errors and all("motion client" in line for line in errors)
    assert record["status"] == "complete" and all("motion client" in a["reason"] for a in record["alarms"])
    assert (ball["profile"], ball["port"], ball["init_lines"]) == ("legacy-v0.3", "COM3", ["10000,50,10,1"])
    assert ball["quality"].startswith("legacy-v0.3: device-side losses only inferred")
    assert {name: n for name, n in ball["counters"].items() if n} == {"lines": len(rows), "samples": len(rows)}
    assert {r["dt_us"] for r in rows} == {P} and not any(r["gap"] for r in rows)

    # The page's table: what each movement moves, and how far
    table, section = the_pages_table()
    assert len(table) == len(DOING)
    known = {c.name for c in (*samples_spec(3, 1).columns, *LICKS_SPEC.columns)}
    assert {name for columns in table for name in columns} | {"dt_us", "gap", "level"} <= known
    moving = (*counts, "d_fwd_cm", "d_left_cm", "d_yaw_rad", "lick_0")
    by_place = {}
    for row in rows[-2 * n_loop:]:                       # each place of the loop is there, whole
        by_place.setdefault((row["t_dev_us"] // P - 1) % n_loop, row)
    at, sums = 0, []
    for columns, long_s in zip(table, LONG_S):
        at += round(REST_S * 1e6 / P)
        part = [by_place[at + i] for i in range(round(long_s * 1e6 / P))]
        at += len(part)
        assert {name for name in moving if any(row[name] for row in part)} == set(columns)
        assert all(row[name] > 0 for row in part for name in columns), columns
        sums.append({name: sum(row[name] for row in part) for name in moving})
    assert sums[1]["d_fwd_cm"] == pytest.approx(55.84 * 0.3) == sums[2]["d_left_cm"]
    assert sums[3]["d_yaw_rad"] == pytest.approx(2 * math.pi, abs=0.05) and "6.28" in section


@pytest.mark.parametrize("mode", ["missing", "busy", "silent"])
def test_what_is_wrong_with_the_port_stands_in_words_in_the_record(runtimes, tmp_path, example, write_rig,
                                                                   page_quotes, mode):
    """With pySerial's own errors, which the bench raises as Windows does. Which ports there are, the
    message takes from this computer's list, whatever the bench pretends."""
    runtime = runtimes(tmp_path / "data", rig=write_rig(example), child=CHILD,
                       env=bench(tmp_path / "bench", mode))
    runtime.wait_for(": aborted")                         # it goes on saying so until it is shut down
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = runtime.record()
    assert record["status"] == "aborted" and "device 'ball' on COM3" in record["abort_reason"]
    page_quotes(re.sub(r"\(it has: .*?\)", "(it has: COM4)", record["abort_reason"]))
    assert not (runtime.folder / SAMPLES).exists()


class Cable(SimPort):
    """The port of a Teensy whose cable the test pulls out: pySerial then says what Windows says."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.is_out = threading.Event()

    def read(self, size=1):
        if self.is_out.is_set():
            raise serial.SerialException("ClearCommError failed (PermissionError(13, 'The device does not"
                                         " recognize the command.', None, 22))")
        return super().read(size)


def test_a_cable_pulled_out_ends_the_session_and_put_back_it_serves_the_next(
        run, tmp_path, example, write_rig, monkeypatch, page_quotes):
    """The link server is there, as at the rig: it raises the alarm that whoever watches the session
    sees at once."""
    example["devices"]["ball"].update(periodUs=4000, initLines=["10000,4,10,1"], initDelayMs=0)
    example["devices"]["valve"] = NO_CARD                 # this process has the real card, if there is one
    teensy = config_from_entry({"deviceId": "teensy", "profile": "legacy-v0.3", "periodUs": 4000}, Path)
    ports = []

    def opens(name, **kwargs):
        assert name == "COM3"
        ports.append(Cable(sim_device(teensy), timeout=kwargs["timeout"], name="teensy"))
        return ports[-1]
    monkeypatch.setattr(serial, "serial_for_url", opens)
    rig = write_rig(example)

    def is_told(session):                                 # others may come before it on a busy computer
        return any("the connection to it is lost" in alarm["reason"] for alarm in session.alarms)

    async def main():
        import asyncio
        server, session = await serve(None, tmp_path, rig=rig)
        await asyncio.to_thread(session.arm)
        await asyncio.to_thread(session.start)
        counters = session.devices["ball"].profile.counters
        await asyncio.to_thread(wait_for, lambda: counters["samples"] >= 10)
        ports[0].is_out.set()
        await asyncio.to_thread(wait_for, lambda: is_told(session))
        state = server.telemetry.snapshot(0)["device_state"]
        await asyncio.to_thread(session.stop)
        await server.close()
        return session, state

    session, state = run(main(), timeout=60)
    assert state == "fault" and session.state.value == "aborted"
    page_quotes(session.abort_reason)
    assert len(read_table(session.dir / SAMPLES).rows) >= 10

    again = Session()                                     # put back: the next session opens the port anew
    again.configure(rig, data_root=tmp_path / "data")
    again.set_task(TaskSource("declarative", "test-task"))
    again.arm()
    again.start()
    wait_for(lambda: again.devices["ball"].profile.counters["samples"] >= 10)
    again.stop()
    assert again.state.value == "complete" and len(ports) == 2 and not ports[1].is_open
