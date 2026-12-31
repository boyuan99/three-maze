"""The driver nidaq_ao (threemaze/devices/nidaq_ao.py): a valve on an analog output of an NI card.

The card is the end-to-end bench's stand-in (test/e2e/sim/threemaze_sim/daq.py), which writes down
when it was given each voltage; one with a clock of its own puts out what it was given by its own
time. No real card is touched: nidaqmx.Task and nidaqmx.system.Device are replaced before anything
is opened.

How exact a pulse is that the computer times is tested with a clock and a sleep of the test's own.
What came out on a real one is in docs/rig-file-v1.md.
"""
import contextlib
import inspect
import json
import logging
import os
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

import jsonschema
import nidaqmx
import nidaqmx.system
import pytest
from nidaqmx.errors import DaqError
from nidaqmx.task._timing import Timing
from nidaqmx.task.collections import AOChannelCollection
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

from conftest import REPO, SIM_DIR
from test_process import hello
from threemaze.api import DeviceContext, DeviceError
from threemaze.config import RigFileError, load_rig
from threemaze.devices import nidaq_ao
from threemaze.devices.nidaq_ao import NiAnalogOutput
from threemaze.record import read_log
from threemaze.record.formats import COMMANDS
from threemaze.runtime import Session, TaskSource
from threemaze_sim import daq, runtime, simlog

ENTRY = {"driver": "nidaq_ao", "device": "Dev1", "channel": "ao0", "openV": 5, "closedV": 0}


class Clock:
    now_ns = staticmethod(time.perf_counter_ns)


class Card:
    """The stand-in, and what its log says of the output."""

    def __init__(self, path, monkeypatch, mode):
        self.path = path
        monkeypatch.setattr(runtime, "settings", SimpleNamespace(daq_mode=mode))
        monkeypatch.setattr(runtime, "daq_log", simlog.JsonlLog(str(path)))
        monkeypatch.setattr(nidaqmx, "Task", daq.SimTask)
        monkeypatch.setattr(nidaqmx.system, "Device", daq.SimCard)

    def log(self, *events):
        return read(self.path, *events)

    def voltages(self):
        return voltages(self.path)


def read(path, *events):
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    return [r for r in map(json.loads, lines) if not events or r["event"] in events]


def voltages(path):
    """[(t in s, volts), ...]: every change of the output, by the card. What it puts out by its own
    clock goes on without the program, unless that stops it."""
    out = []
    for r in read(path):
        if r["event"] == "write" and r["n"] == 1:
            out.append((r["t"], r["value"]))
        elif r["event"] == "generate":
            out += [(r["t"] + i / r["rate"], volts) for i, volts in enumerate(r["samples"])
                    if i == 0 or volts != r["samples"][i - 1]]
        elif r["event"] in ("stop", "close"):
            out = [(t, volts) for t, volts in out if t <= r["t"]]
    return [change for i, change in enumerate(out) if i == 0 or change[1] != out[i - 1][1]]


@pytest.fixture
def card(tmp_path, monkeypatch):
    return lambda mode="ok": Card(tmp_path / "daq.jsonl", monkeypatch, mode)


@pytest.fixture
def valve(tmp_path):
    made = []

    def make(clock=None, **changes):
        device = NiAnalogOutput("valve", {**ENTRY, **changes}, DeviceContext(
            clock=clock or Clock(), session_dir=tmp_path, rig_dir=tmp_path))
        made.append(device)
        device.open()
        return device
    yield make
    for device in made:
        device.close()


BOTH = pytest.mark.parametrize("mode", ["ok", "clocked"])


# --- the card is opened ---------------------------------------------------------------------------

