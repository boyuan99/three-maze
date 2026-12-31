"""What the steps of the operator do to the animal, the water and the data (backend/src/operator_console.py,
and the methods operator_... of hallway_base.py), also in the middle of something: a reward, a fall, a reset,
the end of the session.

A session is simulated in virtual time beside the window of an operator (control_window.py). The animal runs
straight ahead at 33.5 cm/s: the session runs from 2.5 s on, and a trial of 70 cm ends about every 2.2 s.
"""
import asyncio
import json
import math
import random
import re
import threading
from types import SimpleNamespace

import pytest

from backend.src import operator_console
from backend.src.hallway_base import HallwayExperiment
from backend.src.operator_console import OperatorConsole, Refused, Setting
from control_window import ControlWindow, operate, record_in, sent
from hallway_sessions import VirtualTimeLoop, left_open, now, straight, trace_session, turning
from test_hallway_base import rows
from test_operator_console import SELF_CONTAINED
from test_valve_pulses import VALVE_FILES

HALLWAY = "hallway01_experiment.py"
FALLING = "hallway02_experiment.py"
SESSION_OVER = "The session ended before this was done"
MAY_BE_OPEN = "The valve could not be closed: it may still be open!"


def calls(trace, kinds):
    """What was asked of the hardware and the files, in order, without the times."""
    return [line.split(" ", 1)[1] for line in trace if re.search(rf"^\S+ ({kinds})", line)]


def pulses(trace):
    """[ms at which the valve opened, ms it stayed open]"""
    assert left_open(trace) == []
    writes = [re.search(r"^(\S+) daq write \[(\S+)\]", line) for line in trace]
    writes = [(float(write[1]), float(write[2])) for write in writes if write]
    return [(at, round(until - at, 3)) for (at, volts), (until, _) in zip(writes, writes[1:]) if volts]


def lengths(trace):
    return [ms for _, ms in pulses(trace)]


def resets(trace):
    """When the player was put back to the start, in s after the opening."""
    return [ms / 1000 for ms, data in sent(trace, "position_confirm") if data.get("action") == "set"]


def causes(found):
    return [event["cause"] for event in found.window.events("reset")]


def stay_open(daq):
    """A write() for the DAQ task that no longer takes 0 V."""
    write = daq.write

    def refusing(data, auto_start):
        if data == [0.0]:
            raise RuntimeError("the card does not answer")
        write(data, auto_start)
    return refusing


@pytest.fixture
def experiment(tmp_path):
    """experiment(code): the folder with an experiment new.py whose class has this content."""
    def write(code):
        (tmp_path / "experiments").mkdir()
        (tmp_path / "experiments" / "new.py").write_text(
            "import asyncio\nfrom backend.src.hallway_base import HallwayExperiment\n"
            f"class Experiment(HallwayExperiment):\n    {code}\n", encoding="utf-8")
        return tmp_path
    return write


# --- Water -----------------------------------------------------------------------------------------

def test_a_reward_opens_the_valve_once_and_is_no_reward_of_the_task():
    async def script(window):
        await window.at(3)
        assert await window.step("reward") == {"ms": 70, "n": 1}
        await window.at(3.6)
        assert await window.step("reward", ms=45.5) == {"ms": 45.5, "n": 2}

    found = operate(HALLWAY, script, seconds=6.0)
    assert lengths(found.trace) == [70, 45.5, 70]
    assert [at for at, _ in pulses(found.trace)][:2] == pytest.approx([3000, 3600], abs=1)
    status, told = found.window.status, found.window.events("reward")
    assert (status["rewards"], status["manualRewards"], status["waterMs"]) == (1, 2, 185.5)
    assert status["summary"]["numRewards"] == 1
    assert [(event["n"], event["ms"], event["manual"]) for event in told] == [
        (1, 70, True), (2, 45.5, True), (1, 70, False)]
    last = [status.get("lastRewardAt") for status in found.window.messages("session_status")]
    assert set(last) == {None, told[2]["t"]}  # the task's
    # By its time a window finds the step again whose answer it has not got
    steps = found.window.events("operator")
    assert [step["sentAt"] - 1_767_323_045_000 for step in steps] == pytest.approx([3000, 3600], abs=1)
    assert [step["t"] - step["sentAt"] for step in steps] == pytest.approx([70, 45.5], abs=1)


def test_a_reward_is_given_at_most_twice_a_second():
    async def script(window):
        await window.at(4.5)
        for _ in range(100):  # a key that is held down for 2 s
            asyncio.create_task(window.ask("operator", {"action": "reward", "ms": 40}))
            await asyncio.sleep(0.02)
        await asyncio.sleep(0.1)
        assert {answer["error"] for answer in window.messages("operator_error")} == {
            "The valve is open already", "At most two rewards a second"}

    found = operate(HALLWAY, script, motion=straight(0), seconds=8.0)
    at = [ms for ms, _ in pulses(found.trace)]
    assert len(at) == 4 and all(499.9 <= after - before <= 520.1 for before, after in zip(at, at[1:]))


@pytest.mark.parametrize("ms", [39.9, 300.1, 0, -5, 70000, "70", True, [70], 1e999, 10**400, float("nan")])
def test_a_reward_stays_within_the_declared_limits(ms):
    async def script(window):
        await window.at(3)
        assert await window.refused("reward", ms=ms) == f"Reward: from 40 to 300 ms, not {ms!r:.40}"

    assert pulses(operate(HALLWAY, script, seconds=4.0).trace) == []


def test_without_declared_limits_only_the_usual_reward_can_be_given(experiment):
    async def script(window):
        await window.at(3)
        assert window.status["steps"] == [  # neither set nor run
            "reward", "teleport", "freeze", "display", "note", "mark", "endSession"]
        assert "declares no limits" in await window.refused("reward", ms=30)
        assert await window.step("reward") == {"ms": 40, "n": 1}

    found = operate("new.py", script, experiment("WATER_DURATION_MS = 40"), seconds=4.0)
    assert lengths(found.trace) == [40]


@pytest.mark.parametrize("ms", [0, 1001])
def test_no_reward_that_the_task_could_not_give_either(experiment, ms):
    async def script(window):
        await window.at(3)
        assert await window.refused("reward") == f"A reward lasts more than 0 and at most 1000 ms, not {ms}"

    assert pulses(operate("new.py", script, experiment(f"WATER_DURATION_MS = {ms}"), seconds=4.0).trace) == []


class WindowsLoop(VirtualTimeLoop):
    """Its clock goes in steps of 1/64 s, as the one that Python has on Windows. It never sleeps, as the
    backend does not while it polls the treadmill."""

    class Selector(VirtualTimeLoop.Selector):
        def select(self, timeout=None):
            self.loop.now += 0.0005
            return []

    def __init__(self):
        super().__init__()
        self._clock_resolution = 1 / 64

    def time(self):
        return math.floor(self.now * 64) / 64


def shortest_pulse(ms):
    """How long the valve is open at least, in ms, when a reward of this length is asked for at any moment
    between two steps of the clock."""
    async def pulses():
        loop, lengths = asyncio.get_running_loop(), []
        for wait in range(32):  # of 0.5 ms
            experiment, writes = HallwayExperiment("test", {}), []
            experiment.daq_task = SimpleNamespace(write=lambda volts, auto_start: writes.append(loop.now))
            start = loop.time() + 1 / 64 + wait * 0.0005
            while loop.now < start:
                await asyncio.sleep(0)
            await experiment.operator_reward(ms)
            lengths.append(1000 * (writes[1] - writes[0]))
        return min(lengths)

    with asyncio.Runner(loop_factory=WindowsLoop) as runner:
        return runner.run(pulses())


def test_the_lowest_reward_that_is_offered_opens_the_valve(experiment_class):
    """asyncio can end a pulse almost two steps of the clock early."""
    lowest = {experiment_class(filename).OPERATOR_SETTINGS["WATER_DURATION_MS"][2] for filename in VALVE_FILES}
    assert min(map(shortest_pulse, lowest)) > 15
    assert shortest_pulse(30) < 2  # so nobody may be offered this


def test_no_reward_without_a_valve_or_before_the_session_runs():
    async def script(window):
        await window.at(2)
        assert await window.refused("reward") == "The session is still starting"
        await window.at(3)
        assert "reward" not in window.status["steps"]
        assert await window.refused("reward") == (
            "There is no valve: Could not find an installation of NI-DAQmx")

    operate(HALLWAY, script, daq="missing", seconds=4.0)


