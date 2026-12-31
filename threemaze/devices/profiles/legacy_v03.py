"""Profile legacy-v0.3: the stream of the Teensy that v0.3's hallway experiments read
(docs/protocol/device-v1.md, section 10; v0.3's own reader is in backend/src/hallway_base.py).

The device is silent until it gets the line that starts it, then sends 13 numbers a line, one line a
sample, until its port is closed. It does not say who it is, its lines have no checksum and no
confirmed sample number, and its counts are those of each sample, not running totals: what is lost on
the way is lost for good. A session claims less for it than for a v1 device, and says so.

With the rule ids of the protocol:
- L1: the lines that start the device, how long to wait before they are sent, the sample period and
  whether field 0 is a clock come from the rig file; what arrived before them is dropped;
- L2: a line counts if v0.3 takes it, but for one with a number that is not finite, one whose field 0
  is no whole number although it is said to be a clock, and one that says that the animal moved faster
  than any does. The others are counted by cause: ignored (what v0.3 passes over as no sample) and
  parse_errors;
- L3: forward, left and turn are fields 8, 7 and 9 times the rig file's calibration;
- L4: the samples of a stream are numbered here, from 0;
- L5: field 0 is the device's clock in microseconds, unwrapped as that of a v1 device (H6); a jump of
  more than 1.5 periods is a gap, and a clock that does not fit the declared period ends the stream.
  A device without a clock gets the time at which its lines arrive, and no gap is seen;
- L6: field 10 is the lick signal: its value goes with its sample, and contact begins and ends at the
  sample whose value says so;
- L7: what the stream cannot show stands in the session record.

The device streams from the init line on, which goes out when the session is armed, so that whatever
is wrong with it is known before an animal waits. Until the session starts, its lines are read by the
same rules and only looked at. The stream of the session begins with the first line after its start;
nothing more is sent to the device, as v0.3 sends nothing more.
"""
import math
import re
import statistics
import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from ...api.devices import DeviceError
from ...core.records import DT_ESTIMATED, DeviceEvent, DeviceSample, Record, StreamFault
from ..guarantees import legacy_v03_flags, levels, protocol_record
from . import Host, Profile, as_matrix, displacement

U32 = 1 << 32
HALF = 1 << 31
FIELDS = 13
AXES = 3
#: v0.3 passes over a line with one of these: the device's banners and headers (rule L2)
SKIP_PATTERNS = ("[CMD]", "[CONFIG]", "[INFO]", "[START]", "[RUNNING]", "[STOP]", "Time(us)",
                 "Data Header", "Data Start", "---", "===")
#: Rule L2: no animal moves or turns as fast. Something else stands in the place of a count then
FASTEST_CM_PER_S, FASTEST_RAD_PER_S = 10_000, 1_000
CLOCK_LINES = 100        # rule L5: the clock is judged when so many lines have come
OTHER_LINES = 10         # so many moving lines in a row show that it is the other stream
FIRST_LINE_S = 5.0       # how long to wait for the first line, as for the hello of a v1 device,
FIRST_LINE_PERIODS = 20  # ... or for so many sample periods, if these are longer
SETTLE_S = 0.5           # how long to look on after it, as v0.3 waited after the init line: a device
                         # that has streamed already may start afresh only now
SHOWN = 80               # characters of a line that a message quotes

_DIGITS = re.compile(r"[0-9]+")
_OTHER_STREAM = ("it sends the other stream of 13 numbers, the one that START,50,0 starts: its last"
                 " four numbers are running totals, which would move the animal here. No profile"
                 " reads it: the device needs the firmware that v0.3's hallway experiments read")


def is_skipped(text: str) -> bool:
    """Whether v0.3 passes over a line, stripped of white space, as one that is no sample."""
    return not text[:1].isdigit() or any(pattern in text for pattern in SKIP_PATTERNS)


