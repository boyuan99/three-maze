"""The way of water (threemaze/runtime/water.py): the limits of the rig file, one pulse at a time,
what came of each, the calibration of the valve, and its closing at the end of a session.

The valve is a stand-in that writes down what it is told and moves the clock on by the length of a
pulse instead of waiting for it. So no test hangs on how busy the computer is: what is judged is
what was recorded, never how long the test took. Every row goes through the session's recorder, and
every output through the validator of the link protocol.
"""
import contextlib
import re
import threading
import time
from random import Random
from types import SimpleNamespace

import pytest

from threemaze.api import DeviceError, OutputDevice, Pulse
from threemaze.core.records import PulseOutcome
from threemaze.link.validate import link_errors
from threemaze.record import FileWriter, RecordError, SessionRecorder, read_table
from threemaze.record.formats import TRIALS
from threemaze.runtime import water as water_module
from threemaze.runtime.water import (ENDING, MAY_BE_OPEN, NO_VALVE, NOT_STARTED, Calibration,
                                      Water)

LIMITS = {"maxPulseMs": 300, "minIntervalMs": 20, "maxTotalMsPerSession": 1000}
STAMP = {"trial": 1, "seq": 7, "epoch": 0, "t_dev_us": 28_000, "world": "hallway"}
MS = 1_000_000


def wait_for(condition, timeout_s=20.0):
    deadline = time.monotonic() + timeout_s
    while not condition():
        assert time.monotonic() < deadline, "not in time"
        time.sleep(0.001)


class Clock:
    """The computer's, and as far ahead of it as the pulses have lasted."""

    def __init__(self):
        self.ahead_ns = 0

    def now_ns(self):
        return time.perf_counter_ns() + self.ahead_ns


class Valve(OutputDevice):
    """Does as it is told, unless the test says what becomes of a pulse: `says` takes one entry for
    each, a Pulse, an exception, or a function of its width; `holds` keeps it open until the test or
    the closing ends it; `closes` is False as long as it does not answer the closing."""

    def __init__(self, clock):
        self.clock, self.says, self.closes = clock, [], True
        self.told = []             # (what, cmd_id or None, t_ns)
        self.holds = False
        self.go_on, self.fired = threading.Event(), None

    def fire(self, cmd_id, width_us):
        self.told.append(("open", cmd_id, self.clock.now_ns()))
        self.fired, self.cut = (cmd_id, width_us, self.clock.now_ns()), False
        self.go_on.clear()
        if self.says and isinstance(self.says[0], Exception):
            raise self.says.pop(0)

    def outcome(self):
        cmd_id, width_us, _ = self.fired
        if self.holds:
            assert self.go_on.wait(20)
        says = self.says.pop(0) if self.says else width_us
        if callable(says):
            says = says(width_us)
        if self.cut:
            says = Pulse("truncated", 3000, "software", is_closed=self.closes)
        if isinstance(says, int):
            times = {"t_on_dev_us": 5, "t_off_dev_us": 5 + says}
            says = Pulse("done", says, "hardware", times=times)
        self.clock.ahead_ns += (says.width_us if says.width_us is not None else width_us) * 1000
        self.told.append(("end", cmd_id, self.clock.now_ns()))
        return says

    def safe_state(self):
        self.told.append(("close", None, self.clock.now_ns()))
        self.cut = True
        self.go_on.set()
        if not self.closes:
            raise DeviceError("device 'valve' did not say that it has closed its output")


class Rig:
    """The Water of a session, and what the session gets of it."""

    def __init__(self, folder, *, limits=LIMITS, prime=None, points=None, valve=True, shared=False):
        self.clock, self.session_id, self.has_begun = Clock(), "ses-water", True
        self.valve = Valve(self.clock)
        self.rig = SimpleNamespace(
            bindings={"motion": "ball", **({"reward": "valve"} if valve else {})},
            calibration={"valve": {"points": points}} if points else {},
            safety={"reward": limits, **({"prime": {"maxPulseMs": prime}} if prime else {})})
        self.outputs = {"reward": self.valve} if valve else {}
        self.inputs = {"motion": self.valve if shared else object()}
        self.folder = folder
        self.rows, self.alarms, self.warnings, self.outputs_told = [], [], [], []
        recorder = self.recorder = SessionRecorder(FileWriter(folder), n_axes=3)
        command = recorder.command
        recorder.command = lambda row, t_ns=None: (command(row, t_ns), self.rows.append(row))
        self.water = Water(self)
        finish, self.finishing = self.water._finish, threading.Lock()

        def finishes(*args):
            with self.finishing:
                finish(*args)

        self.water._finish = finishes

    def raise_alarm(self, source, reason, **fields):
        self.alarms.append((source, reason, fields))

    def warn(self, code, message, **fields):
        self.warnings.append((code, message, fields))

    def output(self, output):
        assert link_errors({"type": "event", "t": 1, "data": output}) == [], output
        self.outputs_told.append(output)

    # --- for the tests --------------------------------------------------------------------------

    def ask(self, ms=None, *, ul=None, operator=False, action="reward", **more):
        asked = {**STAMP, **({"duration_ms": ms} if ul is None else {"volume_ul": ul}), **more}
        if operator:
            del asked["trial"]
            asked["source"] = "operator"
        return self.water.ask(asked, self.clock.now_ns(), action=action,
                              src="operator" if operator else "motion")

    def came_of(self, cmd_id):
        """The row of its outcome, once there is one and its alarms have been raised."""
        def rows():
            return [r for r in self.rows if r["kind"] == "outcome" and r["cmd_id"] == cmd_id]
        wait_for(lambda: rows() and any(o["cmd_id"] == cmd_id for o in self.outputs_told))
        with self.finishing:
            return rows()[0]

    def gives(self, *args, **kwargs):
        """What came of a request that was not refused at once."""
        cmd_id, why_not = self.ask(*args, **kwargs)
        assert why_not is None, why_not
        return self.came_of(cmd_id)

    def refuses(self, *args, **kwargs):
        """Why a request was refused, which the record has too."""
        cmd_id, why_not = self.ask(*args, **kwargs)
        assert why_not is not None
        row = self.came_of(cmd_id)
        assert (row["outcome"], row["data"]) == ("refused", {"reason": why_not})
        assert "device" not in row and "timing" not in row   # nothing went there
        return why_not

    def rest(self):
        """The gap after the last pulse is over."""
        self.clock.ahead_ns += 10_000 * MS

    @property
    def opened(self):
        return [cmd_id for what, cmd_id, _ in self.valve.told if what == "open"]

    def holds(self, *args, **kwargs):
        """The valve is open for this one until the test lets it go, or it is closed; its cmd_id."""
        self.valve.holds, n = True, len(self.opened)
        cmd_id, why_not = self.ask(*args, **kwargs)
        assert why_not is None
        wait_for(lambda: len(self.opened) > n)
        return cmd_id

    def lets_go(self):
        self.valve.holds = False
        self.valve.go_on.set()


@pytest.fixture
def rig(tmp_path):
    made = []

    def make(**options):
        folder = tmp_path / f"{len(made)}"
        folder.mkdir()
        made.append(Rig(folder, **options))
        return made[-1]
    yield make
    for one in made:
        one.valve.closes = True
        with contextlib.suppress(DeviceError):   # of a test in which it did not close
            one.water.close()
        one.recorder.close()


def says(kind, r, **data):
    """An event of the task, for the trials table."""
    stamp = {name: value for name, value in STAMP.items() if name != "trial"}
    r.recorder.event("task", kind, data=data, **stamp)


