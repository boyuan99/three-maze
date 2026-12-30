"""The profile legacy-v0.3 (threemaze/devices/profiles/legacy_v03.py), rule by rule, against
docs/protocol/device-v1.md, section 10. Test names carry the rule ids of its section 9 (LEG-...).

The profile is tested on the golden lines of section 11.3, on lines made for one rule each, and with
its reader and driver on a port that the test feeds. Nothing here opens a real serial port.
"""
import inspect
import json
import re
import statistics
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
import serial

from fakeports import FedPort
from test_serial_lines import parse_all, samples, wait_for
from threemaze.api import DeviceContext, DeviceError
from threemaze.config import RigFileError, load_rig
from threemaze.config.rig import device_defaults
from threemaze.core.clock import SessionClock
from threemaze.core.records import DT_ESTIMATED, DeviceEvent, DeviceSample, StreamFault
from threemaze.devices.profiles import legacy_v03
from threemaze.devices.profiles.legacy_v03 import LegacyV03Profile, LegacyV03Settings
from threemaze.devices.serial_lines import SerialLinesDevice
from threemaze.record import FileWriter
from threemaze_sim.teensy import legacy_line

REPO = Path(__file__).resolve().parents[3]
K, Y = 0.0349, 0.05                                # v0.3's factors, cm and rad per count
MATRIX = [[0, K, 0], [K, 0, 0], [0, 0, Y]]         # rule L3: fields 7, 8 and 9
P = 50_000
INIT = "10000,50,10,1"
#: The golden lines that are accepted (section 11.3), in order
GOLDEN = ["50000,0,16,50000,0,16,50000,0,16,0,0,0,1", "100000,0,16,50000,0,16,50000,0,16,0,0,0,2",
          "150000,3,11,50000,4,13,50000,5,12,-3,1,0,3", "300000,0,16,50000,0,16,50000,0,16,0,1,0,6",
          "450000,0,16,50000,0,16,50000,0,16,0,0,0,9,77"]


def legacy(**settings):
    return LegacyV03Profile(LegacyV03Settings(**{
        "init_lines": [INIT], "init_delay_ms": 0, "period_us": P, "time": "us_clock",
        "matrix": MATRIX, **settings}))


def streaming(**settings):
    profile = legacy(**settings)
    profile.begin_stream()
    return profile


def counted(profile):
    return {name: n for name, n in profile.counters.items() if n}


def at(t_us, *motion, lick=0, k=1):
    """A line at this time of the device's clock; motion: its fields 7 to 9."""
    x, y, theta = motion or (0, 16, 0)
    return legacy_line(1, P, x, y, theta, lick).replace(str(P), str(t_us), 1).removesuffix(",1") + f",{k}"


def steps(*differences, first=P):
    """Lines whose clock goes on by these differences."""
    t = [first]
    for d in differences:
        t.append(t[-1] + d)
    return [at(value, k=k) for k, value in enumerate(t, 1)]


# --- golden lines (section 11.3) -----------------------------------------------------------------

def test_leg_golden_stream_of_section_11_3():
    profile = streaming()
    records = parse_all(profile, GOLDEN)
    s = samples(records)
    assert [(r.seq, r.t_dev_us, r.dt_us, r.gap, r.flags) for r in s] == [
        (0, 50000, 50000, 0, DT_ESTIMATED), (1, 100000, 50000, 0, 0), (2, 150000, 50000, 0, 0),
        (3, 300000, 150000, 2, 0), (4, 450000, 150000, 2, 0)]
    assert [r.raw for r in s] == [(0, 16, 0), (0, 16, 0), (5, 12, -3), (0, 16, 0), (0, 16, 0)]
    assert all(type(count) is int for r in s for count in r.raw)
    assert [r.d for r in s] == [(16 * K, 0, 0), (16 * K, 0, 0), (12 * K, 5 * K, -3 * Y),
                                (16 * K, 0, 0), (16 * K, 0, 0)]
    # Contact begins at the third sample and ends at the fifth, each before its sample
    assert [records.index(r) for r in records if isinstance(r, DeviceEvent)] == [2, 5]
    assert [r for r in records if isinstance(r, DeviceEvent)] == [
        DeviceEvent("lick", 150000, 2, 1002, level=1), DeviceEvent("lick", 450000, 4, 1004, level=0)]
    assert counted(profile) == {"lines": 5, "samples": 5, "seq_gaps": 2, "samples_lost": 4}
    # The link protocol's example carries exactly these samples (protocol/v1/examples)
    example = json.loads((REPO / "protocol/v1/examples/sample.batch--legacy-v0.3.json").read_text())
    assert [r.link() for r in s] == example["data"]["samples"]


