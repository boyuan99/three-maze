"""Runtime for the lifecycle harness (harness.cjs with RUNTIME=v1): the v1 rig runtime's process
(threemaze/runtime/process.py, plan item DPR-06c) running a session on the simulated rig
(rigs/sim.json, in its own process, no hardware), recording into data_root/lifecycle. The child
of the step-0 cases is child_backend.py.

argv: marker_path data_root [hang]. With 'hang', ending the session first blocks the runtime's
event loop for 30 s, as child_backend.py's terminate() does, so only the self-deadline
(process.SHUTDOWN_DEADLINE_S) or a kill can end the process.

Marker lines: "<time.time()> pid=<pid> <event>" with the events started exe=<image>,
ready port=<port> (the port report), shutdown begin graceful|abort, shutdown end <session state>
(the session has ended and its files are closed) and main returned <exit code>. The marker is a
file because stdout is gone once Electron has died.
"""
import asyncio
import os
import sys
import time

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
sys.path.insert(0, REPO)
os.chdir(REPO)
marker, data_root = sys.argv[1], sys.argv[2]
hang = len(sys.argv) > 3 and sys.argv[3] == "hang"
PORT = 8795  # the lifecycle port of the step-0 cases, which run before these; never the app's 8765
SESSION = "lifecycle"


def mark(s):
    with open(marker, "a") as f:
        f.write(f"{time.time():.3f} pid={os.getpid()} {s}\n")


from threemaze.runtime import process  # noqa: E402


class LifecycleRuntime(process.RuntimeProcess):
    def ready(self, port):
        mark(f"ready port={port}")
        super().ready(port)

    async def end_session(self, reason, graceful):
        mark(f"shutdown begin {'graceful' if graceful else 'abort'}")
        if hang:
            time.sleep(30)  # blocks the event loop: only the deadline or a kill ends the process
        # A cleanup that takes a while, as child_backend.py's terminate() does, so that the double
        # case's second quit (300 ms after the first) arrives while the runtime is still stopping
        await asyncio.sleep(0.5)
        await super().end_session(reason, graceful)
        mark(f"shutdown end {self.session.state.value}")


mark(f"started exe={os.path.basename(sys.executable)}")
code = process.main(["--rig", os.path.join("rigs", "sim.json"), "--experiment", "lifecycle",
                     "--world", "lifecycle", "--port", str(PORT), "--port-tries", "1",
                     "--data-root", data_root, "--session-id", SESSION, "--start", "now"],
                    LifecycleRuntime)
mark(f"main returned {code}")
sys.exit(code)
