"""The mazes that the hallway experiments name (MAZE) are those they were written for: a trial ends where
the maze's blue ends begin, and only the experiment that handles falls has a maze without walls. What an
operator can set fits them too."""
import json
import math
from pathlib import Path

import pytest

from backend.src.hallway_base import FallingHallwayExperiment, HallwayExperiment
from control_window import operate

REPO = Path(__file__).resolve().parents[2]
MAZES = REPO / "public" / "mazes"
# How far one sample can move the animal: MAX_LINEAR_VELOCITY along both axes of the ball
STEP = math.hypot(100, 100) / 20


@pytest.mark.parametrize("number", ["01", "02", "04"])
def test_the_maze_fits_the_experiment(experiment_class, number):
    experiment = experiment_class(f"hallway{number}_experiment.py")
    assert experiment.MAZE == f"Hallway{number}"
    maze = json.loads((MAZES / experiment.MAZE / f"{experiment.MAZE}.json").read_text(encoding="utf-8"))
    parts = {part["name"]: part for part in maze["objects"]}
    assert parts["mainFloor"]["geometry"]["depth"] / 2 == experiment.TRIAL_END_Y
    assert ("leftWall" in parts) != issubclass(experiment, FallingHallwayExperiment)


def test_an_experiment_names_no_maze_by_default():
    assert HallwayExperiment.MAZE is None


@pytest.mark.parametrize("number", ["01", "02", "04"])
def test_a_trial_can_end_at_every_place_that_the_operator_can_choose(experiment_class, number):
    experiment = experiment_class(f"hallway{number}_experiment.py")
    maze = json.loads((MAZES / experiment.MAZE / f"{experiment.MAZE}.json").read_text(encoding="utf-8"))
    floors = [part for part in maze["objects"] if "Floor" in part["name"]]
    end = max(floor["position"]["z"] + floor["geometry"]["depth"] / 2 for floor in floors)
    _, _, lowest, highest = experiment.OPERATOR_SETTINGS["TRIAL_END_Y"]
    assert highest + STEP < end  # before the wall, or the edge
    assert lowest > 2 * STEP  # shifting about at the start ends no trial


def test_a_trial_can_end_at_every_place_in_the_second_arm_of_the_l_corridor(experiment_class):
    experiment = experiment_class("l_corridor_experiment.py")
    maze = json.loads((MAZES / "LCorridor" / "LCorridor.json").read_text(encoding="utf-8"))
    parts = {part["name"]: (part["position"]["x"], part["geometry"].get("width", 0) / 2) for part in maze["objects"]}
    corner = sum(parts["firstFloor"])
    wall = parts["endWall"][0] - parts["endWall"][1]
    _, _, lowest, highest = experiment.OPERATOR_SETTINGS["TRIAL_END_X"]
    assert corner < lowest < experiment.TRIAL_END_X < highest < wall - experiment.PLAYER_RADIUS


@pytest.mark.parametrize("filename", sorted(path.name for path in (REPO / "experiments").glob("[!_]*.py")))
def test_the_operator_is_offered_all_that_a_file_declares(experiment_class, filename):
    async def script(window):
        await window.at(3)
        script.status = window.status

    found = operate(filename, script, seconds=3.5)
    experiment = experiment_class(filename)
    settings = {setting["name"]: setting for setting in script.status["settings"]}
    assert list(settings) == list(experiment.OPERATOR_SETTINGS) and "WATER_DURATION_MS" in settings
    assert all(setting["min"] < setting["value"] < setting["max"] for setting in settings.values())
    rig = json.loads((REPO / "rigs" / "sim.json").read_text(encoding="utf-8"))
    reward = settings["WATER_DURATION_MS"]
    assert reward["max"] == rig["safety"]["reward"]["maxPulseMs"] <= experiment.MAX_REWARD_MS
    assert not found.window.events("warning")