RUN = "0,16,50000,0,16,50000,0,16,0,0,0"
TEN = f"500000,{RUN},10"
PAIRS = [    # two lines that follow each other, and dt_us, gap and raw of the second; None: a fault
    (f"4294920000,{RUN},41", f"2704,{RUN},42", (50000, 0, (0, 16, 0))),
    (TEN, "575000,0,0.25,50000,0,0.25,50000,-0.5,0.25,0,0,0,11", (75000, 0, (-0.5, 0.25, 0))),
    (TEN, f"575001,{RUN},11", (75001, 1, (0, 16, 0))),
    (TEN, f"500000,{RUN},11", None),
    (TEN, f"50000,{RUN},1", None),
]


@pytest.mark.parametrize("first, second, result", PAIRS)
def test_leg_l5_golden_pairs_of_section_11_3(first, second, result):
    before, after = parse_all(streaming(), [first, second])
    if result is None:
        assert isinstance(after, StreamFault)
        return
    assert (after.dt_us, after.gap, after.raw) == result and after.t_dev_us == before.t_dev_us + after.dt_us


HEADER = ("Time(us),left_dx,left_dy,left_dt,right_dx,right_dy,right_dt,x,y,theta,water,direction,"
          "frameCount")
NOT_TAKEN = [
    ("[INFO] streaming", "ignored"),
    (HEADER, "ignored"),
    ("-50000,0,16,50000,0,16,50000,0,16,0,0,0,1", "ignored"),          # does not start with a digit
    ("", "ignored"),
    ("400000,0,16,50000,0,16,50000,0,16,0,0,0,8 --- end", "ignored"),    # a banner after a digit
    ("350000,0,16,50000,0,16,50000,0,16,0,1,0", "parse_errors"),         # 12 fields
    ("400000,0,16,50000,0,16,50000,nan,16,0,1,0,8", "parse_errors"),     # v0.3 took it
    ("400000,0,16,50000,inf,16,50000,0,16,0,1,0,8", "parse_errors"),     # ... a field of no use too
    ("400000,0,16,50000,0,16,50000,0,1e999,0,1,0,8", "parse_errors"),    # ... which float() makes inf
    ("400000,0,16,50000,0,16,50000,0,16,0,1.0,0,8", "parse_errors"),     # field 10 is an integer
    ("400000,0,16,50000,0,16,50000,0,16,0,1,0,8.0", "parse_errors"),     # ... and so is field 12
    ("400000.5,0,16,50000,0,16,50000,0,16,0,1,0,8", "parse_errors"),     # no whole number of us
    ("450000,0,500000,0,16,50000,0,16,50000,0,16,0,0,0,10", "parse_errors"),   # two lines in one
    (b"400000,0,16,50000,0,16,50000,0,\xff16,0,1,0,8", "parse_errors"),  # no text
]


@pytest.mark.parametrize("line, counter", NOT_TAKEN)
def test_leg_l2_other_lines_are_counted_by_cause_and_never_motion(line, counter):
    profile = streaming()
    assert parse_all(profile, [line]) == []
    assert counted(profile) == {"lines": 1, counter: 1}
    # The next line is read as if this one had never come
    [first] = samples(parse_all(profile, [GOLDEN[0]]))
    assert (first.seq, first.t_dev_us, first.gap) == (0, 50000, 0)


def test_the_golden_lines_are_those_of_the_document():
    page = (REPO / "docs/protocol/device-v1.md").read_text(encoding="utf-8")
    section = page.split("### 11.3 legacy-v0.3")[1].split("\n## ")[0]
    rows = dict(re.findall(r"^\| `([^`]+)` \| ([^|]+?) \|", section, re.MULTILINE))
    documented = {line: cause.strip("`") for line, cause in rows.items() if line not in GOLDEN}
    assert list(rows)[:len(GOLDEN)] == GOLDEN and len(documented) == 8
    assert documented.items() <= {line: cause for line, cause in NOT_TAKEN if isinstance(line, str)}.items()
    pairs = re.findall(r"^\| `([^`]+)` and `([^`]+)` \| (fault)?", section, re.MULTILINE)
    assert pairs == [(first, second, "" if result else "fault") for first, second, result in PAIRS]


# --- rule L2: what cannot be the motion of an animal ------------------------------------------------

@pytest.mark.parametrize("motion, counts", [
    ((0, 14326, 0), True), ((0, 14327, 0), False), ((0, -14327, 0), False),      # 5 m in 50 ms
    ((14326, 0, 0), True), ((-14327, 0, 0), False),
    ((0, 0, 1000), True), ((0, 0, 1000.5), False), ((0, 0, -1001), False),       # eight times round
    ((0, 1e300, 0), False)])
def test_leg_l2_a_motion_that_no_animal_makes_is_no_sample(motion, counts):
    profile = streaming()
    first, *rest = samples(parse_all(profile, [at(P), at(2 * P, *motion), at(3 * P, k=3)]))
    assert [s.raw for s in rest] == ([motion] if counts else []) + [(0, 16, 0)]
    assert profile.counters["parse_errors"] == (not counts) == rest[-1].gap      # ... and is a loss
    # A sample may be as long as the rig file says, and what one count is stands there too
    slow = streaming(period_us=1_000_000, matrix=[[0, K / 20, 0], [K / 20, 0, 0], [0, 0, Y / 20]])
    assert len(samples(parse_all(slow, [at(P, 0, 5e6, 0), at(P + 1, 0, 6e6, 0)]))) == 1
    # Counts whose sum is no number at all: infinity less infinity
    assert parse_all(streaming(matrix=[[10, -10, 0], [0, 0, 0], [0, 0, 0]]), [at(P, 1e308, 1e308, 0)]) == []