# --- the limits -----------------------------------------------------------------------------------

def test_water_a_reward_is_given_and_recorded_before_and_after(rig):
    r = rig()
    row = r.gives(70)
    assert r.rows[0] == {"src": "motion", "kind": "request", "cmd_id": 1, "action": "reward",
                         "trial": 1, "seq": 7, "epoch": 0, "t_dev_us": 28_000, "width_us": 70_000}
    sent_ns = row["data"].pop("t_sent_ns")
    assert row == {"src": "device", "kind": "outcome", "cmd_id": 1, "outcome": "done",
                   "device": "valve", "timing": "hardware", "width_us": 70_000,
                   "data": {"t_on_dev_us": 5, "t_off_dev_us": 70_005}}
    assert abs(sent_ns - r.valve.told[0][2]) < 1000 * MS
    assert r.outputs_told == [{
        "kind": "output", "cmd_id": 1, "action": "reward", "outcome": "done", "width_us": 70_000,
        "commanded_us": 70_000, "source": "task", **STAMP}]
    assert r.alarms == []


def test_water_the_longest_pulse_is_given_and_a_longer_one_is_not(rig):
    r = rig()
    assert r.gives(300)["outcome"] == "done"
    r.rest()
    assert r.refuses(300.001) == ("A pulse of 300.001 ms is too long for this rig, whose valve may"
                                  " be open for 300 ms at a time (safety.reward.maxPulseMs).")
    assert r.refuses(60_000).startswith("A pulse of 60 s is too long")
    assert r.refuses(1e308).startswith("A pulse of 9007199254.74")
    assert r.refuses(0.0001) == "No valve opens for less than a microsecond."
    assert r.opened == [1]


def test_water_the_open_time_of_a_session_has_an_end(rig):
    """As the pulses really were, not as they were asked for: a valve that closes late has used it
    up sooner. What runs or waits counts as well."""
    r = rig(limits={**LIMITS, "maxTotalMsPerSession": 500})
    r.valve.says = [120_000]
    assert r.gives(100)["width_us"] == 120_000
    r.rest()
    assert [r.ask(300)[1], r.ask(80)[1]] == [None, None]      # 500 ms with the two
    assert r.refuses(0.001) == ("The valve may be open for 500 ms in a session, of which 0 ms are"
                                " left (safety.reward.maxTotalMsPerSession).")
    assert r.came_of(3)["outcome"] == "done"
    r.rest()
    assert "of which 0 ms are left" in r.refuses(1)
    assert r.water.telemetry()["water"]["open_us"] == 500_000


def test_water_what_is_left_is_told_before_it_is_used_up(rig):
    """What runs, what waits and a flush count. So nobody is offered what would be refused."""
    r = rig(limits={**LIMITS, "maxTotalMsPerSession": 500}, prime=400)
    assert r.water.limits() == {"longest_us": 300_000, "gap_us": 20_000, "most_us": 500_000,
                                "left_us": 500_000}
    r.valve.says = [120_000]
    r.gives(100)
    r.rest()
    flush, waiting = r.holds(70, action="prime", operator=True), r.ask(80)[0]
    assert r.water.limits()["left_us"] == 230_000
    r.lets_go()
    assert [r.came_of(cmd_id)["outcome"] for cmd_id in (flush, waiting)] == ["done", "done"]
    r.rest()
    assert "of which 230 ms are left" in r.refuses(231)
    assert r.gives(230)["outcome"] == "done"
    assert r.water.limits()["left_us"] == 0


def test_water_the_rewards_that_the_task_did_not_get_are_counted(rig):
    """By the way that asks, by the device, and as the session ends; an operator hears it anyway."""
    r = rig()
    r.valve.says = [Pulse("refused", reason="x")]
    r.gives(70)
    r.rest()
    r.refuses(301)
    r.refuses(301, operator=True)
    assert r.water.telemetry()["water"]["refused"] == 2
    r.water.close()
    r.refuses(70)
    assert r.water.telemetry()["water"] == {"open_us": 0, "rewards": 0, "manual": 0, "refused": 3}


def test_water_a_refusal_uses_nothing_up_and_does_not_hold_the_next_one_up(rig):
    r = rig(limits={**LIMITS, "minIntervalMs": 60_000, "maxTotalMsPerSession": 100})
    r.valve.says = [Pulse("refused", reason="the device itself gives no pulse of this length")]
    row = r.gives(100)
    assert (row["outcome"], row["src"], row["device"]) == ("refused", "device", "valve")
    assert row["data"]["reason"] == ("The valve's device has refused it: the device itself gives no"
                                     " pulse of this length.")
    assert r.gives(100)["outcome"] == "done"          # neither the total nor the gap knows of it


def test_water_before_the_session_has_begun_there_is_none(rig):
    """Whatever the motion worker asks for: somebody may be putting the animal on the ball."""
    r = rig()
    r.has_begun = False
    assert r.refuses(70) == NOT_STARTED
    r.has_begun = True
    assert r.gives(70)["outcome"] == "done" and r.opened == [2]


def test_water_that_nobody_could_find_in_the_record_is_not_given(rig):
    r = rig()

    def fails(row, t_host_ns=None):
        raise RecordError("no")

    r.recorder.command, command = fails, r.recorder.command
    assert r.ask(70) == (1, "It could not be recorded.")
    r.recorder.command = command
    assert r.gives(70)["cmd_id"] == 2 and r.opened == [2]


# --- one pulse at a time --------------------------------------------------------------------------

