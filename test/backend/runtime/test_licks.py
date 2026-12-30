"""Licks, from the device to the session folder and to a monitor: the table licks.tsv and the lick
columns of samples.tsv (docs/data-format-v1.md, section 3), the role `lick` of the rig file, how fine
the times are (device-v1.md, section 8.5), and the telemetry (protocol/v1/SPEC.md, section 7).

They come two ways: a v1 device times every edge itself and sends it in a line of its own; v0.3's
Teensy has a lick value in the line of every sample. The simulated devices log what they really did,
and that is what the session is held against. No task reacts to licks.
"""
import asyncio
import json
import time

import pytest

from fakeports import FedPort
from test_link import hello, join, serve
from test_serial_lines import HELLO_D, fed_device, golden_profile, accept_hello, parse_all, wait_for
from test_telemetry import state_message, telemetry_messages, worker
from threemaze.core.records import DeviceEvent, DeviceSample
from threemaze.devices.sim import frame
from threemaze.link.telemetry import Telemetry
from threemaze.link.validate import link_errors
from threemaze.record import FileWriter, RecordError, SessionRecorder, read_log, read_table
from threemaze.record.formats import LICKS, LICKS_SPEC, SAMPLES, samples_spec
from threemaze.runtime import Session, SessionError, TaskSource

#: Runs, licks twice as long as a sample or longer, and turns; at 250 samples a second
LICKING = {"kind": "segments", "segments": [
    {"durationS": 0.06, "forwardCmPerS": 11.168}, {"durationS": 0.02, "lick": 1},
    {"durationS": 0.03}, {"durationS": 0.008, "lick": 1, "yawDegPerS": 45}, {"durationS": 0.004}]}


# --- the recorder ----------------------------------------------------------------------------------

def a_sample(seq, licks=()):
    return DeviceSample(seq, 4000 * (seq + 1), 4000, (0, 16, 0), (0.5584, 0.0, 0.0), 0, 0, 7, licks)


def an_edge(seq, level, channel=0, t_dev_us=5000):
    return DeviceEvent("lick", t_dev_us, seq, 7, channel=channel, level=level)


def test_the_recorder_writes_one_row_per_edge_and_the_values_beside_each_sample(tmp_path):
    recorder = SessionRecorder(FileWriter(tmp_path), n_axes=3, n_licks=2)
    recorder.lick(an_edge(0, 1, channel=1, t_dev_us=3100))
    recorder.sample(a_sample(0, (0, 1)))
    recorder.lick({"seq": None, "t_dev_us": 9000, "t_host_ns": 8, "channel": 1, "level": 0})
    recorder.close()
    assert (tmp_path / LICKS).read_text().splitlines() == [
        "seq\tt_dev_us\tt_host_ns\tchannel\tlevel", "0\t3100\t7\t1\t1", "\t9000\t8\t1\t0"]
    assert read_table(tmp_path / LICKS).rows == [
        {"seq": 0, "t_dev_us": 3100, "t_host_ns": 7, "channel": 1, "level": True},
        {"seq": None, "t_dev_us": 9000, "t_host_ns": 8, "channel": 1, "level": False}]
    table = read_table(tmp_path / SAMPLES)
    assert table.columns[-2:] == ["lick_0", "lick_1"] and tuple(table.columns) == samples_spec(3, 2).names
    assert (table.rows[0]["lick_0"], table.rows[0]["lick_1"]) == (0, 1)


def test_a_rig_that_records_no_licks_has_no_table_that_could_say_so(tmp_path):
    """An empty one would read as if the animal had never licked."""
    recorder = SessionRecorder(FileWriter(tmp_path), n_axes=3)
    recorder.sample(a_sample(0, (1,)))
    with pytest.raises(RecordError, match="lick channel 0: the device has 0"):
        recorder.lick(an_edge(0, 1))
    recorder.close()
    assert not (tmp_path / LICKS).exists()
    assert read_table(tmp_path / SAMPLES).columns == list(samples_spec(3).names)