def test_a_line_that_has_lost_its_end_never_moves_the_animal_by_what_is_no_count():
    """It joins the next one, wherever it was cut, and there is no checksum (section 10.2). v0.3 made 5 cm
    of it at most, by its limit; here the clock of the next line would be a way of 210 km."""
    lines = [at(600_000_000 + k * P, 2, 16, -1, lick=1, k=12_000 + k) for k in range(4)]
    ended, licks = [], []
    for cut in range(1, len(lines[1])):
        records = parse_all(streaming(), [lines[0], lines[1][:cut] + lines[2], lines[3]])
        assert {s.raw for s in samples(records)} == {(2, 16, -1)}, lines[1][:cut]
        assert len(samples(records)) + any(isinstance(r, StreamFault) for r in records) >= 2
        field = lines[1][:cut].count(",")
        ended += [field] * isinstance(records[-1], StreamFault)
        licks += [field] * any(s.licks != (1,) for s in samples(records))
    # What the page says is left of it: a clock that ends the stream, and one lick value
    assert set(ended) == {0} and set(licks) == {10}


# --- rule L2: lines as long as v0.3 takes them ----------------------------------------------------

def test_leg_l2_a_line_may_be_longer_than_one_of_protocol_v1(tmp_path, monkeypatch):
    """13 numbers with all digits of a double are longer than the 254 bytes of rule F2."""
    long = "100000," + ",".join(["-1.2345678901234567e-123"] * 9) + ",0,-1.2345678901234567e-123,2"
    assert len(long) > 254
    device = ball(tmp_path, monkeypatch, TeensyPort(says(at(P))))
    device.open()
    device.start()
    profile = device.profile
    device.port.feed(f"{long}\n".encode(), b"1" * 5000 + b"\n", f"{GOLDEN[2]}\r\n".encode())
    wait_for(lambda: profile.counters["lines"] == 3)
    device.stop()
    assert [s.t_dev_us for s in samples(device.got)] == [100000, 150000]
    assert counted(profile) == {"lines": 3, "samples": 2, "overflow": 1}
    device.port.feed(b"1" * 5000 + b"\n")                 # after the end nothing counts any more
    wait_for(lambda: profile.stats["outside_stream"] == 1)
    assert counted(profile) == {"lines": 3, "samples": 2, "overflow": 1}
    device.close()


# --- rule L4: numbered by the host ------------------------------------------------------------------

def test_leg_l4_numbered_from_0_in_every_stream_and_modulo_2_32():
    profile = streaming()
    assert [s.seq for s in samples(parse_all(profile, [GOLDEN[0], "[INFO]", *GOLDEN[1:3]]))] == [0, 1, 2]
    profile._stream.samples = (1 << 32) - 1
    assert [s.seq for s in samples(parse_all(profile, GOLDEN[3:]))] == [4294967295, 0]
    profile.begin_stream()
    assert [s.seq for s in samples(parse_all(profile, GOLDEN[:2]))] == [0, 1]
    assert counted(profile) == {"lines": 2, "samples": 2}      # the counters are the stream's


# --- rule L5: time ----------------------------------------------------------------------------------

@pytest.mark.parametrize("difference, gap", [
    (1, 0), (P, 0), (75_000, 0),                 # half a period late is no loss
    (75_001, 1), (100_000, 1), (124_999, 1),
    (125_000, 2),                                # 2.5 periods: rounded half up
    (150_000, 2), (10 * P, 9), ((1 << 31) - 1, 42949)])
def test_leg_l5_gap_inferred_from_a_jump_of_the_clock(difference, gap):
    profile = streaming()
    _, late = samples(parse_all(profile, steps(difference)))
    assert (late.dt_us, late.gap, late.flags) == (difference, gap, 0)
    assert counted(profile) == {"lines": 2, "samples": 2,
                                **({"seq_gaps": 1, "samples_lost": gap} if gap else {})}


def test_leg_l5_field_0_unwrapped_as_a_uint32_clock():
    """Also one that is sent with more than 32 bits, which counts modulo 2^32."""
    for wrapped in ("2704", str((1 << 32) + 2704)):
        profile = streaming()
        a, b, c = samples(parse_all(profile, [at(4294920000), at(wrapped), at(52704)]))
        assert (a.t_dev_us, b.t_dev_us, c.t_dev_us) == (4294920000, (1 << 32) + 2704, (1 << 32) + 52704)
        assert (b.dt_us, b.gap, c.dt_us) == (50000, 0, 50000)
    assert samples(parse_all(streaming(), [at((1 << 32) + 2704)]))[0].t_dev_us == 2704