@BOTH
@pytest.mark.parametrize("open_v, closed_v", [(5, 0), (0, 5), (3.3, -1)])
def test_ni_the_output_has_the_closed_voltage_before_anything_else(card, valve, mode, open_v,
                                                                  closed_v):
    """A session that was killed may have left the valve open. Until a reward is given nothing else
    than the closed voltage goes there, also when the card shows whether it can end a pulse."""
    c = card(mode)
    device = valve(openV=open_v, closedV=closed_v)
    first = c.log("write", "generate", "write_error")[0]
    assert (first["event"], first["value"], first["channel"]) == ("write", closed_v, "Dev1/ao0")
    assert c.voltages() == [(first["t"], closed_v)]
    channels = {(r["channel"], r["min_val"], r["max_val"]) for r in c.log("add_channel")}
    assert channels == {("Dev1/ao0", min(open_v, closed_v), max(open_v, closed_v))}
    described = device.describe()
    assert (described["output"], described["card"], described["output_timing"]) == (
        "Dev1/ao0", *(("USB-6001", "hardware") if mode == "clocked" else ("USB-6008", "software")))
    assert len(c.log("generate")) == (mode == "clocked")
    device.close()
    assert c.log("close")[-1]["value_at_close"] == closed_v    # which the output keeps


@pytest.mark.parametrize("mode, breaks, says", [
    ("missing", None, "Could not find an installation of NI-DAQmx. Please ensure that NI-DAQmx is"
                      " installed on this machine or contact National Instruments for support"),
    ("ok", DaqError("Device identifier is invalid.\nDevice Specified: Dev1\n\nStatus Code: -200220",
                    -200220), "Device identifier is invalid (this computer has Dev2, Dev3)"),
])
def test_ni_a_card_that_cannot_be_used_is_told_in_one_line(card, valve, monkeypatch, mode, breaks,
                                                          says):
    """With the output as the rig file names it, and what there is instead."""
    def write(self, *args, **kwargs):
        raise breaks

    card(mode)
    if breaks:
        monkeypatch.setattr(daq.SimTask, "write", write)
        monkeypatch.setattr(nidaqmx.system.System, "local", lambda: SimpleNamespace(
            devices=SimpleNamespace(device_names=["Dev2", "Dev3"])))
    with pytest.raises(DeviceError) as excinfo:
        valve()
    assert str(excinfo.value) == f"device 'valve': the output Dev1/ao0 cannot be used: {says}"


def test_ni_nobody_imports_nidaqmx_unless_a_rig_file_names_the_driver():
    """It takes a second, and other rigs have no use for it."""
    code = ("import sys, threemaze.runtime.process\n"
            "from threemaze.config import load_rig\n"
            "load_rig('rigs/sim.json')\n"
            "print('nidaqmx' in sys.modules, 'numpy' in sys.modules)")
    done = subprocess.run([sys.executable, "-c", code], cwd=REPO, capture_output=True, text=True,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=60)
    assert done.stdout.split() == ["False", "False"], done.stderr


def test_ni_the_stand_in_takes_the_calls_that_nidaqmx_takes():
    """Otherwise a mistake in a call would show only at the rig."""
    def names(function):
        return [p.name for p in inspect.signature(function).parameters.values()]

    for name in ("write", "start", "close", "is_task_done"):
        assert names(getattr(daq.SimTask, name)) == names(getattr(daq_task(), name)), name
    assert names(daq._Timing.cfg_samp_clk_timing) == names(Timing.cfg_samp_clk_timing)
    assert names(daq._ChannelCollection.add_ao_voltage_chan) == names(
        AOChannelCollection.add_ao_voltage_chan)
    assert isinstance(inspect.getattr_static(Timing, "samp_clk_rate"), property)
    real = nidaqmx.system.device.Device
    for name in ("ao_samp_clk_supported", "ao_max_rate", "product_type"):
        assert isinstance(inspect.getattr_static(real, name), property)
        assert isinstance(inspect.getattr_static(daq.SimCard, name), property)


def daq_task():
    from nidaqmx.task._task import Task
    return Task


# --- pulses ---------------------------------------------------------------------------------------

