"""The hallway experiments let out in whole sessions what they did when each had its own code.

hallway_sessions.py runs every scenario with hallway01, 02 and 04: running with turns and licks,
falls, a full config, a missing DAQ, port or data folder, other lines on the wire, a slow and stalled
window, 250 and 1,000 lines per second, and every way a session can end. hallway_sessions.json holds
digests of the traces. The traces are those of commit 4310070, where the three files are self-contained,
except that a session now closes the valve before the serial port, and at once if the card refuses to
open it for a reward. They include what v0.3 is known to do wrong (test/e2e/README.md, Known failures).
"""
import asyncio
import json
from itertools import zip_longest

import pytest

from hallway_sessions import (BLOCK, EXPERIMENTS, RECORDED, SCENARIOS, Rig, SceneWindow,
                              VirtualTimeLoop, digests, trace_session)

SESSIONS = json.loads(RECORDED.read_text(encoding="utf-8"))


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("name", EXPERIMENTS)
def test_session_is_as_recorded(name, scenario):
    trace = trace_session(f"{name}_experiment.py", **SCENARIOS[scenario])

    volts = [line for line in trace if " daq write " in line]
    assert not volts or volts[-1].endswith("daq write [0.0] True"), "the valve was left open"

    found, recorded = digests(trace), SESSIONS[f"{name} {scenario}"].split()
    if found != recorded:
        blocks = zip_longest(found[1:], recorded[1:])
        start = BLOCK * next(i for i, (new, old) in enumerate(blocks) if new != old)
        pytest.fail(f"{found[0]} lines, {recorded[0]} recorded; the first difference is in lines "
                    f"{start + 1} to {start + BLOCK} (to compare all of them, see hallway_sessions.py), "
                    "which are now:\n" + "\n".join(trace[start:start + BLOCK]), pytrace=False)


@pytest.mark.parametrize("delay_ms", [0, 30])
def test_the_window_gets_messages_of_the_same_moment_in_their_order(delay_ms):
    async def send_at_once():
        window = SceneWindow(Rig({"delay_ms": delay_ms}))
        for seq in range(8):
            await window.send(json.dumps({"type": "serial_data", "data": {"seq": seq}}))
        await asyncio.sleep(0.1)
        return window._sample["seq"]

    with asyncio.Runner(loop_factory=VirtualTimeLoop) as runner:
        assert runner.run(send_at_once()) == 7  # the page keeps the one that came last