@pytest.mark.parametrize("then", [100_000, 50_000], ids=["the same time", "an earlier one"])
def test_leg_l5_a_clock_that_does_not_go_on_ends_the_stream(then):
    profile = streaming()
    *_, fault = records = parse_all(profile, [*steps(P), at(then), at(150_000), at(200_000)])
    assert len(samples(records)) == 2 and isinstance(fault, StreamFault)
    assert fault.reason.startswith(f"its clock went from 100000 to {then} us")
    assert counted(profile) == {"lines": 3, "samples": 2} and profile.stats["outside_stream"] == 2


@pytest.mark.parametrize("step, fits", [
    (P, True), (52_500, True), (47_500, True),   # 5 % off is still in
    (52_501, False), (47_499, False), (20_000, False), (50, False)])
def test_leg_l5_the_clock_is_judged_at_the_100th_line(step, fits):
    profile = streaming()
    records = parse_all(profile, steps(*[step] * 99))
    assert len(samples(records[:99])) == 99                # as long as nobody can know
    last = records[99]
    if fits:
        assert isinstance(last, DeviceSample)
        return
    assert isinstance(last, StreamFault) and len(records) == 100
    assert f"goes on by {step} from one to the next" in last.reason and "lasts 50000 us" in last.reason
    assert "time none" in last.reason and counted(profile)["samples"] == 99


def test_leg_l5_jitter_and_losses_do_not_spoil_the_clock():
    """A median: 40 of 99 steps may be anything, and a clock is judged once per stream."""
    odd = [3 * P, 1, 7 * P, 20 * P] * 10
    profile = streaming()
    records = parse_all(profile, steps(*odd, *[P + (-1) ** k * 900 for k in range(59)], *[2 * P] * 200))
    assert abs(statistics.median([*odd, *[P] * 59]) - P) < 1
    assert not [r for r in records if isinstance(r, StreamFault)] and len(samples(records)) == 300


def test_leg_l5_a_device_without_a_clock_gets_the_time_of_receipt():
    """Whatever field 0 holds: no gap is inferred and no clock judged, and the record does not say
    that no sample was lost, since nobody could see it."""
    profile = streaming(time="none")
    records = []
    for t_ns, field_0 in ((7_000_999, "0x7f"), (57_000_000, "3"), (57_000_000, "3"), (900_000_000, "2.5")):
        records += profile.parse(at(field_0).encode(), t_ns)
    assert [(s.seq, s.t_dev_us, s.dt_us, s.gap, s.flags) for s in samples(records)] == [
        (0, 7000, P, 0, DT_ESTIMATED), (1, 57000, P, 0, DT_ESTIMATED), (2, 57000, P, 0, DT_ESTIMATED),
        (3, 900000, P, 0, DT_ESTIMATED)]
    assert profile.counters == {"lines": 4, "samples": 4, "parse_errors": 0, "overflow": 0, "ignored": 0}
    assert len(samples(parse_all(profile, steps(*[20_000] * 199), t0=10 ** 9))) == 200


# --- rule L6: licks -----------------------------------------------------------------------------------

def test_leg_l6_contact_begins_and_ends_at_the_sample_that_says_so():
    """Any value but 0 is contact, and before the first line there was none."""
    profile = streaming()
    values = [1, 1, 0, 0, 2, 5, -1, 0, 1]
    records = parse_all(profile, [at(P * k, lick=v) for k, v in enumerate(values, 1)])
    edges = [(r.seq, r.t_dev_us, r.level, r.channel, r.late) for r in records if isinstance(r, DeviceEvent)]
    assert edges == [(0, 50000, 1, 0, False), (2, 150000, 0, 0, False), (4, 250000, 1, 0, False),
                     (7, 400000, 0, 0, False), (8, 450000, 1, 0, False)]
    for edge in (r for r in records if isinstance(r, DeviceEvent)):
        sample = records[records.index(edge) + 1]
        assert (sample.seq, sample.t_dev_us, sample.t_host_ns) == (edge.seq, edge.t_dev_us, edge.t_host_ns)
    profile.begin_stream()
    assert [r.level for r in parse_all(profile, [at(P, lick=1)]) if isinstance(r, DeviceEvent)] == [1]


# --- rule L7: guarantees -----------------------------------------------------------------------------

@pytest.mark.parametrize("clock, completeness, source, quality", [
    ("us_clock", "inferred", "device", "legacy-v0.3: device-side losses only inferred from device time;"
                                       " no checksum"),
    ("none", "received", "host", "legacy-v0.3: device-side losses undetectable; no checksum")])
def test_leg_l7_what_the_stream_cannot_show_is_said(clock, completeness, source, quality):
    profile = legacy(time=clock)
    record = profile.record()
    assert record["profile"] == "legacy-v0.3" and record["hello"] is None
    assert record["guarantees"] == {
        "hello": False, "device_seq": False, "device_time": clock == "us_clock", "window_dt": False,
        "checksum": False, "running_totals": False, "stop_report": False}
    assert record["quality"] == quality
    level = {"completeness": completeness, "integrity": "parse-only", "seq_source": "host",
             "time_source": source}
    assert {name: record[name] for name in level} == level
    assert profile.link_device() == {"profile": "legacy-v0.3", **level, "period_us": P, "n_axes": 3}


