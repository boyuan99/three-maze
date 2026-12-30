"""Positions that the scene window sent before a reset reached it: the backend ignores them, wherever
trials start (START) and end. So a trial ends once, and what counts next is from the start of the next one."""
import asyncio
import json
import math

import pytest

from control_window import operate
from hallway_sessions import straight, trace_session, turning
from test_hallway_base import rows

EXPERIMENT = """
import math

from backend.src.hallway_base import HallwayExperiment


class Experiment(HallwayExperiment):
"""

BESIDE_THE_START = """
    def trial_ended(self):
        return self.position[0] >= 40
"""

ROUND_TO_THE_START = """
    def trial_ended(self):
        return self.position[3] > 5 and math.hypot(*self.position[:2]) < 5
"""

TURNED_ROUND_AT_BOTH_ENDS = """
    def trial_ended(self):
        x, z, _, heading = self.position
        ended = z >= 0 if heading > 2 else z <= -30
        if ended:
            self.START, self.START_HEADING = (x, z), math.pi - self.START_HEADING
        return ended
"""

STARTS_ELSEWHERE = """
    START, START_HEADING = (25.0, -30.0), 1.0
"""

SAMPLES_NUMBERED_ANEW_IN_EACH_TRIAL = """
    def _reset_player(self):
        super()._reset_player()
        self._serial_seq = 0
"""


def replies(trace):
    """The backend's answers to the positions that count."""
    lines = (line.split(" window ")[1] for line in trace if ' window {"type": "position_confirm"' in line)
    return [json.loads(line) for line in lines]


def resets(trace):
    """The number of resets, after a look at the data row of each and at the next position that counted."""
    # Without the start of the first trial, which is told before there is a row
    trace = trace[next(i for i, line in enumerate(trace) if " data row " in line):]
    answers = replies(trace)
    found = [i for i, reply in enumerate(answers) if reply["data"]["action"] == "set"]
    rows = [before for before, line in zip(trace, trace[1:]) if '"action": "set"' in line]
    for i, row in zip(found, rows, strict=True):
        assert i + 1 < len(answers), "no position has counted since the last reset"
        start, position = answers[i]["data"], answers[i + 1]["data"]
        assert f" data row '{start['x']:.3f}\\t{-start['z']:.3f}\\t{start['theta']:.3f}\\t" in row
        assert position["action"] == "update", "a late position has ended another trial"
        assert math.dist((start["x"], start["z"]), (position["x"], position["z"])) < 3
        assert abs(start["theta"] - position["theta"]) < 0.2
        assert answers[i + 1]["timestamp"] - answers[i]["timestamp"] < 150  # ms
    return len(found)


@pytest.mark.parametrize("task, motion", [
    pytest.param(BESIDE_THE_START, lambda k: (-48, 0, 0, 0), id="the end is beside the start"),
    pytest.param(ROUND_TO_THE_START, lambda k: (0, 48, 2, 0), id="the end is at the start"),
    pytest.param(TURNED_ROUND_AT_BOTH_ENDS, straight(48), id="the player is turned where it is"),
    pytest.param(STARTS_ELSEWHERE, straight(48), id="trials start elsewhere"),
    pytest.param(SAMPLES_NUMBERED_ANEW_IN_EACH_TRIAL, straight(48), id="samples numbered in each trial"),
])
def test_a_trial_ends_once_and_the_next_one_starts(task, motion, tmp_path):
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "new_experiment.py").write_text(EXPERIMENT + task, encoding="utf-8")
    trace = trace_session("new_experiment.py", tmp_path, motion=motion, seconds=12.0)

    assert resets(trace) == sum(" daq write [5.0]" in line for line in trace) >= 3


@pytest.mark.parametrize("task, told", [("    pass\n", []), (STARTS_ELSEWHERE, [[25, -30, 2, 1]])])
def test_the_window_is_told_where_the_first_trial_begins(task, told, tmp_path):
    """Before the port of the treadmill is opened, which can take long, if that is not where the window puts its player.
    The answer to its registration, which comes when the experiment has loaded, says it in any case."""
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "new.py").write_text(EXPERIMENT + task, encoding="utf-8")
    trace = trace_session("new.py", tmp_path, seconds=3.0)
    opened, registered = (next(i for i, line in enumerate(trace) if part in line)
                          for part in (" serial open ", '"experiment_registered"'))
    before = [reply["data"] for reply in replies(trace[:opened])]
    assert [[data[name] for name in ("x", "z", "y", "theta")] for data in before if data["action"] == "set"] == told
    state = json.loads(trace[registered].split(" window ")[1])["data"]["state"]
    assert state["player"]["position"] == (told or [[0, 0, 2, 0]])[0]


