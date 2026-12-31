"""The motion statistics of a session (plan item MOT-14; docs/data-format-v1.md, section 10,
`statistics`): how much of the ball's motion arrived, how far and how fast the animal ran, how far the
agent came, and how long it touched a wall.

The recorder counts them as it writes the rows, sample by sample and pose by pose. So they are there
however the motion worker or its window ends, and they say nothing that the tables do not: whoever
adds up samples.tsv and pose.tsv in the order of the rows gets the same numbers to the last digit, in
any language (square roots are exact everywhere, math.hypot and Math.hypot are not the same).
"""
import math
from collections import deque
from collections.abc import Iterable, Mapping
from typing import Any


_U32 = 1 << 32   # sample numbers begin again at 0 after this many


class MotionStatistics:
    """sample() is called on one thread and pose() on another: they share nothing but the queue of the
    samples that have no pose yet."""

    def __init__(self) -> None:
        self._samples = self._lost = self._gaps = self._poses = 0
        self._distance = self._path = 0.0
        self._fastest: tuple[float, int] | None = None                 # cm/s, seq
        self._contact_us = 0
        self._waiting: deque[tuple[int, int]] = deque()                # seq, dt_us
        self._last: tuple[int, float, float] | None = None             # epoch, x, z

    def sample(self, seq: int, dt_us: int, gap: int, d: Iterable[float]) -> None:
        """A row of samples.tsv; d: forward and left in cm, and the turn."""
        forward, left, _ = d
        step = math.sqrt(forward * forward + left * left)
        self._samples += 1
        self._distance += step
        if gap:
            self._gaps += 1
            self._lost += gap
        speed = step / (dt_us / 1e6) if dt_us else 0.0
        if self._fastest is None or speed > self._fastest[0]:
            self._fastest = (speed, seq)
        self._waiting.append((seq, dt_us))

    def pose(self, seq: int, epoch: int, x: float, z: float, contact: bool) -> None:
        """A row of pose.tsv. Of a teleport no way is counted: it begins a new epoch."""
        self._poses += 1
        while self._waiting:
            passed = (seq - self._waiting[0][0]) % _U32
            if passed >= _U32 // 2:   # a later one waits: the sample of this pose has no row
                break
            dt_us = self._waiting.popleft()[1]
            if passed == 0:
                if contact:
                    self._contact_us += dt_us
                break
        if self._last is not None and self._last[0] == epoch:
            dx, dz = x - self._last[1], z - self._last[2]
            self._path += math.sqrt(dx * dx + dz * dz)
        self._last = (epoch, x, z)

    def summary(self) -> dict[str, Any]:
        speed, seq = self._fastest or (None, None)
        return {"samples": self._samples, "gaps": self._gaps, "samples_lost": self._lost,
                "poses": self._poses, "distance_cm": self._distance, "path_cm": self._path,
                "max_speed_cm_per_s": speed, "max_speed_seq": seq,
                "wall_contact_us": self._contact_us}


def statistics_of(samples: Iterable[Mapping[str, Any]],
                  poses: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """The same from the rows of samples.tsv and pose.tsv, for a session whose runtime ended before it
    could write them down."""
    counted = MotionStatistics()
    for row in samples:
        counted.sample(row["seq"], row["dt_us"], row["gap"],
                       (row["d_fwd_cm"], row["d_left_cm"], row["d_yaw_rad"]))
    for row in poses:
        counted.pose(row["seq"], row["epoch"], row["x_cm"], row["z_cm"], row["contact"])
    return counted.summary()