# --- the other stream of 13 numbers (section 10.7) -----------------------------------------------------

def other_stream(moves, period=P, totals=(0, 0, 0, 0)):
    """Lines of the stream that START,50,0 starts, for the counts of its two sensors (xa, ya, xb, yb);
    both see their surface, and their totals go on from where they stand."""
    totals = list(totals)
    for k, move in enumerate(moves, 1):
        totals = [a + b for a, b in zip(totals, move)]
        xa, ya, xb, yb = move
        yield (f"{k * period},{xa},{ya},61,1,{xb},{yb},64,1," + ",".join(map(str, totals)))


def test_the_other_stream_ends_the_session_in_words_once_the_ball_moves():
    """At rest its numbers could be anything; ten lines in which the sensors move give it away."""
    rest, run = [(0, 0, 0, 0)] * 30, [(1, 16, -1, 15), (0, 14, 2, 17), (-2, 0, 1, 0)] * 10
    profile = streaming()
    records = parse_all(profile, other_stream([*rest, *run], totals=(321, 18211, -77, 17900)))
    assert len(samples(records[:-1])) == 39 and isinstance(records[-1], StreamFault)
    assert "the one that START,50,0 starts" in records[-1].reason and profile.stats["outside_stream"] == 20
    # A total that would turn the animal 42 times round in a sample is no sample, but told all the same
    profile = streaming()
    [fault] = parse_all(profile, other_stream([*rest, *run], totals=(5321, 18211, -77, 17900)))
    assert fault.reason == records[-1].reason and counted(profile) == {"lines": 40, "parse_errors": 39}
    # A line that is lost on the way only begins the count anew
    lines = list(other_stream(run))
    records = parse_all(streaming(), [*lines[:8], *lines[9:]])
    assert len(samples(records)) == 18 and isinstance(records[-1], StreamFault)


def test_no_line_of_todays_stream_is_taken_for_the_other():
    """Whatever the fields that nobody has confirmed hold: with v0.3's names in them, empty, or with
    a frame count that goes on by what field 6 says, at rest, running, turning slowly and licking."""
    motions = [(0, 0, 0, 0)] * 40 + [(0, 1, 0, 0)] * 40 + [(1, 0, 1, 1), (0, 0, 0, 0)] * 20 + [
        (k % 5 - 2, 16 - k % 7, k % 3 - 1, int(k % 4 < 2)) for k in range(200)]
    layouts = {
        "v0.3's names": lambda t, x, y, turn, lick, k: legacy_line(k, P, x, y, turn, lick),
        "nothing but what v0.3 used":
            lambda t, x, y, turn, lick, k: f"{t},0,0,0,0,0,0,{x},{y},{turn},{lick},0,0",
        "a step of one": lambda t, x, y, turn, lick, k: f"{t},{x},{y},1,{x},{y},1,{x},{y},{turn},{lick},0,{k}",
        "one sensor each": lambda t, x, y, turn, lick, k: f"{t},{turn},{y},50,{-turn},{y},0,{x},{y},{turn},{lick},1,7"}
    for name, layout in layouts.items():
        profile = streaming()
        records = parse_all(profile, [layout(k * P, *m, k) for k, m in enumerate(motions, 1)])
        assert len(samples(records)) == len(motions) == profile.counters["samples"], name


# --- the reader, the driver and the session sequence (section 10.1) -------------------------------------

class TeensyPort(FedPort):
    """The device as the driver meets it: silent until its init line, which says(self) answers."""

    def __init__(self, says=lambda port: None):
        super().__init__()
        self.says = says
        self.opened = time.monotonic()

    def write(self, data):
        self.written_after_s = time.monotonic() - self.opened
        written = super().write(data)
        self.says(self)
        return written


def ball(tmp_path, monkeypatch, port, files=None, settle_s=0, calibration={"matrix": MATRIX}, **entry):
    """The serial_lines driver on this port; what it hands to the runtime is in ball.got."""
    monkeypatch.setattr(legacy_v03, "SETTLE_S", settle_s)
    asked = []

    def opens(name, **kwargs):
        asked.append(name)
        return port
    monkeypatch.setattr(serial, "serial_for_url", opens)
    got = []
    entry = {"driver": "serial_lines", "port": "COM3", "profile": "legacy-v0.3", "periodUs": P,
             "initDelayMs": 0, **entry}
    device = SerialLinesDevice("ball", entry, DeviceContext(
        clock=SessionClock(), session_dir=tmp_path, rig_dir=tmp_path, calibration=calibration,
        on_batch=lambda name, records: got.extend(records), files=files))
    device.got, device.asked = got, asked
    return device


def says(*lines):
    return lambda port: port.feed(*(f"{line}\r\n".encode() for line in lines))


