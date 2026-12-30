"""A flush of the valve's line without a session (threemaze/runtime/flush.py): the limits of the rig file
hold, only the valve is opened, and it is closed at once when nobody wants the water any more. The
process itself runs with the simulated valve."""
import json
import subprocess
import sys
import threading
import time

import pytest

from conftest import REPO
from threemaze.api import DeviceError, OutputDevice, Pulse
from threemaze.config.rig import load_rig
from threemaze.runtime import flush as flush_module
from threemaze.runtime.flush import flush
from threemaze.runtime.water import NO_VALVE


class Valve(OutputDevice):
    """Holds each pulse for its time, unless it is told to close; what it is told goes into `told`."""

    told: list = []
    closes = answers = opens = True

    def __init__(self, name, config, ctx):
        super().__init__(name, config, ctx)
        self.shut = threading.Event()

    def open(self):
        self.told.append("connect")
        if not self.opens:
            raise DeviceError("another program holds the port COM6. Close it there first")

    def fire(self, cmd_id, width_us):
        self.told.append(f"open for {width_us}")
        self.width_us, self.began = width_us, time.monotonic()

    def outcome(self):
        if not self.answers:
            return Pulse("unresolved", reason="it says nothing", is_closed=False)
        if self.shut.wait(self.width_us / 1e6):
            return Pulse("truncated", None, "software")
        return Pulse("done", self.width_us, "hardware")

    def safe_state(self):
        self.told.append("close")
        self.shut.set()
        if not self.closes:
            raise DeviceError("device 'valve' did not say that it has closed its output")

    def close(self):
        self.told.append("disconnect")


@pytest.fixture
def valve(monkeypatch):
    monkeypatch.setattr(flush_module, "driver_class", lambda driver: Valve)
    for name, value in {"told": [], "closes": True, "answers": True, "opens": True}.items():
        monkeypatch.setattr(Valve, name, value)
    return Valve


@pytest.fixture
def rig(sim_rig_data, write_rig):
    def make(prime=2000, gap=0, **more):
        sim_rig_data["safety"]["reward"].update(minIntervalMs=gap, **more)
        if prime:
            sim_rig_data["safety"]["prime"] = {"maxPulseMs": prime}
        return load_rig(write_rig(sim_rig_data))
    return make


def test_flush_opens_the_valve_once_and_nothing_else(rig, valve):
    came = flush(rig(), 40, threading.Event())
    assert came == {"outcome": "done", "ms": 40.0, "why": "", "mayBeOpen": False}
    assert valve.told == ["connect", "open for 40000", "close", "disconnect"]


@pytest.mark.parametrize("ms, prime, more, words", [
    (2001, 2000, {}, "safety.prime.maxPulseMs"),
    (40, None, {}, 'write "prime": {"maxPulseMs": ...} into its "safety"'),
    (1500, 2000, {"maxTotalMsPerSession": 1000}, "safety.reward.maxTotalMsPerSession"),
])
def test_flush_keeps_the_limits_of_the_rig_file(rig, valve, ms, prime, more, words):
    came = flush(rig(prime, **more), ms, threading.Event())
    assert (came["outcome"], came["ms"], came["mayBeOpen"]) == ("refused", None, False)
    assert words in came["why"]
    assert not [what for what in valve.told if what.startswith("open")]


def test_flush_of_a_rig_without_a_valve_says_so(sim_rig_data, write_rig, valve):
    del sim_rig_data["bindings"]["reward"]
    came = flush(load_rig(write_rig(sim_rig_data)), 40, threading.Event())
    assert came == {"outcome": "refused", "ms": None, "why": NO_VALVE, "mayBeOpen": False}
    assert valve.told == []


def test_flush_ends_at_once_when_nobody_wants_it_any_more(rig, valve):
    unwanted, came = threading.Event(), []
    began = time.monotonic()
    thread = threading.Thread(target=lambda: came.append(flush(rig(60_000), 50_000, unwanted)))
    thread.start()
    while "open for 50000000" not in valve.told:
        assert time.monotonic() - began < 20
        time.sleep(0.001)
    unwanted.set()
    thread.join(20)
    assert came == [{"outcome": "truncated", "ms": None, "mayBeOpen": False,
                     "why": "It was closed before its time, as somebody wanted it."}]
    assert valve.told[2:] == ["close", "disconnect"]


