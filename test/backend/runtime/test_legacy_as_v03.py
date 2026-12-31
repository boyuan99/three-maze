"""The same bytes, both ways: to v0.3's own reader (backend/src/hallway_base.py) and to the profile
legacy-v0.3 (docs/protocol/device-v1.md, rules L2 and L3). Both take the same lines, but for the three
exceptions of rule L2, and the motion that comes out is the same sample by sample, but for the three
differences of section 10.4.

The recorded streams are those of the 57 sessions of v0.3 that test/backend/hallway_sessions.py runs
again: the session is compared with its record first, so these are the bytes it was recorded with. The
random ones are lines as a device, a bad cable or a mistake in the firmware could send them. Run with
-s, the tests say in numbers what they compared.
"""
import json
import math
import random
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from hallway_sessions import (EXPERIMENTS, RECORDED, SCENARIOS, Teensy, digests,  # noqa: E402
                              trace_session)

from backend.src.hallway_base import SKIP_PATTERNS, HallwayExperiment  # noqa: E402
from threemaze.core.records import DeviceEvent, DeviceSample  # noqa: E402
from threemaze.devices.profiles import legacy_v03  # noqa: E402
from threemaze.devices.profiles.legacy_v03 import LegacyV03Profile, LegacyV03Settings  # noqa: E402
from threemaze.devices.serial_lines import LineFramer  # noqa: E402

DIGITS = re.compile(r"[0-9]+")
CLIP = HallwayExperiment.MAX_LINEAR_VELOCITY * HallwayExperiment.DT      # 5 cm in one sample


def v03_takes(experiment, line):
    """What v0.3 makes of a line, as its read loop calls its parser; None if it takes it for nothing."""
    try:
        text = line.decode("utf-8").strip()
    except UnicodeDecodeError:       # its loop logs that and goes on
        return None
    return experiment._parse_serial_line(text) if text else None


def why_not(sample, profile):
    """The exception of rule L2 under which a line that v0.3 takes is no sample; None if it is one."""
    sensors = (*sample["leftSensor"].values(), *sample["rightSensor"].values())
    motion = (sample["x"], sample["y"], sample["theta"])
    if not all(map(math.isfinite, (*sensors, *motion, sample["direction"]))):
        return "not finite"
    if profile.has_clock and not DIGITS.fullmatch(sample["timestamp"]):
        return "no clock"
    k, y = HallwayExperiment.ENCODER_TO_CM, HallwayExperiment.YAW_PER_COUNT
    speeds = [abs(count) * factor / profile.settings.period_us * 1e6 for count, factor in zip(motion, (k, k, y))]
    return "no motion" if max(speeds[:2]) > 10_000 or speeds[2] > 1_000 else None    # cm/s, rad/s


def profile_for(period_us, clock):
    """The rig file of v0.3's rig: its factors, in the places of rule L3."""
    k, y = HallwayExperiment.ENCODER_TO_CM, HallwayExperiment.YAW_PER_COUNT
    return LegacyV03Profile(LegacyV03Settings(
        init_lines=[HallwayExperiment.INIT_LINE.strip()], init_delay_ms=2000, period_us=period_us,
        time=clock, matrix=[[0, k, 0], [k, 0, 0], [0, 0, y]]))


@dataclass
class Tally:
    """What was compared, and how far the two were apart at most."""

    lines: int = 0
    taken: int = 0               # by both
    exceptions: Counter = field(default_factory=Counter)     # by v0.3 only: rule L2's three
    clipped: int = 0             # samples faster than v0.3's limit
    apart: dict[str, float] = field(default_factory=lambda: dict.fromkeys(("cm", "rad", "heading"), 0.0))

    def __str__(self):
        far = ", ".join(f"{name} {value:.1e}" for name, value in self.apart.items())
        only = " + ".join(f"{n} {why}" for why, n in sorted(self.exceptions.items())) or 0
        return (f"{self.lines} lines: {self.taken} taken by both, {only} by v0.3 only, the others by"
                f" neither; {self.clipped} samples beyond v0.3's limit; at most apart: {far}")


def compare(experiment, profile, line, tally):
    """One line to both; the profile's records."""
    theirs = v03_takes(experiment, line)
    records = profile.parse(line.removesuffix(b"\r"), 1000)
    ours = [r for r in records if isinstance(r, DeviceSample)]
    why = None if theirs is None else why_not(theirs, profile)
    fits = theirs is not None and why is None
    assert bool(ours) == fits, line
    tally.lines += 1
    tally.taken += fits
    if not fits:
        tally.exceptions.update([why] if why else [])
        return records
    [s] = ours
    assert s.raw == (theirs["x"], theirs["y"], theirs["theta"])
    # As v0.3 turns it into a velocity in the scene, at the heading that this sample leads to
    experiment.realtime_theta += theirs["theta"] * experiment.YAW_PER_COUNT
    moved = experiment._motion(theirs)
    vx, vz, heading = moved["velocity"]["x"], moved["velocity"]["z"], experiment.realtime_theta
    forward = (-vx * math.sin(heading) - vz * math.cos(heading)) * experiment.DT
    left = (-vx * math.cos(heading) + vz * math.sin(heading)) * experiment.DT
    for mine, v03 in ((s.d[0], forward), (s.d[1], left)):
        if abs(mine) > CLIP:                                   # the second difference: no clip
            tally.clipped += 1
            assert abs(v03) == pytest.approx(CLIP, abs=1e-9) and (mine > 0) == (v03 > 0)
        else:
            tally.apart["cm"] = max(tally.apart["cm"], abs(mine - v03))
    tally.apart["rad"] = max(tally.apart["rad"], abs(s.d[2] - moved["deltaTheta"]))
    return records


