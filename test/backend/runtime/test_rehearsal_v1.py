"""A rehearsal of v1 (threemaze/runtime/rehearsal.py): a session of the rig runtime with stand-ins for
the devices of any rig, whose ball somebody rolls, and whose data lie apart.

The rigs are those of the repository that name hardware: rigs/example-ball.json, with a ball of four
axes and a valve on a port each, and rigs/example-v03-rig.json, with v0.3's Teensy and a valve on an
NI-DAQ card. Nothing here may touch one of these: whatever could open it fails the test at once.
"""
import asyncio
import itertools
import json
import math
import re
import sys
import time
from dataclasses import replace
from pathlib import Path

import jsonschema
import pytest

from test_link import send
from test_operator import TOKEN, monitor, running
from test_process import CLOCK, READY, REPO, InProcess, Runtime
from threemaze.config import RigFileError, load_rig
from threemaze.devices import nidaq_ao, serial_lines
from threemaze.devices.profiles import displacement
from threemaze.devices.simulated import SimulatedDevice
from threemaze.record import read_log, read_table
from threemaze.record.formats import COMMANDS, EVENTS, SAMPLES
from threemaze.runtime import Session, TaskSource, process as process_module, rehearsal as rehearsal_module
from threemaze.runtime.rehearsal import FULL_SPEED, FULL_TURN, Rolling, StandIn, placed, rehearsed

SCHEMA = json.loads((REPO / "schema" / "session-v1.schema.json").read_text(encoding="utf-8"))
NO_REHEARSAL = "No rehearsal is running, and in a session only the animal rolls the ball."
HARDWARE = ("example-ball.json", "example-v03-rig.json")
AHEAD = {"forward": 1, "left": 0, "turn": 0}


@pytest.fixture
def real_rig(write_rig):
    """real_rig(name) -> the path of a rig file of the repository, with its limits filled in and its data
    beside it."""
    def write(name, **changes):
        data = json.loads((REPO / "rigs" / name).read_text(encoding="utf-8"))
        data.setdefault("safety", {"reward": {"maxPulseMs": 200, "minIntervalMs": 50, "maxTotalMsPerSession": 60000}})
        return write_rig({**data, "dataRoot": "data", **changes})
    return write


@pytest.fixture
def no_hardware(monkeypatch):
    """Nobody makes a device of a real driver, opens a port or loads the package of the card."""
    def refuse(*args, **kwargs):
        raise AssertionError("a rehearsal reached for the hardware")
    monkeypatch.setattr(serial_lines.SerialLinesDevice, "__init__", refuse)
    monkeypatch.setattr(nidaq_ao.NiAnalogOutput, "__init__", refuse)
    monkeypatch.setattr("serial.serial_for_url", refuse)
    monkeypatch.setattr("serial.Serial", refuse)
    monkeypatch.setitem(sys.modules, "nidaqmx", None)   # an import of it fails


def session_of(rig, tmp_path, name="ses-rehearsal"):
    session = Session()
    session.configure(rig, data_root=tmp_path / "data", session_id=name)
    session.set_task(TaskSource("declarative", "linear_track"))
    return session


# --- the stand-ins ---------------------------------------------------------------------------------------