def gaps_us(r):
    """From the end of each pulse, by the valve's own notes, to the start of the next."""
    ends = [t for what, _, t in r.valve.told if what == "end"]
    starts = [t for what, _, t in r.valve.told if what == "open"]
    return [(start - end) // 1000 for end, start in zip(ends, starts[1:])]


def test_water_two_rewards_of_one_sample_are_both_given_one_after_the_other(rig):
    """By the rules of the experiment the animal has earned both, and the valve cannot give them at
    once. The record says that the second had to wait, and for how long."""
    r = rig()
    first, second = r.ask(70)[0], r.ask(50)[0]
    assert r.came_of(first)["outcome"] == r.came_of(second)["outcome"] == "done"
    assert "reason" not in r.came_of(first)["data"]
    waited = r.came_of(second)["data"]["reason"]
    assert waited.startswith("It has waited ") and waited.endswith(" ms for the valve.")
    assert r.outputs_told[-1]["reason"] == waited
    assert re.fullmatch(r"\d+(\.\d)?", waited.split()[3])
    assert float(waited.split()[3]) >= 90                # the pulse of 70 ms and the gap of 20
    [gap] = gaps_us(r)
    assert gap >= 20_000


def test_water_a_reward_earned_right_after_an_operators_waits_for_it(rig):
    """An operator who gives water at the end of a lap must not make a trial without a reward."""
    r = rig()
    by_hand = r.holds(100, operator=True)
    assert not r.water.owes_the_task                 # its end would not wait for this one
    earned = r.ask(70)[0]
    assert r.water.owes_the_task and r.water.telemetry()["valve"]["open"]
    r.lets_go()
    assert [r.came_of(i)["outcome"] for i in (by_hand, earned)] == ["done", "done"]
    assert gaps_us(r)[0] >= 20_000


def test_water_an_operator_means_now(rig):
    """Neither behind another pulse nor in the gap after it: they can press again."""
    r = rig(limits={**LIMITS, "minIntervalMs": 60_000})
    r.holds(100)
    assert r.refuses(50, operator=True) == "The valve is busy with another pulse."
    r.lets_go()
    r.came_of(1)
    assert r.refuses(50, operator=True) == ("The last pulse has just ended: this rig keeps 60 s"
                                            " between two (safety.reward.minIntervalMs).")
    assert r.opened == [1] and r.alarms == []     # and the answer is all that the operator needs


def test_water_the_gap_is_kept_to_the_microsecond(rig):
    r = rig(limits={**LIMITS, "minIntervalMs": 60_000})
    r.gives(70)
    free_ns = r.water._free_ns
    r.clock.now_ns = lambda: free_ns - 1000
    assert r.refuses(50, operator=True).startswith("The last pulse has just ended")
    r.clock.now_ns = lambda: free_ns
    assert r.ask(50, operator=True)[1] is None


def test_water_what_would_come_too_late_is_refused(rig):
    """A second after what it did, the animal would take it for something else. So a rig that keeps
    its valve closed for longer gives one of two rewards at one sample, and says so."""
    r = rig(limits={**LIMITS, "minIntervalMs": 1500})
    r.holds(70)
    why = r.refuses(70)
    assert why.startswith("The valve is not free for another 15")
    assert why.endswith(" ms, and by then the animal would no longer know what the water is for.")
    assert r.alarms == [("reward", f"A reward of the task was not given: {why}",
                         {"code": "reward_not_given", "cmd_id": 2, "seq": 7})]
    r.lets_go()


def test_water_a_reward_that_waits_for_longer_than_it_should_is_refused_too(rig):
    """The pulse before it has gone on for longer than anybody could know when it was asked for."""
    r = rig()
    r.holds(70)
    late, why_not = r.ask(70)
    assert why_not is None
    r.clock.ahead_ns += 1500 * MS
    r.lets_go()
    assert re.fullmatch(r"It has waited 1\d{3}(\.\d)? ms for the valve, and by now the animal"
                        r" would no longer know what the water is for\.",
                        r.came_of(late)["data"]["reason"])
    assert r.opened == [1] and [(a[2]["code"], a[2]["cmd_id"]) for a in r.alarms] == [
        ("reward_not_given", late)]
    r.rest()
    assert r.gives(70)["outcome"] == "done"        # it has used nothing up


def test_water_a_task_that_asks_without_end_gets_what_a_second_holds(rig, monkeypatch):
    """What waits is bounded by the time that it waits, so nothing goes on for long once the task
    has stopped asking."""
    r = rig(limits={"maxPulseMs": 300, "minIntervalMs": 200, "maxTotalMsPerSession": 60_000})
    r.holds(100)
    answers = [r.ask(100)[1] for _ in range(49)]
    assert [why is None for why in answers] == [True] * 3 + [False] * 46   # at 300, 600 and 900 ms
    assert len(r.alarms) == 1                       # one for all of them
    assert r.water.owes_the_task
    monkeypatch.setattr(water_module, "WAIT_S", 60)   # for the last a busy computer takes longer
    r.lets_go()
    for cmd_id in (1, 2, 3, 4):
        assert r.came_of(cmd_id)["outcome"] == "done"
    wait_for(lambda: not r.water.owes_the_task)
    assert min(gaps_us(r)) >= 200_000


# --- the size of a reward -------------------------------------------------------------------------

POINTS = [[30, 1.5], [50, 3.5], [100, 7.5]]


def test_water_a_volume_becomes_a_width_by_straight_lines_between_the_points():
    c = Calibration(POINTS)
    assert [c.width_us(ul) for ul in (1.5, 2.5, 3.5, 5.5, 7.5)] == [30_000, 40_000, 50_000, 75_000,
                                                                   100_000]
    assert [c.width_us(ul) for ul in (1.499, 7.501, 0.001)] == [None] * 3
    assert [c.volume_ul(us) for us in (30_000, 40_000, 75_000, 100_000)] == [1.5, 2.5, 5.5, 7.5]
    assert [c.volume_ul(us) for us in (29_999, 100_001)] == [None] * 2
    # A volume and the width that it gets belong together, whatever they are rounded to
    assert all(c.volume_ul(c.width_us(ul / 1000)) == ul / 1000 for ul in range(1500, 7501, 7))
    one = Calibration([[70, 4.6]])
    assert (one.width_us(4.6), one.width_us(4.5), one.volume_ul(70_000)) == (70_000, None, 4.6)
    fractions = Calibration([[70.0004, 4.6], [90.0006, 6]])   # points have whole microseconds, too
    assert (fractions.width_us(4.6), fractions.volume_ul(70_000)) == (70_000, 4.6)


def test_water_a_volume_is_given_and_stands_in_the_record(rig):
    r = rig(points=POINTS)
    row = r.gives(ul=5.5)
    request = r.rows[0]
    assert (request["width_us"], request["data"]) == (75_000, {"volume_ul": 5.5})
    assert (row["width_us"], row["data"]["volume_ul"]) == (75_000, 5.5)
    assert r.outputs_told[0]["volume_ul"] == 5.5
    r.rest()
    assert r.gives(40)["data"]["volume_ul"] == 2.5              # also for one that asks for ms
    assert r.water.telemetry()["water"] == {"open_us": 115_000, "volume_ul": 8.0, "rewards": 2,
                                            "manual": 0}
    r.rest()
    assert r.refuses(ul=7.6) == ("Nobody has measured how long 7.6 µl take: the calibration of the"
                                 " valve goes from 1.5 to 7.5 µl.")
    one = rig(points=[[70, 4.6]])
    assert one.refuses(ul=4).endswith("the calibration of the valve has only 4.6 µl.")
    assert one.gives(ul=4.6)["width_us"] == 70_000


@pytest.mark.parametrize("points, longest_ms, volumes", [
    (POINTS, 300, [1.5, 7.5]), (POINTS, 75, [1.5, 5.5]), (POINTS, 30, [1.5, 1.5]),
    ([[10, 1], [40, 2]], 20, [1, 1.333]),      # and not 1.334, for which the valve is open too long
    (POINTS, 29, None), (None, 300, None)])
def test_water_which_volumes_can_be_asked_for_is_told(rig, points, longest_ms, volumes):
    r = rig(points=points, limits={**LIMITS, "maxPulseMs": longest_ms})
    assert r.water.limits().get("volumes_ul") == volumes
    for ul in volumes or ():
        r.rest()
        assert r.gives(ul=ul)["outcome"] == "done"


def test_water_what_the_calibration_does_not_tell_is_left_out(rig):
    """A pulse beyond the points, and one that was cut short below them. The volume of the session
    is not known then either."""
    r = rig(points=POINTS)
    r.valve.says = [40_300, 41_100, 100_900, 20_000, 101_100]
    volumes = []
    for ms in (40, 40, 100, 100, 100):
        r.rest()
        volumes.append(r.gives(ms)["data"].get("volume_ul"))
    # Within a millisecond it is the pulse that the calibration was measured with; what is longer or
    # shorter gave what the lines say of its real length
    assert volumes == [2.5, 2.61, 7.5, None, None]
    assert "volume_ul" not in r.water.telemetry()["water"]
    r.rest()
    assert r.gives(40)["data"]["volume_ul"] == 2.5
    assert "volume_ul" not in r.water.telemetry()["water"]


def test_water_nobody_says_how_much_came_of_a_pulse_that_was_cut_short_somewhere(rig):
    """By a device that does not measure its pulses. Of a whole one the calibration knows it."""
    r = rig(points=POINTS)
    r.valve.says = [Pulse("done"), Pulse("truncated")]
    whole = r.gives(50)
    r.rest()
    cut = r.gives(50)
    assert whole["data"]["volume_ul"] == 3.5 and cut["outcome"] == "truncated"
    assert "volume_ul" not in {**cut["data"], **r.outputs_told[1], **r.water.telemetry()["water"]}
    assert cut["data"]["commanded_us"] == 50_000


def test_water_without_a_calibration_a_volume_is_refused_with_what_to_write(rig):
    r = rig()
    why = r.refuses(ul=4)
    assert why == (
        'The rig file has no calibration of the valve, so nobody knows how long 4 µl take. Write'
        ' what you have measured into it, "calibration": {"valve": {"points": [[ms, ul], ...]}}, or'
        ' give the reward in milliseconds (durationMs).')
    assert r.rows[0]["data"] == {"volume_ul": 4} and "width_us" not in r.rows[0]
    assert r.outputs_told[0]["commanded_us"] is None
    assert "volume_ul" not in r.gives(70)["data"]      # nor does the record claim one


def test_water_a_value_of_the_task_is_not_known_here(rig):
    r = rig(points=POINTS)
    why = 'Only the task knows its value "rewardMs": say how many milliseconds or microlitres.'
    assert r.refuses({"param": "rewardMs"}, operator=True) == why
    assert r.refuses(ul={"var": "rewardMs"}, operator=True) == why
    assert [row["data"] for row in r.rows[::2]] == [
        {"source": "operator", "duration_ms": {"param": "rewardMs"}},
        {"source": "operator", "volume_ul": {"var": "rewardMs"}}]


# --- an operator, and a flush ---------------------------------------------------------------------

def test_water_an_operators_reward_counts_as_theirs(rig):
    r = rig(points=POINTS)
    row = r.gives(50, operator=True)
    assert (r.rows[0]["src"], r.rows[0]["data"], "trial" in r.rows[0]) == (
        "operator", {"source": "operator"}, False)
    assert row["outcome"] == "done" and r.outputs_told[0]["source"] == "operator"
    assert r.water.telemetry()["water"] == {"open_us": 50_000, "volume_ul": 3.5, "rewards": 0,
                                            "manual": 1}
    assert not r.water.owes_the_task


BY_BUTTON = {"source": "operator", "button": "drops"}


def test_water_of_a_button_waits_as_the_tasks_does_and_counts_as_given_by_hand(rig):
    """Two rewards of one button come one after the other. Whoever has pressed it is told only that
    it was done, so a refusal raises an alarm."""
    r = rig()
    first = r.holds(100, **BY_BUTTON)
    second = r.ask(70, **BY_BUTTON)[0]
    assert r.water.owes_the_task                     # an end behind it waits for its water
    r.lets_go()
    assert [r.came_of(i)["outcome"] for i in (first, second)] == ["done", "done"]
    assert gaps_us(r)[0] >= 20_000
    assert r.rows[0]["data"] == BY_BUTTON
    assert {name: r.outputs_told[0][name] for name in BY_BUTTON} == BY_BUTTON
    water = r.water.telemetry()["water"]
    assert (water["rewards"], water["manual"]) == (0, 2)
    assert r.alarms == []
    why = r.refuses(9_000, **BY_BUTTON)
    assert [(alarm[1], alarm[2]["code"]) for alarm in r.alarms] == [
        (f"The water of the button drops was not given: {why}", "reward_not_given")]


def test_water_of_a_button_that_did_not_come_as_it_should_raises_an_alarm(rig):
    """Its answer says no more than that the button was pressed."""
    r = rig()
    r.valve.says = [Pulse("refused", reason="no")]
    assert r.gives(70, **BY_BUTTON)["outcome"] == "refused"
    r.rest()
    r.valve.says = [Pulse("truncated", 3000, "hardware")]
    assert r.gives(70, **BY_BUTTON)["outcome"] == "truncated"
    wait_for(lambda: len(r.alarms) == 2)
    assert [(alarm[1].partition(":")[0], alarm[2]["code"]) for alarm in r.alarms] == [
        ("The water of the button drops was not given", "reward_not_given"),
        ("The water of the button drops was cut short", "reward_cut_short")]


def test_water_that_was_earned_in_a_silence_has_waited_since(rig):
    """For the animal it makes no difference whether the valve was late or the motion worker."""
    r = rig()
    cmd_id, why_not = r.water.ask({**STAMP, "duration_ms": 70}, 0, late_us=100_000)
    assert why_not is None
    row = r.came_of(cmd_id)
    waited_ms = float(re.fullmatch(r"It has waited ([\d.]+) ms for the valve\.", row["data"]["reason"])[1])
    assert row["outcome"] == "done" and waited_ms >= 100
    r.holds(300)
    # Each of the two alone would not be too much
    why = r.water.ask({**STAMP, "duration_ms": 70}, 0, late_us=990_000)[1]
    assert why.startswith("The valve is not free for another")
    r.lets_go()
    r.rest()
    why = r.water.ask({**STAMP, "duration_ms": 70}, 0, late_us=1_100_000)[1]
    assert why.startswith("It has waited 1100 ms for the valve")


def test_water_of_a_button_waits_out_a_silence(rig):
    r = rig()
    r.water.hold("The ball is silent.")
    assert r.refuses(50, operator=True) == "The ball is silent."
    cmd_id, why_not = r.ask(50, **BY_BUTTON)
    assert why_not is None and r.opened == []
    r.water.release()
    assert r.came_of(cmd_id)["outcome"] == "done"


def test_water_a_flush_has_a_limit_of_its_own_and_is_no_reward(rig):
    r = rig(prime=900, points=POINTS)
    row = r.gives(900, operator=True, action="prime")
    assert (r.rows[0]["action"], row["outcome"], row["width_us"]) == ("prime", "done", 900_000)
    assert r.outputs_told[0]["action"] == "prime"
    assert r.water.telemetry()["water"] == {"open_us": 0, "volume_ul": 0.0, "rewards": 0,
                                            "manual": 0}
    r.rest()
    assert r.refuses(900.1, operator=True, action="prime") == (
        "A pulse of 900.1 ms is too long for this rig, whose valve may be open for 900 ms at a time"
        " (safety.prime.maxPulseMs).")
    # It is a pulse like any other for what the valve may do in a session, and for the next one
    assert "of which 100 ms are left" in r.refuses(101)
    assert r.gives(100)["outcome"] == "done"
    assert r.recorder.counts()["rewards_commanded"] == 2


def test_water_without_that_limit_nothing_is_flushed(rig):
    r = rig()
    assert r.refuses(1, operator=True, action="prime") == (
        'The rig file does not say how long the line may be flushed: write "prime": {"maxPulseMs":'
        ' ...} into its "safety".')
    assert r.opened == []


# --- what the device says -------------------------------------------------------------------------

@pytest.mark.parametrize("says, outcome, data", [
    (69_100, "done", {}),
    (68_900, "truncated", {"reason": "Its device has closed the valve too early."}),
    (Pulse("failed", reason="the device reports: jammed", is_closed=False), "failed",
     {"reason": "Nobody knows how much water came: the device reports: jammed."}),
    (Pulse("unresolved", reason="the device did not say what became of it", is_closed=False),
     "unresolved",
     {"reason": "Nobody knows how much water came: the device did not say what became of it."}),
    (DeviceError("the cable is out"), "failed",
     {"reason": "Nobody knows how much water came: the cable is out."}),
    (Pulse("done"), "done", {"commanded_us": 70_000}),
], ids=["nearly", "too-early", "failed", "unresolved", "not-sent", "nobody-measured"])
def test_water_what_the_device_says_is_what_the_record_says(rig, says, outcome, data):
    r = rig()
    r.valve.says = [says]
    row = r.gives(70)
    more = {k: v for k, v in row["data"].items() if not k.startswith("t_")}
    assert (row["outcome"], more) == (outcome, data)
    width = says if isinstance(says, int) else None
    assert (row.get("width_us"), r.outputs_told[0]["width_us"]) == (width, width)
    given = outcome in ("done", "truncated")
    assert row.get("timing") == ({int: "hardware"}.get(type(says), "unreported") if given else None)
    assert r.water.telemetry()["water"] == {
        "open_us": width or (70_000 if given else 0), "rewards": int(outcome == "done"),
        "manual": 0, **({"unmeasured": 1} if given and width is None else {})}
    # If nobody knows whether it has closed, it is told to
    closings = [what for what, *_ in r.valve.told if what == "close"]
    assert len(closings) == (0 if given else 1)
    assert "may_be_open" not in r.water.telemetry()["valve"]
    assert [(a[1], a[2]["code"]) for a in r.alarms] == {
        "done": [], "truncated": [("A reward of the task was cut short: Its device has closed the"
                                   " valve too early.", "reward_cut_short")]}.get(
        outcome, [(data.get("reason"), "water_unknown")])


def test_water_monitors_get_the_words_of_a_driver_as_the_link_can_carry_them(rig):
    """One text that the protocol does not know, a slash for example, and they could not read any of
    the message (E3, E4). The record has them as they are."""
    r = rig()
    said = r"ReadFile of \\.\COM5 failed: [Errno 5] Input/output error"
    r.valve.says = [DeviceError(f"{said}\n(a second line)")]
    assert r.gives(70)["data"]["reason"] == f"Nobody knows how much water came: {said}."
    assert r.outputs_told[0]["reason"].endswith("COM5 failed: [Errno 5] Input output error.")


def test_water_each_kind_of_trouble_raises_one_alarm(rig):
    r = rig()
    for _ in range(3):
        r.refuses(500)
        r.refuses(ul=4)
        r.refuses(500, operator=True)          # who asks has the answer
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=True)] * 2
    for _ in range(2):
        r.gives(70)
        r.rest()
    assert [(a[2]["code"], a[2]["cmd_id"]) for a in r.alarms] == [
        ("reward_not_given", 1), ("reward_not_given", 2), ("water_unknown", 10)]


