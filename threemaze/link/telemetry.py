"""The session's numbers for the control window (plan item DPR-20; protocol/v1/SPEC.md, rule T1).

While a session is configured (states configured, armed, running and stopping) the link server
sends every client a session.state with `telemetry` every TELEMETRY_S (100 ms), so that the
control window shows the session at about 10 Hz and the stimulus window does no work for it
(ADR-0003 1b; plan item REN-6 shows them). This module computes the numbers, on the server's event
loop, from what the server sees anyway: the motion device's samples and faults, the render
reports, the latest pose; and from the device's and the recorder's counters. The fields are those
of session.state.schema.json (Telemetry), all optional; before the session is armed none is sent.

    samples, seq_gaps, samples_lost   the motion device's samples the runtime received, the
                                      sequence gaps among them and the samples lost in those gaps
                                      (device protocol v1, H3); the rows of samples.tsv and their
                                      `gap` column count the same
    sample_rate_hz                    samples received in the last second of the session clock,
                                      per second of device time: (n - 1) / (t_dev_us of the last
                                      minus that of the first), 0 with fewer than two. The device
                                      clock, not the receive times, sets the rate's denominator:
                                      a read hands over one line or several, so a count of receive
                                      times over a 1 s window reads 19, 20 or 21 at 20 samples per
                                      second, 5 % off, where the plan asks for 1 % (DPR-20). A
                                      device without a clock (time_source host) stamps t_dev_us at
                                      receipt, so its rate keeps the jitter of its reads
    crc_errors, parse_errors          lines the device's reader rejected (device protocol v1,
                                      section 8.3 counters), when its driver counts them
    device_state                      fault once the motion device's stream failed (a StreamFault),
                                      streaming while the device streams, idle otherwise
    trials, rewards_commanded,        from the recorder (threemaze/record/trials.py): trial_end
    rewards_acknowledged              events accepted, reward requests, done outcomes
    frames                            frame records received (render.report frames)
    late_frames                       intervals between consecutive frame records longer than 1.5
                                      frame periods, the counting rule of ADR-0003, Decision 2
                                      (docs/timing/gate-analysis.md, section 3), with the period
                                      the render host reports: 1 / median_hz of its latest
                                      frame-clock result, before that 1 / refresh_hz of its ready
                                      report; an interval that ends at a hidden or context-lost
                                      frame, or spans a jump in the frame index, is not counted.
                                      Absent until a period is known; the intervals before it
                                      wait (MAX_WAITING at most) and are counted then. A number
                                      to watch during a session: the gate's late and missed frames
                                      are counted only by `npm run timing:gate` from frames.tsv,
                                      with the session's median interval as the period (plan item
                                      REN-13; reconciliation R6: no second implementation)
    clock_check                       pending until the render host's first frame-clock result
                                      (render.report clock), then pass, and fail from the first
                                      result that failed on: a failed self-test is not hidden by a
                                      rolling result that passes (D8)
    pose                              the latest pose the motion worker sent
"""
from collections import deque
from collections.abc import Iterable, Mapping
from typing import Any

TELEMETRY_S = 0.1                  # rule T1: at least every 100 ms
RATE_WINDOW_NS = 1_000_000_000     # sample_rate_hz: over the last second
MAX_WAITING = 10_000               # frame intervals kept until the frame period is known
_HIDDEN, _CONTEXT_LOST = 1 << 2, 1 << 3   # frame record flags (render.report.schema.json)