@pytest.mark.parametrize("name", HARDWARE)
def test_rehearsal_of_a_rig_with_hardware_opens_nothing_of_it(real_rig, no_hardware, tmp_path, name):
    rig = load_rig(real_rig(name))
    with session_of(rehearsed(rig), tmp_path) as session:
        folder = session.arm()
        assert [type(device) for device in session.devices.values()] == [StandIn, StandIn]
        session.start()
        assert session.reward({"seq": 0, "epoch": 0, "t_dev_us": 1, "world": "w", "duration_ms": 20}, 1) == (1, None)
        until = time.monotonic() + 10
        while "outcome" not in [r["kind"] for r in read_log(folder / COMMANDS).records]:
            assert time.monotonic() < until
            time.sleep(0.05)
    record = json.loads((folder / "session.json").read_text(encoding="utf-8"))
    jsonschema.validate(record, SCHEMA, jsonschema.Draft202012Validator)
    assert (record["rehearsal"], record["status"]) == (True, "complete")
    # The file of the rig is kept as it is, and what was opened stands beside it
    assert (folder / "rig.json").read_bytes() == rig.raw
    assert {device["driver"] for device in record["devices"].values()} == {"simulated"}
    assert record["rig"]["in_force"]["motion"] == rig.to_dict()["motion"]
    # What reads the samples cannot tell: the period, the profile and the axes are those of the rig
    ball = record["devices"]["ball"]
    config, matrix = rig.devices["ball"].config, rig.calibration["ball"]["matrix"]
    assert (ball["profile"], ball["period_us"], ball["axes"]) == (config["profile"], config["periodUs"], len(matrix[0]))
    rows = read_table(folder / SAMPLES).rows
    assert rows and sum(name.startswith("raw_") for name in rows[0]) == len(matrix[0])
    [outcome] = [r for r in read_log(folder / COMMANDS).records if r["kind"] == "outcome"]
    assert outcome["outcome"] == "done"
    # Licks have their table if the rig records them, and nobody licks
    assert (folder / "licks.tsv").exists() == ("lick" in rig.bindings)


def test_rehearsal_makes_a_stand_in_whatever_driver_a_rig_names(real_rig, no_hardware, tmp_path):
    """Also for one whose entries nobody has replaced: the session never asks for a driver."""
    rig = replace(load_rig(real_rig(HARDWARE[1])), is_rehearsal=True)
    session = session_of(rig, tmp_path)
    assert {session._driver_of(name) for name in rig.devices} == {StandIn}
    with pytest.raises(Exception, match="cannot arm the session"):   # its entries are none of a stand-in
        session.arm()
    assert session.state.value == "aborted"


def test_a_session_has_the_devices_of_its_rig_and_no_ball_to_roll(sim_rig_path, tmp_path):
    with session_of(sim_rig_path, tmp_path) as session:
        folder = session.arm()
        assert {type(device) for device in session.devices.values()} == {SimulatedDevice}
        assert (session.is_rehearsal, session.ball) == (False, None)
        session.start()
    assert json.loads((folder / "session.json").read_text(encoding="utf-8"))["rehearsal"] is False


def test_no_rig_file_can_name_a_stand_in(sim_rig_data, write_rig):
    for driver, more in (("rehearsal", {}), ("simulated", {"axes": 4}), ("simulated", {"trajectory": {"kind": "driven"}})):
        sim_rig_data["devices"]["ball"].update(driver=driver, **more)
        with pytest.raises(RigFileError):
            load_rig(write_rig(sim_rig_data))


# --- the ball ----------------------------------------------------------------------------------------------

class Clock:
    ns = 0

    def __call__(self):
        return self.ns


MATRICES = {
    "that of v0.3": [[0, 0.0349, 0], [0.0349, 0, 0], [0, 0, 0.05]],
    "another gain and signs": [[0, -0.0021, 0], [0.0018, 0, 0], [0, 0, -0.0007]],
    "two sensors at an angle": [[0.002, 0.0015, 0.002, 0.0015], [0.0013, -0.002, 0.0013, -0.002], [0.0009, 0, -0.0009, 0]],
}


@pytest.mark.parametrize("matrix", MATRICES.values(), ids=MATRICES)
@pytest.mark.parametrize("parts, speeds", [
    ((1, 0, 0), (FULL_SPEED, 0, 0)), ((-0.6, 0, 0), (-0.6 * FULL_SPEED, 0, 0)),
    ((0, 0.5, 0), (0, 0.5 * FULL_SPEED, 0)), ((0, 0, -1), (0, 0, -FULL_TURN)),
    # Forward and sideways together are no faster than one of them
    ((1, 1, 0.5), (FULL_SPEED / math.sqrt(2), FULL_SPEED / math.sqrt(2), FULL_TURN / 2))])
