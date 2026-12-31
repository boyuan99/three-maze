"""The control window's telemetry (plan item DPR-20; protocol/v1/SPEC.md, rule T1;
threemaze/link/telemetry.py): the numbers from synthetic inputs, and what a mock monitor receives
from the link server while the simulated rig runs in real time: session.state about every 100 ms,
the measured sample rate within 1 % of the simulated device's (the plan's proposed acceptance), the
device's counters, the render host's frames and clock check, the recorder's trials and rewards.
Every message the server sends is validated strictly (check_outgoing, rule E4)."""
import asyncio
import json
import selectors
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_link import (WORLD, client, closed, hello, join, make_session, pose, receive, send,
                       serve)
from threemaze.core.records import DeviceSample
from threemaze.link.server import LinkServer, _Client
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
        files = SimpleNamespace(bytes_on_disk=8192)

        def counts(self):
            return {"trials": 4, "rewards_commanded": 3, "rewards_acknowledged": 2}

    t = Telemetry()
    t.on_samples(samples(0, 30, 50_000))
    now = samples(0, 30, 50_000)[-1].t_host_ns
    here = {"seq": 29, "x": 0.0, "feet_y": 0.0, "z": -16.752, "yaw": 0.0}
    snapshot = t.snapshot(now + 7_000_900, device=Device(), streaming=True, recorder=Recorder(),
                          pose=here)
    assert snapshot == {"samples": 30, "sample_rate_hz": 20.0, "seq_gaps": 0, "samples_lost": 0,
                        "sample_age_us": 7000, "crc_errors": 3, "parse_errors": 1,
                        "device_state": "streaming", "bytes_on_disk": 8192,
                        "trials": 4, "rewards_commanded": 3, "rewards_acknowledged": 2,
                        "falls": 0, "distance_cm": 0.0, "frames": 0, "clock_check": "pending",
                        "pose": here}
    assert link_errors(state_message(snapshot)) == []
    t.on_fault()
    assert t.snapshot(now, streaming=True)["device_state"] == "fault"
    assert t.snapshot(now)["device_state"] == "fault"
    assert Telemetry().snapshot(0)["device_state"] == "idle"


def test_telemetry_says_once_that_samples_or_frames_no_longer_come():
    """A second without samples, or 20 sample periods if these are longer, and three with fewer than 10
    frames; again only once they have come back. Frames count from the render host's ready. After three
    times as long without samples the ball is lost."""
    def silent(t, calls):
        return [(k, name) for k in range(1, calls + 1) for name in t.gone_silent(0.1)]

    t = Telemetry(50_000)
    assert silent(t, 50) == [(10, "samples"), (30, "ball")]
    t.on_samples(samples(0, 1, 50_000))
    t.on_report({"kind": "ready", "time_origin_us": 1})
    assert silent(t, 19) == [(10, "samples")]
    t.on_report(frames(*(frame(i, 0) for i in range(10))))
    assert silent(t, 50) == [(11, "ball"), (30, "frames")]
    for i in range(3):                                  # too few of them, however often they come
        t.on_report(frames(*(frame(10 + 3 * i + k, 0) for k in range(3))))
    assert silent(t, 50) == []
    t.on_report(frames(frame(19, 0)))
    assert silent(t, 29) == [] and silent(t, 1) == [(1, "frames")]
    t.on_report({"kind": "clock", "time_origin_us": 1, "phase": "rolling", "pass": True})
    t.on_samples(samples(1, 1, 50_000))
    assert silent(t, 15) == [(10, "samples")]           # another report is no report of frames
    for period_us, calls in ((None, 10), (1_000, 10), (60_000, 12), (1_000_000, 200)):
        assert silent(Telemetry(period_us), 700) == [(calls, "samples"), (3 * calls, "ball")]


