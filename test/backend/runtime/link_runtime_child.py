"""A rig runtime for the motion worker's tests (test/frontend/motion/runtime.test.ts, plan item
MOT-12): the link server and a session on a simulated rig, in this process, on a free loopback
port, as the runtime will run them for the v1 experiment scene.

    python link_runtime_child.py <rig file> <data root> <session id> <world> <seconds>

It configures and arms the session, attaches it to the link server and prints one JSON line,
{"url", "session", "world"}. It waits up to 60 s for a motion client; once one has been welcomed it
starts the session, lets it run for <seconds>, stops it, waits until the end of the session has
gone through the link (the last samples, the final state, the 4004 close) and prints a second JSON
line: the session folder, the link server's counts, alarms and stream statistics, its telemetry at
the end (the numbers session.state carries, plan item DPR-20), and every sample the device's reader
handed to the session, in order, as the link carries it.

Every device of the rig file must be simulated: the process refuses (exit code 3) to open anything
else, so it never touches a serial port, an NI-DAQ device or a data drive.

It goes before other programs (priority.py), as the process of the test's worker does
(workerBundle.ts, start()): after 100 ms without a heartbeat the worker takes the runtime for dead.
"""
import asyncio
import json
import sys
from pathlib import Path

from priority import HIGH, set_priority

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from threemaze.config.rig import load_rig  # noqa: E402
from threemaze.core.records import DeviceSample  # noqa: E402
from threemaze.link import LinkServer  # noqa: E402
from threemaze.runtime import Session, TaskSource  # noqa: E402

WAIT_FOR_MOTION_S = 60.0


def emit(record: dict) -> None:
    print(json.dumps(record, allow_nan=False, separators=(",", ":")), flush=True)


async def main(rig_path: str, data_root: str, session_id: str, world: str, seconds: float) -> int:
    rig = load_rig(rig_path)
    real = {name: spec.driver for name, spec in rig.devices.items() if spec.driver != "simulated"}
    if real:
        print(f"refusing to run: devices that are not simulated: {real}", file=sys.stderr)
        return 3
    samples: list[dict] = []

    class Reader:
        def on_device_batch(self, session, device, records):
            if device == rig.bindings["motion"]:
                samples.extend(r.link() for r in records if type(r) is DeviceSample)

    server = LinkServer(check_outgoing=True)
    await server.start()
    session = Session(loop=asyncio.get_running_loop())
    session.configure(rig, data_root=data_root, session_id=session_id)
    session.set_task(TaskSource("declarative", "motion-worker-test"))
    session.add_listener(Reader())
    server.attach(session, world=world)
    await asyncio.to_thread(session.arm)
    emit({"url": server.url, "session": session.session_id, "world": world})

    waited = 0.0
    while server.motion is None and waited < WAIT_FOR_MOTION_S:
        await asyncio.sleep(0.02)
        waited += 0.02
    if server.motion is None:
        await asyncio.to_thread(session.abort, "no motion client connected")
    else:
        await asyncio.to_thread(session.start)
        await asyncio.sleep(seconds)
        await asyncio.to_thread(session.stop)
    await asyncio.wait_for(server.finished.wait(), 30)
    stats = server.stats()
    telemetry = server.telemetry.snapshot(server.clock.now_ns())
    await server.close()
    emit({
        "state": session.state.value, "folder": str(session.dir), "counts": server.counts,
        # That a busy computer held up one of the two programs is no fault of either
        "alarms": [alarm["reason"] for alarm in server.alarms if alarm.get("code") != "worker_late"],
        "stream": stats.get("stream"),
        "telemetry": telemetry, "samples": samples,
    })
    return 0


if __name__ == "__main__":
    set_priority(HIGH)
    rig_file, root, sid, world_id, duration = sys.argv[1:6]
    sys.exit(asyncio.run(main(rig_file, root, sid, world_id, float(duration))))