def waits_in_the_port(monkeypatch, device, step, *pieces):
    """These bytes have come, and are not read yet, when the reader's thread gets to this step of it."""
    real = getattr(device.reader, step)

    def after_them():
        device.port.feed(b"".join(piece.encode() for piece in pieces))
        real()
    monkeypatch.setattr(device.reader, step, after_them)


def waits_no_longer_than_it_must(monkeypatch, device):
    """The wait for the first line is over once all that the port holds has been read, however busy the
    computer is. Returns how long it would have been, each time."""
    asked, real = [], threading.Event.wait

    def wait(event, timeout=None):
        if event is not device.profile._heard:
            return real(event, timeout)
        asked.append(timeout)
        wait_for(device.port.drained)
        device.reader.call(lambda: None)                 # ... and what was read is with the profile
        return event.is_set()
    monkeypatch.setattr(threading.Event, "wait", wait)
    return asked


def test_leg_l1_the_init_lines_of_the_rig_file_after_its_delay_and_nothing_else_ever(tmp_path, monkeypatch):
    port = TeensyPort(says(at(P)))
    device = ball(tmp_path, monkeypatch, port, initLines=["RATE 50", INIT], initDelayMs=150)
    port.feed(f"{at(900)}\n{at(950)}\n{at(990)}"[:-4].encode())     # it streamed before, and is cut
    device.open()
    assert port.written_after_s >= 0.15 - 0.016               # a tick of the clock of Windows
    assert device.asked == ["COM3"]
    device.start()
    port.feed(f"{at(2 * P)}\n".encode())
    wait_for(lambda: device.got)
    device.stop()
    device.safe_state()
    device.close()
    assert port.writes == [f"RATE 50\n{INIT}\n".encode()]      # v0.3 stops it by closing the port
    # Neither what came before the init lines nor what came before the session's start is a sample
    assert [(s.seq, s.t_dev_us, s.dt_us, s.flags) for s in device.got] == [(0, 2 * P, P, DT_ESTIMATED)]


def test_leg_l1_defaults_are_v03s():
    d = device_defaults("serialLinesDevice")
    base = (REPO / "backend/src/hallway_base.py").read_text(encoding="utf-8")
    assert [f"{line}\\n" for line in d["initLines"]] == re.findall(r'INIT_LINE = "(.*?)"', base)
    assert d["initDelayMs"] == 2000 and "await asyncio.sleep(2.0)" in base and d["time"] == "us_clock"
    assert legacy_v03.SETTLE_S == 0.5 and "await asyncio.sleep(0.5)" in base


def test_leg_l1_lines_before_the_start_are_only_looked_at_and_none_is_cut(tmp_path, monkeypatch):
    """The session's stream begins with the first line that ends after the start: what waits in the
    port then is of the time before, and a line that is on its way is whole. Dropping what has come of
    it would leave a rest that looks like a line."""
    port = TeensyPort(says(at(1_350_000, lick=1)))
    files = FileWriter(tmp_path)
    device = ball(tmp_path, monkeypatch, port, files=files)
    device.open()
    waits_in_the_port(monkeypatch, device, "begin", at(1_400_000, lick=1), "\r\n",
                      at(1_450_000, lick=1)[:5])
    device.start()
    assert device.got == [] and device.profile.counters["samples"] == 0
    port.feed(at(1_450_000, lick=1)[5:].encode() + b"\r\n", f"{at(1_500_000)}\r\n".encode())
    wait_for(lambda: len(samples(device.got)) == 2)
    device.stop()
    device.close()
    files.close()
    assert [(type(r).__name__, r.seq, r.t_dev_us) for r in device.got] == [
        ("DeviceEvent", 0, 1_450_000), ("DeviceSample", 0, 1_450_000),
        ("DeviceEvent", 1, 1_500_000), ("DeviceSample", 1, 1_500_000)]
    assert counted(device.profile) == {"lines": 2, "samples": 2}
    raw = [line.split(b"\t")[1] for line in (tmp_path / "raw/ball.tsv").read_bytes().split(b"\n")
           if b"\t" in line]
    assert raw == [f"{at(t, lick=v)}\r".encode()
                   for t, v in ((1_350_000, 1), (1_400_000, 1), (1_450_000, 1), (1_500_000, 0))]


def test_the_stream_ends_with_the_session_and_loses_nothing_that_had_come(tmp_path, monkeypatch):
    """The device goes on until its port is closed. What waits in the port at the stop came in time, what
    comes while the devices are being closed did not."""
    device = ball(tmp_path, monkeypatch, TeensyPort(says(at(P))))
    device.open()
    device.start()
    device.port.feed(f"{at(2 * P)}\n".encode())
    wait_for(lambda: device.got)
    waits_in_the_port(monkeypatch, device, "end_stream", at(3 * P), "\n", at(4 * P), "\n", at(5 * P)[:7])
    device.stop()
    device.port.feed(f"{at(5 * P)[7:]}\n{at(6 * P)}\n".encode())
    wait_for(lambda: device.profile.stats["outside_stream"] == 2)
    device.close()
    assert [s.t_dev_us for s in device.got] == [2 * P, 3 * P, 4 * P]
    assert counted(device.profile) == {"lines": 3, "samples": 3}