def test_water_a_valve_that_was_open_for_too_long_raises_an_alarm(rig):
    """Its device was told 70 ms. Whatever the reason, somebody has to look at it."""
    r = rig()
    r.valve.says = [lambda width_us: Pulse("done", 302_000, "hardware")]
    assert r.gives(70)["width_us"] == 302_000
    assert r.alarms == [("valve", "The valve was open for 302 ms, longer than this rig allows (300"
                                  " ms), although it was to close after 70 ms",
                         {"code": "valve_open_too_long", "cmd_id": 1, "seq": 7})]


def test_water_a_valve_that_closes_late_raises_an_alarm_once(rig):
    """The rig would allow so long a pulse, but nobody has asked for that much water. One that is a
    little late is no news on a busy computer."""
    r = rig()
    r.valve.says = [73_300, 100_000, 100_000]
    for _ in range(3):
        assert r.gives(70)["outcome"] == "done"
        r.rest()
    assert r.alarms == [("valve", "The valve was open for 100 ms, although it was to close after 70"
                                  " ms", {"code": "valve_open_too_long", "cmd_id": 2, "seq": 7})]


def test_water_a_width_that_cannot_be_is_not_believed(rig):
    """A device whose clock is broken says that the valve was open for longer than the time since it
    was told to open. Nobody knows then how long it was, nor whether it is closed."""
    r = rig()

    def nonsense(width_us):
        r.clock.ahead_ns -= 2_000_000_000 * 1000   # what Valve adds for it
        return Pulse("done", 2_000_000_000, "hardware")

    r.valve.says = [nonsense]
    row = r.gives(70)
    assert row["outcome"] == "unresolved" and "width_us" not in row
    assert row["data"]["reason"].startswith(
        "Nobody knows how much water came: its device says that the valve was open for 2000 s, and"
        " it was told to open only ")
    assert [what for what, *_ in r.valve.told] == ["open", "end", "close"]
    r.rest()
    assert r.gives(70)["outcome"] == "done"        # it has used up no more than it was asked for


