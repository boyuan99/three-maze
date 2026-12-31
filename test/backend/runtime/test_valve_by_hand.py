"""The test of the valve without a session (threemaze/runtime/valve_test.py) and the program that only
closes one (close_valve.py): the pulses are as many and as long as was asked for, the limits hold, and the
valve is closed however the test ends. The card is the stand-in of the end-to-end bench, as for the driver
(test_nidaq_ao.py), also for the processes; no real one is touched."""
import argparse
import json
import os
import subprocess
import sys
import threading
import time

import pytest
from nidaqmx.errors import DaqError
from test_flush import Valve
from test_nidaq_ao import broken, read, voltages
from test_nidaq_ao import card as card  # noqa: PLC0414 - a fixture

from conftest import REPO, SIM_DIR
from threemaze.api import Pulse
from threemaze.config.rig import load_rig
from threemaze.runtime import by_hand, close_valve, valve_test
from threemaze.runtime.valve_test import LIMITS, NOTHING, give_pulses, why_not
from threemaze.runtime.water import NO_VALVE
from threemaze_sim import daq

CASES = json.loads((REPO / "test/frontend/control/valveCases.json").read_text(encoding="utf-8"))["cases"]
OUTPUT = "Dev1/ao0"
AT_5_V = ("--output", OUTPUT, "--volts", "5")


def rig_with(*args):
    """The rig that the options of a program stand for."""
    parser = argparse.ArgumentParser()
    by_hand.add_valve_arguments(parser)
    return by_hand.rig_by(by_hand.parse_with_valve(parser, args), LIMITS)


def safety_of(case):
    names = ("maxPulseMs", "minIntervalMs", "maxTotalMsPerSession")
    reward = dict(zip(names, case["rig"], strict=True)) if case["rig"] else LIMITS
    return {"reward": reward, **({"prime": {"maxPulseMs": case["prime"]}} if "prime" in case else {})}


@pytest.fixture
def valve(monkeypatch):
    monkeypatch.setattr(by_hand, "driver_class", lambda driver: Valve)
    for name, value in {"told": [], "closes": True, "answers": True, "opens": True}.items():
        monkeypatch.setattr(Valve, name, value)
    return Valve


@pytest.fixture
def rig(sim_rig_data, write_rig):
    def make(limits=(300, 0, 60_000), prime=None):
        case = {"rig": limits, **({"prime": prime} if prime else {})}
        sim_rig_data["safety"] = safety_of(case)
        return load_rig(write_rig(sim_rig_data))
    return make


def give(rig, ms, pulses=1, every=60, unwanted=None):
    news = []
    return give_pulses(rig, ms, pulses, every, unwanted or threading.Event(), news.append), news


def opened(told):
    return [what for what in told if what.startswith("open")]


# --- the limits ---------------------------------------------------------------------------------------

@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_valve_test_says_what_is_in_the_way_as_the_page_does(case):
    what = why_not(case["ms"], case["pulses"], case["every"], safety_of(case))
    assert what == (None if case["field"] is None else (case["field"], case["why"]))


@pytest.mark.parametrize("case", [case for case in CASES if case["field"]],
                         ids=[case["name"] for case in CASES if case["field"]])
def test_valve_test_opens_nothing_for_what_is_too_much(rig, valve, case):
    its = rig(case["rig"], case.get("prime")) if case["rig"] else rig_with("--simulated")
    came, news = give(its, case["ms"], case["pulses"], case["every"])
    assert came == {**NOTHING, "outcome": "refused", "why": case["why"], "mayBeOpen": False}
    assert (news, valve.told) == ([], [])


def test_valve_test_the_way_of_water_holds_to_the_limits_too(rig, valve, monkeypatch):
    """Whatever is looked at before: with a rig that allows more than a test does, those of the test."""
    monkeypatch.setattr(valve_test, "why_not", lambda *_: None)
    came, _ = give(rig((60_000, 0, 600_000)), 10_001)
    assert came["outcome"] == "refused" and "may be open for 10 s at a time" in came["why"]
    came, _ = give(rig((60_000, 0, 600_000), prime=60_000), 10_001)
    assert came["outcome"] == "refused" and "may be open for 10 s at a time" in came["why"]
    assert opened(valve.told) == []


def test_valve_test_of_a_rig_without_a_valve_says_so(sim_rig_data, write_rig, valve):
    del sim_rig_data["bindings"]["reward"], sim_rig_data["safety"]
    came, news = give(load_rig(write_rig(sim_rig_data)), 40)
    assert came == {**NOTHING, "outcome": "refused", "why": NO_VALVE, "mayBeOpen": False}
    assert (news, valve.told) == ([], [])


# --- the pulses ---------------------------------------------------------------------------------------