def read_fields(text: str) -> list[Any]:
    """The 13 fields of a line: field 0 as text, the others as v0.3 parses them (10 and 12 are
    integers). What follows them is ignored. ValueError for a line that v0.3 rejects, and for one
    with a number that is not finite: v0.3 would have moved the animal by NaN from then on."""
    texts = text.split(",")
    if len(texts) < FIELDS:
        raise ValueError(f"it has {len(texts)} fields, not {FIELDS}")
    fields = [texts[0], *(int(v) if i in (10, 12) else float(v)
                          for i, v in enumerate(texts[1:FIELDS], 1))]
    if not all(math.isfinite(v) for v in fields if isinstance(v, float)):
        raise ValueError("it has a number that is not finite")
    return fields


@dataclass(frozen=True)
class LegacyV03Settings:
    """What the rig file says about the device (rule L1). time: "us_clock" if field 0 is a clock in
    microseconds, "none" if it is not. matrix: the calibration C, 3 rows of 3 columns, for fields 7,
    8 and 9."""

    init_lines: Sequence[str]
    init_delay_ms: int
    period_us: int
    time: str
    matrix: Sequence[Sequence[float]] | None = None


class _Stream:
    """The lines since the init line, which are only looked at, or those of the session."""

    __slots__ = ("is_session", "samples", "last_t_us", "last_t_dev", "steps", "totals", "added_up",
                 "in_contact", "fault")

    def __init__(self, is_session: bool) -> None:
        self.is_session = is_session
        self.samples = 0
        self.last_t_us: int | None = None
        self.last_t_dev = 0
        self.steps: list[int] | None = []        # of the clock, until it is judged (L5)
        self.totals: list[float] | None = None   # fields 9 to 12 of the line before
        self.added_up = 0
        self.in_contact = False
        self.fault: str | None = None

    def is_other(self, fields: list[Any]) -> bool:
        """Whether this is the other stream (section 10.7), whose fields 9 to 12 are the running
        totals of fields 1, 2, 5 and 6, the counts of its two sensors. It takes several lines in a row
        in which they move: at rest every number stays as it is, in this stream too."""
        totals, before = fields[9:13], self.totals
        self.totals = totals
        if before is not None and (fields[1] or fields[2] or fields[5]):
            steps = [new - old for new, old in zip(totals, before)]
            self.added_up = self.added_up + 1 if steps == [*fields[1:3], *fields[5:7]] else 0
        return self.added_up >= OTHER_LINES