# --- a valve that may be open ---------------------------------------------------------------------

def look(cmd_id):
    return ("valve", "The valve may still be open: its device has not said that it has closed it."
                     " Look at it, and shut off the water by hand if it runs",
            {"code": "valve_may_be_open", "cmd_id": cmd_id, "seq": 7})


def test_water_a_valve_that_does_not_close_gives_nothing_until_it_has(rig, monkeypatch):
    monkeypatch.setattr(water_module, "RETRY_S", 0.01)
    r = rig(limits={**LIMITS, "maxTotalMsPerSession": 3_600_000})
    r.valve.closes = False
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    first, waiting = r.ask(70)[0], r.ask(70)[0]
    assert r.came_of(first)["outcome"] == "unresolved"
    assert r.came_of(waiting)["data"]["reason"] == MAY_BE_OPEN
    wait_for(lambda: len(r.alarms) == 3)
    assert look(1) in r.alarms
    assert ("reward", f"A reward of the task was not given: {MAY_BE_OPEN}",
            {"code": "reward_not_given", "cmd_id": waiting, "seq": 7}) in r.alarms
    assert r.water.telemetry()["valve"] == {"available": True, "open": False, "may_be_open": True}
    r.rest()
    assert r.refuses(70) == r.refuses(70, operator=True) == MAY_BE_OPEN
    wait_for(lambda: [what for what, *_ in r.valve.told].count("close") > 5)   # again and again
    r.valve.closes = True
    wait_for(lambda: r.warnings)
    assert r.warnings == [("valve_closed", "The valve is closed: its device has said so after all",
                           {"cmd_id": 1})]
    assert "may_be_open" not in r.water.telemetry()["valve"] and len(r.alarms) == 3
    assert r.gives(70)["outcome"] == "done" and r.opened == [1, 5]


def test_water_the_end_says_nothing_new_of_a_valve_that_may_be_open(rig):
    r = rig()
    r.valve.closes = False
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    r.gives(70)
    wait_for(lambda: look(1) in r.alarms)
    with pytest.raises(DeviceError):
        r.water.close()
    assert [alarm[2]["code"] for alarm in r.alarms] == ["water_unknown", "valve_may_be_open"]
    assert r.water.telemetry()["valve"]["may_be_open"]      # and stays so


@pytest.mark.parametrize("says", [Pulse("unresolved", reason="x", is_closed=False),
                                  Pulse("failed", reason="x", is_closed=False),
                                  Pulse("refused", reason="busy", is_closed=False)],
                         ids=lambda pulse: pulse.outcome)
def test_water_the_gap_begins_once_the_valve_is_closed(rig, says):
    """A device that does not say so, or that says that a pulse was still running, may have held it
    open until it has answered the closing."""
    r = rig(limits={**LIMITS, "minIntervalMs": 100})
    close = r.valve.safe_state

    def slowly():
        r.clock.ahead_ns += 500 * MS
        close()

    r.valve.safe_state, r.valve.says = slowly, [says]
    first, second = r.ask(70)[0], r.ask(70)[0]
    assert (r.came_of(first)["outcome"], r.came_of(second)["outcome"]) == (says.outcome, "done")
    [closed] = [t for what, _, t in r.valve.told if what == "close"]
    [_, opened] = [t for what, _, t in r.valve.told if what == "open"]
    assert opened - closed >= 100 * MS