def test_valve_test_gives_so_many_pulses_and_says_what_has_come_of_them(rig, valve):
    came, news = give(rig(), 10, 3)
    assert came == {"outcome": "done", "why": "", "mayBeOpen": False, "given": 3, "isCut": False,
                    "openMs": 30.0, "leastMs": 10.0, "meanMs": 10.0, "mostMs": 10.0, "timing": "hardware"}
    assert valve.told == ["connect", *["open for 10000"] * 3, "close", "disconnect"]
    assert [(line["pulse"], line["isOpen"], line["given"], line["openMs"]) for line in news] == [
        (1, True, 0, 0), (1, False, 1, 10), (2, True, 1, 10), (2, False, 2, 20), (3, True, 2, 20), (3, False, 3, 30)]


def test_valve_test_says_how_long_a_pulse_was_on_average_without_the_one_that_was_cut(rig, valve, monkeypatch):
    """The middle of the shortest and the longest is another number, and the sum has the one that was cut."""
    ends = [Pulse("done", 10_000, "software"), Pulse("done", 10_000, "software"),
            Pulse("done", 16_000, "software"), Pulse("truncated", 4_000, "software")]

    def outcome(self):
        time.sleep(ends[0].width_us / 1e6)   # Water believes no device that a pulse was longer than it can have been
        return ends.pop(0)
    monkeypatch.setattr(valve, "outcome", outcome)
    came, _ = give(rig(), 10, 10)
    assert (came["outcome"], came["given"], came["isCut"], came["openMs"]) == ("truncated", 3, True, 40.0)
    assert (came["leastMs"], came["meanMs"], came["mostMs"]) == (10.0, 12.0, 16.0)


def test_valve_test_a_long_pulse_is_a_flush_for_the_rig(rig, valve):
    came, _ = give(rig((30, 0, 60_000), prime=200), 100)
    assert (came["outcome"], came["given"], opened(valve.told)) == ("done", 1, ["open for 100000"])


def test_valve_test_tells_before_it_opens_and_does_not_open_unasked(rig, valve):
    """Whoever hears nothing more of it has to know that the valve may be open."""
    told = []
    give_pulses(rig(), 10, 2, 60, threading.Event(), lambda line: told.append((line["isOpen"], len(opened(valve.told)))))
    assert told == [(True, 0), (False, 1), (True, 1), (False, 2)]


def test_valve_test_of_a_card_gives_what_was_asked_for(card):
    c = card()
    came, _ = give(rig_with("--output", OUTPUT, "--volts", "4.5"), 20, 5, 70)
    assert (came["outcome"], came["given"], came["timing"], came["mayBeOpen"]) == ("done", 5, "software", False)
    changes = c.voltages()
    assert [volts for _, volts in changes] == [0.0, *[4.5, 0.0] * 5]   # closed before it opens at all
    widths = [off - on for (on, _), (off, _) in zip(changes[1::2], changes[2::2], strict=True)]
    assert all(0.0195 <= width < 0.2 for width in widths), widths
    assert came["openMs"] == pytest.approx(1000 * sum(widths), abs=10)
    assert 19.5 <= came["leastMs"] <= came["mostMs"] < 200
    begins = [on for on, _ in changes[1::2]]
    assert all(b - a >= 0.0695 for a, b in zip(begins, begins[1:])), begins
    assert {r["channel"] for r in c.log("add_channel")} == {OUTPUT}


def test_valve_test_of_a_card_with_a_clock_has_the_length_that_it_gives(card):
    c = card("clocked")
    came, _ = give(rig_with(*AT_5_V), 20, 2, 70)
    assert (came["outcome"], came["given"], came["timing"], came["leastMs"]) == ("done", 2, "hardware", 20.0)
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0, 5.0, 0.0]


# --- its end ------------------------------------------------------------------------------------------

def stopped(rig, ms, pulses, when, every=60):
    """What comes of a test that somebody stops as soon as `when` holds for its news."""
    unwanted, came = threading.Event(), None
    came = give_pulses(rig, ms, pulses, every, unwanted, lambda line: unwanted.set() if when(line) else None)
    return came


def test_valve_test_stops_in_the_middle_of_a_pulse(card):
    c = card()
    unwanted, came = threading.Event(), []
    rig = rig_with(*AT_5_V)
    thread = threading.Thread(target=lambda: came.append(give_pulses(rig, 10_000, 3, 11_000, unwanted)))
    thread.start()
    began = time.monotonic()
    while [volts for _, volts in c.voltages()] != [0.0, 5.0]:
        assert time.monotonic() - began < 20
        time.sleep(0.005)
    unwanted.set()
    thread.join(20)
    [came] = came
    [_, (on, _), (off, volts)] = c.voltages()
    assert volts == 0.0 and off - on < 9
    assert (came["outcome"], came["why"], came["given"], came["isCut"], came["mayBeOpen"]) == (
        "stopped", "", 0, True, False)
    assert came["openMs"] == pytest.approx(1000 * (off - on), abs=20) and came["leastMs"] is None