def test_telemetry_says_once_of_every_fall_that_it_goes_on():
    """By the clock of the ball, and only of one that has gone on for 2 s: an agent that lands, or is put
    elsewhere, has stopped falling."""
    t, told = Telemetry(), []

    def goes(*parts):
        """Each part: how many poses at 20 a second, in which epoch, in the air or not."""
        for n, epoch, airborne in parts:
            for _ in range(n):
                seq = goes.seq = goes.seq + 1
                t.on_poses("a", [{"seq": seq, "epoch": epoch, "t_dev_us": 50_000 * seq, "x": 0.0,
                                  "feet_y": 0.0, "z": 0.0, "yaw": 0.0, "contact": False,
                                  "airborne": airborne}], 0)
                if t.falls_on():
                    told.append(seq)

    goes.seq = 0
    goes((10, 0, False), (40, 0, True), (1, 0, False))          # the first and the 40th are 1.95 s apart
    assert told == []
    goes((40, 0, True), (40, 1, True), (10, 1, False))          # a teleport in the middle
    assert told == []
    goes((100, 1, True))
    assert told == [142 + 40]
    goes((10, 1, False), (41, 1, True))
    assert len(told) == 2


def test_telemetry_who_only_stands_over_an_edge_has_not_fallen():
    """The body rests on the rim, 0.27 cm lower, until its middle is half a cm beyond it. As in v0.3, a fall
    is one once the agent has sunk by 0.3 cm: told then, and once."""
    t, seq = Telemetry(), 0

    def goes(epoch, *heights, falls=False):
        """Poses, at these heights over the floor of 5 cm; `falls`: with the event, after the first."""
        nonlocal seq
        told = []
        for i, y in enumerate(heights):
            seq += 1
            t.on_poses("a", [{"seq": seq, "epoch": epoch, "t_dev_us": 50_000 * seq, "x": 0.0, "feet_y": 5 + y,
                              "z": 0.0, "yaw": 0.0, "contact": False, "airborne": y != 0}], 0)
            if falls and i == 0:
                t.on_event({"kind": "fall", "seq": seq, "epoch": epoch, "t_dev_us": 1, "world": "a"}, 0)
            told += [(event["seq"], seq) for event in t.take_falls()]
        return told

    assert goes(0, 0, 0) == []
    assert goes(0, -0.1, -0.27, -0.27, 0, falls=True) == []          # and is back
    assert goes(0, -0.27, -0.27, -0.9, -3, falls=True) == [(7, 9)]
    assert goes(1, 0, 0) == [] and goes(1, -1.3, -4, falls=True) == [(13, 13)]
    assert goes(2, 0) == [] and goes(2, -0.1, falls=True) == [] and goes(3, 0, 0) == []   # put elsewhere
    assert goes(4, -2, falls=True) == [(19, 19)]                     # it began in the air
    # Down a step of 1 cm, all in one sample or in one batch
    assert goes(5, 0) == []
    t.on_poses("a", [{"seq": 21, "epoch": 5, "t_dev_us": 1, "x": 0.0, "feet_y": 4.0, "z": 0.0, "yaw": 0.0,
                      "contact": False, "airborne": False}], 0)
    t.on_event({"kind": "fall", "seq": 21, "epoch": 5, "t_dev_us": 1, "world": "a"}, 0)
    assert len(t.take_falls()) == 1
    assert t.falls == 4


def test_telemetry_a_fall_that_the_task_attends_to_is_no_news():
    """A task with open edges holds the agent that has fallen, and puts it back after some seconds.
    One that lets it go in the air has not done that."""
    t, told = Telemetry(), []

    def goes(first, last, epoch, airborne):
        for seq in range(first, last):
            t.on_poses("a", [{"seq": seq, "epoch": epoch, "t_dev_us": 50_000 * seq, "x": 0.0,
                              "feet_y": 0.0, "z": 0.0, "yaw": 0.0, "contact": False,
                              "airborne": airborne}], 0)
            if t.falls_on():
                told.append(seq)

    def task(kind, epoch, **fields):
        t.on_event({"kind": kind, "seq": 1, "epoch": epoch, "t_dev_us": 1, "world": "a", **fields}, 0)

    goes(0, 5, 0, True)
    task("freeze", 0, freeze=True)
    goes(5, 100, 0, True)
    task("teleport_applied", 1, spawn="start")
    task("freeze", 1, freeze=False)
    goes(100, 110, 1, False)
    assert told == []
    goes(110, 115, 1, True)
    task("freeze", 1, freeze=True)
    goes(115, 200, 1, True)
    assert told == []
    task("freeze", 1, freeze=False)
    goes(200, 205, 1, True)
    assert told == [200]