def test_water_a_device_that_tells_of_the_end_before_it_comes_does_not_shorten_the_gap(rig):
    """Its clock is a little fast. By this computer's the valve is still open."""
    r = rig()

    def early(width_us):
        r.clock.ahead_ns -= 25 * MS      # what Valve adds is the whole width
        return Pulse("done", width_us, "hardware")

    r.valve.says = [early]
    for cmd_id in (r.ask(300)[0], r.ask(70)[0]):
        assert r.came_of(cmd_id)["outcome"] == "done"
    [first, second] = [t for what, _, t in r.valve.told if what == "open"]
    assert second - first >= (300 + 20) * MS


def test_water_as_long_as_nobody_knows_that_the_valve_is_closed_it_counts_as_open(rig, monkeypatch):
    """Or a valve that stays open until it is told to close would give more than a session has. If
    its device says later for how long it really was open, that counts."""
    monkeypatch.setattr(water_module, "RETRY_S", 0.01)
    r = rig(limits={"maxPulseMs": 1000, "minIntervalMs": 60_000, "maxTotalMsPerSession": 1000})

    def left_ms():
        r.clock.ahead_ns += 60_000 * MS
        return float(re.search(r"of which ([\d.]+) ms are left", r.refuses(1000))[1])

    r.valve.closes = False
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    r.gives(70)
    wait_for(lambda: look(1) in r.alarms)
    r.clock.ahead_ns += 500 * MS
    r.valve.closes = True
    wait_for(lambda: r.warnings)
    # The gap, too, begins only now
    assert r.refuses(1, operator=True).startswith("The last pulse has just ended")
    assert left_ms() <= 430
    r.water.answered_late(PulseOutcome(1, True, 123, t_on_dev_us=0, t_off_dev_us=520_000))
    assert left_ms() == 480

    def silent(width_us):
        r.clock.ahead_ns += 300 * MS
        return Pulse("unresolved", reason="x", is_closed=False)

    r.valve.says = [silent]              # and closes when it is told to
    r.gives(70)
    assert left_ms() <= 480 - 370


def test_water_the_word_of_a_broken_clock_does_not_use_up_a_session(rig):
    """No pulse was longer than the time since the valve was told to open."""
    r = rig()
    r.valve.says = [Pulse("unresolved", reason="x")]
    r.gives(70)
    r.water.answered_late(PulseOutcome(1, True, 5, t_on_dev_us=0, t_off_dev_us=2_000_000_000))
    r.rest()
    assert r.gives(70)["outcome"] == "done"


def test_water_a_late_answer_changes_nothing_but_that_the_valve_is_closed(rig, monkeypatch):
    """Rule H8 of the device protocol. How long it was open counts for the limits all the same."""
    monkeypatch.setattr(water_module, "RETRY_S", 60)
    r = rig(limits={**LIMITS, "minIntervalMs": 9000, "maxTotalMsPerSession": 500})
    r.valve.closes = False
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    r.gives(70)
    r.clock.ahead_ns += 9999 * MS
    r.water.answered_late(PulseOutcome(1, True, 123, t_on_dev_us=10, t_off_dev_us=410_010))
    row = r.rows[-1]
    # It may have closed just now
    assert r.refuses(1, operator=True).startswith("The last pulse has just ended")
    assert row == {"src": "device", "kind": "outcome", "cmd_id": 1, "outcome": "done",
                   "device": "valve", "width_us": 410_000, "timing": "hardware",
                   "data": {"late": True}}
    assert "may_be_open" not in r.water.telemetry()["valve"] and len(r.warnings) == 1
    assert any("open for 410 ms, longer than this rig" in reason for _, reason, _ in r.alarms)
    assert r.water.telemetry()["water"] == {"open_us": 0, "rewards": 0, "manual": 0}
    r.valve.closes = True
    r.rest()
    assert "of which 90 ms are left" in r.refuses(91)
    assert r.gives(90)["outcome"] == "done"
    trials = r.folder / TRIALS
    r.recorder.close()
    assert read_table(trials).rows == []


def test_water_an_answer_that_comes_as_its_time_runs_out_stands_behind_what_was_said(rig):
    """The first outcome of a request is its outcome for whoever reads the record."""
    r = rig()

    def too_late(width_us):
        r.water.answered_late(PulseOutcome(1, True, 5, t_on_dev_us=0, t_off_dev_us=70_000))
        return Pulse("unresolved", reason="x", is_closed=False)

    r.valve.says = [too_late]
    r.gives(70)
    wait_for(lambda: len(r.rows) == 3)
    assert [(row["outcome"], row["data"].get("late")) for row in r.rows[1:]] == [
        ("unresolved", None), ("done", True)]


@pytest.mark.parametrize("word, outcome, why", [
    ("range", "refused", "The valve's device has refused it: the device itself gives no pulse of"
                         " this length."),
    ("jammed", "failed", "Nobody knows how much water came: the device reports: jammed.")])
def test_water_a_late_answer_says_the_same_as_one_in_time(rig, word, outcome, why):
    """A device that reports a fault has not refused the pulse: the valve may have opened."""
    r = rig()
    r.valve.says = [Pulse("unresolved", reason="x")]
    r.gives(70)
    r.water.answered_late(PulseOutcome(1, False, 5, reason=word))
    assert (r.rows[-1]["outcome"], r.rows[-1]["data"]) == (outcome, {"late": True, "reason": why})


def test_water_an_answer_to_a_pulse_that_is_still_to_come_is_not_taken_for_it(rig):
    """From a device that counts its pulses wrongly. The first outcome of a request is its outcome
    for the trials table and for whoever reads the record."""
    r = rig()
    says("trial_start", r, trial=1, block=None)
    r.holds(70), r.ask(50)
    for cmd_id in (0, 2, 3):
        r.water.answered_late(PulseOutcome(cmd_id, True, 5, t_on_dev_us=0, t_off_dev_us=9))
    r.valve.says = [Pulse("done", 70_000, "hardware"), Pulse("unresolved", reason="x")]
    r.lets_go()
    assert r.came_of(2)["outcome"] == "unresolved" and len(r.rows) == 4
    r.recorder.close()
    [trial] = read_table(r.folder / TRIALS).rows
    assert (trial["rewards_done"], trial["rewards_unresolved"]) == (1, 1)


def test_water_a_device_that_never_stops_answering_does_not_fill_the_record(rig):
    r = rig()
    r.gives(70)
    for _ in range(1000):
        r.water.answered_late(PulseOutcome(1, False, 5, reason="busy"))
    assert len(r.rows) == 2 + water_module.MAX_LATE


def test_water_a_valve_on_the_balls_device_is_not_closed_during_a_session(rig, monkeypatch):
    """Its stop would end the samples too. The next pulse is what can tell that it has closed."""
    monkeypatch.setattr(water_module, "RETRY_S", 0.01)
    r = rig(shared=True)
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    r.gives(70)
    wait_for(lambda: len(r.alarms) == 2)
    time.sleep(0.1)
    assert r.water.telemetry()["valve"]["may_be_open"]
    assert "close" not in [what for what, *_ in r.valve.told]
    r.valve.says = [Pulse("refused", reason="the device itself gives no pulse of this length")]
    r.rest()
    r.gives(70)                          # which says nothing of the pulse before
    assert r.water.telemetry()["valve"]["may_be_open"]
    assert r.gives(70)["outcome"] == "done"
    assert "may_be_open" not in r.water.telemetry()["valve"]