def test_valve_test_stops_between_two_pulses(card):
    c = card()
    came = stopped(rig_with(*AT_5_V), 10, 50, lambda line: line["pulse"] == 2 and not line["isOpen"])
    assert (came["outcome"], came["given"], came["isCut"], came["mayBeOpen"]) == ("stopped", 2, False, False)
    assert [volts for _, volts in c.voltages()] == [0.0, 5.0, 0.0, 5.0, 0.0]


def test_valve_test_that_nobody_wants_before_it_begins_opens_nothing(rig, valve):
    unwanted = threading.Event()
    unwanted.set()
    came, news = give(rig(), 200, 5, 300, unwanted)
    assert (came["outcome"], came["given"], came["mayBeOpen"], news) == ("stopped", 0, False, [])
    assert opened(valve.told) == [] and valve.told[-2:] == ["close", "disconnect"]


def test_valve_test_gives_no_more_after_a_pulse_of_which_nobody_knows_the_end(rig, valve):
    valve.answers = False
    came, news = give(rig(), 10, 5)
    assert (came["outcome"], came["given"], came["openMs"], came["mayBeOpen"]) == ("unresolved", 0, 0, False)
    assert came["why"] and opened(valve.told) == ["open for 10000"] and news[-1]["pulse"] == 1
    valve.told, valve.closes = [], False
    assert give(rig(), 10, 5)[0]["mayBeOpen"] is True


@pytest.mark.parametrize("mode, volts, breaks, says", [
    ("missing", 5, None, "Could not find an installation of NI-DAQmx"),
    ("ok", 10, None, "Requested value is not a supported value for this property"),
    ("ok", 5, DaqError("The specified resource is reserved. The operation could not be completed as specified."
                       "\nTask Name: _unnamedTask<0>\n\nStatus Code: -50103", -50103), "The specified resource is reserved"),
])
def test_valve_test_a_card_that_cannot_be_used_is_told_and_nothing_opens(card, monkeypatch, mode, volts,
                                                                        breaks, says):
    c = card(mode)
    if breaks:
        def write(self, *args, **kwargs):
            raise breaks
        monkeypatch.setattr(daq.SimTask, "write", write)
    came, news = give(rig_with("--output", OUTPUT, "--volts", str(volts)), 20)
    assert (came["outcome"], came["mayBeOpen"], news) == ("refused", False, [])
    assert came["why"].startswith(f"The valve does not answer: device 'valve': the output {OUTPUT} cannot be used: {says}")
    assert not [v for _, v in c.voltages() if v > 0]


def test_valve_test_a_card_that_goes_in_the_middle_leaves_a_valve_that_may_be_open(card, monkeypatch):
    card()
    left = broken(monkeypatch, 0.0, 0)
    came = give_pulses(rig_with(*AT_5_V), 10, 3, 60, threading.Event(),
                       lambda line: left.__setitem__(0, None if line["isOpen"] and line["pulse"] == 2 else left[0]))
    assert (came["outcome"], came["given"], came["mayBeOpen"]) == ("failed", 1, True)
    assert "The device has been removed" in came["why"]


def test_by_hand_takes_no_trouble_with_the_device_for_a_wrong_rig_file(rig, valve, monkeypatch, capsys):
    """A cable that is pulled out in a pulse: SerialException is an OSError, as that of a file that is not
    there. A last line would say that nothing was opened, and nobody would close the valve."""
    def gone(self):
        raise OSError("the port has gone")
    monkeypatch.setattr(valve, "closes", False)
    monkeypatch.setattr(valve, "close", gone)
    for name in ("raise_priority", "shorten_turns", "watch_parent_pipe"):
        monkeypatch.setattr(by_hand, name, lambda *_, **__: None)
    monkeypatch.setattr(by_hand.signal, "signal", lambda *_: None)
    with pytest.raises(OSError, match="the port has gone"):
        by_hand.run(rig, lambda its, unwanted: give_pulses(its, 10, 1, 60, unwanted, by_hand.tell), nothing=NOTHING)
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert lines and not [line for line in lines if "outcome" in line]


# --- a valve that is only closed ----------------------------------------------------------------------

def test_close_valve_does_nothing_else(card):
    c = card()
    assert close_valve.close_valve(rig_with(*AT_5_V)) == {"isClosed": True, "why": ""}
    assert {r["value"] for r in c.log("write")} == {0.0}


def test_close_valve_waits_for_a_card_that_is_not_free_yet(card, monkeypatch):
    c = card()
    monkeypatch.setattr(close_valve, "PAUSE_S", 0.001)
    left = broken(monkeypatch, 0.0, 5)
    assert close_valve.close_valve(rig_with(*AT_5_V))["isClosed"] is True
    assert left == [0] and c.voltages()[-1][1] == 0.0
    left[0] = None
    came = close_valve.close_valve(rig_with(*AT_5_V), again_for_s=0.05)
    assert came == {"isClosed": False, "why": f"device 'valve': the output {OUTPUT} cannot be used: The device has"
                                              " been removed."}