def test_no_reward_while_a_trial_is_rewarded():
    async def script(window):
        await window.valve_opens()
        assert await window.refused("reward") == "The valve is open already"

    assert lengths(operate(HALLWAY, script, seconds=6.0).trace) == [70]


def test_a_trial_that_ends_during_a_manual_reward_gets_its_own_after_it():
    async def script(window):
        await window.at(4)  # the trial ends at 4.17
        await window.step("reward", ms=300)

    found = operate(HALLWAY, script, seconds=6.0)
    (first, first_ms), (second, second_ms) = pulses(found.trace)
    assert (first_ms, second_ms) == (300, 70) and second == pytest.approx(first + 300, abs=1)
    assert [event["manual"] for event in found.window.events("reward")] == [True, False]
    assert found.window.status["trials"] == found.window.status["rewards"] == 1


def test_two_windows_at_once_give_one_reward():
    async def beside(server, rig):
        windows = [ControlWindow(server, rig) for _ in range(2)]
        for window in windows:
            await window.observe()
        await window.at(3)
        answers = await asyncio.gather(*(window.ask("operator", {"action": "reward"}) for window in windows))
        assert sorted(kind for kind, _ in answers) == ["operator_done", "operator_error"]
        assert windows[0].events() == windows[1].events()  # both are told
        await window.session_ends()
        for window in windows:
            await window.leave()

    assert lengths(trace_session(HALLWAY, beside=beside, seconds=4.0)) == [70]


def test_the_window_that_asked_may_leave_during_the_reward():
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        window.send_message("operator", {"action": "reward"})
        await window.valve_opens()
        await window.leave()

    assert lengths(trace_session(HALLWAY, beside=beside, seconds=4.0)) == [70]


@pytest.mark.parametrize("end", ["close", "crash", "quit"])
def test_the_end_of_the_session_closes_the_valve_of_a_manual_reward(end):
    async def script(window):
        await window.at(3.9)
        assert await window.ask("operator", {"action": "reward", "ms": 300}) == ("operator_error", {
            "action": "reward", "error": SESSION_OVER, "code": "INTERNAL_ERROR"})  # nobody knows how much of it came

    found = operate(HALLWAY, script, end=end, seconds=4.0)
    assert calls(found.trace, "daq write|daq close|serial close") == [
        "daq write [5.0] True", "daq write [0.0] True", "daq close", "serial close"]
    assert "4000.000 daq write [0.0] True" in found.trace
    assert [(line["error"], line["code"]) for line in found.record] == [(SESSION_OVER, "INTERNAL_ERROR")]
    assert (found.window.status["manualRewards"], found.window.status["waterMs"]) == (0, 0)


def warnings(window):
    return [event["text"] for event in window.events("warning")]


def test_a_valve_that_does_not_open_or_does_not_close():
    """The operator is told: the water may still be running."""
    async def script(window):
        await window.at(3)
        daq = window.server.active_experiment.daq_task
        write = daq.write

        def fail_after_all(data, auto_start):
            write(data, auto_start)
            if data == [5.0]:
                raise RuntimeError("the card does not answer")

        daq.write = fail_after_all
        assert await window.refused("reward") == "RuntimeError: the card does not answer"
        assert window.rig.valve_open_at is None and not window.events("warning")
        await window.at(3.6)
        daq.write = stay_open(daq)
        assert (await window.ask("operator", {"action": "reward"}))[1] == {
            "action": "reward", "error": "RuntimeError: the card does not answer", "code": "INTERNAL_ERROR"}
        assert warnings(window) == [MAY_BE_OPEN]
        daq.write = write

    found = operate(HALLWAY, script, motion=straight(0), seconds=5.0)
    assert found.window.status["manualRewards"] == 0 and "5000.000 daq write [0.0] True" in found.trace
    assert found.window.status["valve"] == {"available": True}  # the end has closed it


def test_the_status_says_it_as_long_as_the_valve_may_be_open():
    """Also while the next pulse goes on, of which nobody knows yet whether it closes the valve."""
    async def script(window):
        await window.at(3)
        daq = window.server.active_experiment.daq_task
        write, daq.write = daq.write, stay_open(daq)
        await window.refused("reward")
        assert [event.get("code") for event in window.events("warning")] == ["VALVE_MAY_BE_OPEN"]
        await window.at(3.3)
        assert window.status["valve"] == {"available": True, "mayBeOpen": True}
        daq.write = write
        await window.at(3.6)
        reward = asyncio.create_task(window.step("reward", ms=300))
        await asyncio.sleep(0.1)
        await window.step("mark")
        assert window.status["valve"] == {"available": True, "mayBeOpen": True}
        await reward
        assert window.status["valve"] == {"available": True}

    operate(HALLWAY, script, motion=straight(0), seconds=5.0)


def test_that_the_valve_may_be_open_is_told_whatever_an_experiment_does_with_its_log(experiment):
    """Here it keeps the lines for itself. Any method can be overridden."""
    async def script(window):
        await window.at(3)
        window.server.active_experiment.daq_task.write = stay_open(window.server.active_experiment.daq_task)
        assert await window.refused("reward") == "RuntimeError: the card does not answer"
        (told,) = window.events("warning")
        assert (told["text"], told["code"]) == (MAY_BE_OPEN, "VALVE_MAY_BE_OPEN")

    window = operate("new.py", script, experiment("""
    def log(self, message, level=0):
        self.lines = [*getattr(self, 'lines', []), message]
    """), seconds=4.0).window
    assert window.status["valve"]["mayBeOpen"] is True and len(window.events("warning")) == 1


def test_the_next_sessions_say_it_until_one_of_them_has_closed_the_valve():
    """The output of the card keeps its voltage, and nothing closes the valve before the first pulse."""
    async def beside(server, rig):
        window, (n, stuck) = ControlWindow(server, rig), next(sessions)
        await window.observe()
        await window.at(3)
        said.append([status["valve"].get("mayBeOpen") for status in window.messages("session_status")])
        daq = server.active_experiment.daq_task
        if stuck:
            daq.write = stay_open(daq)
        if n != 1:  # the second session gives no water
            await window.ask("operator", {"action": "reward"})
        await window.session_ends()
        said.append(window.status["valve"].get("mayBeOpen"))
        await window.leave()

    sessions, said = enumerate((True, True, False)), []
    trace_session(HALLWAY, beside=beside, motion=straight(0), scenes=3, seconds=4.0)
    first, after_first, second, after_second, third, after_third = said
    assert (set(first), after_first) == ({None}, True)
    assert (set(second), after_second) == ({True}, True) and len(second) > 2
    assert (set(third), after_third) == ({True}, None)


def test_another_valve_that_closes_does_not_take_it_back():
    """An experiment can use another output of the card, while the water of the first one runs on."""
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        daq = server.active_experiment.daq_task
        if not said:
            daq.write = stay_open(daq)
        await window.ask("operator", {"action": "reward"})
        await window.session_ends()
        said.append(window.status["valve"].get("mayBeOpen"))
        rig.config = {"daqChannel": "ao1"} if len(said) == 1 else {}  # of the next session
        await window.leave()

    said = []
    trace = trace_session(HALLWAY, beside=beside, motion=straight(0), scenes=3, seconds=4.0)
    assert re.findall(r"daq channel \('Dev1/(\w+)'", "\n".join(trace)) == ["ao0", "ao1", "ao0"]
    assert said == [True, True, None]


def test_after_a_reward_that_failed_come_that_of_the_task_and_the_next_one():
    async def script(window):
        await window.at(3)
        daq = window.server.active_experiment.daq_task
        write, daq.write = daq.write, stay_open(daq)
        await window.refused("reward")
        daq.write = write
        await window.at(5)
        assert await window.step("reward", ms=100) == {"ms": 100, "n": 1}

    found = operate(HALLWAY, script, seconds=6.0)
    assert lengths([line for line in found.trace if float(line.split()[0]) > 3500]) == [70, 100]
    assert (found.window.status["trials"], found.window.status["rewards"]) == (1, 1) and resets(found.trace)