def test_ni_a_pulse_of_the_cards_own_clock_needs_nothing_more_from_the_computer(card, valve):
    """It gets the closed voltage together with the open one, before the valve opens. It cannot make
    every rate, so the pulse is as long as the one that it makes, and the record says that."""
    c = card("clocked")
    device = valve()
    device.fire(1, 70_003)
    pulse = device.outcome()
    given = c.log("generate")[-1]
    assert given["samples"] == [5.0] * 100 + [0.0]
    assert pulse.width_us == round(100 / given["rate"] * 1e6) == 70_005
    assert (pulse.outcome, pulse.timing, pulse.is_closed) == ("done", "hardware", True)
    assert 0 <= pulse.times["t_on_ns"] / 1e9 - given["t"] < 60
    assert [r["event"] for r in c.log("write", "generate")] == [   # closed, a trial, and the pulse
        "write", "write", "generate", "write", "generate"]
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0]


def test_ni_a_pulse_that_was_over_before_the_closing_came_has_the_cards_own_length(card, valve):
    """The whole program has stood still over its end, and the guard is back before whoever waits."""
    card("clocked")
    device = valve()
    device.fire(1, 20_000)
    time.sleep(0.2)
    device.safe_state()
    pulse = device.outcome()
    assert (pulse.outcome, pulse.width_us, pulse.timing) == ("done", pytest.approx(20_000, abs=50), "hardware")


@pytest.mark.parametrize("width_us, n", [(300, 1), (5_000, 25), (20_000, 100), (5_000_000, 100)])
def test_ni_a_pulse_has_no_more_samples_than_the_card_can_put_out(card, valve, width_us, n):
    """The stand-in's card does 5,000 a second. A few hundred at most fit into the memory of any."""
    c = card("clocked")
    device = valve()
    device.fire(1, width_us)
    given = c.log("generate")[-1]
    assert given["samples"] == [5.0] * n + [0.0]
    assert n / given["rate"] == pytest.approx(width_us / 1e6, rel=1e-4)
    device.safe_state()
    device.outcome()


class SlowSleep:
    """Time that only passes when somebody asks for it or sleeps, and a sleep that takes 0.7 ms too
    long, as that of a busy computer."""

    def __init__(self, monkeypatch):
        self.t = 1_000_000_000
        self.naps = []
        monkeypatch.setattr(nidaq_ao.time, "sleep", self.sleep)

    def now_ns(self):
        self.t += 1000
        return self.t

    def sleep(self, seconds):
        self.naps.append(seconds)
        self.t += round(seconds * 1e9) + 700_000


@pytest.mark.parametrize("width_us", [500, 2_000, 70_000, 3_000_000])
def test_ni_a_pulse_that_the_computer_times_ends_within_a_few_microseconds(card, valve, monkeypatch,
                                                                          width_us):
    """Whatever its sleep adds: it does not sleep to the end. v0.3's 70 ms lasted 47 to 78 ms."""
    c, clock = card(), SlowSleep(monkeypatch)
    writes = []
    device = valve(clock)
    write = daq.SimTask.write
    monkeypatch.setattr(daq.SimTask, "write", lambda self, data, **options: (
        writes.append((clock.t, data)), write(self, data, **options))[1])
    device.fire(1, width_us)
    pulse = device.outcome()
    assert [data for _, data in writes] == [[5.0], [0.0]]
    (on, _), (off, _) = writes
    assert 0 <= (off - on) / 1000 - width_us < 10
    assert (pulse.outcome, pulse.timing) == ("done", "software")
    assert pulse.width_us == pytest.approx(width_us, abs=10)
    assert pulse.times == {"t_on_ns": device._given.on_ns, "t_off_ns": device._given.off_ns}
    assert max(clock.naps, default=0) <= 0.005     # so the end of a session is noticed at once
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0]


def test_ni_the_first_pulse_of_a_session_is_no_shorter_than_the_others(card, valve, monkeypatch):
    """A real card takes many milliseconds to make a task, and longer for the first voltage of one
    than for the next. All of that has to be over before the valve opens."""
    c, clock = card(), SlowSleep(monkeypatch)
    make, write, writes, used = daq.SimTask.__init__, daq.SimTask.write, [], set()

    def make_slowly(self, *args, **kwargs):
        clock.t += 15_000_000
        make(self, *args, **kwargs)

    def write_slowly(self, data, **options):
        clock.t += 500_000 if self in used else 6_000_000
        used.add(self)
        writes.append((clock.t, data))
        return write(self, data, **options)

    monkeypatch.setattr(daq.SimTask, "__init__", make_slowly)
    monkeypatch.setattr(daq.SimTask, "write", write_slowly)
    device = valve(clock)
    for cmd_id in (1, 2):
        device.fire(cmd_id, 70_000)
        assert device.outcome().width_us == pytest.approx(70_000, abs=10)
        (on, volts), (off, _) = writes[-2:]
        assert volts == [5.0] and 0 <= (off - on) / 1000 - 70_000 < 10
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0, 5.0, 0.0]


