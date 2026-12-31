"""New experiments on backend/src/hallway_base.py, a few lines each, in whole simulated sessions
(hallway_sessions.py): the example of the module's docstring, and what a task can override. Then the
rules of the base that need an exact position, which no simulated window sends."""
import errno
import io
import itertools
import json
import os
import re
import subprocess
import sys
import textwrap
from datetime import datetime
from pathlib import Path

import pytest

import backend.src.hallway_base as hallway_base
import hallway_sessions
from hallway_sessions import left_open, trace_session


@pytest.fixture
def session(tmp_path):
    """session(code, **options): the trace of a session with an experiment file of this content, after
    a look at the valve: it closes after each pulse, not only at the end."""
    def run(code, **options):
        (tmp_path / "experiments").mkdir()
        (tmp_path / "experiments" / "new_experiment.py").write_text(textwrap.dedent(code), encoding="utf-8")
        trace = trace_session("new_experiment.py", tmp_path, **options)
        assert left_open(trace) == []
        return trace
    return run


def trials(trace):
    """[Y at its end, ms the valve was open or None] of every trial."""
    found, opened = [], None
    for line in trace:
        ms = float(line.split(" ")[0])
        if end := re.search(r"Trial \d+ completed at Y=(\S+)", line):
            found.append([float(end[1]), None])
        elif " daq write [5.0]" in line:
            opened = ms
        elif " daq write [0.0]" in line and opened is not None:
            found[-1][1], opened = round(ms - opened, 3), None
    return found


def rows(trace):
    """The data rows, split into their columns."""
    texts = (re.search(r" data row '(.*\\t.*)\\n'$", line) for line in trace)
    return [text[1].split("\\t") for text in texts if text]


def test_the_data_of_a_new_pc_go_to_its_user():
    """Every other test has a folder of its own for them (conftest.py), and does not see what a PC has."""
    env = {name: value for name, value in os.environ.items() if name != "THREEMAZE_DATA_DIR"}
    said = subprocess.run([sys.executable, "-c", "from backend.src.hallway_base import HallwayExperiment as its\n"
                           "print(its.DATA_DIR)"], cwd=hallway_sessions.REPO, env=env, capture_output=True, text=True,
                          encoding="utf-8", check=True)
    assert said.stdout.strip() == str(Path.home() / "three-maze-data")


def test_example_of_the_docstring(session):
    lines = hallway_base.__doc__.split("\n")
    start = next(i for i, line in enumerate(lines) if line.startswith("    from "))
    example = itertools.takewhile(lambda line: not line.strip() or line.startswith("    "), lines[start:])

    trace = session("\n".join(example), seconds=24.0,
                    motion=lambda k: (0, 48 if k // 55 % 2 == 0 else -48, 0, 0))

    found = trials(trace)
    assert len(found) >= 6 and all(abs(y) >= 60.0 for y, _ in found)
    expected = [None if n % 5 == 0 else 70.0 if y < 0 else 35.0 for n, (y, _) in enumerate(found, 1)]
    assert [ms for _, ms in found] == expected and {None, 70.0, 35.0} == set(expected)
    # A probe trial is no failure, and only rewards that were given count
    assert not [line for line in trace if " WARNING " in line or " ERROR " in line]
    assert any(line.endswith(f"Total Trials:   {len(found)}") for line in trace)
    assert any(line.endswith(f"Total Rewards:  {len(found) - expected.count(None)}") for line in trace)
    assert {row[-1] for row in rows(trace)} == {"two_rewards"}


def test_another_end_of_the_trial(session):
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            def trial_ended(self):
                return self.position[0] >= 20  # on the right hand side
        """, motion=lambda k: (-24, 48, 0, 0), seconds=6.5)

    ends = trials(trace)
    assert len(ends) == 3 and all(-43 < y < -40 and ms == 70.0 for y, ms in ends)
    x = [float(row[0]) for row in rows(trace)]
    assert 20 <= max(x) < 21 and x.count(0.0) == 3  # back at the start after each
    assert {row[-1] for row in rows(trace)} == {"new_experiment"}  # no SCENE_NAME: the file's name


def test_a_task_of_its_own_is_not_asked_before_the_first_sample(session):
    """Here a trial ends with a lick, which only a sample can tell."""
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            START = (0, 90)
            def trial_ended(self):
                return self.last_sensor_data['water'] == 1
        """, seconds=5.0)
    assert len(trials(trace)) == 2 and errors_told(trace) == []


def test_an_aborted_trial_starts_over_without_a_reward(session):
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            def trial_aborted(self):
                return self.position[0] >= 20  # on the right hand side
        """, motion=lambda k: (-24, 48, 0, 0), seconds=6.5)

    assert trials(trace) == [] and any(line.endswith("Total Trials:   0") for line in trace)
    x = [float(row[0]) for row in rows(trace)]
    assert 20 <= max(x) < 21 and x.count(0.0) == 3


def test_a_config_counts_in_its_own_session_only(session):
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            TRIAL_END_Y = 60.0
        """, config={"trialEndY": 35.0, "waterDurationMs": 0}, seconds=6.0)

    ends = trials(trace)
    assert len(ends) == 3 and all(-36 < y <= -35 and ms is None for y, ms in ends)  # 0 ms counts too
    experiment = sys.modules["experiments.new_experiment"].Experiment
    assert (experiment.TRIAL_END_Y, experiment.WATER_DURATION_MS) == (60.0, 70)