@pytest.mark.parametrize("fails_after_ms, told_at", [(0, {"3370.000", "4000.000"}), (100, set())])
def test_the_end_of_the_session_cannot_close_the_valve_either(fails_after_ms, told_at):
    """The card fails during a reward, or after it: then the valve is closed already."""
    async def script(window):
        await window.at(3.3)
        reward = asyncio.create_task(window.ask("operator", {"action": "reward"}))
        await window.at(3.3 + fails_after_ms / 1000)
        daq = window.server.active_experiment.daq_task
        daq.write = stay_open(daq)
        await reward

    found = operate(HALLWAY, script, seconds=4.0)
    assert {line.split()[0] for line in found.trace if MAY_BE_OPEN in line} == told_at
    assert calls(found.trace, "daq close|serial close") == ["daq close", "serial close"]
    assert found.window.status["valve"].get("mayBeOpen", False) is bool(told_at)


# --- Back to the start -----------------------------------------------------------------------------

def test_teleport_is_an_aborted_trial():
    async def script(window):
        await window.at(3.5)
        assert await window.step("teleport", to="start") == {}
        assert window.status["position"]["z"] == 0 and window.status["trials"] == 0

    found = operate(HALLWAY, script, seconds=6.0)
    assert resets(found.trace)[0] == pytest.approx(3.5, abs=0.06)
    assert causes(found) == ["operator", "trial"] and len(pulses(found.trace)) == 1
    # The trial goes on, so its number and its time stay
    (end,) = found.window.events("trial_end")
    assert end["trial"] == 1 and end["durationS"] == pytest.approx(3.1, abs=0.15)
    back_by_operator, back_after_trial = (data for _, data in sent(found.trace, "position_confirm")
                                          if data["action"] == "set")
    assert back_by_operator == back_after_trial
    # As at the end of a trial, a row at the last place and one at the start
    ahead = [float(row[1]) for row in rows(found.trace)]
    back = ahead.index(0)
    assert ahead[back - 1] > 30 and 0 < ahead[back + 1] < 4


def test_teleport_during_a_reward_is_the_reset_that_follows_it():
    async def script(window):
        await window.valve_opens()
        assert await window.step("teleport", to="start") == {}

    found = operate(HALLWAY, script, seconds=6.0)
    assert len(resets(found.trace)) == 1 and causes(found) == ["trial"]


def test_teleport_is_for_the_trial_that_the_operator_saw():
    """If it has ended since, the next one would be aborted in its place."""
    async def script(window):
        await window.at(3)
        assert await window.step("teleport", to="start", trial=1) == {}
        await window.valve_opens()  # the trial has ended, and the way back to the start is due anyway
        assert await window.step("teleport", to="start", trial=1) == {}
        assert await window.refused("teleport", to="start", trial=1) == (
            "This was meant for trial 1, but now trial 2 runs")
        assert await window.step("teleport", to="start", trial=2) == {}

    assert causes(operate(HALLWAY, script, seconds=6.0)) == ["operator", "trial", "operator"]


def test_teleport_twice_at_once_is_one_reset():
    async def script(window):
        await window.at(3.51)
        assert await asyncio.gather(*(window.step("teleport", to="start") for _ in range(2))) == [{}, {}]

    found = operate(HALLWAY, script, seconds=4.0)
    assert len(resets(found.trace)) == 1 and len(found.window.events("operator")) == 2


def test_teleport_before_a_reset_has_been_confirmed():
    """The window answers late: at first the backend drops its positions, which are still from the end."""
    async def script(window):
        await window.until(lambda: window.events("reset"))
        assert await window.step("teleport", to="start") == {}

    found = operate(HALLWAY, script, delay_ms=120, seconds=6.0)
    first, second = found.window.events("reset")[:2]
    assert (first["cause"], first["trial"], second["cause"], second["trial"]) == ("trial", 1, "operator", 2)
    assert second["t"] - first["t"] > 120
    assert found.window.status["trials"] == found.window.status["rewards"]


@pytest.mark.parametrize("delay_ms", [0, 25, 60, 130])
@pytest.mark.parametrize("period_ms", [50, 4])
def test_after_a_teleport_no_position_from_before_it_counts(delay_ms, period_ms):
    """Near the start only their samples tell late positions from new ones. An answer to a late one would
    reach the window right after the reset and take its place."""
    async def script(window):
        await window.at(2.8)
        await window.step("teleport", to="start")

    found = operate(HALLWAY, script, period_ms=period_ms, delay_ms=delay_ms, motion=straight(14), seconds=3.6)
    (reset,) = [i for i, line in enumerate(found.trace) if '"action": "set"' in line]
    before = [data for _, data in sent(found.trace[:reset], "position_confirm")]
    assert -9 < before[-1]["z"] < -4  # so the late positions are within 10 cm of the start as well
    newest = max(data["seq"] for _, data in sent(found.trace[:reset], "serial_data"))
    after = [data for _, data in sent(found.trace[reset + 1:], "position_confirm")]
    assert len(after) > 5 and min(data["seq"] for data in after) > newest
    places = [data["z"] for data in after]
    assert places[0] > -1 and all(there < here for here, there in zip(places, places[1:]))


def test_teleport_ends_a_fall():
    async def script(window):
        await window.at(6)
        assert window.events("fall") and window.status["falls"] == 1
        assert await window.step("teleport", to="start") == {}

    found = operate(FALLING, script, falls=((4.5, 6),), seconds=8.0)
    assert causes(found) == ["trial", "operator"]
    locked = [(ms, data["lockMovement"]) for ms, data in sent(found.trace, "position_confirm")]
    assert all(is_locked for ms, is_locked in locked if 5000 < ms < 5950) and not locked[-1][1]


@pytest.mark.parametrize("options", [dict(unplugged=3.0), dict(stalls=((3, 9),))])  # no samples, no frames
def test_teleport_is_refused_when_no_position_comes(options):
    async def script(window):
        await window.at(4)
        assert await window.refused("teleport", to="start") == (
            "No position came from the stimulus window for 2 s, so the animal stays where it is")

    found = operate(HALLWAY, script, motion=straight(20), seconds=10.0, **options)
    assert "operator" not in causes(found)  # nor when positions come again


@pytest.mark.parametrize("early", [1e-3, 1e-12, 0, -1e-12, -1e-3])  # s
@pytest.mark.parametrize("at_once", [True, False])
def test_a_teleport_is_refused_or_done_but_never_both(early, at_once):
    """A position comes when the patience for it ends, just before or just after that."""
    async def session():
        experiment = HallwayExperiment("test", {})
        experiment.is_active = True
        answers = []

        def position():
            async def take():
                answers.append((await experiment.process_position_update({"z": -30}))["action"])
            if at_once:
                with pytest.raises(StopIteration):  # it waits for nothing
                    take().send(None)
            else:
                asyncio.create_task(take())

        asyncio.get_running_loop().call_at(2 - early, position)
        try:
            await experiment.operator_teleport()
            answers.append("done")
        except Refused:
            answers.append("refused")
        await asyncio.sleep(0.01)
        return set(answers)

    with asyncio.Runner(loop_factory=VirtualTimeLoop) as runner:
        assert runner.run(session()) in ({"set", "done"}, {"update", "refused"})


def test_a_teleport_is_one_reset_however_soon_the_next_position_comes(run):
    async def session():
        experiment = HallwayExperiment("test", {})
        experiment.is_active = True
        asked = asyncio.create_task(experiment.operator_teleport())
        await asyncio.sleep(0)
        replies = [await experiment.process_position_update({"z": -30}) for _ in range(2)]
        await asked
        return [reply["action"] for reply in replies]

    assert run(session()) == ["set", "update"]


def test_the_next_session_gets_its_positions_after_a_teleport_at_the_end():
    """The samples are numbered anew, so the last number of the old session tells nothing any more."""
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        if not beside.is_second:
            beside.is_second = True
            await window.at(3.99)
            window.send_message("operator", {"action": "teleport", "to": "start"})
        await window.at(4.5)
        await window.leave()

    beside.is_second = False
    trace = trace_session(HALLWAY, beside=beside, scenes=2, end="crash", delay_ms=60, seconds=4.05)
    assert len(resets(trace)) == 1
    starts = [i for i, line in enumerate(trace) if "INITIALIZE START" in line]
    assert len(rows(trace[starts[1]:])) > 20


def test_steps_before_the_first_sample():
    """The treadmill is silent: whatever needs no position can be done."""
    async def script(window):
        await window.at(3)
        assert window.status["state"] == "running"
        assert window.status["samples"] == {"count": 0, "perSecond": 0, "ageMs": None}
        assert await window.step("reward") == {"ms": 70, "n": 1}
        assert await window.step("freeze", on=True) == {}
        assert await window.step("set", name="TRIAL_END_Y", value=30) == {"fromTrial": 2}
        assert "No position came" in await window.refused("teleport", to="start")

    found = operate(HALLWAY, script, unplugged=2.01, seconds=6.0)
    assert lengths(found.trace) == [70] and rows(found.trace) == []
    assert {line["sampleUs"] for line in found.record} == {None}