def test_ni_the_interpreters_turns_are_short_only_at_the_end_of_a_pulse(card, valve, monkeypatch):
    """Longer ones would end it late, and short ones all the time hold up the samples."""
    card()
    clock, normal, turns = SlowSleep(monkeypatch), sys.getswitchinterval(), []

    def sleep(seconds):
        turns.append((clock.t, sys.getswitchinterval()))
        clock.sleep(seconds)

    monkeypatch.setattr(nidaq_ao.time, "sleep", sleep)
    device = valve(clock)
    device.fire(1, 200_000)
    ends = clock.t + 200_000_000
    assert device.outcome().outcome == "done"
    left_ms = [(ends - t) / 1e6 for t, turn in turns if turn < normal]
    assert 4 < max(left_ms) <= 6 and len(turns) > 10 * len(left_ms)
    assert sys.getswitchinterval() == normal


@BOTH
def test_ni_the_closing_ends_a_pulse_at_once(card, valve, mode):
    c = card(mode)
    device = valve()
    device.fire(1, 60_000_000)
    outcome = []
    ends = threading.Thread(target=lambda: outcome.append(device.outcome()))
    ends.start()
    time.sleep(0.02)
    device.safe_state()
    ends.join(20)
    [pulse] = outcome
    [_, (on, _), (off, volts)] = c.voltages()
    assert volts == 0.0 and 0.02 <= off - on < 30
    assert (pulse.outcome, pulse.timing, pulse.is_closed) == ("done", "software", True)
    assert pulse.width_us < 30_000_000        # by which the runtime sees that it was cut short
    # By the session's clock, before and behind the two calls of the card
    assert pulse.times["t_on_ns"] / 1e9 >= on and pulse.times["t_off_ns"] / 1e9 >= off
    device.safe_state()      # idempotent, and nothing to do once it is closed
    device.close()
    device.safe_state()
    with pytest.raises(DeviceError, match="is not open"):
        device.fire(2, 1000)
    assert c.voltages()[-1][1] == 0.0


def test_ni_a_pulse_that_the_closing_has_ended_was_open_until_then(card, valve, monkeypatch):
    """However long it takes until somebody asks what came of it."""
    c, clock = card(), SlowSleep(monkeypatch)
    device = valve(clock)
    device.fire(1, 70_000)
    clock.t += 3_000_000
    device.safe_state()
    n = len(c.log("write"))
    clock.t += 500_000_000
    pulse = device.outcome()
    assert (pulse.outcome, pulse.width_us) == ("done", pytest.approx(3000, abs=20))
    assert len(c.log("write")) == n


# --- a card that does not do as it is told --------------------------------------------------------

def broken(monkeypatch, volts, times):
    """The card refuses to put out this voltage so often (None: always)."""
    write, left = daq.SimTask.write, [times]

    def refuse(self, data, **options):
        if volts in data and len(data) == 1 and left[0] != 0:
            left[0] = None if left[0] is None else left[0] - 1
            raise DaqError("The device has been removed.\nStatus Code: -201003", -201003)
        return write(self, data, **options)

    monkeypatch.setattr(daq.SimTask, "write", refuse)
    return left


@BOTH
def test_ni_a_valve_that_does_not_close_is_told_again_and_again(card, valve, monkeypatch, mode):
    """With a new task each time: a card that was unplugged for a moment takes no old one."""
    c = card(mode)
    device = valve()
    left = broken(monkeypatch, 0.0, 2)
    device.fire(1, 60_000_000 if mode == "clocked" else 1000)
    device.safe_state() if mode == "clocked" else None
    pulse = device.outcome()
    assert pulse.is_closed and left == [0]
    assert c.voltages()[-1][1] == 0.0
    left[0] = 2
    device.safe_state()
    left[0] = None
    with pytest.raises(DeviceError, match="^device 'valve': the card did not take the voltage that"
                                          " closes the valve: The device has been removed$"):
        device.safe_state()