@pytest.mark.parametrize("record, says", [
    (lambda r: r.lick(an_edge(0, 1, channel=2)), "lick channel 2: the device has 2"),
    (lambda r: r.lick(an_edge(0, 2)), "level: 2 is not an integer from 0 up to 1"),
    (lambda r: r.lick(an_edge(0, 1, t_dev_us=-1)), "t_dev_us: -1"),
    (lambda r: r.sample(a_sample(0)), r"licks needs 2 values, not \(\)"),
    (lambda r: r.sample({**{n: 0 for n in ("seq", "t_dev_us", "t_host_ns", "dt_us", "gap", "flags")},
                         "raw": [0, 0, 0], "d": [0, 0, 0]}), "no licks")])
def test_what_is_no_lick_is_refused(tmp_path, record, says):
    recorder = SessionRecorder(FileWriter(tmp_path), n_axes=3, n_licks=2)
    with pytest.raises(RecordError, match=says):
        record(recorder)
    recorder.close()
    assert read_table(tmp_path / LICKS).rows == []


# --- a v1 device: an edge of its own ----------------------------------------------------------------

def test_the_level_of_each_channel_is_that_at_the_end_of_the_window():
    """Section 4.4: 0 at the start. A contact that begins and ends within a window is in the edges only,
    and an edge that comes after the line of its window counts from the next one on (D9)."""
    profile = golden_profile()
    accept_hello(profile, frame("H,threemaze-device,1.0,ball-01,4000,4,lick=2").decode())
    assert profile.lick_channels == 2 and profile.record()["lick_timing"] == "edge"
    zeros = "0,0,0,0"
    lines = [f"S,0,4000,4000,0,{zeros}", "L,1,5000,1", f"S,1,8000,4000,0,{zeros}", "L,0,8100,1",
             "L,0,8900,0", f"S,2,12000,4000,0,{zeros}", "L,1,13000,0", "L,0,13500,1",
             f"S,3,16000,4000,0,{zeros}", "L,1,15000,1", f"S,4,20000,4000,0,{zeros}",
             "L,0,21000,0", "Z,5,21500"]
    profile.begin_stream()
    records = parse_all(profile, [frame(line) for line in lines])
    assert [s.licks for s in records if isinstance(s, DeviceSample)] == [(0, 0), (0, 1), (0, 1), (1, 0),
                                                                         (1, 1)]
    assert [(e.seq, e.t_dev_us, e.channel, e.level) for e in records if isinstance(e, DeviceEvent)] == [
        (1, 5000, 1, 1), (2, 8100, 0, 1), (2, 8900, 0, 0), (3, 13000, 1, 0), (3, 13500, 0, 1),
        (4, 15000, 1, 1), (None, 21000, 0, 0)]
    assert profile.counters["late_events"] == 1
    profile.begin_stream()
    [again] = parse_all(profile, [frame(f"S,0,4000,4000,0,{zeros}")])
    assert again.licks == (0, 0)


@pytest.mark.parametrize("end", ["stop report", "silence", "cable"])
def test_a_lick_after_the_last_sample_is_kept_however_the_stream_ends(tmp_path, end):
    """No sample follows it, so its row names none."""
    hello_lick = frame("H,threemaze-device,1.0,d,4000,3,lick=1") + b"\n"
    port, got = FedPort(answers={b"hello*92\n": hello_lick}), []
    device = fed_device(tmp_path, port, on_batch=lambda name, records: got.extend(records))
    device.open()
    device.start()
    port.feed(frame("S,0,4000,4000,0,0,0,0") + b"\n", frame("L,0,5000,1") + b"\n")
    wait_for(lambda: device.profile.counters["lines"] == 3)
    if end == "stop report":
        port.answers[b"stop*A5\n"] = frame("Z,1,6000") + b"\n"
    elif end == "cable":
        port.is_open = False                       # its next read raises an error
        wait_for(lambda: device.fault)
    device.stop()
    device.close()
    assert [(e.seq, e.t_dev_us, e.level) for e in got if isinstance(e, DeviceEvent)] == [(None, 5000, 1)]


