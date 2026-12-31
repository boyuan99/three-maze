"""The guard of a running session (threemaze/runtime/guard.py; plan item DPR-11; ADR-0002, Rig runtime;
link protocol, B2): the valve is closed when nothing has been heard of the motion worker for 100 ms, in
the middle of a pulse too, and nothing opens it until the worker is heard again.

Time is what the test says: neither the guard nor the water sees the computer's clock, so nothing here
hangs on how busy it is. That the guard has seen a moment is known by its naps, of which the test keeps
count.
"""
import ctypes
import sys
import threading
import time
from types import SimpleNamespace

import pytest

from test_water import LIMITS, MS, Rig, wait_for
from threemaze.api import DeviceError
from threemaze.record.formats import SAMPLES_SILENT, WORKER_SILENT
from threemaze.runtime import guard as guard_module
from threemaze.runtime.guard import LIMIT_NS, SENTENCES, Guard

SILENT, NO_SAMPLE = SENTENCES[WORKER_SILENT], SENTENCES[SAMPLES_SILENT]


class Clock:
    """Stands still until the test moves it."""

    def __init__(self):
        self.ahead_ns = 5_000_000_000

    def now_ns(self):
        return self.ahead_ns


NAPS = [0]


@pytest.fixture
def guarded(tmp_path, monkeypatch):
    """guarded(**options): the water of a session on such a clock (test_water.Rig), with its guard."""
    def nap(_seconds):
        NAPS[0] += 1
        time.sleep(0.0005)

    monkeypatch.setattr(guard_module, "time", SimpleNamespace(sleep=nap))
    made = []

    def make(**options):
        folder = tmp_path / f"{len(made)}"
        folder.mkdir()
        r = Rig(folder, **options)
        r.clock = r.valve.clock = Clock()
        r.guard = Guard(r.water, SimpleNamespace(now_ns=r.clock.now_ns))
        r.guard.heard(r.clock.ahead_ns)
        r.guard.start()
        made.append(r)
        return r
    yield make
    for r in made:
        r.guard.stop()
        r.valve.closes = True
        r.lets_go()
        try:
            r.water.close()
        except DeviceError:
            pass
        r.recorder.close()


def told(r):
    return [what for what, *_ in r.valve.told]


def looks():
    """The guard has looked at how things stand, and has done what it does then."""
    naps = NAPS[0]
    wait_for(lambda: NAPS[0] > naps + 2)


def passes(r, ms):
    """So much time, and the guard has seen it."""
    r.clock.ahead_ns += round(ms * MS)
    looks()


def hears(r):
    r.guard.heard(r.clock.ahead_ns)


def rests(r):
    """The gap after the last pulse is over, and the worker was heard all the time."""
    r.guard.heard(r.clock.ahead_ns + 10_000 * MS)
    r.rest()


def test_guard_the_limit_is_that_of_the_protocol():
    assert LIMIT_NS == 100 * MS


def test_guard_closes_the_valve_in_the_middle_of_a_pulse_when_the_worker_is_silent(guarded):
    """Longer than 100 ms, and not before."""
    r = guarded()
    cmd_id = r.holds(300)
    passes(r, 100)
    assert told(r) == ["open"]
    passes(r, 0.001)
    row = r.came_of(cmd_id)
    assert told(r) == ["open", "close", "end"]
    assert (row["outcome"], row["width_us"], row["data"]["reason"]) == ("truncated", 3000, SILENT)
    assert [(a[1], a[2]["code"]) for a in r.alarms] == [
        (f"A reward of the task was cut short: {SILENT}", "reward_cut_short")]