def test_telemetry_the_task_is_where_its_events_say():
    """Each part comes from the event that told it, and the whole is there once an event of the task
    has come: the motion core alone has events as well."""
    t = Telemetry()

    def told(kind, world, **fields):
        t.on_event({"kind": kind, "seq": 1, "epoch": 0, "t_dev_us": 1, "world": world, **fields},
                   5_000_900)
        snapshot = t.snapshot(0)
        assert link_errors(state_message(snapshot)) == []
        return snapshot.get("task")

    zone = {"zone": "reward", "edge": "enter", "cause": "move"}
    assert told("zone", "hallway", **zone) is None
    assert told("task_state", "hallway", state="run") == {"world": "hallway", "state": "run"}
    run = {"world": "hallway", "state": "run", "trial": 1, "block": "training",
           "trial_since_us": 5000, "variables": {"laps": 0, "side": "left"}}
    assert told("trial_start", "hallway", trial=1, block="training",
                variables={"laps": 0, "side": "left"}) == run
    assert told("zone", "hallway", **zone) == run
    # where it puts the agent, and what it gives and counts; not what an operator does of that
    by = {"source": "operator"}
    assert told("teleport_applied", "hallway", spawn="north") == {**run, "spawn": "north"}
    told("teleport_applied", "hallway", spawn="south", **by)
    told("reward", "hallway", trial=1, duration_ms=70)
    told("reward", "hallway", trial=1, volume_ul=4.5, **by)
    run |= {"variables": {"laps": 1, "side": "left"}, "reward": {"duration_ms": 70}}
    assert told("variables", "hallway", values={"laps": 1}, **by) == {**run, "spawn": "north"}
    assert told("reward", "hallway", trial=1, volume_ul=3)["reward"] == {"volume_ul": 3}
    run["reward"] = {"volume_ul": 3}
    # it switches to another world in the middle of the trial, which goes on
    away = {**run, "world": "open_field", "spawn": "door"}
    assert told("world_switch", "hallway", to="open_field", spawn="door", **by) == away
    # of a zone that is left the world is the old one, and so is that of a trial that began there
    left = {"event": "exit:reward", "state": "run", "transition": None, "cause": "world_switch"}
    assert told("task_event", "hallway", **left) == away
    del away["trial_since_us"]                           # no trial is open between two
    # what is recorded of the trial has the counts over the last ones, which its end has changed
    away["variables"] = {"laps": 2, "side": "left"}
    assert told("trial_end", "hallway", trial=1, block="training",
                values={"laps": 2, "cue": "dots"}) == away
    assert told("task_state", "open_field", state="rest") == {**away, "state": "rest"}
    # the next one is not planned
    unplanned = {"world": "open_field", "state": "rest", "trial": 2, "trial_since_us": 5000,
                 "spawn": "door", "variables": {}, "reward": {"volume_ul": 3}}
    assert told("trial_start", "open_field", trial=2, block=None, variables={}) == unplanned
    assert told("task_end", "open_field", reason="maxTrials", trial=2) == unplanned
    # a switch that has kept the agent's place names no spawn. In another world it was then never put on one
    assert told("world_switch", "open_field", **{"from": "open_field"}, to="open_field") == unplanned
    del unplanned["spawn"]
    assert told("world_switch", "open_field", **{"from": "open_field"}, to="hallway") == {
        **unplanned, "world": "hallway"}
    # what was told is what was heard: nothing is guessed if an event was lost
    late = Telemetry()
    late.on_event({"kind": "trial_end", "world": "attic", "trial": 7, "block": "b"}, 0)
    assert "task" not in late.snapshot(0)
    late.on_event({"kind": "timer", "world": "cellar", "edge": "cancel", "timer": "t"}, 0)
    assert late.snapshot(0)["task"] == {"world": "cellar", "trial": 7, "block": "b"}