def test_two_edges_alike_say_that_the_one_between_them_was_damaged():
    """The page on the data format tells it so to whoever counts licks."""
    profile = golden_profile()
    accept_hello(profile, frame("H,threemaze-device,1.0,ball-01,4000,4,lick=1").decode())
    lines = [frame(line) for line in ("L,0,1000,1", "S,0,4000,4000,0,0,0,0,0", "L,0,5000,0",
                                      "S,1,8000,4000,0,0,0,0,0", "L,0,9000,1", "S,2,12000,4000,0,0,0,0,0")]
    lines[2] = lines[2].replace(b"5000", b"5001")
    profile.begin_stream()
    records = parse_all(profile, lines)
    assert [(r.t_dev_us, r.level) for r in records if isinstance(r, DeviceEvent)] == [(1000, 1), (9000, 1)]
    assert profile.counters["crc_errors"] == 1


def test_a_device_without_a_lick_channel_cannot_serve_the_role(tmp_path, sim_rig_data, write_rig,
                                                               monkeypatch):
    """Only the hello says whether a v1 device has one. The session is not armed: its folder would say
    that the animal never licked."""
    sim_rig_data["devices"] = {"ball": {"driver": "serial_lines", "port": "loop://", "profile": "v1",
                                        "periodUs": 4000}}
    sim_rig_data["bindings"] = {"motion": "ball", "lick": "ball"}
    sim_rig_data["calibration"] = {"ball": {"matrix": [[0, 1, 0], [1, 0, 0], [0, 0, 1]]}}
    port = FedPort(answers={b"hello*92\n": HELLO_D})
    monkeypatch.setattr("threemaze.devices.serial_lines.SerialLinesDevice.open_port", lambda self: port)
    session = Session()
    session.configure(write_rig(sim_rig_data), data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "test-task"))
    with pytest.raises(SessionError, match=r"takes licks from the device 'ball' \(bindings.lick\), but its"
                                           " hello declares no lick channel: .* never licked"):
        session.arm()


# --- a whole session, both ways ----------------------------------------------------------------------

def licking_rig(data, profile, binds=True):
    """rigs/sim.json at 250 samples a second with a ball that licks, or v0.3's Teensy in its place."""
    ball = {"driver": "simulated", "deviceId": "ball", "periodUs": 4000, "trajectory": LICKING,
            "sensor": {"cmPerCount": 0.0349, "radPerCount": 0.05},
            **({"lick": 1} if profile == "v1" else {"profile": profile})}
    data["devices"]["ball"] = ball
    if binds:
        data["bindings"]["lick"] = "ball"
    return data


def run_until(session, condition):
    session.set_task(TaskSource("declarative", "test-task"))
    session.arm()
    session.start()
    wait_for(condition)
    session.stop()
    return json.loads((session.dir / "session.json").read_text(encoding="utf-8"))["devices"]["ball"]


@pytest.mark.parametrize("profile, timing", [("v1", "edge"), ("legacy-v0.3", "sample")])
def test_every_edge_of_a_session_is_in_its_folder(sim_rig_data, write_rig, tmp_path, profile, timing):
    """Held against the log of the simulated device, which knows when it licked. The contact with which
    the session begins, if there is one, is an onset at its first sample."""
    session = Session()
    session.configure(write_rig(licking_rig(sim_rig_data, profile)), data_root=tmp_path / "data")
    ball = run_until(session, lambda: session.devices["ball"].profile.stats["lick_edges"] >= 12)
    assert ball["roles"] == ["motion", "lick"] and ball["lick_timing"] == timing
    samples, licks = (read_table(session.dir / name).rows for name in (SAMPLES, LICKS))
    first, last = samples[0]["t_dev_us"], samples[-1]["t_dev_us"]
    rows = [(r["t_dev_us"], r["level"], r["channel"]) for r in licks if r["seq"] is not None]
    done = [(r["t_dev_us"], bool(r["level"]), 0)
            for r in read_log(session.dir / "sim" / "ball.jsonl").records if r["event"] == "lick"]
    inside = [edge for edge in done if first < edge[0] <= last]
    before = [level for t, level, _ in done if t <= first and level]
    assert len(rows) >= 11 and rows[-len(inside):] == inside
    assert len(rows) - len(inside) == (1 if before and samples[0]["lick_0"] else 0)
    # Onset and offset take turns, and with its sample each says when it was: at its end, or before it
    assert [level for _, level, _ in rows] == [k % 2 == 0 for k in range(len(rows))]
    by_seq = {s["seq"]: s for s in samples}
    for row in licks:
        if row["seq"] is not None:
            late = by_seq[row["seq"]]["t_dev_us"] - row["t_dev_us"]
            assert late == (2000 if profile == "v1" else 0)     # the simulated v1 device: mid-window
            assert by_seq[row["seq"]]["t_host_ns"] >= row["t_host_ns"]
    # The value beside every sample is what the edges up to it say
    edges, level = {r["seq"]: r["level"] for r in licks}, False
    for s in samples:
        level = edges.get(s["seq"], level)
        assert s["lick_0"] == level, s["seq"]


