"""A rehearsal: an experiment as it runs in a session, but without ball, valve and animal, as v0.3 has it
(backend/src/rehearsal.py; docs/running-v1-experiments.md, Rehearsing).

    rig = rehearsed(load_rig("rigs/my-rig.json"))      # the same rig with stand-ins for its devices
    session.configure(rig)                             # and a session with it is a rehearsal

Everything in it is the code of a session, from the samples of the ball to the files: the calibration, the
eye height, the motion settings and the limits of the valve are those of the rig file. Only the devices are
others. Each one that a role is bound to is a StandIn, the simulated device of device protocol v1 in this
process, which has the period, the profile and the sensor axes of the one whose place it takes:

- The ball rolls as somebody says (Rolling): a person with the keys, over the link (`drive`, link protocol,
  section 13), or the walker, which runs in the window of the stimulus and says so with its heartbeats
  (section 6).
- The valve answers every pulse as a real one does, and no water comes.

Nothing in a rehearsal can open a port, a card or a valve. The session makes a StandIn for every device of
such a rig and never asks which driver the file names (session.py, _driver_of), and a session with another
rig has no ball that anybody could roll.

Its data lie in <dataRoot>/rehearsals/, apart from those of the sessions, or below ELSEWHERE on a computer
that has no such place (placed()). session.json says that it was a rehearsal.
"""
import logging
import math
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from types import MappingProxyType
from typing import Any

from ..api import DeviceContext
from ..config.rig import DeviceSpec, RigConfig
from ..core.records import DeviceSample, Record
from ..devices.profiles import Profile
from ..devices.profiles.legacy_v03 import LegacyV03Profile
from ..devices.sim.model import SimConfig
from ..devices.sim.motion import MotionSource
from ..devices.simulated import SimulatedDevice

log = logging.getLogger("threemaze.runtime")

# As in v0.3, whose keys (src/console/drive.js) and operators are the same
FULL_SPEED = 50.0               # cm/s, forward and sideways together
FULL_TURN = math.radians(120)   # rad/s
HOLDS_NS = 500_000_000          # how long a wish counts: if no other comes, the animal stops
STILL = (0.0, 0.0, 0.0)

# So many times as fine as the sensors of the rig are those of the ball. A count of v0.3's turn is 3 degrees: whoever
# turns with the mouse would see the picture settle at the next whole one. A power of 2, so that the calibration makes
# the very same displacement of the counts, which have a fraction then
FINE = 128

FOLDER = "rehearsals"
# git ignores it; rigs/sim.json uses it as well, and v0.3 for the same (backend/src/rehearsal.py)
ELSEWHERE = Path(__file__).resolve().parents[2] / "data"

Parts = tuple[float, float, float]   # forward, left and the turn to the left, from -1 to 1 of full speed


# --- the ball --------------------------------------------------------------------------------------

@dataclass
class _Move:
    """The ball rolls so, in cm and rad a second, from one moment to another."""

    speeds: Parts
    from_ns: int
    until_ns: int


class Rolling(MotionSource):
    """A ball that rolls as somebody says, sample by sample. What it sends are counts of the sensors, those
    that the calibration makes the wanted displacement of: so the animal runs equally fast
    whatever that is, and a rehearsal cannot show that it is wrong. A direction that the calibration knows
    nothing of, such as the turn of a rig without a sensor for it, does not move it here either."""

    def __init__(self, matrix: Sequence[Sequence[float]], period_us: int,
                 now_ns: Callable[[], int] = time.perf_counter_ns):
        import numpy   # not needed to run a session, whose package this is too
        self._counts_of = numpy.linalg.pinv(numpy.array(matrix, dtype=float)).tolist()
        self.axes = len(self._counts_of)
        self._period_ns = 1000 * period_us
        self._now_ns = now_ns
        self._lock = threading.Lock()        # the device's thread takes samples, the event loop says how it rolls
        self._moves: deque[_Move] = deque()
        self._walks = False
        self._look = 0.0                     # what the mouse has turned to the left in all, rad, as it was said last
        self._look_sent = 0.0                # ... and how much of that is in the samples
        self._end_ns = 0                     # of the last sample
        self._exact = [0.0] * self.axes      # counts since the start of the stream,
        self._sent = [0] * self.axes         # ... and those of them that were sent, which are whole

    # What the device asks

    def reset(self) -> None:
        with self._lock:
            self._end_ns = self._now_ns()
            self._exact, self._sent = [0.0] * self.axes, [0] * self.axes
            self._look_sent = self._look

    def next(self) -> tuple[tuple[int, ...], int]:
        """What it has rolled in the time of this sample, however late the device's thread asks for it, and all of
        the mouse's turn that no sample has had."""
        with self._lock:
            begin, self._end_ns = self._end_ns, self._end_ns + self._period_ns
            moved, self._look_sent = [0.0, 0.0, self._look - self._look_sent], self._look
            for move in self._moves:
                seconds = (min(move.until_ns, self._end_ns) - max(move.from_ns, begin)) / 1e9
                if seconds > 0:
                    moved = [way + speed * seconds for way, speed in zip(moved, move.speeds)]
            while self._moves and self._moves[0].until_ns <= self._end_ns:
                self._moves.popleft()
            counts = []
            for axis, per in enumerate(self._counts_of):
                self._exact[axis] += sum(count * way for count, way in zip(per, moved))
                total = math.floor(self._exact[axis] + 0.5)
                counts.append(total - self._sent[axis])
                self._sent[axis] = total
            return tuple(counts), 0

    # What rolls it

    def drive(self, parts: Parts, look: float | None = None) -> None:
        """A person rolls it for HOLDS_NS, or stops it. look: what the mouse has turned to the left in all, rad:
        the ball turns at once by what it has not turned of it, so nothing is lost with a word that is. The walker
        gives way to whoever wants to move."""
        with self._lock:
            looks = look is not None and look != self._look
            if self._walks and parts == STILL and not looks:
                return   # a key was let go that had been pressed before the walker began
            self._walks = False
            if looks:
                self._look = look
            self._go_on(parts, looks)

    def steer(self, parts: Parts) -> None:
        """... and the walker, as long as it may."""
        with self._lock:
            if self._walks:
                self._go_on(parts)

    def walk(self, on: bool) -> None:
        """Whether the walker rolls it. It stands until the walker says how."""
        with self._lock:
            self._walks = on
            self._go_on(STILL)

    @property
    def driver(self) -> str | None:
        """Who rolls it now: 'walker', 'keys', which means a person, or None."""
        with self._lock:
            rolls = bool(self._moves) and self._moves[-1].until_ns > self._now_ns()
            return "walker" if self._walks else "keys" if rolls else None

    def _go_on(self, parts: Parts, looks: bool = False) -> None:
        now = self._now_ns()
        for move in self._moves:   # those of the past are still to be counted
            move.until_ns = min(move.until_ns, now)
        if parts == STILL and not looks:   # whoever only turns the mouse is at the ball all the same
            return
        forward, left, turn = parts
        slower = max(math.hypot(forward, left), 1)
        self._moves.append(_Move((FULL_SPEED * forward / slower, FULL_SPEED * left / slower, FULL_TURN * turn),
                                 now, now + HOLDS_NS))


