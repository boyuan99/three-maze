"""The control window's telemetry (plan item DPR-20; protocol/v1/SPEC.md, rule T1;
threemaze/link/telemetry.py): the numbers from synthetic inputs, and what a mock monitor receives
from the link server while the simulated rig runs in real time: session.state about every 100 ms,
the measured sample rate within 1 % of the simulated device's (the plan's proposed acceptance), the
device's counters, the render host's frames and clock check, the recorder's trials and rewards.
Every message the server sends is validated strictly (check_outgoing, rule E4)."""
import asyncio
import json
import time
from pathlib import Path

import pytest

from test_link import WORLD, client, hello, join, pose, receive, send, serve
from threemaze.core.records import DeviceSample
from threemaze.link.telemetry import MAX_WAITING, Telemetry
from threemaze.link.validate import link_errors

REPO = Path(__file__).resolve().parents[3]
EXAMPLES = REPO / "protocol" / "v1" / "examples"
NS = 1_000_000_000


def samples(first, n, period_us, *, t0_ns=0, read_every=1, gaps=None):
    """n samples from seq first; a read hands over read_every lines at once (their t_host_ns is
    that of the read that completed the last), as the serial reader does."""
    gaps = gaps or {}
    out, seq, t_dev = [], first, period_us * first
    for k in range(n):
        lost = gaps.get(seq, 0)
        seq += lost
        t_dev += period_us * (1 + lost)
        read = (k // read_every + 1) * read_every * period_us
        out.append(DeviceSample(seq, t_dev, period_us * (1 + lost), (16, 0, 0), (0.5584, 0.0, 0.0),
                                0, lost, t0_ns + read * 1000 + 300_000))
        seq += 1
    return out


def state_message(telemetry):
    return {"type": "session.state", "t": 1,
            "data": {"state": "running", "session": "ses-t", "telemetry": telemetry}}


# --- the numbers ---------------------------------------------------------------------------------

@pytest.mark.parametrize("period_us, read_every", [(50_000, 1), (50_000, 3), (4_000, 5),
                                                   (1_000, 7)])
def test_telemetry_sample_rate_from_the_device_clock_is_exact(period_us, read_every):
    """Reads that hand over several lines at once move the receive times, not the rate."""
    t = Telemetry()
    batch = samples(0, 3 * NS // (period_us * 1000), period_us, read_every=read_every)
    for k in range(0, len(batch), read_every):
        t.on_samples(batch[k:k + read_every])
        now = batch[min(k + read_every, len(batch)) - 1].t_host_ns
        if now > 1.2 * NS:
            assert t.sample_rate_hz(now) == pytest.approx(1e6 / period_us, rel=1e-9)
    assert t.samples == len(batch)


def test_telemetry_rate_counts_what_arrived_and_drops_to_0_when_samples_stop():
    t = Telemetry()
    batch = samples(0, 60, 50_000, gaps={50: 2})     # 2 lost before the 51st sample
    t.on_samples(batch)
    last = batch[-1].t_host_ns
    assert (t.seq_gaps, t.samples_lost) == (1, 2)
    in_window = [s for s in batch if s.t_host_ns > last - NS]
    expected = (len(in_window) - 1) * 1e6 / (in_window[-1].t_dev_us - in_window[0].t_dev_us)
    assert t.sample_rate_hz(last) == pytest.approx(expected, abs=1e-3) and expected < 19
    assert t.sample_rate_hz(last + NS) == 0.0                     # a second without samples
    t.on_samples(samples(100, 1, 50_000, t0_ns=last + 2 * NS))   # one sample: no rate yet
    assert t.sample_rate_hz(last + 2 * NS + NS // 10) == 0.0


def frame(index, raf, flags=0):
    return {"frame": index, "t_raf_us": raf, "t_start_us": raf + 100, "t_end_us": raf + 900,
            "epoch": 0, "flags": flags}


def frames(*records):
    return {"kind": "frames", "time_origin_us": 1, "world": WORLD, "frames": list(records)}


def test_telemetry_late_frames_follow_the_gate_counting_rule():
    """Late: an interval longer than 1.5 periods (exactly 1.5 is not), with the period of the
    ready report until a clock result gives its median; intervals that end at a hidden or
    context-lost frame, or span a jump in the frame index, are left out; intervals before the
    period is known wait for it."""
    t = Telemetry()
    t.on_report(frames(frame(0, 0), frame(1, 25_000)))           # no period yet: waits
    assert t.period_us is None and t.frames == 2
    assert "late_frames" not in t.snapshot(0)
    t.on_report({"kind": "ready", "time_origin_us": 1, "refresh_hz": 50})   # P = 20,000 us
    assert t.late_frames == 0                                    # 25,000 is not over 30,000
    t.on_report(frames(frame(2, 55_000),                         # 30,000: exactly 1.5 P
                       frame(3, 85_001),                         # 30,001: late
                       frame(4, 185_001, flags=4),               # ends at a hidden frame
                       frame(5, 285_001, flags=8),               # ends at a context-lost frame
                       frame(7, 385_001),                        # across a jump: records lost
                       frame(8, 485_001)))                       # 100,000: late
    assert (t.frames, t.late_frames) == (8, 2)
    t.on_report({"kind": "clock", "time_origin_us": 1, "phase": "self_test", "pass": True,
                 "intervals": 10, "median_hz": 40.0, "spread_us": 1.0})   # P = 25,000 us
    t.on_report(frames(frame(9, 522_000), frame(10, 559_501)))   # 36,999 and 37,501
    assert t.late_frames == 3
    snapshot = t.snapshot(0)
    assert (snapshot["frames"], snapshot["late_frames"], snapshot["clock_check"]) == (10, 3, "pass")


def test_telemetry_frame_intervals_waiting_for_the_period_are_bounded():
    t = Telemetry()
    t.on_report(frames(*(frame(k, k * 16_667) for k in range(MAX_WAITING + 11))))
    assert (len(t._waiting), t.unjudged_frames) == (MAX_WAITING, 10)
    t.on_report({"kind": "ready", "time_origin_us": 1, "refresh_hz": 60})
    assert (t.late_frames, t._waiting) == (0, [])


def test_telemetry_clock_check_pending_then_pass_and_a_failure_sticks():
    t = Telemetry()
    clock = json.loads((EXAMPLES / "render.report--clock.json").read_text())["data"]
    assert t.snapshot(0)["clock_check"] == "pending"
    t.on_report(clock)
    assert t.snapshot(0)["clock_check"] == "pass"
    t.on_report({**clock, "phase": "rolling", "pass": False})
    t.on_report({**clock, "phase": "rolling", "pass": True})
    assert t.snapshot(0)["clock_check"] == "fail"


def test_telemetry_snapshot_takes_the_devices_and_the_recorders_counts_and_validates():
    class Device:
        def counters(self):
            return {"crc_errors": 3, "parse_errors": 1, "samples": 9}

    class Recorder:
        def counts(self):
            return {"trials": 4, "rewards_commanded": 3, "rewards_acknowledged": 2}

    t = Telemetry()
    t.on_samples(samples(0, 30, 50_000))
    now = samples(0, 30, 50_000)[-1].t_host_ns
    snapshot = t.snapshot(now, device=Device(), streaming=True, recorder=Recorder(),
                          pose={"seq": 29, "x": 0.0, "z": -16.752, "yaw": 0.0})
    assert snapshot == {"samples": 30, "sample_rate_hz": 20.0, "seq_gaps": 0, "samples_lost": 0,
                        "crc_errors": 3, "parse_errors": 1, "device_state": "streaming",
                        "trials": 4, "rewards_commanded": 3, "rewards_acknowledged": 2,
                        "frames": 0, "clock_check": "pending",
                        "pose": {"seq": 29, "x": 0.0, "z": -16.752, "yaw": 0.0}}
    assert link_errors(state_message(snapshot)) == []
    t.on_fault()
    assert t.snapshot(now, streaming=True)["device_state"] == "fault"
    assert t.snapshot(now)["device_state"] == "fault"
    assert Telemetry().snapshot(0)["device_state"] == "idle"


# --- what a monitor receives ----------------------------------------------------------------------

async def telemetry_messages(ws, seconds):
    """(receive time, data) of every session.state with telemetry within `seconds`."""
    out = []
    end = time.monotonic() + seconds
    while (left := end - time.monotonic()) > 0:
        try:
            message = await receive(ws, skip=(), timeout=left, telemetry=True)
        except asyncio.TimeoutError:
            break
        if message["type"] == "session.state" and "telemetry" in message["data"]:
            out.append((time.monotonic(), message["data"]))
    return out


async def worker(ws):
    """A mock motion worker that answers every sample with its pose until the session ends."""
    try:
        while True:
            message = await receive(ws)
            if message["type"] == "sample.batch":
                seqs = [s["seq"] for s in message["data"]["samples"]]
                await send(ws, {"type": "pose.batch", "t": 1, "data": {
                    "world": WORLD, "poses": [pose(seq) for seq in seqs]}})
    except Exception:  # noqa: BLE001 - the connection closes with the session
        return


@pytest.mark.parametrize("period_us", [50_000, 4_000], ids=["20Hz", "250Hz"])
def test_telemetry_t1_the_monitor_gets_10hz_with_the_sim_rate_within_1_percent(
        run, sim_rig_data, write_rig, tmp_path, period_us):
    sim_rig_data["devices"]["ball"]["periodUs"] = period_us
    rig = write_rig(sim_rig_data)
    rate = 1e6 / period_us

    async def main():
        server, session = await serve(None, tmp_path, rig=rig)
        monitor, _, state = await join(server.url, hello(role="monitor", rid="m1"))
        configured = await telemetry_messages(monitor, 0.35)
        await asyncio.to_thread(session.arm)
        armed = await telemetry_messages(monitor, 0.35)
        ws, _, _ = await join(server.url)
        task = asyncio.create_task(worker(ws))
        await asyncio.to_thread(session.start)
        running = await telemetry_messages(monitor, 3.0)
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(task, 10)
        await monitor.close()
        await server.close()
        return server, state, configured, armed, running

    server, state, configured, armed, running = run(main(), timeout=60)
    sent = len(configured) + len(armed) + len(running)
    every = configured + armed + running
    by_state = {name: [(t, d) for t, d in every if d["state"] == name]
                for name in ("configured", "armed", "running")}
    configured, armed, running = by_state["configured"], by_state["armed"], by_state["running"]
    assert state["data"]["state"] == "configured" and "telemetry" not in state["data"]
    assert configured and all(d["telemetry"] == {} for _, d in configured)
    assert armed and all(d["telemetry"]["device_state"] == "idle" and
                         d["telemetry"]["samples"] == 0 and
                         d["telemetry"]["clock_check"] == "pending" and "device" in d
                         for _, d in armed)
    # About 10 Hz: 26 to 34 messages in 3 s, never more than 200 ms apart (a coarse Windows timer
    # stretches single intervals by a tick, 15.6 ms)
    times = [t for t, _ in running]
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert 26 <= len(running) <= 34 and max(gaps) < 0.2, (len(running), max(gaps))
    settled = [d["telemetry"] for t, d in running if t - times[0] > 1.2]
    assert settled and all(abs(x["sample_rate_hz"] - rate) <= 0.01 * rate for x in settled), \
        [x["sample_rate_hz"] for x in settled]
    last = running[-1][1]["telemetry"]
    assert all(x["device_state"] == "streaming" for x in settled)
    assert (last["crc_errors"], last["parse_errors"], last["seq_gaps"]) == (0, 0, 0)
    assert last["samples"] >= 2 * rate and last["pose"]["seq"] <= last["samples"]
    assert [x["samples"] for x in settled] == sorted(x["samples"] for x in settled)
    assert server.telemetry_sent >= sent


def test_telemetry_device_faults_render_reports_trials_and_rewards(run, sim_rig_data, write_rig,
                                                                   tmp_path):
    """The simulated device at 250 Hz with a corrupted line and two dropped samples; the motion
    worker forwards the render host's reports; the task's trials and the reward requests and
    outcomes reach the recorder: the monitor's telemetry shows all of them."""
    ball = sim_rig_data["devices"]["ball"]
    ball.update(periodUs=4000, faults=[{"type": "badCrc", "seq": 20},
                                       {"type": "drop", "seq": 40, "count": 2}])
    rig = write_rig(sim_rig_data)
    ready = json.loads((EXAMPLES / "render.report--ready.json").read_text())
    clock = json.loads((EXAMPLES / "render.report--clock.json").read_text())

    async def main():
        server, session = await serve(None, tmp_path, rig=rig)
        await asyncio.to_thread(session.arm)
        monitor, _, _ = await join(server.url, hello(role="monitor", rid="m1"))
        ws, _, _ = await join(server.url)
        task = asyncio.create_task(worker(ws))
        await asyncio.to_thread(session.start)
        await send(ws, ready)                                     # 60 Hz
        await send(ws, {"type": "render.report", "t": 2, "data": frames(
            frame(0, 1_000_000), frame(1, 1_016_667), frame(2, 1_050_000))})   # 33,333: late
        await send(ws, clock)
        recorder = session.recorder
        stamp = {"seq": 5, "epoch": 0, "t_dev_us": 24_000}
        recorder.event("task", "trial_start", data={"trial": 0}, **stamp)
        recorder.command({"src": "runtime", "kind": "request", "cmd_id": 1, "action": "reward",
                          "width_us": 70_000})
        recorder.command({"src": "device", "kind": "outcome", "cmd_id": 1, "outcome": "done"})
        recorder.command({"src": "runtime", "kind": "request", "cmd_id": 2, "action": "reward",
                          "width_us": 70_000})
        recorder.event("task", "trial_end", data={"trial": 0, "outcome": "rewarded"}, **stamp)
        running = await telemetry_messages(monitor, 1.0)
        await asyncio.to_thread(session.stop)
        await asyncio.wait_for(task, 10)
        await monitor.close()
        await server.close()
        return running

    running = run(main(), timeout=60)
    last = running[-1][1]["telemetry"]
    assert last["crc_errors"] == 1 and last["parse_errors"] == 0
    assert (last["seq_gaps"], last["samples_lost"]) == (2, 3)   # the corrupted line's sample too
    assert (last["frames"], last["late_frames"], last["clock_check"]) == (3, 1, "pass")
    assert (last["trials"], last["rewards_commanded"], last["rewards_acknowledged"]) == (1, 2, 1)
    assert last["pose"]["seq"] > 40


def test_telemetry_a_client_that_does_not_read_misses_telemetry_instead_of_piling_it_up(
        run, sim_rig_path, tmp_path):
    async def main():
        server, session = await serve(sim_rig_path, tmp_path, telemetry_s=0.02)
        await asyncio.to_thread(session.arm)
        stuck, _, _ = await join(server.url, hello(role="monitor", rid="m1"))
        reading, _, _ = await join(server.url, hello(role="monitor", rid="m2"))
        [watcher] = [c for c in server.clients.values() if c.id == "monitor-1"]
        never, real_send = asyncio.Event(), watcher.ws.send

        async def telemetry_stuck(frame):
            if '"telemetry"' in frame:
                await never.wait()
            await real_send(frame)

        watcher.ws.send = telemetry_stuck
        got = await telemetry_messages(reading, 0.5)
        skipped, in_flight = watcher.telemetry_skipped, watcher.telemetry
        await asyncio.to_thread(session.abort, "test over")
        await asyncio.wait_for(server.finished.wait(), 5)
        await asyncio.wait_for(server.close(), 10)
        for ws in (stuck, reading):
            await ws.close()
        return got, skipped, in_flight

    got, skipped, in_flight = run(main(), timeout=30)
    assert len(got) >= 10 and skipped >= len(got) - 3
    assert in_flight is not None and in_flight.done()          # cancelled when it went


def test_telemetry_none_without_a_session_and_a_client_stays_idle(run, sim_rig_path, tmp_path):
    async def main():
        server, _ = await serve(sim_rig_path, tmp_path, attach=False, telemetry_s=0.02)
        async with client(server.url) as ws:
            await send(ws, hello(role="monitor", rid="m1"))
            await receive(ws)                                   # welcome
            state = await receive(ws)
            later = await telemetry_messages(ws, 0.3)
        await server.close()
        return state, later, server.telemetry_sent

    state, later, sent = run(main())
    assert state["data"] == {"state": "idle"} and later == [] and sent == 0