@pytest.mark.skipif(sys.platform != "win32", reason="the priorities of Windows")
def test_guard_comes_before_the_threads_of_other_programs(guarded):
    """It has little to do, and must do it on time on a busy computer, too."""
    r, seen, kernel32 = guarded(), set(), ctypes.WinDLL("kernel32")
    kernel32.GetCurrentThread.restype = ctypes.c_void_p

    def now_ns():
        if threading.current_thread().name == "guard":
            seen.add(kernel32.GetThreadPriority(ctypes.c_void_p(kernel32.GetCurrentThread())))
        return r.clock.ahead_ns

    r.guard._clock.now_ns = now_ns
    looks()
    assert seen == {15}   # THREAD_PRIORITY_TIME_CRITICAL


def test_guard_hears_the_worker_and_lets_the_valve_alone(guarded):
    r = guarded()
    r.holds(300)
    for _ in range(20):
        passes(r, 99)
        hears(r)
    assert told(r) == ["open"]


def test_guard_nothing_opens_the_valve_until_the_worker_is_back(guarded):
    """A reward that the animal has earned waits; an operator hears why there is no water now."""
    r = guarded()
    passes(r, 101)
    wait_for(lambda: told(r) == ["close"])
    earned, why_not = r.ask(70)
    assert why_not is None and r.refuses(50, operator=True) == SILENT
    passes(r, 500)
    assert r.opened == [] and r.water.owes_the_task
    hears(r)
    row = r.came_of(earned)
    assert row["outcome"] == "done" and row["data"]["reason"] == "It has waited 500 ms for the valve."
    rests(r)
    assert r.gives(50, operator=True)["outcome"] == "done"
    assert r.alarms == []


def test_guard_what_has_waited_for_too_long_when_the_worker_is_back_is_refused(guarded):
    r = guarded()
    passes(r, 101)
    wait_for(lambda: told(r) == ["close"])
    earned = r.ask(70)[0]
    passes(r, 1500)
    hears(r)
    assert r.came_of(earned)["data"]["reason"].startswith("It has waited 1500 ms for the valve")
    assert r.opened == []


def test_guard_a_pulse_that_waited_for_the_last_one_goes_on_waiting(guarded):
    """The second of two rewards is due after the gap of the rig: just then the worker is silent."""
    r = guarded()
    r.holds(70)
    second = r.ask(70)[0]
    passes(r, 101)
    assert r.came_of(1)["outcome"] == "truncated"
    r.valve.holds = False
    passes(r, 100)                     # the gap is over
    assert r.opened == [1]
    hears(r)
    assert r.came_of(second)["outcome"] == "done"


def test_guard_a_reward_whose_turn_comes_in_that_moment_waits_on(guarded, monkeypatch):
    """It is not given behind the back of the guard, which has closed the valve by then. Nor does it try
    again and again."""
    r = guarded()
    gives, give = [], r.water._give
    monkeypatch.setattr(r.water, "_give", lambda request: (gives.append(request), give(request))[1])
    r.water._firing.acquire()          # as if the last pulse were just being sent
    earned = r.ask(70)[0]
    wait_for(lambda: gives)
    r.clock.ahead_ns += 101 * MS
    wait_for(lambda: r.water._held is not None)
    r.water._firing.release()
    wait_for(lambda: told(r) == ["close"])
    looks()
    assert r.opened == [] and len(gives) == 1
    r.clock.ahead_ns += LIMITS["minIntervalMs"] * MS
    hears(r)
    assert r.came_of(earned)["outcome"] == "done"


def test_guard_the_ball_and_the_worker_each_keep_it_closed(guarded):
    r = guarded()
    r.holds(300)
    r.guard.keep_closed(SAMPLES_SILENT)
    assert r.came_of(1)["data"]["reason"] == NO_SAMPLE
    r.valve.holds = False
    passes(r, 101)
    r.guard.let_open(SAMPLES_SILENT)
    assert r.refuses(50, operator=True) == SILENT
    for _ in range(2):
        r.guard.keep_closed(SAMPLES_SILENT)
    hears(r)
    assert r.refuses(50, operator=True) == NO_SAMPLE
    r.guard.let_open(SAMPLES_SILENT)
    rests(r)
    assert r.gives(50, operator=True)["outcome"] == "done"