def errors_told(trace):
    """The words of each error that the window got."""
    messages = [json.loads(line.split(" window ")[1]) for line in trace if " window {" in line]
    errors = [message["data"] for message in messages if message["type"] in ("error", "experiment_error")]
    return [error.get("error") or error["message"] for error in errors]


@pytest.mark.parametrize("start, heading", [
    ("30", "0"), ("(0, 0, 30)", "0"), ("(0, float('nan'))", "0"), ("('left', 0)", "0"), ("None", "0"),
    ("(0, 30)", "90"), ("(0, 30)", "None")])
def test_a_start_that_is_no_place_is_refused(session, start, heading):
    """90 is meant as degrees, and is 14 turns and a third of one."""
    trace = session(f"""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            START, START_HEADING = {start}, {heading}
        """, seconds=1.0)
    assert errors_told(trace)[0] == (
        "START has to be x and z in cm, such as (0, 30), and START_HEADING an angle in radians, such as 1.5708 for 90 "
        f"degrees to the left, not {eval(start)!r} and {heading}")
    assert not any(" serial open " in line for line in trace)


def test_no_session_begins_where_its_trials_end(session):
    """At one end of a hallway, for a run through all of it: the valve would open again and again."""
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            START = (0, 90)
        """, seconds=1.0)
    assert errors_told(trace)[0] == (
        "Every trial would end where it begins, with water each time: START is at z = 90, and a trial ends beyond "
        "-70 and 70 (TRIAL_END_Y)")
    assert not any(" serial open " in line for line in trace)


def test_a_start_that_a_task_spoils_later_gives_no_second_reward(session):
    """The player waits where its trial has ended. Every sample would end that again."""
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            def reward_ms(self):
                self.START = None
                return 70
        """, seconds=8.0)
    assert [ms for _, ms in trials(trace)] == [70.0]
    assert set(errors_told(trace)) == {
        "START has to be x and z in cm, such as (0, 30), and START_HEADING an angle in radians, such as 1.5708 for 90 "
        "degrees to the left, not None and 0.0"}


