"""A rig runtime process whose session end hangs (test_process.py): ending the session first blocks
the event loop for 30 s, as the e2e lifecycle child does with 'hang', so only the self-deadline
can end the process.

    python process_child.py <the arguments of python -m threemaze.runtime.process>
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from threemaze.runtime import process  # noqa: E402


class HangingRuntime(process.RuntimeProcess):
    async def end_session(self, reason, graceful):
        print("end_session: hanging", flush=True)
        time.sleep(30)
        await super().end_session(reason, graceful)


if __name__ == "__main__":
    sys.exit(process.main(sys.argv[1:], HangingRuntime))