# --- Freeze ----------------------------------------------------------------------------------------

def test_freeze_holds_the_player_and_lets_it_go_without_a_jump():
    async def script(window):
        await window.at(6)
        assert await window.step("freeze", on=True) == {} and window.status["frozen"] is True
        await window.at(9)
        assert await window.step("freeze", on=False) == {} and window.status["frozen"] is False

    options = dict(motion=turning, seconds=11.0)
    found = operate(HALLWAY, script, **options)
    samples = sent(found.trace, "serial_data")
    held = [data for ms, data in samples if 6000 < ms <= 9000]
    # As many samples as ever, for the window and in the data file, where the treadmill's own counts stay
    assert len(samples) == len(sent(trace_session(HALLWAY, **options), "serial_data")) and len(held) == 60
    assert all(data["velocity"] == {"x": 0, "y": None, "z": 0} and data["deltaTheta"] == 0 for data in held)
    row_of = {int(row[6]) // 50_000: row for row in rows(found.trace)}  # by the number of the sample
    assert len({tuple(row_of[n][:3]) for n in range(82, 139)}) == 1  # it stands from 6.1 to 8.95 s
    assert len({row_of[n][3] for n in range(82, 139)}) > 5

    # The speeds follow the heading that the window has, whatever turns the ball made meanwhile
    heading = 0
    for line in found.trace:
        if '"action": "set"' in line:
            heading = 0
        elif '"type": "serial_data"' in line:
            data = json.loads(line.split(" window ")[1])["data"]
            heading += data["deltaTheta"]
            left, ahead = (min(max(count * 0.0349 / 0.05, -100), 100) for count in turning(data["seq"])[:2])
            if data["velocity"]["z"]:
                z = left * math.sin(heading) - ahead * math.cos(heading)
                assert data["velocity"]["z"] == pytest.approx(z, abs=1e-4)
    # Where it goes on is where it stood, no farther than the one sample can move it
    places = [tuple(map(float, row_of[n][:2])) for n in range(138, 145)]
    assert 0.5 < max(math.dist(here, there) for here, there in zip(places, places[1:])) < 7


def test_freeze_does_not_hold_a_fall():
    async def script(window):
        await window.at(4.6)
        await window.step("freeze", on=True)

    assert causes(operate(FALLING, script, falls=((4.5, 10),), seconds=11.0)) == ["trial", "fall"]


def test_the_next_session_is_not_frozen_or_black():
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        assert (window.status["frozen"], window.status["blank"]) == (False, False)
        await window.step("freeze", on=True)
        await window.step("display", blank=True)
        assert server.console.is_blank
        await window.session_ends()
        assert not server.console.is_blank
        await window.leave()

    trace = trace_session(HALLWAY, beside=beside, scenes=2, seconds=5.0)
    assert any(data["velocity"]["z"] for ms, data in sent(trace, "serial_data") if 7500 < ms < 8000)


# --- The picture -----------------------------------------------------------------------------------

def test_display_tells_the_stimulus_window():
    async def script(window):
        await window.at(2)  # also while the session is starting
        assert await window.step("display", blank=True) == {} and window.status["blank"] is True
        await window.at(3)
        assert await window.step("display", blank=False) == {} and window.status["blank"] is False

    found = operate(HALLWAY, script, seconds=4.0)
    assert [(ms, data["blank"]) for ms, data in sent(found.trace, "display")] == [(2000, True), (3000, False)]


def test_a_stimulus_window_is_told_when_it_connects(new_server, run):
    server = new_server()
    server.console.begin(HALLWAY)
    for blank in (False, True):
        server.console.session.blank = blank
        assert run(server._handle_connect({}))["data"]["blank"] is blank


def test_a_window_that_connects_while_a_black_session_ends_is_not_black_in_its_own(new_server, run):
    """The end can take long, for example when the port does not close."""
    async def sessions():
        server, told = new_server(), asyncio.Queue()
        server.client_queues["the next window"] = told
        server.console.begin(HALLWAY)
        server.console.session.blank = True
        assert (await server._handle_connect({}))["data"]["blank"] is True
        for _ in range(2):  # the second session is not black, so the third has nothing to tell
            server.console.begin(FALLING)
        return [(message["type"], message["data"]) for message in told._queue]

    assert run(sessions()) == [("display", {"blank": False})]


# --- Settings --------------------------------------------------------------------------------------

def setting(window, name):
    return next(setting for setting in window.status["settings"] if setting["name"] == name)


def test_a_setting_counts_from_the_next_trial():
    async def script(window):
        await window.at(3)
        assert await window.step("set", name="TRIAL_END_Y", value=35) == {"fromTrial": 2}
        assert await window.step("set", name="WATER_DURATION_MS", value=120) == {"fromTrial": 2}
        end = {"name": "TRIAL_END_Y", "label": "Trial ends at", "unit": "cm", "min": 20, "max": 90}
        assert setting(window, "TRIAL_END_Y") == {**end, "value": 70, "waiting": 35}
        await window.step("teleport", to="start")  # the same trial again
        assert setting(window, "TRIAL_END_Y") == {**end, "value": 70, "waiting": 35}
        await window.until(lambda: window.events("trial_end"))
        await asyncio.sleep(0.11)
        assert setting(window, "TRIAL_END_Y") == {**end, "value": 35}

    found = operate(HALLWAY, script, seconds=8.0)
    first, *others = [float(end[1]) for line in found.trace if (end := re.search(r"completed at Y=(\S+)", line))]
    assert -72 < first <= -70 and len(others) > 1 and all(-37 < end <= -35 for end in others)
    assert lengths(found.trace) == [70, *[120] * len(others)]


def test_where_trials_begin_can_be_a_setting(experiment):
    """It counts for the trial that the operator reads: for the window, the data row, the speeds and the console."""
    async def script(window):
        await window.at(3)
        assert window.status["position"]["heading"] == 0.5
        assert await window.step("set", name="START_HEADING", value=1) == {"fromTrial": 2}
        await window.step("teleport", to="start")  # the same trial again
        assert window.status["position"] == {"x": 10, "z": -5, "y": 0.5, "heading": 0.5, "speed": 0}
        await window.until(lambda: window.events("trial_end"))
        await asyncio.sleep(0)
        assert window.server.console.session.place() == {"x": 10, "z": -5, "y": 0.5, "heading": 1}

    found = operate("new.py", script, experiment("""
    START, START_HEADING = (10, -5), 0.5
    OPERATOR_SETTINGS = {'START_HEADING': ('Looks to', 'rad', -3, 3)}
    def trial_ended(self):
        return self.position[1] < -40
    """), seconds=7.0)
    placed = [[data[name] for name in ("x", "z", "theta")] for _, data in sent(found.trace, "position_confirm")
              if data["action"] == "set"]
    assert placed[:3] == [[10, -5, 0.5], [10, -5, 0.5], [10, -5, 1]]
    begins = [i for i, row in enumerate(rows(found.trace)) if row[:2] == ["10.000", "5.000"]]
    assert [rows(found.trace)[i][2] for i in begins[:2]] == ["0.500", "1.000"]
    ahead = [data["velocity"] for ms, data in sent(found.trace, "serial_data") if ms > 1000 * resets(found.trace)[2]][0]
    assert math.atan2(-ahead["x"], -ahead["z"]) == pytest.approx(1)


def test_a_setting_that_would_end_every_trial_at_the_start_gives_no_water(experiment):
    """The player waits where its trial has ended until the operator has set something else."""
    async def script(window):
        await window.at(3)
        await window.step("set", name="TRIAL_END_Y", value=40)
        await window.at(8)
        assert warnings(window) == [
            "Error in the backend: Every trial would end where it begins, with water each time: START is at z = 50, "
            "and a trial ends beyond -40 and 40 (TRIAL_END_Y)"]
        assert (window.status["trials"], window.events("reset")) == (1, [])
        await window.step("set", name="TRIAL_END_Y", value=60)
        await window.until(lambda: window.events("reset"))

    found = operate("new.py", script, experiment("""
    START = (0, 50)
    OPERATOR_SETTINGS = {'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}
    """), seconds=10.0)
    assert lengths(found.trace) == [70] and found.window.status["trials"] == 1


def test_a_setting_that_comes_during_a_reward_counts_from_the_trial_that_follows():
    async def script(window):
        await window.valve_opens()
        assert await window.step("set", name="WATER_DURATION_MS", value=120) == {"fromTrial": 2}

    assert lengths(operate(HALLWAY, script, seconds=7.0).trace) == [70, 120]


def test_a_setting_can_be_taken_back_before_it_counts():
    async def script(window):
        await window.at(3)
        await window.step("set", name="WATER_DURATION_MS", value=120)
        await window.step("set", name="WATER_DURATION_MS", value=200)
        assert setting(window, "WATER_DURATION_MS")["waiting"] == 200
        await window.step("set", name="WATER_DURATION_MS", value=70)
        assert "waiting" not in setting(window, "WATER_DURATION_MS")

    assert lengths(operate(HALLWAY, script, seconds=7.0).trace) == [70, 70]


def test_a_setting_that_refuses_its_value_does_not_hold_up_the_reset(experiment):
    """Else the player would stay where the trial ends, and every position there would open the valve."""
    async def script(window):
        await window.at(3)
        await window.step("set", name="GAIN", value=5)
        await window.step("set", name="TRIAL_END_Y", value=35)

    found = operate("new.py", script, experiment("""
    OPERATOR_SETTINGS = {'GAIN': ('Gain', '', 1, 10), 'TRIAL_END_Y': ('End', 'cm', 20, 90)}
    @property
    def GAIN(self):
        return 3
    """), seconds=7.0)
    assert len(pulses(found.trace)) == len(resets(found.trace)) == 3 and not sent(found.trace, "error")
    assert warnings(found.window) == [
        "GAIN cannot be 5, so it stays as it is: property 'GAIN' of 'Experiment' object has no setter"]
    assert setting(found.window, "GAIN") == {
        "name": "GAIN", "label": "Gain", "unit": "", "min": 1, "max": 10, "value": 3}
    assert setting(found.window, "TRIAL_END_Y")["value"] == 35  # the other one counts


def test_true_is_no_number():
    """Python takes it for 1."""
    with pytest.raises(Refused):
        Setting("Gain", "", 0, 5).checked(True)


def test_a_number_of_numpy_can_be_a_setting(experiment):
    async def script(window):
        await window.at(3)
        assert setting(window, "TRIAL_END_Y")["value"] == 40

    operate("new.py", script, experiment("""
    import numpy
    TRIAL_END_Y = numpy.int64(40)
    OPERATOR_SETTINGS = {'TRIAL_END_Y': ('End', 'cm', 20, 90)}
    """), seconds=3.5)


@pytest.mark.parametrize("arguments, words", [
    ({"name": "TRIAL_END_Y", "value": 19}, "Trial ends at: from 20 to 90 cm, not 19"),
    ({"name": "TRIAL_END_Y", "value": None}, "Trial ends at: from 20 to 90 cm, not None"),
    ({"name": "MAX_REWARD_MS", "value": 5000}, "The experiment offers no setting 'MAX_REWARD_MS'"),
    ({"name": ["TRIAL_END_Y"], "value": 50}, "The experiment offers no setting ['TRIAL_END_Y']"),
    ({"name": "TRIAL_END_Y"}, "set: missing a required argument: 'value'"),
])
def test_only_what_the_experiment_declares_can_be_set(arguments, words):
    async def script(window):
        await window.at(3)
        assert await window.refused("set", **arguments) == words
        assert all("waiting" not in setting for setting in window.status["settings"])

    operate(HALLWAY, script, seconds=3.5)


def test_a_declaration_that_cannot_be_right_is_not_offered(experiment):
    async def script(window):
        await window.at(3)
        assert [setting["name"] for setting in window.status["settings"]] == ["TRIAL_END_Y"]
        assert window.status["actions"] == [{"name": "good", "label": "Do it"}]

    found = operate("new.py", script, experiment("""
    TRIAL_END_Y = 40
    OPERATOR_SETTINGS = {'TRIAL_END_Y': ('End', 'cm', 20, 90), 'TRIAL_END': ('End', 'cm', 20, 90),
                         'MAZE': ('Maze', '', 1, 2), 'WATER_DURATION_MS': ('Reward', 'ms', 300, 10),
                         'WATER_VOLTAGE': ('Valve', 'V')}
    OPERATOR_ACTIONS = {'good': 'Do it', 'bad': 'Do that', 'PORT': 'Port'}
    def good(self): pass
    """), seconds=4.0)
    wrong = [event["text"] for event in found.window.events("warning")]
    assert [text.split(": ", 1)[1] for text in wrong] == [
        "'Experiment' object has no attribute 'TRIAL_END'", "its value is None, not a number",
        "the lowest value is 300, the highest 10",
        "Setting.__new__() missing 2 required positional arguments: 'low' and 'high'",
        "'Experiment' object has no attribute 'bad'", "it is not a method"]
    assert wrong[0].startswith("OPERATOR_SETTINGS cannot offer TRIAL_END: ")
    assert wrong[-1].startswith("OPERATOR_ACTIONS cannot offer PORT: ")


@pytest.mark.parametrize("highest, limit, is_offered", [(1000, "", True), (1001, "", False),
                                                       (1500, "MAX_REWARD_MS = 1500", True)])
def test_no_reward_can_be_chosen_that_the_task_would_not_give(experiment, highest, limit, is_offered):
    """The trials after it would all go without water."""
    async def script(window):
        await window.at(3)
        assert bool(window.status["settings"]) is is_offered

    found = operate("new.py", script, experiment(f"""
    {limit}
    OPERATOR_SETTINGS = {{'WATER_DURATION_MS': ('Reward', 'ms', 30, {highest})}}
    """), seconds=3.5)
    assert warnings(found.window) == ([] if is_offered else [
        "OPERATOR_SETTINGS cannot offer WATER_DURATION_MS: above MAX_REWARD_MS, 1000 ms, the valve stays closed"])


@pytest.mark.parametrize("name", ["OPERATOR_SETTINGS", "OPERATOR_ACTIONS"])
def test_no_experiment_can_offer_something_for_all_others(name):
    """By writing into the dictionary that all inherit, instead of having one of its own."""
    with pytest.raises(TypeError):
        getattr(HallwayExperiment("test", {}), name)["TRIAL_END_Y"] = ("End", "cm", 20, 90)
    assert len(getattr(HallwayExperiment, name)) == 0


def test_a_declaration_that_is_no_dictionary_is_told(experiment):
    async def script(window):
        await window.at(3)
        assert window.status["settings"] == [] and window.status["actions"] == [{"name": "go", "label": "Go"}]

    window = operate("new.py", script, experiment("""
    OPERATOR_SETTINGS = ['TRIAL_END_Y']
    OPERATOR_ACTIONS = {'go': 'Go'}
    def go(self): pass
    """), seconds=3.5).window
    assert warnings(window) == [
        "OPERATOR_SETTINGS cannot offer TRIAL_END_Y: list indices must be integers or slices, not str"]


# --- Actions of the experiment ---------------------------------------------------------------------

def test_an_action_of_the_experiment(experiment):
    async def script(window):
        await window.at(2)
        assert await window.refused("run", name="count") == "The session is still starting"
        await window.at(3)
        assert "run" in window.status["steps"]
        waiting = asyncio.create_task(window.step("run", name="wait"))
        await asyncio.sleep(0.1)
        assert await window.step("run", name="count") == {"returned": 1}  # it does not wait for the other one
        assert await window.step("run", name="count") == {"returned": 2}
        assert await window.ask("operator", {"action": "run", "name": "fail"}) == ("operator_error", {
            "action": "run", "error": "ZeroDivisionError: division by zero", "code": "INTERNAL_ERROR"})
        assert await window.ask("operator", {"action": "run", "name": "secret"}) == ("operator_error", {
            "action": "run", "error": "The experiment offers no action 'secret'"})
        assert await waiting == {}
        hanging = asyncio.create_task(window.refused("run", name="hang"))
        await asyncio.sleep(0.1)
        await window.step("endSession")
        assert await hanging == SESSION_OVER

    found = operate("new.py", script, experiment("""
    OPERATOR_ACTIONS = {'count': 'Count', 'wait': 'Wait', 'fail': 'Fail', 'hang': 'Hang'}
    calls = 0
    def count(self):
        self.calls += 1
        return self.calls
    async def wait(self):
        await asyncio.sleep(1)
    def fail(self):
        return 1 / 0
    async def hang(self):
        await asyncio.Event().wait()
    def secret(self):
        self.calls = 100
    """), seconds=6.0)
    assert [event.get("name") for event in found.window.events("operator")] == ["count", "count", "wait", None]
    failed, hanging = (next(line for line in found.record if line["arguments"] == {"name": name}) for name in ("fail", "hang"))
    assert failed["code"] == "INTERNAL_ERROR" and "result" not in failed
    assert (hanging["error"], hanging["code"]) == (SESSION_OVER, "INTERNAL_ERROR")


def test_an_action_may_return_anything(experiment):
    async def script(window):
        await window.at(3)
        assert await window.step("run", name="measure") == {"returned": {
            "(0, 1)": [1.5, None], "far": [True], "when": "2026-01-02 03:04:05"}}

    operate("new.py", script, experiment("""
    OPERATOR_ACTIONS = {'measure': 'Measure'}
    def measure(self):
        import datetime, numpy
        return {(0, 1): numpy.array([1.5, numpy.nan]), 'far': {numpy.bool_(True)},
                'when': datetime.datetime(2026, 1, 2, 3, 4, 5)}
    """), seconds=3.5)


def test_what_a_self_contained_experiment_can_do(tmp_path):
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "new.py").write_text(SELF_CONTAINED + """
    OPERATOR_SETTINGS = {'trials': ('Trials', '', 1, 100)}
    OPERATOR_ACTIONS = {'double': 'Twice as many trials'}
    def double(self):
        self.trials *= 2
""", encoding="utf-8")

    async def script(window):
        await window.at(1)
        assert window.status["steps"] == ["display", "run", "note", "mark", "endSession"]
        assert window.status["settings"] == []  # nobody knows when its next trial begins
        assert await window.step("note", text="fast") == {}
        assert await window.step("display", blank=True) == {}
        assert await window.step("run", name="double") == {}
        for step, arguments in (("reward", {}), ("teleport", {"to": "start"}), ("freeze", {"on": True}),
                                ("set", {"name": "trials", "value": 1})):
            assert await window.refused(step, **arguments) == (
                "new.py cannot do this: it does not build on backend/src/hallway_base.py")
        await window.step("endSession")

    found = operate("new.py", script, tmp_path, seconds=2.0)
    assert found.window.status["state"] == "ended"
    assert found.record == []  # there is no data file beside which it could be