# --- the devices -----------------------------------------------------------------------------------

class StandIn(SimulatedDevice):
    """What is in the place of any device in a rehearsal. No rig file can name it: it is no driver of its
    own."""

    @classmethod
    def axis_count(cls, config: Mapping[str, Any]) -> int:
        return config["axes"]

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        super().__init__(name, config, ctx)
        self.ball = Rolling(_finer(ctx.calibration)["matrix"], config["periodUs"]) if "periodUs" in config else None

    @classmethod
    def profile_for(cls, config: Mapping[str, Any], calibration: Mapping[str, Any] | None) -> Profile:
        return super().profile_for(config, _finer(calibration))

    def _records(self, records: list[Record]) -> None:
        super()._records([replace(record, raw=tuple(count / FINE if count % FINE else count // FINE for count in record.raw))
                          if type(record) is DeviceSample else record for record in records])

    def sim_config(self) -> SimConfig:
        plain = super().sim_config()
        ball = self.ball
        return plain if ball is None else replace(plain, motion=lambda: ball, sensor_axes=ball.axes)


def _finer(calibration: Mapping[str, Any] | None) -> Mapping[str, Any] | None:
    """The calibration of sensors that are FINE times as fine; as it is, if it has none."""
    if calibration is None or "matrix" not in calibration:
        return calibration
    return {**calibration, "matrix": [[value / FINE for value in row] for row in calibration["matrix"]]}


def _entry(rig: RigConfig, name: str) -> Mapping[str, Any]:
    """The entry of the stand-in for a device, as one of the driver `simulated`."""
    config, roles = rig.devices[name].config, {role for role, its in rig.bindings.items() if its == name}
    entry: dict[str, Any] = {"driver": SimulatedDevice.driver, "deviceId": name, "axes": 0}
    if "motion" in roles:
        entry.update(periodUs=config["periodUs"], axes=len(rig.calibration[name]["matrix"][0]))
        if config.get("profile") == LegacyV03Profile.name:
            entry["profile"] = LegacyV03Profile.name
        elif "lick" in roles:
            entry["lick"] = 1   # nobody licks, but the record has its table
    if "reward" in roles:
        entry["outputs"] = 1
    return MappingProxyType(entry)


def rehearsed(rig: RigConfig) -> RigConfig:
    """The same rig as a rehearsal has it: a stand-in for every device that a role is bound to, none of the
    others, and its data among the rehearsals."""
    if rig.is_rehearsal:
        return rig
    devices = {name: DeviceSpec(name, SimulatedDevice.driver, _entry(rig, name)) for name in rig.bound_devices()}
    return replace(rig, devices=MappingProxyType(devices), data_root=rig.data_root / FOLDER, is_rehearsal=True)


# --- the folder ------------------------------------------------------------------------------------

def placed(rig: RigConfig) -> tuple[RigConfig, str | None]:
    """The rig of a rehearsal with a folder that is there, and why that is not the one of the rig file, if it
    is another."""
    try:
        rig.data_root.mkdir(parents=True, exist_ok=True)
        return rig, None
    except OSError as exc:   # there is no such drive: this is not the computer of the rig
        log.warning("%s cannot be made: %s", rig.data_root, exc)
        there = replace(rig, data_root=ELSEWHERE / FOLDER)
        return there, (f"This computer has no place for {rig.data_root}, so no session could start on it. The data"
                       f" of this rehearsal go to {there.data_root}")