def test_the_lick_value_of_todays_teensy_is_recorded_as_it_was_sent(tmp_path, sim_rig_data, write_rig,
                                                                    monkeypatch):
    """Rule L6. Nobody has seen field 10 of the real device yet: should it count or be a voltage, the
    column still has it, and the edges say where it left 0 and came back."""
    from threemaze.devices.sim.model import LegacySimDevice
    real, values = LegacySimDevice._lines, (0, 3, 512, -1, 0, 0, 7)

    def odd(device, k, t_us, counts, lick):
        return real(device, k, t_us, counts, values[k % len(values)])

    monkeypatch.setattr(LegacySimDevice, "_lines", odd)
    session = Session()
    session.configure(write_rig(licking_rig(sim_rig_data, "legacy-v0.3")), data_root=tmp_path / "data")
    run_until(session, lambda: session.devices["ball"].profile.counters["samples"] >= 30)
    lines = [line.split(b"\t")[1].split(b",") for line in
             (session.dir / "raw" / "ball.tsv").read_bytes().splitlines() if not line.startswith(b"#")]
    sent = {int(fields[0]): int(fields[10]) for fields in lines if len(fields) == 13}   # the last is cut
    recorded = {s["t_dev_us"]: s["lick_0"] for s in read_table(session.dir / SAMPLES).rows}
    assert recorded.items() <= sent.items() and set(recorded.values()) == set(values)
    licks = read_table(session.dir / LICKS).rows
    assert licks and all((recorded[row["t_dev_us"]] != 0) == row["level"] for row in licks)


@pytest.mark.parametrize("profile", ["v1", "legacy-v0.3"])
def test_the_rig_file_says_whether_licks_are_recorded(sim_rig_data, write_rig, tmp_path, profile):
    session = Session()
    session.configure(write_rig(licking_rig(sim_rig_data, profile, binds=False)), data_root=tmp_path / "data")
    ball = run_until(session, lambda: session.devices["ball"].profile.stats["lick_edges"] >= 2)
    assert ball["roles"] == ["motion"] and not (session.dir / LICKS).exists()
    assert "lick_0" not in read_table(session.dir / SAMPLES).columns
    assert session.unrecorded_samples == 0            # what it does not ask for is no fault either


def test_an_edge_the_recorder_refuses_costs_nothing_else(sim_rig_data, write_rig, tmp_path):
    """Of a device whose clock says that the lick was before its clock began. An edge of an external
    frame clock, which comes the same way, is no lick."""
    session = Session()
    session.configure(write_rig(licking_rig(sim_rig_data, "v1")), data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "test-task"))
    folder = session.arm()
    session.devices["ball"].ctx.on_batch("ball", [
        an_edge(0, 1, t_dev_us=-20), a_sample(0, (1,)), DeviceEvent("frame", 6000, 1, 7, count=1),
        an_edge(1, 0), a_sample(1, (0,))])
    session.abort("test over")
    assert [r["seq"] for r in read_table(folder / LICKS).rows] == [1]
    assert [r["seq"] for r in read_table(folder / SAMPLES).rows] == [0, 1]
    [warning] = [e["data"] for e in read_log(folder / "events.jsonl").records if e["kind"] == "warning"]
    assert warning["code"] == "lick_not_recorded" and warning["seq"] == 0