# --- Notes, and the record -------------------------------------------------------------------------

NOTE = "läuft gut 好 \ud83d\n\"quoted\""  # with half of a character, which a page can send


def test_every_step_is_a_line_of_the_record():
    async def script(window):
        await window.at(2)  # there is no data file yet
        await window.step("note", text="before it runs")
        await window.refused("reward")
        await window.at(3.02)
        await window.step("reward", ms=40)
        await window.step("note", text=NOTE)
        await window.refused("fly")

    found = operate(HALLWAY, script, seconds=3.5)
    assert [(line["action"], "result" in line, "error" in line) for line in found.record] == [
        ("note", True, False), ("reward", False, True), ("reward", True, False), ("note", True, False),
        ("fly", False, True)]
    reward, note, wrong = found.record[2:]
    assert reward == {"time": 1767323048020.0, "action": "reward", "arguments": {"ms": 40}, "trial": 1,
                      "position": reward["position"], "sampleUs": 1_000_000, "result": {"ms": 40, "n": 1}}
    # The time of the sample is that of a row of the data file, and there the player was
    (row,) = [row for row in rows(found.trace) if row[6] == "1000000"]
    assert -float(row[1]) == reward["position"]["z"] and list(reward["position"]) == ["x", "z", "y", "heading"]
    assert note["arguments"]["text"] == NOTE == found.window.events("note")[1]["text"]
    assert any("läuft gut 好" in line for line in found.trace if " data row " in line)  # a person can read it
    assert wrong["error"] == "There is no step 'fly'"
    file = "D:\\three-maze-data\\hallway01_experiment-20260102-030407.operator.jsonl"
    assert {line.split(" ")[3] for line in found.trace if ".operator.jsonl" in line} == {file}
    assert found.window.status["operatorFile"] == file