def test_guard_every_silence_closes_it_anew(guarded):
    r = guarded()
    for n in range(1, 4):
        passes(r, 150)
        wait_for(lambda: told(r).count("close") == n)
        hears(r)
    assert told(r) == ["close"] * 3 and r.alarms == []


def test_guard_does_not_cut_a_pulse_that_is_given_once_the_worker_is_back(guarded, monkeypatch):
    """The guard has just decided to close the valve when the worker is heard, and a reward comes with
    what it says: the closing, which comes a moment later, is not for that one."""
    r = guarded()
    decided, go_on, close_held = threading.Event(), threading.Event(), r.water.close_held

    def slowly():
        decided.set()
        assert go_on.wait(20)
        close_held()

    monkeypatch.setattr(r.water, "close_held", slowly)
    r.clock.ahead_ns += 101 * MS
    assert decided.wait(20)
    hears(r)
    r.holds(300)
    go_on.set()
    looks()
    assert told(r) == ["open"]


def test_guard_a_pulse_that_is_being_sent_is_not_overtaken_by_the_closing(guarded):
    """Behind it the valve would be open while nobody is there."""
    r = guarded()
    being_sent, go_on, fire = threading.Event(), threading.Event(), r.valve.fire

    def slowly(cmd_id, width_us):
        being_sent.set()
        assert go_on.wait(20)
        fire(cmd_id, width_us)

    r.valve.fire, r.valve.holds = slowly, True
    r.ask(300)
    assert being_sent.wait(20)
    r.clock.ahead_ns += 101 * MS
    wait_for(lambda: r.water._held is not None)
    assert r.valve.told == []                        # the closing waits
    go_on.set()
    assert r.came_of(1)["outcome"] == "truncated"
    assert told(r)[:2] == ["open", "close"]


def test_guard_the_valve_of_the_balls_own_device_ends_its_pulse_and_begins_no_other(guarded):
    """To close it would end the samples, and with them the session."""
    r = guarded(shared=True)
    r.holds(300)
    second = r.ask(70)[0]
    passes(r, 101)
    r.lets_go()
    assert r.came_of(1)["outcome"] == "done"
    passes(r, 500)
    assert "close" not in told(r) and r.opened == [1]
    hears(r)
    assert r.came_of(second)["outcome"] == "done"


def test_guard_a_valve_that_does_not_answer_is_told_again_and_somebody_is_called(guarded, monkeypatch):
    from threemaze.runtime import water
    monkeypatch.setattr(water, "RETRY_S", 0.001)
    r = guarded()
    r.valve.closes = False
    r.holds(300)
    passes(r, 101)
    wait_for(lambda: any(a[2]["code"] == "valve_may_be_open" for a in r.alarms))
    wait_for(lambda: told(r).count("close") > 5)
    assert r.water.telemetry()["valve"]["may_be_open"]


def test_guard_calls_somebody_when_the_device_does_not_come_back(guarded):
    """The thread that waits for the end of the pulse cannot: it hangs with it."""
    r = guarded()
    r.holds(300)
    for _ in range(40):              # the worker is heard all the time
        passes(r, 90)
        hears(r)
    wait_for(lambda: [a[2]["code"] for a in r.alarms] == ["valve_may_be_open"])
    assert told(r) == ["open"]


def test_guard_waits_for_a_worker_to_hear_of(guarded, monkeypatch):
    """A session may run without one, as the first on a rig does, and one that is armed loads its
    scene: what was silent before it runs does not count."""
    r = guarded()
    r.guard.stop()
    other = Guard(r.water, SimpleNamespace(now_ns=r.clock.now_ns))
    other.start()
    r.holds(300)
    passes(r, 60_000)
    assert told(r) == ["open"]
    other.stop()
    late = r.guard = Guard(r.water, SimpleNamespace(now_ns=r.clock.now_ns))
    late.heard(r.clock.ahead_ns)
    r.clock.ahead_ns += 60_000 * MS
    late.start()
    passes(r, 100)
    assert told(r) == ["open"]
    passes(r, 1)
    wait_for(lambda: "close" in told(r))