def test_ni_nobody_knows_whether_a_valve_is_closed_that_the_card_did_not_close(card, valve,
                                                                              monkeypatch):
    c = card()
    device = valve()
    left = broken(monkeypatch, 0.0, None)
    device.fire(1, 1000)
    pulse = device.outcome()
    assert (pulse.outcome, pulse.width_us, pulse.is_closed) == ("failed", None, False)
    assert pulse.reason == ("the card did not take the voltage that closes the valve: The device"
                            " has been removed")
    assert c.voltages()[-1][1] == 5.0
    left[0] = 0          # it is back
    device.safe_state()
    assert c.voltages()[-1][1] == 0.0


@pytest.mark.parametrize("fault", ["never ends", "breaks off"])
def test_ni_a_pulse_that_the_card_does_not_end_is_ended_here(card, valve, monkeypatch, fault):
    c = card("clocked")
    device = valve()
    monkeypatch.setattr(nidaq_ao, "PATIENCE_NS", 1_000_000)

    def is_task_done(self):
        if fault == "breaks off":
            raise DaqError("Onboard device memory underflow.\nStatus Code: -200621", -200621)
        return False

    monkeypatch.setattr(daq.SimTask, "is_task_done", is_task_done)
    device.fire(1, 5000)
    pulse = device.outcome()
    assert (pulse.outcome, pulse.timing, pulse.is_closed) == ("done", "software", True)
    assert pulse.width_us >= 5000
    assert c.log("write")[-1]["value"] == 0.0     # by hand


@pytest.mark.parametrize("ends", [True, False])
def test_ni_a_card_is_asked_for_a_tenth_of_a_second_whether_its_pulse_is_over(card, valve,
                                                                             monkeypatch, ends):
    """If it is not, the valve is open for as long as nobody closes it. But a card that has ended
    the pulse in time is believed, however late this computer comes to ask."""
    card("clocked")
    clock = SlowSleep(monkeypatch)
    device = valve(clock)
    monkeypatch.setattr(daq.SimTask, "is_task_done", lambda self: ends)
    device.fire(1, 5000)
    clock.t += 300_000_000 if ends else 0
    pulse = device.outcome()
    assert (pulse.outcome, pulse.timing) == ("done", "hardware" if ends else "software")
    assert pulse.width_us == 5000 if ends else 105_000 <= pulse.width_us < 110_000


@pytest.mark.parametrize("fault", ["start", "is_task_done", "ao_max_rate"])
def test_ni_a_card_whose_clock_does_not_work_is_timed_here(card, valve, monkeypatch, caplog, fault):
    """It says that it has one, but the trial with the closed voltage fails: before any reward."""
    c = card("clocked")

    def fail(self):
        raise DaqError("Requested value is not a supported value for this property.", -200077)

    where = daq.SimCard if fault == "ao_max_rate" else daq.SimTask
    monkeypatch.setattr(where, fault, property(fail) if fault == "ao_max_rate" else fail)
    with caplog.at_level(logging.WARNING):
        device = valve()
    assert device.describe()["output_timing"] == "software"
    assert "this computer times the pulses: Requested value is not a supported value" in caplog.text
    device.fire(1, 1000)
    assert device.outcome().timing == "software"
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0]


# --- the rig file ---------------------------------------------------------------------------------