def test_without_a_step_there_is_no_record():
    async def script(window):
        await window.at(4)

    found = operate(HALLWAY, script, seconds=5.0)
    assert not [line for line in found.trace if ".operator." in line]
    assert "operatorFile" not in found.window.status


def test_the_data_file_keeps_its_format():
    async def script(window):
        await window.at(3)
        for step, arguments in (("reward", {}), ("freeze", {"on": True}), ("teleport", {"to": "start"}),
                                ("freeze", {"on": False})):
            await window.step(step, **arguments)

    lines = rows(operate(HALLWAY, script, seconds=6.0).trace)
    assert {len(line) for line in lines} == {8} and {line[7] for line in lines} == {"straight70"}


@pytest.mark.parametrize("text", ["", "  ", 5, None, "x" * 1001])
def test_a_note_is_a_text(text):
    async def script(window):
        await window.at(3)
        assert await window.refused("note", text=text) == "A note is a text of 1 to 1000 characters"

    assert not operate(HALLWAY, script, seconds=3.5).window.events("note")


class Page:
    """The backend's end of a connection: keeps what is sent."""

    def __init__(self):
        self.sent = []

    async def send(self, text):
        self.sent.append(json.loads(text))


def observed_session(data_file=None):
    """A session without a rig that a page observes: (console, page, experiment)."""
    console, page, experiment = OperatorConsole("x", None, None), Page(), HallwayExperiment("test", {})
    experiment.data_file_path = data_file
    console.begin("test.py")
    console.loaded(experiment)
    console.running()
    console.observe(page, {"token": "x"})
    return console, page, experiment


@pytest.fixture
def notes(tmp_path, run):
    """notes(script): run script(note) in a session whose record is a real file, written by a real thread;
    note(text) is a step. Returns the texts in the file, and what the operator was told."""
    async def session(script):
        console, page, experiment = observed_session(str(tmp_path / "data.txt"))

        async def note(text):
            console.operate(page, {"action": "note", "text": text}, text)
            while not any(message.get("requestId") == text for message in page.sent):
                await asyncio.sleep(0)

        await script(note, console.session)
        await console.ended(experiment)
        console.leave(page)
        return page.sent

    def notes(script):
        told = run(session(script))
        lines = (tmp_path / "data.operator.jsonl").read_text(encoding="utf-8").splitlines()
        return [json.loads(line)["arguments"]["text"] for line in lines], told
    return notes


def test_a_record_that_cannot_be_written_waits_for_the_next_step(notes, monkeypatch):
    """For example while another program holds the file open. The step has been done all the same."""
    append = operator_console._append

    def refuse(path, text):
        raise PermissionError(13, "Permission denied")

    async def script(note, session):
        monkeypatch.setattr(operator_console, "_append", refuse)
        for text in ("one", "two"):
            await note(text)
            await asyncio.wait([session.writing])
        assert session.operator_file is None
        monkeypatch.setattr(operator_console, "_append", append)
        await note("three")

    written, told = notes(script)
    assert written == ["one", "two", "three"]
    assert [message["data"]["text"] for message in told if message["data"].get("kind") == "warning"] == [
        "The operator's steps cannot be written: [Errno 13] Permission denied"]


def test_a_record_that_could_not_be_written_is_written_at_the_end(notes, monkeypatch):
    append = operator_console._append

    def refuse(path, text):
        raise PermissionError(13, "Permission denied")

    async def script(note, session):
        monkeypatch.setattr(operator_console, "_append", refuse)
        await note("one")
        await asyncio.wait([session.writing])
        monkeypatch.setattr(operator_console, "_append", append)

    assert notes(script)[0] == ["one"]


def test_a_slow_disk_holds_nothing_up(notes, monkeypatch):
    """The event loop also ends the pulses of the valve."""
    append, is_awake = operator_console._append, threading.Event()

    def append_slowly(path, text):
        assert is_awake.wait(5)
        append(path, text)
    monkeypatch.setattr(operator_console, "_append", append_slowly)

    async def script(note, session):
        for text in ("one", "two", "three"):
            await note(text)  # answered while the first still waits for the disk
        assert session.operator_file is None
        is_awake.set()

    assert notes(script)[0] == ["one", "two", "three"]  # in order, and each once