def test_the_ball_moves_the_animal_equally_fast_whatever_the_calibration(matrix, parts, speeds):
    clock = Clock()
    ball = Rolling(matrix, 50_000, clock)
    ball.reset()
    moved = [0.0, 0.0, 0.0]
    for _ in range(100):          # 5 s, with a word 20 times a second
        ball.drive(parts)
        clock.ns += 50_000_000
        counts, lick = ball.next()
        assert all(isinstance(count, int) for count in counts) and lick == 0
        moved = [way + sum(c * n for c, n in zip(row, counts)) for way, row in zip(moved, matrix)]
    # No further off than one count of each axis
    for way, speed, row in zip(moved, speeds, matrix):
        assert way == pytest.approx(5 * speed, abs=sum(map(abs, row)))


def test_the_ball_stops_half_a_second_after_the_last_word():
    clock = Clock()
    ball = Rolling(MATRICES["that of v0.3"], 50_000, clock)
    ball.reset()
    assert (ball.driver, ball.next()) == (None, ((0, 0, 0), 0))
    clock.ns += 50_000_000
    ball.drive((0.6, 0, 0))
    assert ball.driver == "keys"
    moved = 0
    for _ in range(30):
        clock.ns += 50_000_000
        moved += ball.next()[0][1] * 0.0349
    assert moved == pytest.approx(0.5 * 30, abs=0.0349) and ball.driver is None


def test_the_ball_counts_what_was_rolled_when_it_was_rolled():
    """However late the thread of the device asks: a sample has what its own time brought."""
    clock = Clock()
    ball = Rolling([[1e-3, 0, 0], [0, 1e-3, 0], [0, 0, 1e-3]], 50_000, clock)
    ball.reset()
    clock.ns = 20_000_000
    ball.drive((1, 0, 0))           # in the middle of the first sample
    clock.ns = 120_000_000
    ball.drive((0, 0, 0))           # and of the third
    clock.ns = 300_000_000          # the thread comes now, for all of them
    assert [round(ball.next()[0][0] * 1e-3, 2) for _ in range(5)] == [1.5, 2.5, 1.0, 0, 0]


def test_the_ball_turns_with_the_next_sample_by_all_that_the_mouse_has_turned():
    clock = Clock()
    ball = Rolling([[1e-3, 0, 0], [0, 1e-3, 0], [0, 0, 1e-3]], 50_000, clock)
    ball.reset()
    turned = []
    # A word that says nothing new, one that is missed, back again, and no more than a key that is let go
    for looks in ([0.3], [0.3], [], [7.0, 2.2], [2.2], [], [-1]):
        for look in looks:
            ball.drive((0, 0, 0), look)
        clock.ns += 50_000_000
        turned.append(ball.next()[0][2])
    assert turned == [300, 0, 0, 1900, 0, 0, -3200]
    ball.drive((1, 0, 1), -1.5)     # with keys besides
    clock.ns += 50_000_000
    assert ball.next()[0] == (2500, 0, -500 + round(1000 * FULL_TURN / 20))
    # What was said before the stream begins is no turn in it
    ball.drive((0, 0, 0), 4)
    ball.reset()
    assert ball.next()[0][2] == 0


def test_whoever_takes_the_mouse_takes_the_ball_from_the_walker():
    clock = Clock()
    ball = Rolling(MATRICES["that of v0.3"], 50_000, clock)
    ball.walk(True)
    ball.drive((0, 0, 0), 0.1)
    assert ball.driver == "keys"
    ball.walk(True)
    ball.drive((0, 0, 0), 0.1)      # a key that is let go: the mouse rests
    assert ball.driver == "walker"