def test_a_device_that_streams_already_is_started_afresh_without_a_fault(tmp_path, monkeypatch, page_quotes):
    """Left running by a program that crashed: a line of the old stream comes after the init line,
    and the clock begins anew behind it. During the session the same thing ends the stream."""
    port = TeensyPort(says(at(77_000_000), at(P), at(2 * P)))
    device = ball(tmp_path, monkeypatch, port)
    device.open()
    wait_for(port.drained)
    device.start()
    port.feed(*(f"{at(t)}\n".encode() for t in (3 * P, 4 * P, P)))
    wait_for(lambda: device.fault)
    device.stop()
    device.close()
    assert [s.t_dev_us for s in samples(device.got)] == [3 * P, 4 * P]
    assert "its clock went from 200000 to 50000 us" in device.fault
    page_quotes(device.fault)
    assert device.profile.counters["samples"] == 2


def test_it_may_start_afresh_a_little_after_the_init_line(tmp_path, monkeypatch):
    """A session that is started by hand begins as soon as it is armed (--start now). A line of the old
    stream must not arm it while the device is still on its way to the new one."""
    device = ball(tmp_path, monkeypatch, TeensyPort(says(at(77_000_000))), settle_s=0.5)
    slept = []

    def sleep(seconds):
        slept.append(seconds)
        if seconds == 0.5:
            device.port.feed(f"{at(P)}\n{at(2 * P)}\n".encode())
            wait_for(device.port.drained)
    monkeypatch.setattr(legacy_v03, "time", SimpleNamespace(sleep=sleep))
    device.open()
    device.start()
    device.port.feed(f"{at(3 * P)}\n".encode())
    wait_for(lambda: device.got or device.fault)
    device.close()
    assert slept == [0, 0.5] and device.fault is None and [s.t_dev_us for s in device.got] == [3 * P]


def test_a_clock_that_starts_afresh_right_before_the_session_gives_it_no_sample(tmp_path, monkeypatch):
    """The lines that wait in the port at the start are of the time before, whatever they show."""
    device = ball(tmp_path, monkeypatch, TeensyPort(says(at(77_000_000))))
    device.open()
    waits_in_the_port(monkeypatch, device, "begin", at(P), "\n", at(2 * P), "\n")
    device.start()
    device.port.feed(f"{at(3 * P)}\n{at(4 * P)}\n".encode())
    wait_for(lambda: len(device.got) >= 2)
    device.close()
    assert [(s.seq, s.t_dev_us) for s in device.got] == [(0, 3 * P), (1, 4 * P)]


@pytest.mark.parametrize("sent, words", [
    ("", rf"on COM3 has sent nothing within 5 s of the line that starts it \({INIT}\)\. Is it the right"
         " port"),
    ("[CMD] unknown command\n[INFO] idle\n", r"has sent 2 lines within 5 s .* and none is a sample of"
                                             r" v0.3's stream. The last: '\[INFO\] idle'$"),
    ("50.0,0,16,50,0,16,50,0,16,0,0,0,1\n", "has sent 1 line within .* none is a sample .*'50.0,0,16,.*"
                                            " \\(field 0 is no whole number of microseconds: if it is no"
                                            " clock, .* time none"),
    # Numbers of something else, or a calibration that is far out
    (f"{at(P, 0, 20_000, 0)}\n", r"has sent 1 line within .* none is a sample .*'50000,0,20000,.* \(it would"
                                 r" move the animal 698 cm ahead and 0 cm to its left and turn it by 0 rad"
                                 r" within one sample of 0.05 s, as no animal moves\)$"),
    # Bytes that are no lines: with another line end, or no text at all
    (f"{at(P)}\r{at(2 * P)}\r", r"has sent 83 characters without a line end within 5 s .* none is a sample"
                                r" of v0.3's stream. The last: '50000,0,16,"),
    ("\x00" * 5000, "has sent 1 line within .* none is a sample .*The last: a line of more than 4096"
                    " characters$"),
])
def test_a_device_without_a_sample_refuses_to_arm_and_says_what_it_sent(
        tmp_path, monkeypatch, page_quotes, sent, words):
    device = ball(tmp_path, monkeypatch, TeensyPort(lambda port: port.feed(sent.encode())))
    waits_no_longer_than_it_must(monkeypatch, device)
    with pytest.raises(DeviceError, match=words) as refused:
        device.open()
    page_quotes(str(refused.value))
    device.close()


@pytest.mark.parametrize("period_us, wait_s", [(P, 5), (1_000_000, 20)])
def test_how_long_the_first_line_is_waited_for(tmp_path, monkeypatch, period_us, wait_s):
    """5 s, as the page says and as for the hello of a v1 device; longer for a slow one."""
    device = ball(tmp_path, monkeypatch, TeensyPort(), periodUs=period_us)
    asked = waits_no_longer_than_it_must(monkeypatch, device)
    with pytest.raises(DeviceError, match=rf"has sent nothing within {wait_s} s"):
        device.open()
    device.close()
    assert asked == [wait_s]