def test_ni_what_a_rig_file_says_of_it(sim_rig_data, write_rig):
    sim_rig_data["devices"]["valve"] = dict(ENTRY)
    assert dict(load_rig(write_rig(sim_rig_data)).devices["valve"].config) == ENTRY
    for change, pointer, words in [
            ({"openV": 0}, "/openV", "the same as closedV: the valve would never move"),
            ({"openV": 12}, "/openV", "12 is greater than the maximum of 10"),
            # Two outputs in one name would both get the voltage of the valve
            ({"channel": "ao0:1"}, "/channel", "does not match"),
            ({"channel": "ao0, Dev1/ao1"}, "/channel", "does not match"),
            ({"device": "Dev1/ao0"}, "/device", "does not match")]:
        sim_rig_data["devices"]["valve"] = {**ENTRY, **change}
        with pytest.raises(RigFileError) as excinfo:
            load_rig(write_rig(sim_rig_data))
        [issue] = excinfo.value.issues
        assert issue.pointer == f"/devices/valve{pointer}" and words in issue.message
    for name in ("device", "channel", "openV", "closedV"):     # nothing of a rig is assumed
        entry = {k: v for k, v in ENTRY.items() if k != name}
        sim_rig_data["devices"]["valve"] = entry
        with pytest.raises(RigFileError, match=f"/devices/valve/{name}: missing"):
            load_rig(write_rig(sim_rig_data))


# --- a whole session ------------------------------------------------------------------------------

@pytest.fixture
def ni_rig(sim_rig_data, write_rig):
    sim_rig_data["devices"]["valve"] = dict(ENTRY)
    sim_rig_data["safety"]["prime"] = {"maxPulseMs": 60_000}
    sim_rig_data["safety"]["reward"]["maxTotalMsPerSession"] = 100_000
    return write_rig(sim_rig_data)


@BOTH
def test_ni_the_record_says_who_timed_a_pulse(card, ni_rig, tmp_path, mode):
    c = card(mode)
    session = Session()
    session.configure(ni_rig, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "x"))
    session.arm()
    session.start()
    told, came = [], threading.Event()
    session.add_listener(SimpleNamespace(on_output=lambda _, out: (told.append(out), came.set())))
    session.reward({"trial": None, "seq": 1, "epoch": 0, "t_dev_us": 1, "world": "w",
                    "duration_ms": 30}, session.clock.now_ns())
    assert came.wait(20)
    session.stop()
    [outcome] = [r for r in read_log(session.dir / COMMANDS).records if r["kind"] == "outcome"]
    timing = "hardware" if mode == "clocked" else "software"
    assert (outcome["outcome"], outcome["timing"], outcome["device"]) == ("done", timing, "valve")
    [_, (on, _), (off, _)] = c.voltages()
    assert outcome["data"]["t_sent_ns"] / 1e9 <= on <= outcome["data"]["t_on_ns"] / 1e9
    if mode == "ok":
        assert off <= outcome["data"]["t_off_ns"] / 1e9
        assert outcome["width_us"] >= 29_000
    record = json.loads((session.dir / "session.json").read_text(encoding="utf-8"))
    schema = json.loads((REPO / "schema" / "session-v1.schema.json").read_text(encoding="utf-8"))
    jsonschema.validate(record, schema, jsonschema.Draft202012Validator)
    assert record["devices"]["valve"]["output_timing"] == timing and record["status"] == "complete"
    assert record["devices"]["valve"]["roles"] == ["reward"]


TOKEN = "5ec4e7000000000000000000ba5eba11"


def reads(client):
    with contextlib.suppress(ConnectionClosed):
        for _ in client:
            pass


def test_ni_a_pulse_that_ends_as_the_session_does_is_not_called_cut_short(card, ni_rig, tmp_path,
                                                                         monkeypatch):
    """The closing comes when the driver has just ended the pulse by itself."""
    card()
    session = Session()
    session.configure(ni_rig, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "x"))
    session.arm()
    session.start()
    has_ended, goes_on, shut = threading.Event(), threading.Event(), NiAnalogOutput._shut

    def shuts(self):
        shut(self)
        if threading.current_thread().name == "valve":
            has_ended.set()
            assert goes_on.wait(20)

    monkeypatch.setattr(NiAnalogOutput, "_shut", shuts)
    session.reward({"trial": None, "seq": 1, "epoch": 0, "t_dev_us": 1, "world": "w",
                    "duration_ms": 30}, session.clock.now_ns())
    assert has_ended.wait(20)
    stops = threading.Thread(target=session.stop)
    stops.start()
    until = time.monotonic() + 20
    while not session.outputs["reward"]._given.is_cut:
        assert time.monotonic() < until
        time.sleep(0.001)
    goes_on.set()
    stops.join(20)
    [outcome] = [r for r in read_log(session.dir / COMMANDS).records if r["kind"] == "outcome"]
    assert outcome["outcome"] == "done" and outcome["width_us"] >= 29_000