def test_the_walker_gives_way_to_a_person_and_not_to_a_key_that_is_let_go():
    clock = Clock()
    ball = Rolling(MATRICES["that of v0.3"], 50_000, clock)
    ball.steer((1, 0, 0))
    assert ball.driver is None      # nobody has asked for it
    ball.walk(True)
    ball.steer((0.5, 0, 0.1))
    ball.drive((0, 0, 0))
    assert ball.driver == "walker"
    ball.drive((0, 0, 1))
    ball.steer((1, 0, 0))
    assert ball.driver == "keys" and [move.speeds for move in ball._moves][-1] == (0, 0, FULL_TURN)
    ball.walk(True)
    ball.walk(False)
    assert ball.driver is None


# --- over the link --------------------------------------------------------------------------------------------

def told(peer):
    return [m["data"] for m in peer.of("session.state")]


def drivers(peer):
    """Who was at the ball, each once."""
    return [driver for driver, _ in itertools.groupby(data.get("driver") for data in told(peer))]


def test_rehearsal_over_the_link_a_person_and_the_walker_roll_the_ball(run, real_rig, no_hardware, tmp_path):
    async def main():
        rig = rehearsed(load_rig(real_rig(HARDWARE[1])))
        async with running(rig, tmp_path) as (server, session, w, operator):
            async def beats(n, **drive):
                await send(w.ws, {"type": "heartbeat", "t": 1, "data": {"n": n, **({"drive": drive} if drive else {})}})

            def forward():
                """Of the samples that the motion worker has got so far, cm."""
                return sum(s["d"][0] for m in w.of("sample.batch") for s in m["data"]["samples"])

            assert all(data["rehearsal"] for data in told(operator) + told(w))
            # Nobody has asked for the walker yet
            await beats(0, by="walker", **AHEAD)
            await asyncio.sleep(0.2)
            assert (forward(), session.ball.driver) == (0, None)
            answers = [await operator.does({"walker": {"on": True}})]
            await w.until(lambda m: m["type"] == "session.state" and m["data"].get("driver") == "walker")
            await beats(1, by="walker", **{**AHEAD, "forward": 0.6})
            await asyncio.sleep(0.8)
            walked = forward()
            # A person at any window takes it over, and the walker hears of it at once
            answers.append(await operator.does({"drive": {**AHEAD, "forward": -1}}))
            await w.until(lambda m: m["type"] == "session.state" and m["data"].get("driver") == "keys")
            await beats(2, by="walker", **AHEAD)
            await asyncio.sleep(0.8)
            back = forward() - walked
            await beats(3, by="keys", **{**AHEAD, "turn": 1, "forward": 0})
            await operator.until(lambda m: m is operator.of("session.state")[-1] and m["data"].get("driver") == "keys")
            return session, w, operator, answers, walked, back

    session, w, operator, answers, walked, back = run(main())
    assert [outcome for outcome, _ in answers] == ["done", "done"]
    # 0.6 of 50 cm/s for half a second, and then nothing: nobody said it again
    assert walked == pytest.approx(15, abs=0.5) and back == pytest.approx(-25, abs=0.5)
    assert drivers(operator)[:3] == [None, "walker", "keys"] and drivers(w)[:3] == [None, "walker", "keys"]
    # Who let the walker go stands in the record. How somebody rolls the ball is in the samples, and nowhere else
    asked = [e["data"]["action"] for e in read_log(session.dir / EVENTS).records if e["kind"] == "command"]
    assert asked == [{"walker": {"on": True}}]
    assert "drive" not in (session.dir / "link.jsonl").read_text(encoding="utf-8")
    assert not any("port" in data for data in told(operator))