# --- The end ---------------------------------------------------------------------------------------

def test_the_operator_ends_a_session_as_its_window_does():
    async def script(window):
        await window.at(6)
        script.summary = (await window.step("endSession"))["summary"]
        assert window.status["state"] == "ended" and window.status["steps"] == []
        await window.at(6.5)
        assert await window.refused("mark") == "No session is running"

    def end(trace):
        """What the end does to the valve, the port and the files, and what it prints and logs."""
        lines = calls(trace, "daq|serial|data (?:flush|close)|print|log")
        return lines[next(i for i, line in enumerate(lines) if "STARTING CLEANUP" in line):]

    found = operate(HALLWAY, script, end="crash", seconds=8.0)
    assert end(found.trace) == [*end(trace_session(HALLWAY, end="crash", seconds=6.0)), "data close"]  # its record
    summary = script.summary
    assert (summary["trialNumber"], summary["numRewards"], summary["elapsedTime"]) == (1, 1, 3.5)
    assert [event["kind"] for event in found.window.events()][-2:] == ["operator", "end"]
    (step,) = found.window.events("operator")
    assert (step["action"], step["result"], step["sentAt"]) == ("endSession", {}, pytest.approx(step["t"], abs=1))
    (told,), status = found.window.events("end"), found.window.status
    assert told["summary"] == summary == status["summary"]
    assert told["endedBy"] == status["endedBy"] == "operator"  # though its window has left by now, too
    # Its window is still open: it gets no more samples, and its own end does nothing
    assert max(ms for ms, _ in sent(found.trace, "serial_data")) <= 6000 and not sent(found.trace, "error")
    assert (found.record[-1]["action"], found.record[-1]["result"]) == ("endSession", {"summary": summary})


def test_the_operator_ends_a_session_during_a_reward():
    """The valve closes first. The window that is still open must not show the animal an error."""
    async def script(window):
        await window.valve_opens()
        await asyncio.sleep(0.02)
        await window.step("endSession")

    found = operate(HALLWAY, script, seconds=8.0)
    assert lengths(found.trace) == [pytest.approx(20, abs=2)]
    assert calls(found.trace, "daq write|daq close|serial close")[1:] == [
        "daq write [0.0] True", "daq close", "serial close"]
    assert not sent(found.trace, "error")
    assert found.window.events()[-1]["kind"] == "end"  # what the reward still says then is of no use


def test_the_operator_ends_a_session_that_is_still_starting():
    async def script(window):
        await window.at(1)
        assert window.status["steps"] == ["display", "note", "mark", "endSession"]
        await window.step("endSession")
        await window.at(3)  # when the start has failed for want of the port, which the end has closed

    window = operate(HALLWAY, script, seconds=4.0).window
    assert window.status["state"] == "ended" and not window.events("start", "failed")


def test_whatever_else_ends_a_session_meanwhile_the_operator_has_ended_it(experiment):
    """It was still starting. What it opened after that is closed once more."""
    async def script(window):
        await window.at(1)
        await window.step("endSession")

    assert operate("new.py", script, experiment("""
    async def initialize(self, config):
        await asyncio.sleep(2)
        return {}
    async def terminate(self):
        await asyncio.sleep(3)
        return await super().terminate()
    """), seconds=6.0).window.status["endedBy"] == "operator"


@pytest.mark.parametrize("ended_at, code", [
    (1, "pass"),  # its start fails at 2 s, for want of the port that the end has closed
    (1, """async def initialize(self, config):
        await asyncio.sleep(2)
        return {}"""),
    (4, """async def terminate(self):
        await asyncio.sleep(2)
        self.log('The port was slow to close', 30)
        return await super().terminate()"""),
])
def test_the_next_session_goes_on_while_the_last_one_still_ends(experiment, ended_at, code):
    """The operator ends a scene, for example a wrong one, and the next one is opened at once."""
    root = experiment(code)
    (root / "experiments" / "next.py").write_text(
        "from backend.src.hallway_base import HallwayExperiment\n"
        "class Experiment(HallwayExperiment): pass\n", encoding="utf-8")

    async def beside(server, rig):
        window, next_scene = ControlWindow(server, rig), ControlWindow(server, rig)
        await window.observe()
        await window.at(ended_at)
        window.send_message("operator", {"action": "endSession"})
        await window.at(ended_at + 0.5)
        window.got.clear()
        kind, _ = await next_scene.ask("experiment_register", {"filename": "next.py"})
        assert (kind, window.status["state"], window.status["experiment"]) == (
            "experiment_registered", "running", "next.py")
        assert await window.step("reward") == {"ms": 70, "n": 1}
        assert [event["kind"] for event in window.events()] == ["start", "reward", "operator"]
        await next_scene.leave()
        await window.session_ends()
        await window.leave()

    trace_session("new.py", root, beside, end="crash", seconds=ended_at + 1)


def test_an_end_that_fails_is_an_end(experiment):
    async def script(window):
        await window.at(3)
        assert await window.step("endSession") == {"summary": None}

    window = operate("new.py", script, experiment("""
    async def terminate(self):
        await super().terminate()
        raise OSError("the disk is full")
    """), seconds=4.0).window
    assert (window.status["state"], window.status["error"]) == ("ended", "the disk is full")
    assert [(event["summary"], event["error"]) for event in window.events("end")] == [(None, "the disk is full")]


def test_a_session_is_ended_once():
    async def script(window):
        await window.at(4)
        answers = await asyncio.gather(*(window.ask("operator", {"action": "endSession"}) for _ in range(2)))
        assert [kind for kind, _ in answers] == ["operator_done", "operator_error"]
        assert answers[1][1]["error"] == "The session is ending"

    found = operate(HALLWAY, script, seconds=5.0)
    assert len(found.window.events("end")) == 1 and found.trace.count("4000.000 daq close") == 1


def test_an_action_that_does_not_stop_does_not_hold_up_the_end(experiment):
    """The valve has closed by then, but the data file and the next session wait."""
    async def script(window):
        await window.at(3)
        window.send_message("operator", {"action": "run", "name": "stubborn"})
        await window.at(4)
        await window.step("endSession")
        assert window.status["state"] == "ended" and now() - window.rig.opened == pytest.approx(5, abs=0.1)

    operate("new.py", script, experiment("""
    OPERATOR_ACTIONS = {'stubborn': 'Stubborn'}
    async def stubborn(self):
        try:
            await asyncio.sleep(20)
        except asyncio.CancelledError:
            await asyncio.sleep(20)
    """), seconds=6.0)


def test_a_step_that_comes_with_the_end_is_answered(run):
    """In the very moment in which the stimulus window leaves, before the step has begun."""
    async def session():
        console, page, experiment = observed_session()
        console.operate(page, {"action": "note", "text": "good night"}, 1)
        console.ending(experiment)
        await console.ended(experiment)
        await asyncio.sleep(0)
        console.leave(page)
        return [message["data"] for message in page.sent if message.get("requestId") == 1]

    assert run(session()) == [{"action": "note", "error": "The session is ending"}]


# --- A step that comes late ------------------------------------------------------------------------

@pytest.mark.parametrize("action, arguments", [
    ("reward", {}), ("teleport", {"to": "start"}), ("freeze", {"on": True}), ("display", {"blank": True}),
    ("set", {"name": "TRIAL_END_Y", "value": 30}), ("run", {"name": "tone"})])
def test_a_step_is_not_done_late(experiment, action, arguments):
    async def script(window):
        await window.at(3)
        step = {"action": action, **arguments}
        kind, answer = await window.ask("operator", step, age_ms=3040)
        assert kind == "operator_error" and "code" not in answer
        assert answer["error"] == "This was sent 3.0 s ago. After 3 s a step is not done any more"
        await window.at(3.6)
        assert not window.events()[1:] and not sent(window.rig.trace, "display")
        assert (await window.ask("operator", step, age_ms=2990))[0] == "operator_done"

    found = operate("new.py", script, experiment("""
    OPERATOR_SETTINGS = {'TRIAL_END_Y': ('End', 'cm', 20, 90)}
    OPERATOR_ACTIONS = {'tone': 'Tone'}
    def tone(self): pass
    """), seconds=4.0)
    assert [(line["action"], line.get("error", "")[:17]) for line in found.record] == [
        (action, "This was sent 3.0"), (action, "")]


