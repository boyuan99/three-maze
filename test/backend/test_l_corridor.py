"""An animal walks through the L corridor (public/mazes/LCorridor) in a simulated session of its experiment:
water at the end of the second arm, back to the start, and the same again.

To see what an experiment of your own does, without a rig, copy this file and change the names, the walk and
what the test expects.
"""
import json
import math

from hallway_sessions import REPO, trace_session
from test_hallway_base import rows, trials

EXPERIMENT = "l_corridor_experiment.py"
MAZE = REPO / "public" / "mazes" / "LCorridor" / "LCorridor.json"
# cm ahead, degrees to the left (to the right below 0), seconds without a step; then all over again
WALK = [("ahead", 71), ("turn", -90), ("ahead", 56), ("stand", 0.7)]


def motion(walk):
    """The walk as the counts of the treadmill, 20 samples a second at 33.5 cm/s."""
    samples = []
    for step, much in walk:
        n = math.ceil(much / 1.675) if step == "ahead" else 10 if step == "turn" else round(20 * much)
        ahead = much / n / 0.0349 if step == "ahead" else 0
        turn = math.radians(much) / n / 0.05 if step == "turn" else 0
        samples += [(0, ahead, turn, 0)] * n
    return lambda k: samples[(k - 1) % len(samples)]


def solids_near(x, z, reach):
    """The solid objects of the maze within a distance of a place, seen from above, each with its upper side."""
    for thing in json.loads(MAZE.read_text(encoding="utf-8"))["objects"]:
        shape, place = thing["geometry"], thing["position"]
        dx, dz = abs(x - place["x"]), abs(z - place["z"])
        if shape["type"] == "box":
            away = math.hypot(max(dx - shape["width"] / 2, 0), max(dz - shape["depth"] / 2, 0))
        else:
            away = math.hypot(dx, dz) - shape["radiusTop"]
        if away <= reach and thing.get("physics", {}).get("enabled"):
            yield thing["name"], place["y"] + shape["height"] / 2


def test_two_laps():
    trace = trace_session(EXPERIMENT, motion=motion(WALK), seconds=14.0)

    assert [ms for _, ms in trials(trace)] == [70.0, 70.0]
    path = [(float(x), -float(ahead)) for x, ahead, *_ in rows(trace)]
    ends = [i for i, place in enumerate(path) if place == (0, 0) != path[i - 1]]  # back at the start
    assert len(ends) == 2 and all(55 <= path[i - 1][0] < 57 for i in ends)
    # Without the very first row: the samples that came while the experiment was loading share it
    first, second = path[1:ends[0]], path[ends[0]:ends[1]]
    assert len(first) > 70 and second[-len(first):] == first

    # The simulated window has no walls: the walk has to keep off them by itself
    for x, z in path:
        assert any(top == 0 for _, top in solids_near(x, z, 0)), f"no floor at {x}, {z}"
        assert not [name for name, top in solids_near(x, z, 0.5) if top > 0], f"{x}, {z}"