@pytest.mark.parametrize("name", ["sim", *HARDWARE])
def test_over_the_link_the_animal_turns_as_the_mouse_does(run, real_rig, sim_rig_path, no_hardware, tmp_path, name):
    """To within a minute of arc, also where a count of the rig is 3 degrees; and its calibration makes of the counts what
    moves the animal, to the last bit, as whoever reads the folder takes for granted."""
    rig = load_rig(sim_rig_path if name == "sim" else real_rig(name))

    async def main():
        async with running(rehearsed(rig), tmp_path) as (server, session, w, operator):
            looks = [0.01, 1.23456, 1.23456, -2.2]
            for n, look in enumerate(looks):
                drive = {"by": "keys", "forward": 0, "left": 0, "turn": 0, "look": look}
                await send(w.ws, {"type": "heartbeat", "t": 1, "data": {"n": n, "drive": drive}})
                await asyncio.sleep(0.15)
            return session, [s for m in w.of("sample.batch") for s in m["data"]["samples"]], w.of("error")

    session, samples, errors = run(main())
    assert errors == [] and sum(s["d"][2] for s in samples) == pytest.approx(-2.2, abs=3e-4)
    matrix = rig.calibration["ball"]["matrix"]
    for row in read_table(session.dir / SAMPLES).rows:
        raw = [row[f"raw_{j}_counts"] for j in range(len(matrix[0]))]
        assert (row["d_fwd_cm"], row["d_left_cm"], row["d_yaw_rad"]) == displacement(matrix, raw)


def test_in_a_session_only_the_animal_rolls_the_ball(run, sim_rig_path, tmp_path):
    async def main():
        async with running(sim_rig_path, tmp_path) as (server, session, w, operator):
            answers = [await operator.does(action) for action in ({"drive": AHEAD}, {"walker": {"on": True}})]
            looks_on = await (await monitor(server, None)).does({"drive": AHEAD})
            await send(w.ws, {"type": "heartbeat", "t": 1, "data": {"n": 0, "drive": {"by": "walker", **AHEAD}}})
            await send(w.ws, {"type": "heartbeat", "t": 1, "data": {"n": 1, "drive": {"by": "keys", **AHEAD, "look": 2.2}}})
            await w.through()
            await asyncio.sleep(0.2)
            assert not any(s["d"][2] for m in w.of("sample.batch") for s in m["data"]["samples"])
            return session, answers, looks_on, told(operator) + told(w), w.of("error")

    session, answers, looks_on, states, errors = run(main())
    assert answers == [("refused", NO_REHEARSAL)] * 2
    assert looks_on == ("refused", "This monitor may only look on: its hello did not bring the operator's token.")
    assert not any({"rehearsal", "driver"} & data.keys() for data in states)
    # A heartbeat like any other: the simulated ball of the rig goes on as its file says
    assert [e["data"]["code"] for e in errors] == ["bad_json"]   # which through() asks for
    assert [e["data"]["outcome"] for e in read_log(session.dir / EVENTS).records if e["kind"] == "command"] == ["refused"] * 3


def test_what_keeps_the_walker_is_recorded_and_told(run, sim_rig_path, tmp_path):
    async def main():
        async with running(rehearsed(load_rig(sim_rig_path)), tmp_path) as (server, session, w, operator):
            await w.poses(0)
            trouble = {"kind": "walker", "seq": 0, "epoch": 0, "t_dev_us": 50_000, "world": "hallway",
                       "trouble": "no_way", "zone": "reward", "gave_up": True}
            await send(w.ws, {"type": "event", "t": 1, "data": trouble})
            await operator.until(lambda m: any("event" in e for e in m["data"].get("events", ()))
                                 if m["type"] == "session.state" else False)
            return session, trouble, [e["event"] for m in told(operator) for e in m.get("events", ()) if "event" in e]

    session, trouble, events = run(main())
    assert events == [trouble]
    [row] = [e for e in read_log(session.dir / EVENTS).records if e["kind"] == "walker"]
    assert (row["src"], row["data"]) == ("motion", {"trouble": "no_way", "zone": "reward", "gave_up": True})


# --- its folder, and its process ------------------------------------------------------------------------------