@pytest.mark.parametrize("lines, words", [
    (steps(*[20_000] * 99), "goes on by 20000 .* the rig file says that a sample lasts 50000 us"),
    (list(other_stream([(1, 16, -1, 15)] * 11)), "the other stream of 13 numbers"),
], ids=["period", "stream"])
@pytest.mark.parametrize("in_the_last_moment", [False, True])
def test_what_shows_before_the_start_refuses_it(tmp_path, monkeypatch, page_quotes, lines, words,
                                                in_the_last_moment):
    """The scene takes longer to load than the lines take to come, so no session begins with it."""
    device = ball(tmp_path, monkeypatch, TeensyPort(says(lines[0])))
    device.open()
    rest = [f"{line}\n" for line in lines[1:]]
    if in_the_last_moment:
        waits_in_the_port(monkeypatch, device, "begin", *rest)
    else:
        device.port.feed("".join(rest).encode())
        wait_for(lambda: device.profile.stats["faults"])
    with pytest.raises(DeviceError, match=f"^device 'ball' on COM3: .*{words}") as refused:
        device.start()
    page_quotes(str(refused.value))
    assert device.got == [] and not device.streaming
    device.close()


@pytest.mark.parametrize("calibration, words", [
    ({"matrix": MATRIX}, "it sends the other stream of 13 numbers"), (None, "has no calibration")])
def test_what_is_known_by_then_keeps_a_session_from_being_armed(tmp_path, monkeypatch, calibration, words):
    """No line of that stream is a sample here, with totals like these, but it is told all the same."""
    lines = other_stream([(1, 16, -1, 15)] * 11, totals=(5321, 0, 0, 0))
    device = ball(tmp_path, monkeypatch, TeensyPort(says(*lines)), calibration=calibration)
    with pytest.raises(DeviceError, match=f"^device 'ball' on COM3.*{words}"):
        device.open()
    device.close()


@pytest.mark.parametrize("change, pointer, text", [
    ({"outputs": 1}, "/outputs", "only a device with the profile v1 has it"),
    ({"helloTimeoutMs": 10}, "/helloTimeoutMs", "only a device with the profile v1 has it"),
    ({"rawLog": False}, "/rawLog", "have no checksum, so they are always kept"),        # rule L2
    ({"periodUs": None}, "/periodUs", "do not say how far apart they are"),
    ({"initLines": []}, "/initLines", "non-empty"),
    ({"initLines": [INIT, f"{INIT}\n"]}, "/initLines/1", "the line end \\n: leave that out"),
    ({"initLines": ["10000,50,10,１"]}, "/initLines/0", "no plain text"),
    ({"initLines": [""]}, "/initLines/0", "non-empty"),
    ({"time": "ms_clock"}, "/time", "is not one of"),
    ({"profile": "v1"}, "/initLines", "only a device with the profile legacy-v0.3 has it"),
])
def test_the_rig_file_says_what_does_not_fit_the_profile(sim_rig_data, write_rig, change, pointer, text):
    entry = {"driver": "serial_lines", "port": "COM3", "profile": "legacy-v0.3", "periodUs": P,
             "initLines": [INIT], **change}
    sim_rig_data["devices"]["ball"] = {k: v for k, v in entry.items() if v is not None}
    with pytest.raises(RigFileError) as caught:
        load_rig(write_rig(sim_rig_data))
    found = {issue.pointer: issue.message for issue in caught.value.issues}
    assert text in found[f"/devices/ball{pointer}"]


def test_a_calibration_needs_a_column_for_each_of_the_three_fields(sim_rig_data, write_rig):
    sim_rig_data["devices"]["ball"] = {"driver": "serial_lines", "port": "COM3",
                                       "profile": "legacy-v0.3", "periodUs": P}
    assert load_rig(write_rig(sim_rig_data)).devices["ball"].config["profile"] == "legacy-v0.3"
    sim_rig_data["calibration"]["ball"]["matrix"] = [[0, K, 0, 0], [K, 0, 0, 0], [0, 0, Y, 0]]
    with pytest.raises(RigFileError, match="has 4 columns, but device 'ball' has 3 sensor axes"):
        load_rig(write_rig(sim_rig_data))


def test_the_session_record_names_the_settings_in_force(tmp_path, monkeypatch):
    device = ball(tmp_path, monkeypatch, TeensyPort(says(at(P))))
    device.open()
    described = device.describe()
    device.close()
    assert {k: described[k] for k in ("port", "period_us", "init_lines", "init_delay_ms", "time")} == {
        "port": "COM3", "period_us": P, "init_lines": [INIT], "init_delay_ms": 0, "time": "us_clock"}
    assert "outputs" not in described and described["quality"].startswith("legacy-v0.3: ")


def test_no_sleep_where_the_lines_are_read():
    assert "sleep" not in inspect.getsource(legacy_v03).split("# --- the session sequence")[0]
