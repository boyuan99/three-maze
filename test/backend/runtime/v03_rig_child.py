"""The rig runtime's process on the serial ports and the NI-DAQ card of the end-to-end bench
(test_v03_rig.py): it does not start unless pySerial's port is the bench's, which comes with the card, so
it can never open the real ones of the same names.

    python v03_rig_child.py <the arguments of python -m threemaze.runtime.process>
"""
import sys
from pathlib import Path

import serial

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from threemaze.runtime import process  # noqa: E402

if __name__ == "__main__":
    if serial.Serial.__module__ != "threemaze_sim.teensy":
        sys.exit("pySerial has the real ports of this computer: refusing to run")
    sys.exit(process.main(sys.argv[1:]))