class Telemetry:
    """The numbers of one session. Every method runs on the link server's event loop."""

    def __init__(self) -> None:
        self.samples = 0
        self.seq_gaps = 0
        self.samples_lost = 0
        self.fault = False
        self._window: deque[tuple[int, int]] = deque()   # (t_host_ns, t_dev_us), last second
        self.frames = 0
        self.late_frames = 0
        self.unjudged_frames = 0     # intervals dropped while waiting for the period (> MAX_WAITING)
        self._last_frame: tuple[int, int] | None = None  # (frame index, t_raf_us)
        self._waiting: list[int] = []
        self._refresh_period_us: float | None = None
        self._clock_period_us: float | None = None
        self.clock_check: str | None = None              # None (pending), "pass" or "fail"

    # --- inputs --------------------------------------------------------------------------------

    def on_samples(self, samples: Iterable[Any]) -> None:
        """The motion device's samples (DeviceSample), in the order received."""
        window = self._window
        last = None
        for s in samples:
            self.samples += 1
            if s.gap:
                self.seq_gaps += 1
                self.samples_lost += s.gap
            last = (s.t_host_ns, s.t_dev_us)
            window.append(last)
        if last is not None:
            self._trim(last[0])

    def on_fault(self) -> None:
        """The motion device's stream failed."""
        self.fault = True

    def on_report(self, data: Mapping[str, Any]) -> None:
        """A render.report's data (validated by the server)."""
        kind = data.get("kind")
        if kind == "frames":
            self._frames(data.get("frames") or ())
        elif kind == "ready":
            refresh = data.get("refresh_hz")
            if isinstance(refresh, (int, float)) and refresh > 0:
                self._refresh_period_us = 1e6 / refresh
                self._judge_waiting()
        elif kind == "clock":
            median = data.get("median_hz")
            if isinstance(median, (int, float)) and median > 0:
                self._clock_period_us = 1e6 / median
                self._judge_waiting()
            passed = data.get("pass") is True
            if self.clock_check != "fail":
                self.clock_check = "pass" if passed else "fail"

    # --- frames ----------------------------------------------------------------------------------

    @property
    def period_us(self) -> float | None:
        return self._clock_period_us if self._clock_period_us is not None \
            else self._refresh_period_us

    def _frames(self, frames: Iterable[Mapping[str, Any]]) -> None:
        for f in frames:
            self.frames += 1
            index, raf, flags = f["frame"], f["t_raf_us"], f["flags"]
            last, self._last_frame = self._last_frame, (index, raf)
            if last is None or index != last[0] + 1:
                continue  # the first frame, or records were lost: the interval is unknown
            if flags & (_HIDDEN | _CONTEXT_LOST):
                continue
            self._judge(raf - last[1])

    def _judge(self, interval_us: int) -> None:
        period = self.period_us
        if period is None:
            if len(self._waiting) < MAX_WAITING:
                self._waiting.append(interval_us)
            else:
                self.unjudged_frames += 1
            return
        if interval_us > 1.5 * period:  # exactly 1.5 periods is not late
            self.late_frames += 1

    def _judge_waiting(self) -> None:
        waiting, self._waiting = self._waiting, []
        for interval in waiting:
            self._judge(interval)

    # --- the rate --------------------------------------------------------------------------------

    def _trim(self, now_ns: int) -> None:
        window = self._window
        cut = now_ns - RATE_WINDOW_NS
        while window and window[0][0] <= cut:
            window.popleft()

    def sample_rate_hz(self, now_ns: int) -> float:
        """Samples received in the last second (session clock), per second of device time."""
        self._trim(now_ns)
        window = self._window
        if len(window) < 2:
            return 0.0
        span_us = window[-1][1] - window[0][1]
        if span_us <= 0:  # a device clock that did not advance: fall back on the receive times
            span_us = (window[-1][0] - window[0][0]) / 1000
            if span_us <= 0:
                return 0.0
        return round((len(window) - 1) * 1e6 / span_us, 3)

    # --- the message -----------------------------------------------------------------------------

    def snapshot(self, now_ns: int, *, device: Any = None, streaming: bool = False,
                 recorder: Any = None, pose: Mapping[str, Any] | None = None) -> dict[str, Any]:
        """The telemetry object of a session.state (session.state.schema.json, Telemetry).
        device: the motion device (its counters(), where it has them); streaming: the device
        streams; recorder: the session's recorder (its counts())."""
        out: dict[str, Any] = {"samples": self.samples,
                               "sample_rate_hz": self.sample_rate_hz(now_ns),
                               "seq_gaps": self.seq_gaps, "samples_lost": self.samples_lost}
        counters = _call(device, "counters")
        if counters:
            for name in ("crc_errors", "parse_errors"):
                if isinstance(counters.get(name), int):
                    out[name] = counters[name]
        out["device_state"] = "fault" if self.fault else "streaming" if streaming else "idle"
        counts = _call(recorder, "counts")
        if counts:
            out.update((name, counts[name]) for name in
                       ("trials", "rewards_commanded", "rewards_acknowledged") if name in counts)
        out["frames"] = self.frames
        if self.period_us is not None:
            out["late_frames"] = self.late_frames
        out["clock_check"] = self.clock_check or "pending"
        if pose is not None:
            out["pose"] = dict(pose)
        return out


def _call(target: Any, method: str) -> Any:
    call = getattr(target, method, None)
    if call is None:
        return None
    try:
        return call()
    except Exception:  # noqa: BLE001 - a number missing from the panel must not stop the link
        return None