def test_water_one_alarm_says_that_a_valve_may_be_open_until_it_is_known_to_be_closed(rig):
    """Also if other pulses have been asked for since, and at the end."""
    r = rig(shared=True)
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False), Pulse("refused", reason="x")]
    for _ in range(2):
        r.gives(70)
        r.rest()
    r.valve.closes = False
    with pytest.raises(DeviceError):
        r.water.close()
    assert [alarm for alarm in r.alarms if alarm[0] == "valve"] == [look(1)]


# --- the end of a session -------------------------------------------------------------------------

def test_water_the_end_closes_the_valve_at_once_and_says_what_came_of_the_pulse(rig):
    r = rig()
    running, waiting = r.holds(300), r.ask(70)[0]
    r.water.close()
    assert [what for what, *_ in r.valve.told] == ["open", "close", "end"]
    cut = r.came_of(running)
    assert (cut["outcome"], cut["width_us"], cut["timing"], cut["src"]) == (
        "truncated", 3000, "software", "runtime")
    assert cut["data"]["reason"] == "The session ended during the pulse."
    assert r.came_of(waiting)["data"] == {"reason": ENDING}
    assert r.water.telemetry() == {
        "valve": {"available": True, "open": False},
        "water": {"open_us": 3000, "rewards": 0, "manual": 0, "refused": 1}}
    # Nothing opens it any more, and what is asked for too late raises no alarm
    assert r.refuses(70) == ENDING
    r.water.close()
    assert r.opened == [1] and r.alarms == []


def test_water_a_pulse_that_is_being_sent_is_not_overtaken_by_the_closing(rig):
    """Behind the closing it would open the valve of a session that is over."""
    r = rig()
    being_sent, go_on, fire = threading.Event(), threading.Event(), r.valve.fire

    def slowly(cmd_id, width_us):
        being_sent.set()
        assert go_on.wait(20)
        fire(cmd_id, width_us)

    r.valve.fire, r.valve.holds = slowly, True
    r.ask(300)
    assert being_sent.wait(20)
    closing = threading.Thread(target=r.water.close)
    closing.start()
    time.sleep(0.05)
    assert r.valve.told == []                        # the closing waits
    go_on.set()
    closing.join(20)
    assert [what for what, *_ in r.valve.told][:2] == ["open", "close"]
    assert r.came_of(1)["outcome"] == "truncated"


def test_water_a_pulse_that_is_about_to_begin_does_not_once_the_session_ends(rig):
    r = rig()
    with r.water._firing:                     # as the end holds it when it comes first
        cmd_id = r.ask(70)[0]
        wait_for(lambda: r.water._running is not None)
        r.water._ending = True
    assert r.came_of(cmd_id)["data"] == {"reason": ENDING} and r.opened == []


def test_water_the_answer_to_the_closing_decides_what_is_said_of_the_valve_in_the_end(rig):
    """The driver could not end the pulse by itself; but then the closing went through."""
    r = rig()
    failed = Pulse("failed", reason="x", is_closed=False)
    r.valve.outcome = lambda: (r.valve.go_on.wait(20), failed)[1]
    r.holds(300)
    r.water.close()
    assert r.came_of(1)["outcome"] == "failed"
    assert r.warnings == [] and [alarm[2]["code"] for alarm in r.alarms] == ["water_unknown"]
    assert "may_be_open" not in r.water.telemetry()["valve"]


@pytest.mark.parametrize("pulses, in_pulse", [(0, False), (1, False), (2, True)])
def test_water_a_valve_that_does_not_answer_the_end_raises_an_alarm(rig, pulses, in_pulse):
    """Also if no pulse is running, or none has been given: nobody knows what a device does that has
    lost its power or its program."""
    r = rig()
    for _ in range(pulses - in_pulse):
        r.gives(70)
        r.rest()
    if in_pulse:
        r.holds(300)
    r.valve.closes = False
    with pytest.raises(DeviceError, match="did not say that it has closed"):
        r.water.close()
    source, words, about = look(pulses)
    assert r.alarms == [(source, words, about if pulses else {"code": "valve_may_be_open"})]
    assert r.water.telemetry()["valve"]["may_be_open"]


@pytest.mark.parametrize("closes_at_the_end", [True, False])
def test_water_what_is_said_of_the_valve_in_the_end_is_what_its_device_has_said_last(
        rig, monkeypatch, closes_at_the_end):
    """It was in doubt during the session, and perhaps closed since."""
    monkeypatch.setattr(water_module, "RETRY_S", 60 if closes_at_the_end else 0.01)
    r = rig()
    r.valve.closes = False
    r.valve.says = [Pulse("unresolved", reason="x", is_closed=False)]
    r.gives(70)
    wait_for(lambda: look(1) in r.alarms)
    r.valve.closes = True
    if not closes_at_the_end:
        wait_for(lambda: r.warnings)
        r.valve.closes = False
    with contextlib.suppress(DeviceError):
        r.water.close()
    assert [code for code, *_ in r.warnings] == ["valve_closed"]
    assert r.alarms.count(look(1)) == (1 if closes_at_the_end else 2)
    assert r.water.telemetry()["valve"].get("may_be_open", False) != closes_at_the_end


def test_water_two_who_end_the_session_at_once_find_all_of_it_recorded(rig):
    """The launcher's deadline comes while the session is ending: whoever is second would close the
    files under the first."""
    r = rig()
    go_on, safe_state, seen = threading.Event(), r.valve.safe_state, []

    def slowly():
        assert go_on.wait(20)
        safe_state()

    r.valve.safe_state = slowly
    r.holds(300), r.ask(70)
    r.valve.closes = False

    def ends():
        with pytest.raises(DeviceError):
            r.water.close()
        seen.append([row["outcome"] for row in r.rows if row["kind"] == "outcome"])

    both = [threading.Thread(target=ends) for _ in range(2)]
    for one in both:
        one.start()
    time.sleep(0.05)
    assert seen == []
    go_on.set()
    for one in both:
        one.join(20)
    assert [sorted(outcomes) for outcomes in seen] == [["refused", "truncated"]] * 2
    assert [what for what, *_ in r.valve.told].count("close") == 1


def test_water_a_device_that_hangs_does_not_hold_up_the_end(rig, monkeypatch):
    monkeypatch.setattr(water_module, "JOIN_S", 0.05)
    r = rig()
    hangs, outcome = threading.Event(), r.valve.outcome
    r.valve.outcome = lambda: (hangs.wait(20), outcome())[1]
    r.holds(300)
    r.water.close()
    row = r.came_of(1)
    assert (row["outcome"], row["data"]["reason"]) == (
        "unresolved", "Nobody knows how much water came: its device hangs.")
    assert "may_be_open" not in r.water.telemetry()["valve"]     # it has answered the closing
    n = len(r.rows)
    hangs.set()                                                  # what it says now comes too late
    r.water._thread.join(20)
    assert len(r.rows) == n


def hanging(r, *calls):
    """These calls of the valve do not come back until the test lets them."""
    lets_go = threading.Event()
    for name in calls:
        call = getattr(r.valve, name)
        setattr(r.valve, name, lambda *args, call=call: (lets_go.wait(20), call(*args))[1])
    return lets_go