def test_telemetry_what_waits_for_the_next_trial():
    """An operator has set a setting that applies from the next trial on: the variable keeps its value
    until that starts, and who looks later learns of both."""
    t = Telemetry()

    def told(kind, **fields):
        t.on_event({"kind": kind, "seq": 1, "epoch": 0, "t_dev_us": 1, "world": "hallway", **fields}, 0)
        snapshot = t.snapshot(0)
        assert link_errors(state_message(snapshot)) == []
        return snapshot["task"]["variables"], snapshot["task"].get("waits")

    start = {"block": None, "params": {}, "factors": {}}
    told("trial_start", trial=1, variables={"end_cm": 70, "laps": 0}, **start)
    by = {"source": "operator", "waits": True}
    assert told("variables", values={"end_cm": 50}, **by) == ({"end_cm": 70, "laps": 0}, {"end_cm": 50})
    assert told("variables", values={"laps": 1}) == ({"end_cm": 70, "laps": 1}, {"end_cm": 50})
    assert told("variables", values={"end_cm": 40}, **by)[1] == {"end_cm": 40}
    # taken back: nothing waits any more
    assert told("variables", values={"end_cm": 70}, **by) == ({"end_cm": 70, "laps": 1}, None)
    told("variables", values={"end_cm": 30}, **by)
    told("trial_end", trial=1, block=None, outcome="hit", values={"end_cm": 70})
    assert told("task_state", state="water", **{"from": "run"}) == ({"end_cm": 70, "laps": 1}, {"end_cm": 30})
    assert told("trial_start", trial=2, variables={"end_cm": 30, "laps": 1}, **start) == (
        {"end_cm": 30, "laps": 1}, None)


def test_telemetry_who_holds_the_agent_and_who_keeps_the_screen_black():
    """Each on their own, as long as they want it so (V5): whoever looks later learns of it too."""
    t = Telemetry()

    def told(kind, **fields):
        t.on_event({"kind": kind, "seq": 1, "epoch": 0, "t_dev_us": 1, "world": "a", **fields}, 0)
        snapshot = t.snapshot(0)
        assert link_errors(state_message(snapshot)) == []
        return snapshot["task"].get("held_by"), snapshot["task"].get("black_by")

    by, fade = {"source": "operator"}, {"type": "fade", "motion": "freeze"}
    assert told("freeze", freeze=True, **by) == (["operator"], None)
    assert told("display", display="blank", **by) == (["operator"], ["operator"])
    assert told("freeze", freeze=True) == (["operator", "task"], ["operator"])
    assert told("display", display="blank") == (["operator", "task"], ["operator", "task"])
    assert told("freeze", freeze=False, **by) == (["task"], ["operator", "task"])
    assert told("display", display="on", **by) == (["task"], ["task"])       # so it stays black
    assert told("world_switch", to="b", spawn="start", transition=fade) == (
        ["task", "transition"], ["task"])
    assert told("freeze", freeze=False) == (["transition"], ["task"])
    assert told("task_event", event="world:switched") == (None, ["task"])
    assert told("display", display="on") == (None, None)
    # What a button of the experiment does is the task's own, and the task ends it
    assert told("freeze", freeze=True, button="hold", **by) == (["task"], None)
    assert told("display", display="blank", button="hold", **by) == (["task"], ["task"])
    assert told("freeze", freeze=False) == (None, ["task"])
    assert told("display", display="on") == (None, None)
    t.on_event({"kind": "teleport_applied", "seq": 1, "epoch": 1, "t_dev_us": 1, "world": "a",
                "x": 0, "feet_y": 0, "z": 0, "yaw": 0, "spawn": "goal", "button": "hold", **by}, 0)
    assert t.snapshot(0)["task"]["spawn"] == "goal"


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