def test_the_data_lie_among_the_rehearsals(sim_rig_path, tmp_path, monkeypatch):
    rig = replace(load_rig(sim_rig_path), data_root=tmp_path / "lab")
    there, why = placed(rehearsed(rig))
    assert (there.data_root, why) == (tmp_path / "lab" / "rehearsals", None) and there.data_root.is_dir()
    assert rehearsed(there) is there
    # Also for a rig whose sessions lie in a folder of this name: they are not to lie among each other
    for own in (tmp_path / "rehearsals" / "mice", tmp_path / "rehearsals"):
        assert rehearsed(replace(rig, data_root=own)).data_root == own / "rehearsals"

    # A computer without the drive of the rig: here a file has the name of the folder
    monkeypatch.setattr(rehearsal_module, "ELSEWHERE", tmp_path / "program")
    (tmp_path / "gone").write_text("")
    gone, why = placed(rehearsed(replace(rig, data_root=tmp_path / "gone" / "data")))
    assert gone.data_root == tmp_path / "program" / "rehearsals"
    assert "no place for" in why and str(gone.data_root) in why


def test_the_places_for_the_data_are_those_of_v03():
    from backend.src import rehearsal as of_v03
    assert (rehearsal_module.ELSEWHERE, rehearsal_module.HOLDS_NS / 1e9) == (of_v03.ELSEWHERE, of_v03.DRIVE_HOLDS_S)
    assert (FULL_SPEED, FULL_TURN) == (of_v03.FULL_SPEED, of_v03.FULL_TURN)


def test_the_program_that_moves_the_animal_knows_the_same_full_speed():
    text = (REPO / "src" / "rehearsal" / "port.ts").read_text(encoding="utf-8")
    assert float(re.search(r"FULL_SPEED = (\d+)", text)[1]) == FULL_SPEED
    assert math.radians(float(re.search(r"FULL_TURN = \((\d+) \* Math.PI\)", text)[1])) == pytest.approx(FULL_TURN)


@pytest.fixture
def process(runtimes, real_rig, tmp_path) -> Runtime:
    """The runtime's process, as the control window starts it for a rehearsal, with a rig that has hardware."""
    return runtimes(tmp_path / "data", "--rehearsal", rig=real_rig(HARDWARE[1]), start="now",
                    env={"THREEMAZE_OPERATOR_TOKEN": TOKEN})


def test_the_process_rehearses_and_says_where(process, tmp_path):
    said = json.loads(process.wait_for("Rig: ").removeprefix("Rig: "))
    assert (said["isSimulated"], said["problems"]) == (True, []) and {d["what"] for d in said["devices"]} == {"simulated"}
    assert Path(said["dataRoot"]) == tmp_path / "data" / "rehearsals"
    process.wait_for(": running")
    process.shutdown()
    assert process.exit_code() == 0
    record = json.loads((tmp_path / "data" / "rehearsals" / process.session / "session.json").read_text(encoding="utf-8"))
    assert (record["rehearsal"], record["status"], record["rig"]["name"]) == (True, "complete", "example-v03-rig")
    assert [p.name for p in (tmp_path / "data").iterdir()] == ["rehearsals"]


def test_a_rehearsal_has_no_animal(tmp_path, capsys):
    """Or its record would be taken for one of the animal, which has not run."""
    known = ["--rig", "rigs/sim.json", "--experiment", "e", "--world", "w", "--subject-file", str(tmp_path / "m12.json")]
    assert process_module.parse_args(known).subject_file
    with pytest.raises(SystemExit):
        process_module.parse_args([*known, "--rehearsal"])
    assert "a rehearsal has no animal" in capsys.readouterr().err


def test_a_failed_frame_clock_is_told_and_stops_no_rehearsal(run, sim_rig_path, tmp_path):
    failed = json.loads(CLOCK)
    failed["data"].update({"pass": False})

    async def main():
        runtime = InProcess(tmp_path)
        runtime.rig = rehearsed(replace(load_rig(sim_rig_path), data_root=tmp_path))
        done = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, json.dumps(failed))
        await runtime.until("running")
        runtime.request_shutdown(process_module.SHUTDOWN)
        await done
        await ws.close()
        return runtime.session

    session = run(main(), timeout=20)
    [alarm] = [a for a in session.alarms if a.get("code") == "frame_clock"]
    assert alarm["reason"].endswith("; a rehearsal runs all the same")