def test_water_a_device_that_does_not_come_back_raises_the_alarm_and_the_session_can_end(rig, monkeypatch):
    """As the driver of a card may. Nobody can close such a valve from here, but somebody has to run."""
    for name in ("ANSWER_S", "JOIN_S"):
        monkeypatch.setattr(water_module, name, 0.05)
    r = rig()
    lets_go = hanging(r, "outcome", "safe_state")
    cmd_id, _ = r.ask(100)
    wait_for(lambda: r.opened == [cmd_id])
    r.water.look_for_answer()
    assert r.alarms == [] and "may_be_open" not in r.water.telemetry()["valve"]   # it is not over yet
    r.clock.ahead_ns += 200 * MS
    for _ in range(3):
        r.water.look_for_answer()
    assert [(a[0], a[2]["code"]) for a in r.alarms] == [("valve", "valve_may_be_open")]
    assert r.water.telemetry()["valve"]["may_be_open"]
    r.water.hold("The ball is silent.")
    r.water.close_held()                             # the guard is not held up either
    begun = time.monotonic()
    with pytest.raises(DeviceError, match="hangs: it does not come back from the call that closes"):
        r.water.close()
    assert time.monotonic() - begun < 5
    assert r.came_of(cmd_id)["outcome"] == "unresolved"
    assert r.water.telemetry()["valve"]["may_be_open"]
    lets_go.set()


def test_water_a_device_that_comes_back_late_takes_the_alarm_back(rig, monkeypatch):
    monkeypatch.setattr(water_module, "ANSWER_S", 0.05)
    r = rig()
    lets_go = hanging(r, "outcome")
    cmd_id, _ = r.ask(100)
    wait_for(lambda: r.opened == [cmd_id])
    r.clock.ahead_ns += 200 * MS
    r.water.look_for_answer()
    assert r.water.telemetry()["valve"]["may_be_open"]
    lets_go.set()
    assert r.came_of(cmd_id)["outcome"] == "done"
    assert [warning[0] for warning in r.warnings] == ["valve_closed"]
    assert "may_be_open" not in r.water.telemetry()["valve"]


def test_water_a_pulse_that_the_computer_has_timed_is_short_only_if_somebody_cut_it(rig):
    """One call to a card takes some milliseconds longer than another, which says nothing of the water.
    A device that times it itself knows."""
    r = rig()
    r.valve.says = [Pulse("done", 15_000, "software"), Pulse("done", 15_000, "hardware")]
    assert [r.gives(20)["outcome"], (r.rest(), r.gives(20))[1]["outcome"]] == ["done", "truncated"]
    r.rest()
    cmd_id = r.holds(100)
    r.water.hold("The ball is silent.")
    r.water.close_held()
    assert r.came_of(cmd_id)["outcome"] == "truncated"


# --- no valve, and what a page is told ------------------------------------------------------------

def test_water_a_rig_without_a_valve_says_so(rig):
    r = rig(valve=False)
    assert r.refuses(70) == r.refuses(70, operator=True) == NO_VALVE
    assert [alarm[1] for alarm in r.alarms] == [f"A reward of the task was not given: {NO_VALVE}"]
    assert r.water.telemetry() == {"valve": {"available": False, "reason": NO_VALVE}}
    assert r.water.limits() is None
    assert link_errors({"type": "session.state", "t": 1, "data": {
        "state": "running", "session": "s", "telemetry": r.water.telemetry()}}) == []
    r.water.close()


# --- anything goes --------------------------------------------------------------------------------

@pytest.mark.parametrize("seed", range(20))
def test_water_whatever_is_asked_for_the_limits_hold_and_the_record_is_right(rig, seed):
    """Random requests of the task and an operator, at random moments, to a valve that closes early,
    late or without a word, and an end in the middle of it. Held against the valve's own notes."""
    random = Random(seed)
    limits = {"maxPulseMs": random.choice([50, 300]), "minIntervalMs": random.choice([0, 5, 30]),
              "maxTotalMsPerSession": random.choice([300, 1000, 5000])}
    r = rig(limits=limits, prime=random.choice([None, 800]), points=random.choice([None, POINTS]))

    def lasts(width_us):
        kind = random.random()
        if kind < 0.1:
            return Pulse("unresolved", reason="x", is_closed=False)
        if kind < 0.2:
            return Pulse("refused", reason="x", is_closed=random.random() < 0.5)
        if kind < 0.3:
            return Pulse("done")
        return Pulse("done", random.choice([width_us, width_us // 2, width_us + 900]), "hardware")

    r.valve.says = [lasts] * 500
    n = random.randrange(20, 60)
    for _ in range(n):
        operator, flush = random.random() < 0.3, random.random() < 0.2
        size = {"ul": random.choice([1, 2, 5, 9])} if random.random() < 0.3 and not flush else {
            "ms": random.choice([1, 20, 49.9995, 50, 70, 300, 300.001, 800])}
        r.ask(**size, operator=operator or flush, action="prime" if flush else "reward")
        if random.random() < 0.4:
            r.clock.ahead_ns += random.randrange(200) * MS
        if random.random() < 0.3:
            time.sleep(0.002)
    r.water.close()

    rows = {kind: [row for row in r.rows if row["kind"] == kind] for kind in ("request", "outcome")}
    assert [row["cmd_id"] for row in rows["request"]] == list(range(1, n + 1))
    assert sorted(row["cmd_id"] for row in rows["outcome"]) == list(range(1, n + 1))
    assert sorted(o["cmd_id"] for o in r.outputs_told) == list(range(1, n + 1))
    asked = {row["cmd_id"]: row for row in rows["request"]}
    came = {row["cmd_id"]: row for row in rows["outcome"]}
    # The valve has opened for those that the record says it did, each once, and for no others
    went = [cmd_id for cmd_id, row in came.items() if "t_sent_ns" in row.get("data", {})]
    assert sorted(r.opened) == sorted(went) and len(set(r.opened)) == len(r.opened)
    longest = {"reward": limits["maxPulseMs"] * 1000, "prime": 800_000}
    assert all(asked[i]["width_us"] <= longest[asked[i]["action"]] for i in went)
    # As the limits count: the real time, or if nobody knows it what was asked for
    counted = sum(came[i].get("width_us", asked[i]["width_us"]) for i in went
                  if came[i]["outcome"] != "refused")
    assert counted <= limits["maxTotalMsPerSession"] * 1000 + 900   # which a pulse may last longer
    ended = None
    for what, cmd_id, t in r.valve.told:
        if what == "open" and ended is not None:
            assert t - ended >= limits["minIntervalMs"] * MS
        if what == "end" and came[cmd_id]["outcome"] != "refused":   # then it has not opened
            ended = t
    # The sums are those of the record
    given = [i for i in went if came[i]["outcome"] in ("done", "truncated")
             and asked[i]["action"] == "reward"]
    water = r.water.telemetry()["water"]
    assert water["open_us"] == sum(came[i].get("width_us", asked[i]["width_us"]) for i in given)
    assert water["rewards"] + water["manual"] == sum(came[i]["outcome"] == "done" for i in given)
    assert water.get("refused", 0) == sum(
        row["outcome"] == "refused" and asked[i]["src"] == "motion" for i, row in came.items())
    volumes = [came[i]["data"].get("volume_ul") for i in given]
    if r.rig.calibration and None not in volumes:
        assert water["volume_ul"] == pytest.approx(sum(volumes))
    else:
        assert "volume_ul" not in water
    assert "may_be_open" not in r.water.telemetry()["valve"]