# --- what a monitor is told ----------------------------------------------------------------------------

def test_telemetry_counts_contacts_and_says_whether_there_is_one_now():
    t = Telemetry(4000, records_licks=True)

    def told(*edges):
        t.on_licks(an_edge(0, level, channel=channel) for channel, level in edges)
        snapshot = t.snapshot(0)
        assert link_errors(state_message(snapshot)) == []
        return snapshot["licks"]["count"], snapshot["licks"]["level"]

    assert told() == (0, 0) and told((0, 1)) == (1, 1) and told((1, 1)) == (2, 1)
    assert told((0, 0)) == (2, 1) and told((1, 0)) == (2, 0) and told((0, 1), (0, 0)) == (3, 0)
    silent = Telemetry(4000)
    silent.on_licks([an_edge(0, 1)])
    assert "licks" not in silent.snapshot(0)              # nobody says that there was none
    for wrong in ({"count": 1}, {"count": 1, "level": 2}, {"count": -1, "level": 0}):
        assert link_errors(state_message({"licks": wrong})) != []


@pytest.mark.parametrize("clock", ["us_clock", "none"])
def test_a_monitor_is_told_no_losses_of_a_device_that_cannot_show_them(run, sim_rig_data, write_rig,
                                                                       tmp_path, clock):
    """v0.3's Teensy without a clock: 0 samples lost would be a figure that nobody measured."""
    sim_rig_data["devices"]["ball"] = {"driver": "serial_lines", "port": "loop://", "periodUs": 50_000,
                                       "profile": "legacy-v0.3", "time": clock}

    async def main():
        server, _ = await serve(None, tmp_path, rig=write_rig(sim_rig_data))
        await server.close()
        return server.telemetry.snapshot(0)

    told = run(main())
    assert ({"seq_gaps", "samples_lost"} <= told.keys()) == (clock == "us_clock") and told["samples"] == 0


@pytest.mark.parametrize("binds", [True, False])
def test_a_monitor_sees_the_licks_of_a_running_session(run, sim_rig_data, write_rig, tmp_path, binds):
    async def main():
        server, session = await serve(None, tmp_path, rig=write_rig(
            licking_rig(sim_rig_data, "legacy-v0.3", binds)))
        await asyncio.to_thread(session.arm)
        monitor, _, _ = await join(server.url, hello(role="monitor", rid="m1"))
        ws, _, _ = await join(server.url)
        poses = asyncio.create_task(worker(ws))
        await asyncio.to_thread(session.start)
        told, until = [], time.monotonic() + 20
        while time.monotonic() < until:
            told += [data["telemetry"] for _, data in await telemetry_messages(monitor, 0.25)]
            if told and told[-1]["samples"] > 100 and told[-1].get("licks", {"count": 9})["count"] >= 3:
                break
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(poses, 10)
        await monitor.close()
        await server.close()
        return session, told

    session, told = run(main(), timeout=60)
    if not binds:
        assert not any("licks" in telemetry for telemetry in told)
        return
    counts = [telemetry["licks"]["count"] for telemetry in told]
    onsets = sum(row["level"] for row in read_table(session.dir / LICKS).rows)
    assert counts == sorted(counts) and 3 <= counts[-1] <= onsets
    assert {telemetry["licks"]["level"] for telemetry in told} <= {0, 1}


def test_the_device_api_says_how_many_channels_there_are(tmp_path):
    device = fed_device(tmp_path, FedPort(answers={b"hello*92\n": HELLO_D}))
    assert device.lick_channels == 0
    device.open()
    assert device.lick_channels == 0 and "lick" in device.roles(device.config)
    device.close()
    assert [column.name for column in LICKS_SPEC.columns][-1] == "level"