def test_a_session_that_starts_elsewhere_is_the_same_session_there(tmp_path):
    """Moved and turned, row by row: from the first one on, though the ball has rolled while the experiment was loading,
    and with every speed, turn, reset and return to the start by the operator."""
    task = """
    def trial_ended(self):
        return math.dist(self.position[:2], self.START) >= 40
"""
    x0, z0, turn = 25.0, -30.0, 1.0

    async def script(window):
        await window.at(9.51)
        await window.step("teleport", to="start")

    def session(name, start):
        (tmp_path / name / "experiments").mkdir(parents=True)
        (tmp_path / name / "experiments" / "new.py").write_text(EXPERIMENT + task + start, encoding="utf-8")
        found = operate("new.py", script, tmp_path / name, motion=turning, seconds=14.0)
        assert found.window.status["trials"] > 2
        told = [line.split("] ")[1] for line in found.trace if "] Trials begin at " in line]
        assert told == (["Trials begin at x 25, z -30, heading 1"] if start else [])
        return [[float(field) for field in row[:7]] for row in rows(found.trace)]

    here = session("here", "")
    there = session("there", f"    START, START_HEADING = ({x0}, {z0}), {turn}\n")
    assert len(here) == len(there) > 200
    for (x, ahead, heading, *counts), row in zip(here, there):
        moved = (x0 + x * math.cos(turn) - ahead * math.sin(turn), x * math.sin(turn) + ahead * math.cos(turn) - z0,
                 heading + turn, *counts)
        assert row == pytest.approx(moved, abs=0.002)


def test_a_fall_ends_once():
    """Beside the middle of the hallway, with a window that gets the reset late."""
    trace = trace_session("hallway02_experiment.py", motion=lambda k: (-48 if k <= 15 else 0, 0, 0, 0),
                          falls=((4.0, 9.1),), delay_ms=60, seconds=11.0)

    assert resets(trace) == 1 and any(line.endswith("Total Falls:    1") for line in trace)


def test_a_fall_ends_at_the_start_wherever_that_is(tmp_path):
    (tmp_path / "experiments").mkdir()
    (tmp_path / "experiments" / "new.py").write_text((EXPERIMENT + STARTS_ELSEWHERE).replace(
        "HallwayExperiment", "FallingHallwayExperiment"), encoding="utf-8")
    trace = trace_session("new.py", tmp_path, motion=lambda k: (0, 10, 0, 0), falls=((4.0, 9.1),), seconds=11.0)
    (back,) = [reply["data"] for reply in replies(trace)[1:] if reply["data"]["action"] == "set"]
    assert [back[name] for name in ("x", "y", "z", "theta")] == [25, 0.5, -30, 1] and resets(trace) == 1


def test_a_new_session_ignores_no_position():
    """The scene is closed right after a reset and opened again. Its samples then have the same numbers;
    the player stands still."""
    sessions = []

    def motion(k):
        if k == 1:
            sessions.append(k)
        return 0, 48 if len(sessions) == 1 else 0, 0, 0

    trace = trace_session("hallway04_experiment.py", motion=motion, scenes=2, seconds=4.25)
    second = next(i for i, line in enumerate(trace) if " serial open " in line and float(line.split()[0]) > 0)
    *_, before, last = (reply["data"] for reply in replies(trace[:second]))
    assert (before["seq"], last["action"]) == (42, "set")  # the answer to 43; 44 was ignored
    assert [reply["data"]["seq"] for reply in replies(trace[second:])] == list(range(1, 45))


SAMPLES = [{"type": "serial_data", "data": {"seq": seq}} for seq in (1, 2, 3)]


@pytest.mark.parametrize("messages, room", [
    pytest.param(SAMPLES, 3, id="samples"),
    pytest.param(SAMPLES, 2, id="a slow window"),
    pytest.param([*SAMPLES, {"type": "note", "data": {}}], 4, id="another message after them"),
])
def test_late_are_the_samples_that_went_out_before_the_reset(messages, room, new_server, run):
    class Window:
        """A connection: send() writes at once, then waits while there is no room for more."""
        sent = 0

        async def send(self, text):
            self.sent += 1
            if self.sent > room:
                await asyncio.Event().wait()

    class Experiment:
        async def process_position_update(self, data):
            return {"action": "set"}

    async def counted(*positions):
        server, window = new_server(), Window()
        server.active_experiment = Experiment()
        server.active_clients.add(window)
        streamer = asyncio.create_task(server.serial_data_streamer(window))
        await asyncio.sleep(0)
        for message in messages:
            server.client_queues[window].put_nowait(message)
        await asyncio.sleep(0)
        assert window.sent == len(messages)
        # This one still waits when the reset, the answer to position 1, goes out
        server.client_queues[window].put_nowait({"type": "serial_data", "data": {"seq": 4}})
        answers = [await server._handle_position_update(position) for position in positions]
        streamer.cancel()
        return [answer is not None for answer in answers]

    assert run(counted({"seq": 1}, {"seq": 2}, {"seq": 3}, {"seq": 4})) == [True, False, False, True]
    # An experiment that gives no numbers. Nothing is late after its resets, also not for the next one
    assert run(counted({"seq": 1}, {})) == [True, True]
    assert run(counted({}, {"seq": 1})) == [True, True]