def test_guard_does_not_begin_once_the_session_is_over(guarded):
    """It was aborted while it started: nobody would stop the guard any more."""
    r = guarded()
    late = Guard(r.water, SimpleNamespace(now_ns=r.clock.now_ns))
    r.guard.stop()
    late.stop()
    late.start()
    wait_for(lambda: not any(one.name == "guard" for one in threading.enumerate()))


def test_guard_leaves_the_valve_to_the_end_of_the_session(guarded, monkeypatch):
    """Its device is closed next, and would only say that it did not answer."""
    r = guarded()
    decided, go_on, close_held = threading.Event(), threading.Event(), r.water.close_held

    def slowly():
        decided.set()
        assert go_on.wait(20)
        close_held()

    monkeypatch.setattr(r.water, "close_held", slowly)
    r.clock.ahead_ns += 101 * MS
    assert decided.wait(20)
    r.water.close()
    assert told(r) == ["close"]
    go_on.set()
    looks()
    assert told(r) == ["close"]


def test_guard_goes_on_when_closing_has_failed(guarded, monkeypatch):
    r = guarded()
    close_held, failed = r.water.close_held, []

    def fails():
        failed.append(True)
        raise RuntimeError("a mistake")

    monkeypatch.setattr(r.water, "close_held", fails)
    passes(r, 101)
    wait_for(lambda: failed)
    monkeypatch.setattr(r.water, "close_held", close_held)
    hears(r)
    r.holds(300)
    passes(r, 101)
    assert r.came_of(1)["outcome"] == "truncated"


# --- a trial that does not count ------------------------------------------------------------------

WHY = "Trial 1 does not count: nothing was heard of the motion worker for 0.3 s."


def test_water_a_trial_that_does_not_count_gets_no_more_of_it(guarded):
    """Neither what it asks for later, nor what waited for the valve when it became void. The next one
    does, and so does an operator."""
    r = guarded()
    r.holds(70)
    waiting = r.ask(70)[0]
    r.water.void(1, WHY)
    assert r.came_of(waiting)["data"] == {"reason": WHY}
    r.lets_go()
    assert r.came_of(1)["outcome"] == "done"          # it had been given before
    rests(r)
    assert r.refuses(70) == WHY
    assert [(a[1], a[2]["code"]) for a in r.alarms] == [
        (f"A reward of the task was not given: {WHY}", "reward_not_given")]
    assert r.gives(70, trial=2)["outcome"] == "done"
    rests(r)
    assert r.gives(70, operator=True)["outcome"] == "done"


def test_water_of_a_button_is_given_in_a_trial_that_does_not_count(guarded):
    """No trial has earned it: somebody wants the animal to have it now, as with water by hand. The
    trial that it names is only the one that was open."""
    r = guarded()
    by = {"source": "operator", "button": "drops"}
    r.holds(70)
    waiting = r.ask(70, **by)[0]
    r.water.void(1, WHY)
    r.lets_go()
    r.came_of(1)
    r.clock.ahead_ns += LIMITS["minIntervalMs"] * MS
    assert r.came_of(waiting)["outcome"] == "done"
    rests(r)
    assert r.gives(70, **by)["outcome"] == "done"
    assert r.alarms == []


def test_water_a_reward_of_a_void_trial_that_was_about_to_be_given_is_not(guarded):
    """It had its turn in the very moment in which the guard closed the valve."""
    r = guarded(limits={**LIMITS, "minIntervalMs": 1000})
    r.gives(70)
    second = r.ask(70)[0]
    r.water._firing.acquire()                          # as the guard does while it closes the valve
    rests(r)
    with r.water._cv:
        r.water._cv.notify_all()                       # its turn has come
    wait_for(lambda: r.water._running is not None)
    r.water.void(1, WHY)
    r.water._firing.release()
    assert r.came_of(second)["data"] == {"reason": WHY} and r.opened == [1]