class LegacyV03Profile(Profile):
    name = "legacy-v0.3"
    seq_source = "host"
    max_line = 4096   # v0.3 has no limit; 13 numbers with every digit of a double take 340 bytes
    lick_timing = "sample"
    lick_channels = 1
    # What the others count, a line without checksum, sample number and window length does not show
    counted = ("lines", "samples", "seq_gaps", "samples_lost", "parse_errors", "overflow", "ignored")

    def __init__(self, settings: LegacyV03Settings):
        super().__init__()
        self.settings = settings
        self.matrix = as_matrix(settings.matrix)
        self.has_clock = settings.time == "us_clock"
        if not self.has_clock:                      # nobody sees a loss then: 0 would say too much
            del self.counters["seq_gaps"], self.counters["samples_lost"]
        self.stats.update(outside_stream=0, lick_edges=0, faults=0)
        far, turn = (speed * settings.period_us / 1e6 for speed in (FASTEST_CM_PER_S, FASTEST_RAD_PER_S))
        self._most = (far, far, turn)               # that a sample may move the animal by
        self._only_looks = False                    # the stream that begins next is not the session's
        self._stream: _Stream | None = None
        self._heard = threading.Event()             # its first line has come, or a fault
        self._not_taken: str | None = None          # the last line that was no sample

    # --- reading ------------------------------------------------------------------------------

    def parse(self, line: bytes, t_host_ns: int) -> list[Record]:
        stream, counters = self._stream, self.counters
        if stream is None or stream.fault is not None:
            self.stats["outside_stream"] += 1
            return []
        counters["lines"] += 1
        t_us = None
        try:
            text = line.decode("utf-8").strip()
            if is_skipped(text):
                counters["ignored"] += 1
                self._not_taken = ascii(text[:SHOWN])
                return []
            fields = read_fields(text)
            if self.has_clock:
                if not _DIGITS.fullmatch(fields[0]):
                    raise ValueError("field 0 is no whole number of microseconds: if it is no clock, the"
                                     " rig file has to say so, with time none")
                t_us = int(fields[0]) % U32
            records = self._accept(stream, t_us, fields, t_host_ns)
        except ValueError as exc:                    # of which the UnicodeDecodeError is one
            counters["parse_errors"] += 1
            self._not_taken = f"{ascii(line[:SHOWN].decode('utf-8', 'replace'))} ({exc})"
            return []
        self._heard.set()
        return records

    def overflow(self, t_host_ns: int) -> None:
        if self._stream is None:
            self.stats["outside_stream"] += 1
            return
        super().overflow(t_host_ns)
        self._not_taken = f"a line of more than {self.max_line} characters"

    def begin_stream(self) -> None:
        """The first is only looked at, from the init line on; the next is that of the session. What
        looking has found stays, so that start() refuses."""
        stream = self._stream
        if stream is not None and not stream.is_session and stream.fault is not None:
            return
        self._begin(is_session=not self._only_looks)
        self._only_looks = False

    def _begin(self, is_session: bool) -> None:
        self._stream = _Stream(is_session)
        for name in self.counters:                   # they are the stream's: every line of it is a
            self.counters[name] = 0                  # sample, or stands under its cause

    def end_stream(self, t_host_ns: int) -> list[Record]:
        self._stream = None
        return []

    def _motion(self, fields: list[Any]) -> tuple[tuple[float, ...], tuple[float, float, float]]:
        """The counts of a line, whole numbers as such, and what they move the animal by (rule L3).
        ValueError if no animal moves like that. A line that has lost its end, for example, has the clock
        of the next one in the place of a count, and nothing else tells it from a sample: there is no
        checksum. v0.3 made 5 cm of it, by its limit, which v1 does not have (section 10.4)."""
        raw = tuple(int(v) if v.is_integer() else v for v in fields[7:10])
        d = displacement(self.matrix, raw)
        if not all(abs(v) <= most for v, most in zip(d, self._most)):
            raise ValueError("it would move the animal {:g} cm ahead and {:g} cm to its left and turn it by"
                             " {:g} rad within one sample of {:g} s, as no animal moves".format(
                                 *d, self.settings.period_us / 1e6))
        return raw, d

    def _accept(self, stream: _Stream, t_us: int | None, fields: list[Any],
                t_host_ns: int) -> list[Record]:
        """The records of a line that v0.3 takes, or what ends the stream. ValueError for one whose motion
        is none: the stream then goes on as if it had not come."""
        period = self.settings.period_us
        if stream.is_other(fields):
            return self._fail(stream, _OTHER_STREAM, t_host_ns)
        raw, d = self._motion(fields)
        gap, flags = 0, DT_ESTIMATED
        t_dev, dt = t_host_ns // 1000 if t_us is None else t_us, period
        if t_us is not None and stream.last_t_us is not None:
            dt, flags = (t_us - stream.last_t_us) % U32, 0
            if dt == 0 or dt >= HALF:                # H6: the device clock went backward
                if not stream.is_session:            # it streamed before, and the init line has
                    self._begin(is_session=False)    # started it afresh: look again from here
                    return self._accept(self._stream, t_us, fields, t_host_ns)
                return self._fail(stream, f"its clock went from {stream.last_t_us} to {t_us} us: it has"
                                          " started afresh, a line was damaged on the way, or field 0 is no"
                                          " clock", t_host_ns)
            t_dev = stream.last_t_dev + dt
            if 2 * dt > 3 * period:                  # half a period of jitter is no loss
                gap = (2 * dt + period) // (2 * period) - 1
            if (wrong := self._judge_clock(stream, dt)) is not None:
                return self._fail(stream, wrong, t_host_ns)
        seq = stream.samples % U32
        stream.samples += 1
        stream.last_t_us, stream.last_t_dev = t_us, t_dev
        if not stream.is_session:
            return []
        self.counters["samples"] += 1
        if gap:
            self.counters["seq_gaps"] += 1
            self.counters["samples_lost"] += gap
        out: list[Record] = []
        if (fields[10] != 0) != stream.in_contact:
            stream.in_contact = not stream.in_contact
            self.stats["lick_edges"] += 1
            out.append(DeviceEvent("lick", t_dev, seq, t_host_ns, level=int(stream.in_contact)))
        out.append(DeviceSample(seq, t_dev, dt, raw, d, flags, gap, t_host_ns, (fields[10],)))
        return out

    def _judge_clock(self, stream: _Stream, step: int) -> str | None:
        """Rule L5, when CLOCK_LINES lines have come: why field 0 is no clock that goes on by about a
        period from line to line; None if it is one. The median does not mind a few lost lines."""
        if stream.steps is None:
            return None
        stream.steps.append(step)
        if len(stream.steps) < CLOCK_LINES - 1:
            return None
        median, stream.steps = statistics.median(stream.steps), None
        period = self.settings.period_us
        if 20 * abs(median - period) <= period:      # within 5 %
            return None
        return (f"field 0 of its lines goes on by {median} from one to the next, but the rig file says"
                f" that a sample lasts {period} us: periodUs is wrong there, or field 0 is no clock in"
                " microseconds, which the rig file has to say with time none")

    def _fail(self, stream: _Stream, why: str, t_host_ns: int) -> list[Record]:
        """The stream ends here. If the session has not started, open() or start() says why."""
        stream.fault = why
        self.stats["faults"] += 1
        self._heard.set()
        return [StreamFault(why, t_host_ns)] if stream.is_session else []

    # --- the session sequence (section 10.1) ----------------------------------------------------

    def open(self, host: Host) -> None:
        s = self.settings
        if self.matrix is None:
            raise DeviceError(f"{host.title} has no calibration: it cannot stream samples")
        time.sleep(s.init_delay_ms / 1000)
        self._only_looks = True
        host.restart("".join(f"{line}\n" for line in s.init_lines).encode("ascii"))
        wait_s = max(FIRST_LINE_S, FIRST_LINE_PERIODS * s.period_us / 1e6)
        if not self._heard.wait(wait_s):
            raise DeviceError(self._no_sample(host, f"within {wait_s:g} s of the line that starts it"
                                                    f" ({', '.join(s.init_lines)})"))
        time.sleep(SETTLE_S)
        self._refuse_fault(host)

    def _no_sample(self, host: Host, when: str) -> str:
        """What the device has sent instead, for whoever stands at the rig."""
        lines, rest = self.counters["lines"], host.unfinished
        if lines:
            sent, last = f"{lines} line{'s' * (lines > 1)}", self._not_taken
        elif rest:
            sent = f"{len(rest)} characters without a line end"
            last = ascii(rest[:SHOWN].decode("utf-8", "replace"))
        else:
            return (f"{host.title} has sent nothing {when}. Is it the right port, and does the device have"
                    " the firmware that v0.3's hallway experiments read?")
        return f"{host.title} has sent {sent} {when}, and none is a sample of v0.3's stream. The last: {last}"

    def start(self, host: Host) -> None:
        host.begin()
        self._refuse_fault(host)

    def _refuse_fault(self, host: Host) -> None:
        if self._stream is not None and self._stream.fault is not None:
            raise DeviceError(f"{host.title}: {self._stream.fault}")

    def stop(self, host: Host) -> None:
        host.end_stream()         # the device goes on until its port is closed, as with v0.3

    # --- what the session records -------------------------------------------------------------

    def flags(self) -> dict[str, bool]:
        return legacy_v03_flags(device_time=self.has_clock)

    def record(self) -> dict[str, Any]:
        return {**protocol_record(self.name, self.flags()), "hello": None,
                "counters": dict(self.counters), "lick_timing": self.lick_timing}

    def link_device(self) -> dict[str, Any]:
        return {"profile": self.name, **levels(self.flags()), "period_us": self.settings.period_us,
                "n_axes": AXES}