def test_only_a_note_a_mark_and_the_end_are_done_late():
    async def script(window):
        await window.at(3)
        for action in operator_console.STEPS:
            step = {"action": action, **({"text": "x"} if action == "note" else {})}
            _, answer = await window.ask("operator", step, age_ms=60_000)
            if not answer.get("error", "").startswith("This was sent 60.0 s ago"):
                done.append(action)

    done = []
    operate(HALLWAY, script, seconds=4.0)
    assert done == ["note", "mark", "endSession"]


def hang(seconds):
    """Nothing runs in the backend for so long."""
    asyncio.get_running_loop().now += seconds


def test_after_a_hang_no_water_comes_that_somebody_asked_for_before():
    async def script(window):
        await window.at(3)
        window.send_message("operator", {"action": "reward"})
        hang(4)
        await window.at(7.1)
        (answer,) = window.messages("operator_error")
        assert answer["error"].startswith("This was sent 4.0 s ago. ")
        assert await window.step("reward") == {"ms": 70, "n": 1}

    assert lengths(operate(HALLWAY, script, motion=straight(0), seconds=8.0).trace) == [70]


def test_a_teleport_that_waited_when_the_backend_hung_is_not_done_after_it():
    """The position for which it waited has waited as well."""
    async def script(window):
        stimulus = ControlWindow(window.server, window.rig)
        await window.at(3.51)
        asked = asyncio.create_task(window.refused("teleport", to="start"))
        await window.until(lambda: window.server.active_experiment._teleports)
        stimulus.send_message("position_update", {"x": 0, "y": 0, "z": -30, "theta": 0})
        hang(3)
        assert "No position came from the stimulus window for 2 s" in await asked
        await stimulus.leave()

    assert "operator" not in causes(operate(HALLWAY, script, seconds=8.0))


def test_a_note_and_a_mark_keep_the_time_at_which_they_were_sent():
    """However late they come. The data file has this time beside them."""
    async def script(window):
        await window.at(5)
        for step in ({"action": "note", "text": "asleep"}, {"action": "mark"}):
            assert (await window.ask("operator", step, age_ms=20_000))[0] == "operator_done"
        await window.step("mark")

    found = operate(HALLWAY, script, seconds=6.0)
    began = 1_767_323_045_000  # when the scene was opened
    told = [event["t"] - began for event in found.window.events("note", "mark")]
    assert told == [line["time"] - began for line in found.record] == pytest.approx([-15_000, -15_000, 5000], abs=1)


def test_a_time_from_the_future_counts_as_now():
    """Since the message was sent the clock of the PC has been set back."""
    async def script(window):
        await window.at(3)
        for action in ("reward", "mark"):
            assert (await window.ask("operator", {"action": action}, age_ms=-3_600_000))[0] == "operator_done"

    found = operate(HALLWAY, script, motion=straight(0), seconds=4.0)
    (reward,), (mark,) = found.window.events("operator"), found.window.events("mark")
    began = 1_767_323_045_000
    assert [reward["sentAt"] - began, mark["t"] - began] == pytest.approx([3000, 3070], abs=1)
    assert [line["time"] - began for line in found.record] == pytest.approx([3000, 3070], abs=1)


@pytest.mark.parametrize("age_ms", [0, 60_000])
def test_a_session_can_always_be_ended(age_ms):
    async def script(window):
        await window.at(3)
        assert (await window.ask("operator", {"action": "endSession"}, age_ms=age_ms))[0] == "operator_done"

    assert "3000.000 daq close" in operate(HALLWAY, script, seconds=4.0).trace


@pytest.mark.parametrize("timestamp", [None, "now", True, 0, float("nan")])
def test_a_step_that_does_not_say_when_it_was_sent(timestamp):
    """Nobody knows how late it comes, so nothing is done with it. What is only kept is kept, and an end is an end."""
    async def script(window):
        await window.at(3)
        for number, step in enumerate(({"action": "reward"}, {"action": "mark"}, {"action": "endSession"})):
            window.post(json.dumps({"type": "operator", "data": step, "requestId": number, "timestamp": timestamp}))
        await window.session_ends()

    found = operate(HALLWAY, script, seconds=4.0)
    (refused,) = found.window.messages("operator_error")
    assert refused["error"] == "The message does not say when it was sent, so nobody knows how late this comes"
    assert [line["time"] for line in found.record] == [1_767_323_048_000.0] * 3 and pulses(found.trace) == []
    assert found.window.status["endedBy"] == "operator"


# --- What is no step -------------------------------------------------------------------------------

@pytest.mark.parametrize("data, error", [
    (None, "There is no step None"), ([], "There is no step None"), ({}, "There is no step None"),
    ({"action": "fly"}, "There is no step 'fly'"), ({"action": ["reward"]}, "There is no step ['reward']"),
    ({"action": "_do_mark"}, "There is no step '_do_mark'"),
    ({"action": "mark", "x": 1}, "mark: got an unexpected keyword argument 'x'"),
    ({"action": "mark", "session": 1}, "mark: got an unexpected keyword argument 'session'"),
    ({"action": "freeze"}, "freeze: missing a required argument: 'on'"),
    ({"action": "freeze", "on": 1}, "freeze: on has to be true or false"),
    ({"action": "display", "blank": "no"}, "display: blank has to be true or false"),
    ({"action": "teleport"}, "teleport: missing a required argument: 'to'"),
    ({"action": "teleport", "to": "end"}, "The animal can only be put back to the 'start', not to 'end'"),
])
def test_what_is_no_step_is_refused_in_words(data, error):
    async def script(window):
        await window.at(3)
        kind, answer = await window.ask("operator", data)
        assert (kind, answer["error"]) == ("operator_error", error)

    found = operate(HALLWAY, script, seconds=3.5)
    assert not found.window.events("operator", "mark", "reset")
    assert [line["error"] for line in found.record] == [error]


# --- Everything at any time ------------------------------------------------------------------------

STEPS = [
    ("reward", {}), ("reward", {}), ("reward", {"ms": 300}), ("reward", {"ms": 40}), ("mark", {}), ("fly", {}),
    ("teleport", {"to": "start"}), ("teleport", {"to": "start"}), ("freeze", {"on": True}),
    ("freeze", {"on": False}), ("display", {"blank": True}), ("set", {"name": "TRIAL_END_Y", "value": 25}),
    ("set", {"name": "WATER_DURATION_MS", "value": 200})]


@pytest.mark.parametrize("seed", range(12))
def test_steps_at_any_time(seed):
    """Two operators at once, whatever the session is doing. The valve opens for one pulse at a time, every
    step is answered and recorded, and the animal sees no error."""
    chance = random.Random(seed)
    seconds, fall = chance.uniform(4, 9), chance.uniform(3, 8)
    options = dict(
        seconds=seconds, end=chance.choice(["close", "crash"]), period_ms=chance.choice([50, 4]),
        motion=chance.choice([straight(48), straight(96), turning]), fps=chance.choice([60, 15]),
        delay_ms=chance.choice([0, 10, 60]), falls=((fall, fall + chance.uniform(0.1, 6)),))
    windows = []

    async def beside(server, rig):
        async def steps(window):
            asked = []
            while now() - rig.opened < seconds and not server.console.session.is_over:
                action, arguments = chance.choice(STEPS)
                asked.append(asyncio.create_task(window.ask("operator", {"action": action, **arguments})))
                await asyncio.sleep(chance.choice([0, 0.01, 0.05, 0.3, 0.7]))
            await asyncio.wait_for(asyncio.gather(*asked), 5)

        windows.extend(ControlWindow(server, rig) for _ in range(2))
        for window in windows:
            await window.observe()
        await window.at(2.6)
        await asyncio.gather(*map(steps, windows))
        if chance.random() < 0.5 and not server.console.session.is_over:
            await window.ask("operator", {"action": "endSession"})
        await window.session_ends()
        await asyncio.sleep(0.5)
        for window in windows:
            await window.leave()

    trace = trace_session(chance.choice([HALLWAY, FALLING]), beside=beside, **options)
    volts = [call.split("[")[1][:3] for call in calls(trace, "daq write")]
    assert volts and set(volts[1::2]) <= {"0.0"} and "0.0" not in volts[:-1:2]  # open, closed, open ...
    assert max(lengths(trace), default=0) <= 300
    answers = [answer for window in windows for kind in ("operator_done", "operator_error")
               for answer in window.messages(kind)]
    in_session = [answer for answer in answers if answer.get("error") != "No session is running"]
    assert len(record_in(trace)) == len(in_session) > 5
    assert not sent(trace, "error")