@BOTH
@pytest.mark.parametrize("ends", ["shutdown", "pipe breaks", "deadline", "killed"])
def test_ni_however_the_runtime_ends_the_valve_is_closed(runtimes, sim_folder, ni_rig, mode, ends):
    """In the middle of a flush of a minute. Only a killed runtime cannot close it: a card with a
    clock has the closed voltage already, for any other the next session does it before anything
    else."""
    log = sim_folder / "daq.jsonl"
    env = {"THREEMAZE_SIM": "1", "THREEMAZE_SIM_DIR": str(sim_folder), "PYTHONPATH": str(SIM_DIR),
           "THREEMAZE_SIM_DAQ": mode, "THREEMAZE_OPERATOR_TOKEN": TOKEN}
    hangs = ends == "deadline"
    runtime = runtimes(sim_folder / "data", *(("--shutdown-deadline-s", "1") if hangs else ()),
                       rig=ni_rig, env=env, child=hangs)
    port = runtime.port()
    runtime.wait_for(": running")
    with connect(f"ws://127.0.0.1:{port}", proxy=None) as worker, \
            connect(f"ws://127.0.0.1:{port}", proxy=None) as operator:
        for client in (worker, operator):       # the end of a session waits for who does not read
            threading.Thread(target=reads, args=(client,), daemon=True).start()
        worker.send(hello())
        pose = {"seq": 0, "epoch": 0, "t_dev_us": 50_000, "x": 0, "feet_y": 0, "z": 0, "yaw": 0,
                "contact": False, "airborne": False}
        message = json.loads(hello())
        message["data"].update(role="monitor", operator_token=TOKEN)
        del message["data"]["session"], message["data"]["versions"]
        operator.send(json.dumps(message))
        # The pose has to be there first: no water without a sample
        worker.send(json.dumps({"type": "pose.batch", "t": 1, "data": {"world": "hallway",
                                                                       "poses": [pose]}}))
        until = time.monotonic() + 20
        while not (opened := [t for t, volts in voltages(log) if volts == 5.0]):
            assert time.monotonic() < until, read(log)
            operator.send(json.dumps({"type": "command", "t": 1, "id": f"c{time.monotonic_ns()}",
                                      "data": {"action": {"prime": {"durationMs": 60_000}}}}))
            time.sleep(0.05)
        if ends == "killed":
            runtime.kill()
        elif ends == "shutdown":
            runtime.shutdown()
        else:
            runtime.close_pipe()
        assert runtime.exit_code() == (1 if ends in ("deadline", "killed") else 0)
    if ends != "killed":
        (closed, volts) = voltages(log)[-1]
        assert volts == 0.0 and closed - opened[0] < 30
        commands = read_log(runtime.folder / COMMANDS).records
        [cut] = [r for r in commands if r["kind"] == "outcome" and r["outcome"] != "refused"]
        assert cut["outcome"] == "truncated" and cut["width_us"] < 30_000_000
        return
    if mode == "clocked":
        [_, on, off] = voltages(log)     # the card's own time goes on
        assert (off[1], round(off[0] - on[0], 1)) == (0.0, 60.0)
        return
    assert voltages(log)[-1][1] == 5.0
    n = len(read(log))
    after = runtimes(sim_folder / "data", rig=ni_rig, env=env, session="ses-after")
    after.wait_for(": armed")
    first = next(r for r in read(log)[n:] if r["event"] == "write")
    assert first["value"] == 0.0
    after.shutdown()
    assert after.exit_code() == 0


def test_ni_no_test_here_could_reach_a_real_card():
    """The driver of the cards is not on this computer, or the stand-ins are what a session gets."""
    assert os.environ.get("THREEMAZE_SIM") is None
    assert not hasattr(nidaqmx, "_threemaze_sim_real_Task")