@pytest.mark.usefixtures("before_other_programs")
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

    def in_state(name, messages):
        return [(t, d) for t, d in messages if d["state"] == name]

    # Not the armed ones of the moment the session starts: its device streams already
    before = configured + armed
    configured, armed = in_state("configured", before), in_state("armed", before)
    running = in_state("running", running)
    assert state["data"]["state"] == "configured" and state["data"]["telemetry"] == {}
    assert configured and all(d["telemetry"] == {} for _, d in configured)
    assert armed and all(d["telemetry"]["device_state"] == "idle" and
                         d["telemetry"]["samples"] == 0 and
                         d["telemetry"]["clock_check"] == "pending" and "device" in d
                         for _, d in armed)
    # About 10 Hz: 26 to 34 messages in 3 s, never more than 300 ms apart. That none is missing,
    # which makes a gap of 200 ms, is for the next test, on a clock of its own
    times = [t for t, _ in running]
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert 26 <= len(running) <= 34 and max(gaps) < 0.3, (len(running), max(gaps))
    settled = [d["telemetry"] for t, d in running if t - times[0] > 1.2]
    assert settled and all(abs(x["sample_rate_hz"] - rate) <= 0.01 * rate for x in settled), \
        [x["sample_rate_hz"] for x in settled]
    last = running[-1][1]["telemetry"]
    assert all(x["device_state"] == "streaming" for x in settled)
    assert (last["crc_errors"], last["parse_errors"], last["seq_gaps"]) == (0, 0, 0)
    assert last["samples"] >= 2 * rate and last["pose"]["seq"] <= last["samples"]
    assert not any("task" in x for x in settled)         # a session without a task
    assert [x["samples"] for x in settled] == sorted(x["samples"] for x in settled)
    assert server.telemetry_sent >= sent - 2             # armed and running came with it as well


class OwnClock(asyncio.SelectorEventLoop):
    """An event loop that does not wait: its clock moves on to the next timer."""

    class Selector(selectors.SelectSelector):
        def select(self, timeout=None):
            self.loop.now += max(timeout or 0.0, 0.0)
            return super().select(0)

    def __init__(self):
        self.now = 0.0
        selector = self.Selector()
        selector.loop = self
        super().__init__(selector)
        self._clock_resolution = 1e-9  # a timer runs when it is due, not within a tick of Windows

    def time(self):
        return self.now


def test_telemetry_t1_every_client_gets_a_message_each_100_ms(sim_rig_path, tmp_path):
    """To the millisecond, however busy the computer is. After the loop was held up for longer than
    that, two messages go out at once and no more, and the 100 ms count from there. A client that
    still has not taken one misses the next."""
    async def main():
        loop = asyncio.get_running_loop()
        server = LinkServer(check_outgoing=True)
        server.attach(make_session(sim_rig_path, tmp_path, loop), world=WORLD)
        got = {"quick": [], "slow": []}

        def client(name, takes_s):
            async def send(frame):
                assert json.loads(frame)["data"]["telemetry"] == {}
                got[name].append(round(loop.time() * 1000))
                if takes_s:
                    await asyncio.sleep(takes_s)

            server.clients[name] = _Client(SimpleNamespace(send=send), name, "monitor", {})

        client("quick", 0)
        client("slow", 0.15)
        pacing = asyncio.create_task(server._send_telemetry())
        await asyncio.sleep(0.55)
        loop.now = 0.87
        await asyncio.sleep(0.25)
        pacing.cancel()
        return got

    with asyncio.Runner(loop_factory=OwnClock) as runner:
        assert runner.run(main()) == {"quick": [100, 200, 300, 400, 500, 870, 870, 970, 1070],
                                      "slow": [100, 300, 500, 870, 1070]}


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
        recorder.event("task", "trial_start", data={"trial": 0}, world=WORLD, **stamp)
        recorder.command({"src": "runtime", "kind": "request", "cmd_id": 1, "action": "reward",
                          "width_us": 70_000})
        recorder.command({"src": "device", "kind": "outcome", "cmd_id": 1, "outcome": "done"})
        recorder.command({"src": "runtime", "kind": "request", "cmd_id": 2, "action": "reward",
                          "width_us": 70_000})
        recorder.event("task", "trial_end", data={"trial": 0, "outcome": "rewarded"}, world=WORLD,
                       **stamp)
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
        # Both read again, or the end would wait for the time limits of clients that do not
        ends = [asyncio.create_task(closed(ws)) for ws in (stuck, reading)]
        await asyncio.to_thread(session.abort, "test over")
        await asyncio.wait_for(server.finished.wait(), 5)
        await asyncio.wait_for(server.close(), 10)
        assert await asyncio.gather(*ends) == [1001, 1001]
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
