"""What the experiments of v0.3 make of ways that the animal has gone somewhere else, for
test/frontend/designer/gallery/v03.test.ts, which has the experiments of v1 do the same.

    python test/backend/hallway_ways.py < ways.json > made.json

A way is {"file": the experiment, "periodMs": from one sample to the next, "places": [[x, height, z, heading], ...]},
with the place of the animal at every sample. The backend runs as in hallway_sessions.py, but its scene window has no
body of its own: it answers each sample with the place that the way has for it.

For each way it says {"did": ..., "held": ..., "rewards": ..., "falls": ...}, as the type Made in that test has them.
"""
import asyncio
import json
import logging
import sys

logging.basicConfig(handlers=[logging.NullHandler()])  # keep the backend's own log out of the output

import hallway_sessions  # noqa: E402

COUNTS = (3, 16, 0.2, 0)  # of the ball in every sample: only an animal that is held stands still


class Window(hallway_sessions.SceneWindow):
    """Takes the animal along the way, wherever the experiment has put it."""
    places = ()

    def _frame(self):
        sample, self._sample = self._sample, None
        if sample and sample["seq"] <= len(self.places):
            x, height, z, heading = self.places[sample["seq"] - 1]
            self.post("position_update", {"seq": sample["seq"], "x": x, "y": height, "z": z, "theta": heading})


async def note_what_is_judged(server, rig):
    """Write into the trace which sample the experiment looks at: what follows is what it does there."""
    while not getattr(server.active_experiment, "is_active", False):
        await asyncio.sleep(0.001)
    experiment = server.active_experiment
    judge = experiment.process_position_update

    async def judged(data):
        rig.note("judges", data["seq"])
        return await judge(data)
    experiment.process_position_update = judged


def walk(file, periodMs, places):
    Window.places = places
    trace = hallway_sessions.trace_session(
        file, beside=note_what_is_judged, motion=lambda k: COUNTS, period_ms=periodMs,
        seconds=2.5 + len(places) * periodMs / 1000)  # the samples begin after 2 s

    did, held, sample, opened = [], [], None, None
    for line in trace:
        ms, kind, what = line.split(" ", 2)
        if kind == "judges":
            sample = what
        elif kind == "log" and "Fall detected!" in what:
            did.append(f"{sample} falls")
        elif kind == "daq" and what.startswith("write [0.0]"):
            did.append(f"{sample} valve {float(ms) - opened:.6g}")
        elif kind == "daq" and what.startswith("write"):
            opened = float(ms)
        elif kind == "window":
            message = json.loads(what)
            data = message["data"]
            if message["type"] == "position_confirm" and data["action"] == "set":
                did.append(f"{sample} back {data['x']:g} {data['z']:g} {data['theta']:g}")
            elif message["type"] == "serial_data" and not any((*data["velocity"].values(), data["deltaTheta"])):
                held += [data["seq"]] if data["seq"] <= len(places) else []
        elif kind == "state":  # its last word, before it is stopped
            counts = json.loads(what)["experiment"]
            assert counts["trialNumber"] == counts["numRewards"], counts
            return {"did": did, "held": held, "rewards": counts["numRewards"], "falls": counts.get("fallCount", 0)}


if __name__ == "__main__":
    hallway_sessions.SceneWindow = Window
    sys.path.insert(0, str(hallway_sessions.REPO))
    made = [walk(**way) for way in json.load(sys.stdin)]
    json.dump(made, sys.stdout)