def test_a_failing_reward_rule_leaves_the_valve_closed(session):
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            def reward_ms(self):
                return 70 if self.trial_number > 1 else undefined
        """, seconds=8.0)

    assert [ms for _, ms in trials(trace)] == [None, 70.0]
    assert [line.split(" ERROR ")[1] for line in trace if " ERROR " in line] == [
        "[new_experiment] Water delivery error: name 'undefined' is not defined"]


@pytest.mark.parametrize("limit, given", [("", [1000.0, None, None]),
                                          ("MAX_REWARD_MS = 1500", [1000.0, 1500.0, None])])
def test_a_reward_that_is_a_slip_leaves_the_valve_closed(session, limit, given):
    """70000 instead of 70 would keep the valve open for 70 s."""
    trace = session(f"""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            {limit}
            TRIAL_END_Y = 30.0
            def reward_ms(self):
                return 1000 if self.trial_number == 1 else 1500 if self.trial_number == 2 else 70000
        """, seconds=9.0)

    assert [ms for _, ms in trials(trace)][:3] == given
    errors = [line.split(" ERROR ")[1] for line in trace if " ERROR " in line]
    assert errors[-1] == ("[new_experiment] Water delivery error: reward_ms() gives 70000 ms, more than "
                          f"MAX_REWARD_MS, {1500 if limit else 1000} ms. The valve stays closed")


def test_a_trial_gets_its_reward_once_also_if_the_way_back_to_the_start_fails(monkeypatch):
    """The disk is full from 3 to 9 s. The player stays where the trial has ended meanwhile, and goes back then."""
    flush = hallway_sessions.DataFile.flush

    def flush_if_there_is_room(file):
        if 3 < hallway_sessions.now() < 9:
            raise OSError(errno.ENOSPC, "No space left on device")
        flush(file)

    monkeypatch.setattr(hallway_sessions.DataFile, "flush", flush_if_there_is_room)
    trace = trace_session("hallway01_experiment.py", seconds=12.0)
    opened, reset = ([float(line.split(" ")[0]) for line in trace if part in line]
                     for part in (" daq write [5.0]", '"action": "set"'))
    assert len(opened) == len(trials(trace)) == 2 and opened[0] < 4200 and opened[1] > reset[0] > 9000


def test_a_trial_gets_its_reward_once_also_if_a_task_fails_after_it(session):
    """One that adds something of its own to the end of a trial. The next trial begins all the same."""
    trace = session("""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            async def _handle_trial_end(self):
                await super()._handle_trial_end()
                self.notes.write('a trial')  # there are no notes
        """, seconds=9.0)
    assert [ms for _, ms in trials(trace)] == [70.0] * 3 and sum('"action": "set"' in line for line in trace) == 3
    assert set(errors_told(trace)) == {"'Experiment' object has no attribute 'notes'"}


def test_a_way_back_that_has_failed_comes_with_the_next_position(run):
    """Also if the player has left the place where trials end by then: its trial is over, and has had its reward."""
    class Disk(io.StringIO):
        has_room = iter([False, True])

        def flush(self):
            if not next(self.has_room):
                raise OSError(errno.ENOSPC, "No space left on device")

    player, causes = hallway_base.HallwayExperiment("test", {}), []
    player.is_active, player.trial_start_time, player.data_file = True, datetime.now(), Disk()
    player.on_report = lambda kind, data: causes.append(data["cause"]) if kind == "reset" else None
    player.last_sensor_data = player._parse_serial_line("50000,0,0,0,0,0,0,1,2,0,0,0,1")

    async def positions():
        with pytest.raises(OSError):
            await player.process_position_update({"z": -70})
        return [(await player.process_position_update({"z": z}))["action"] for z in (-60, -1)]

    assert run(positions()) == ["set", "update"]
    assert causes == ["trial"] and player.trial_number == 1


def test_a_simulated_session_writes_nothing_to_the_disk(session, tmp_path):
    """Also with another data folder, which an experiment is free to name."""
    data = tmp_path / "data"
    trace = session(f"""
        from backend.src.hallway_base import HallwayExperiment

        class Experiment(HallwayExperiment):
            DATA_DIR = {str(data)!r}
        """, seconds=6.0)

    assert len(rows(trace)) > 50 and any(f" data open {data}" in line for line in trace)
    assert not data.exists()


def test_where_a_fall_starts_and_ends(run):
    """Below 0.4 of the radius of 0.5, and from half of it on."""
    player = hallway_base.FallingHallwayExperiment("test", {})
    player.is_active = True

    async def locked():
        return [(await player.process_position_update({"y": height}))["lockMovement"]
                for height in (0.5, 0.2, 0.1999, 0.2499, 0.25, 0.2)]

    assert run(locked()) == [False, False, True, True, False, False]
    assert player.fall_count == 1


def test_a_sample_gets_one_row_and_a_new_one_after_a_reset(run):
    player = hallway_base.HallwayExperiment("test", {})
    player.is_active, player.trial_start_time, player.data_file = True, datetime.now(), io.StringIO()
    player.last_sensor_data = player._parse_serial_line("50000,0,0,0,0,0,0,1,2,0,0,0,1")

    async def positions():
        for z in (-69, -69.5, -70, -1, -2):  # all of them the window's answers to the same sample
            await player.process_position_update({"z": z})

    run(positions())
    # The third position ends the trial but gets no row: its sample had one. The reset writes the 0
    assert [row.split("\t")[1] for row in player.data_file.getvalue().splitlines()] == [
        "69.000", "-0.000", "1.000"]