# --- the processes ------------------------------------------------------------------------------------

@pytest.fixture
def program(sim_folder):
    """Starts one of the two with the stand-in of the card, whose log is `program.log`."""
    started = []

    def start(module, *args):
        env = {**os.environ, "THREEMAZE_SIM": "1", "THREEMAZE_SIM_DIR": str(sim_folder), "PYTHONPATH": str(SIM_DIR),
               "PYTHONUTF8": "1"}
        child = subprocess.Popen([sys.executable, "-m", f"threemaze.runtime.{module}", *args], cwd=REPO, env=env,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                 encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        started.append(child)
        return child
    start.log = sim_folder / "daq.jsonl"
    yield start
    for child in started:
        if child.poll() is None:
            child.kill()
        child.communicate()


def until_open(child):
    line = json.loads(child.stdout.readline())
    assert line["isOpen"] is True and line["pulse"] == 1


def wait_for_volts(log, volts):
    end = time.monotonic() + 20
    while [v for _, v in voltages(log)][-1:] != [volts]:
        assert time.monotonic() < end, read(log)
        time.sleep(0.01)


def test_valve_test_as_a_process_says_all_of_it_in_lines(program):
    child = program("valve_test", *AT_5_V, "--ms", "30", "--pulses", "3", "--every-ms", "100")
    lines = [json.loads(line) for line in child.stdout]
    assert child.wait(20) == 0
    assert [line.get("isOpen") for line in lines] == [True, False] * 3 + [None]
    assert (lines[-1]["outcome"], lines[-1]["given"], lines[-1]["mayBeOpen"]) == ("done", 3, False)
    assert [volts for _, volts in voltages(program.log)] == [0.0, *[5.0, 0.0] * 3]


def test_valve_test_closes_when_its_stdin_ends(program):
    """Somebody has stopped it, or whoever has started it is gone."""
    child = program("valve_test", *AT_5_V, "--ms", "10000")
    until_open(child)
    wait_for_volts(program.log, 5.0)
    child.stdin.close()
    child.stdin = None
    *_, last = child.communicate(timeout=20)[0].splitlines()
    last = json.loads(last)
    assert (last["outcome"], last["isCut"], last["mayBeOpen"], child.returncode) == ("stopped", True, False, 0)
    [_, (on, _), (off, volts)] = voltages(program.log)
    assert volts == 0.0 and off - on < 8


def test_close_valve_closes_what_a_killed_test_has_left_open(program):
    child = program("valve_test", *AT_5_V, "--ms", "10000")
    until_open(child)
    wait_for_volts(program.log, 5.0)
    child.kill()
    child.wait(20)
    assert voltages(program.log)[-1][1] == 5.0   # a card keeps the voltage that it has
    closer = program("close_valve", *AT_5_V)
    assert json.loads(closer.communicate(timeout=20)[0]) == {"isClosed": True, "why": ""}
    assert voltages(program.log)[-1][1] == 0.0


@pytest.mark.parametrize("module", ["valve_test", "close_valve"])
def test_valve_programs_take_one_valve_and_no_more(program, module):
    more = ["--ms", "20"] if module == "valve_test" else []
    for which in ([], ["--simulated", *AT_5_V], ["--output", OUTPUT]):
        child = program(module, *which, *more)
        assert child.communicate(timeout=20)[1].startswith("usage:") and child.returncode == 2


@pytest.mark.parametrize("args, says", [(["--volts", "0"], "--volts"), (["--volts", "10.5"], "--volts"), (["--ms", "0"], "--ms"),
                                        (["--ms", "nan"], "--ms"), (["--pulses", "0"], "--pulses")])
def test_valve_test_takes_no_nonsense(program, args, says):
    child = program("valve_test", *AT_5_V, "--ms", "20", *args)
    out, err = child.communicate(timeout=20)
    assert (child.returncode, out) == (2, "") and f"error: {says}" in err


def test_valve_test_with_a_rig_file_that_is_wrong_says_what_is_wrong(program, tmp_path):
    child = program("valve_test", "--rig", str(tmp_path / "gone.json"), "--ms", "20")
    assert json.loads(child.communicate(timeout=20)[0]) == {
        **NOTHING, "outcome": "refused", "why": "The rig file cannot be used. The file is not there", "mayBeOpen": False}
    child = program("close_valve", "--rig", str(tmp_path / "gone.json"))
    assert json.loads(child.communicate(timeout=20)[0]) == {
        "isClosed": False, "why": "The rig file cannot be used. The file is not there"}