def test_both_know_the_same_lines_that_are_no_samples():
    assert legacy_v03.SKIP_PATTERNS == SKIP_PATTERNS


# --- the streams of the recorded sessions ---------------------------------------------------------

@pytest.mark.parametrize("scenario", SCENARIOS)
def test_leg_l2_l3_the_bytes_of_the_recorded_sessions(scenario, monkeypatch):
    """Every line of 57 sessions, with every fault that they were given. A line that came in two parts
    is one line here, where v0.3's reader took the parts for two lines and lost the sample."""
    sent, readline = {}, Teensy.readline

    def spy(teensy):
        line = readline(teensy)
        sent.setdefault(teensy, []).append(line)
        return line

    recorded = json.loads(RECORDED.read_text(encoding="utf-8"))
    monkeypatch.setattr(Teensy, "readline", spy)
    tally, options = Tally(), SCENARIOS[scenario]
    for name in EXPERIMENTS:
        trace = trace_session(f"{name}_experiment.py", **options)
        assert digests(trace) == recorded[f"{name} {scenario}"].split()
    period_us = options.get("period_ms", 50) * 1000
    for pieces in sent.values():
        experiment, profile = HallwayExperiment("same-bytes", {}), profile_for(period_us, "us_clock")
        profile.begin_stream()
        turned, contact, touched = 0.0, 0, []
        for line in LineFramer(profile.max_line).feed(b"".join(pieces)):
            for r in compare(experiment, profile, line.body, tally):
                if isinstance(r, DeviceEvent):
                    contact = r.level
                    continue
                turned += r.d[2]
                touched.append(contact)
        tally.apart["heading"] = max(tally.apart["heading"], abs(turned - experiment.realtime_theta))
        licks = [v03_takes(experiment, line + b"\n") for line in b"".join(pieces).split(b"\n")]
        assert touched == [int(sample["water"] != 0) for sample in licks if sample]
        assert profile.stats["faults"] == 0 and profile.counters["samples_lost"] == 0
    assert not tally.exceptions and max(tally.apart.values()) < 1e-12
    assert tally.taken > 0 or options.get("port") == "missing" or options["seconds"] <= 1.0
    print(f"\n{scenario}: {tally}")


# --- random lines ---------------------------------------------------------------------------------

ODD_NUMBERS = ["nan", "NaN", "inf", "-inf", "Infinity", "1e400", "-1e999", "1e-400", "1_000", "_1", " 7 ", "\t8",
               "+5", "-0", "-0.0", "1.", ".5", "0x10", "", " ", "x", "1e5", "--1", "٣", "²", "½", "1,", "007",
               "12345678901234567890", "9" * 400, "true", "\x00", "5\u2028"]
ODD_ENDS = ["", "", "", "", "\r", " ", "\t", " \r", "\x1f", "\x85", "\xa0", "\u2003", ",", ",77", ",a,b"]


def random_line(rng, k):
    """A line of 13 numbers in which, most of the time, something is odd."""
    fields = [str(k * 50_000 + rng.randrange(-900, 900))]
    for i in range(1, 13):
        fields.append(str(rng.randrange(-200, 200)) if i in (10, 12) or rng.random() < 0.5
                      else repr(rng.uniform(-300, 300)))
    if rng.random() < 0.5:
        for _ in range(rng.choice((1, 1, 1, 2, 5))):
            fields[rng.randrange(13)] = rng.choice(ODD_NUMBERS)
    if rng.random() < 0.1:
        del fields[rng.randrange(13)]
    text = rng.choice(["", "", "", "", "", " ", "\t", "-", "S,", "\ufeff"]) + ",".join(fields) + rng.choice(ODD_ENDS)
    if rng.random() < 0.1:
        at = rng.randrange(len(text) + 1)
        text = text[:at] + rng.choice(SKIP_PATTERNS + ("[INFO", "Time(ms)", "--")) + text[at:]
    data = bytearray(text.encode("utf-8"))
    if rng.random() < 0.2:                                    # bytes lost or changed on the way
        at = rng.randrange(len(data))
        if rng.random() < 0.5:
            del data[at:at + rng.randrange(1, 9)]
        else:
            data[at] = rng.randrange(256)
    return bytes(data).replace(b"\n", b"?")


def random_streams(n, seed):
    """n lines to both, with and without a clock. Each is read as the first of a stream: whatever its
    field 0 holds, no clock has gone backward then."""
    rng, tallies = random.Random(seed), []
    lines = [random_line(rng, k) for k in range(1, n + 1)]
    for clock in ("none", "us_clock"):
        tally, experiment, profile = Tally(), HallwayExperiment("same-bytes", {}), profile_for(50_000, clock)
        for line in lines:
            profile.begin_stream()
            experiment.realtime_theta = 0.0 if not math.isfinite(experiment.realtime_theta) else (
                experiment.realtime_theta % (2 * math.pi))
            compare(experiment, profile, line, tally)
        tallies.append(tally)
    return tallies


def test_leg_l2_l3_random_lines():
    without_clock, with_clock = random_streams(20_000, seed=8)
    for tally in (without_clock, with_clock):
        assert tally.lines == 20_000 and tally.apart["cm"] < 1e-9 and tally.apart["rad"] == 0.0
        # All kinds have come, and often: lines for both, for neither, and rule L2's exceptions
        assert tally.taken > 5000 and min(tally.exceptions.values()) > 50 and tally.clipped > 1000
        assert tally.lines - tally.taken - tally.exceptions.total() > 5000
    assert set(without_clock.exceptions) == {"not finite", "no motion"}
    assert set(with_clock.exceptions) == {"not finite", "no motion", "no clock"}
    print(f"\nrandom, no clock: {without_clock}\nrandom, a clock: {with_clock}")