def test_flush_that_nobody_wants_any_more_before_it_begins_opens_nothing(rig, valve):
    unwanted = threading.Event()
    unwanted.set()
    # Whether the closing comes before the request or after it, the valve is closed at the end
    came = flush(rig(60_000), 50_000, unwanted)
    assert came["outcome"] in ("refused", "truncated") and came["mayBeOpen"] is False
    assert valve.told[-2:] == ["close", "disconnect"]


def test_flush_says_that_the_valve_may_be_open_as_long_as_its_device_does_not_say_otherwise(rig, valve):
    valve.answers = valve.closes = False
    came = flush(rig(), 40, threading.Event())
    assert (came["outcome"], came["ms"], came["mayBeOpen"]) == ("unresolved", None, True)
    assert came["why"]
    # One that says nothing of the pulse, but then that it is closed, is closed
    valve.told, valve.closes = [], True
    assert flush(rig(), 40, threading.Event())["mayBeOpen"] is False


def test_flush_of_a_valve_that_cannot_be_reached_has_not_opened_it(rig, valve):
    valve.opens = False
    came = flush(rig(), 40, threading.Event())
    assert came == {"outcome": "refused", "ms": None, "mayBeOpen": False,
                    "why": "The valve does not answer: another program holds the port COM6. Close it"
                           " there first."}
    assert valve.told == ["connect", "disconnect"]


def test_flush_keeps_the_gap_before_another_one_can_begin(rig, valve):
    began = time.monotonic()
    flush(rig(gap=300), 1, threading.Event())
    assert time.monotonic() - began >= 0.3


def run(path, ms, *, ends_stdin=False, program=("-m", "threemaze.runtime.flush")):
    child = subprocess.Popen([sys.executable, *program, "--rig", str(path), "--ms", str(ms)],
                             cwd=REPO, stdin=subprocess.PIPE, text=True, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, encoding="utf-8")
    if ends_stdin:
        child.stdin.close()
        child.stdin = None
    out, err = child.communicate(timeout=60) if ends_stdin else (child.stdout.read(), "")
    if not ends_stdin:
        child.stdin.close()
    child.wait(60)
    assert child.returncode == 0, err
    *before, last = out.splitlines()
    return before, json.loads(last)


def test_flush_as_a_process_says_what_came_of_it_in_one_line(sim_rig_data, write_rig):
    sim_rig_data["safety"]["prime"] = {"maxPulseMs": 60_000}
    path = write_rig(sim_rig_data)
    before, came = run(path, 30)
    assert (before, came["outcome"], came["mayBeOpen"]) == (["open"], "done", False)
    assert 25 <= came["ms"] <= 200
    # Its parent has gone: the valve does not stay open for a minute
    began = time.monotonic()
    _, came = run(path, 60_000, ends_stdin=True)
    assert came["outcome"] in ("truncated", "refused", "done") and came["mayBeOpen"] is False
    assert time.monotonic() - began < 30


PRESSES_CTRL_C = """
import signal, sys, threading
from threemaze.runtime import flush
press = threading.Timer(0.2, signal.raise_signal, [signal.SIGINT])
its = flush.flush
flush.flush = lambda rig, ms, unwanted, opens: its(rig, ms, unwanted, press.start)
flush.main(sys.argv[1:])
"""


def test_flush_by_hand_ends_with_ctrl_c(sim_rig_data, write_rig):
    sim_rig_data["safety"]["prime"] = {"maxPulseMs": 60_000}
    began = time.monotonic()
    _, came = run(write_rig(sim_rig_data), 60_000, program=("-c", PRESSES_CTRL_C))
    assert (came["outcome"], came["mayBeOpen"]) == ("truncated", False)
    assert time.monotonic() - began < 30


def test_flush_with_a_rig_file_that_is_wrong_says_what_is_wrong(tmp_path):
    before, came = run(tmp_path / "gone.json", 30)
    assert before == []   # nobody has told a valve to open
    assert came == {"outcome": "refused", "ms": None, "mayBeOpen": False,
                    "why": "The rig file cannot be used. The file is not there"}
