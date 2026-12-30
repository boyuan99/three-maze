"""Who has the processor first when a computer has more to do than it can, and who of the threads of this
program."""
import ctypes
import logging
import sys

log = logging.getLogger("threemaze")

ABOVE_NORMAL_PRIORITY_CLASS = 0x8000
THREAD_PRIORITY_TIME_CRITICAL = 15
TURN_S = 0.002


def raise_priority() -> None:
    """This program comes before ordinary ones, as the backend of v0.3 does (backend/src/main.py). Only
    on Windows."""
    if sys.platform != "win32":
        return
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    kernel32.SetPriorityClass.argtypes = ctypes.c_void_p, ctypes.c_uint32
    if not kernel32.SetPriorityClass(kernel32.GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS):
        log.warning("the priority of this process stays as it is: %s",
                    ctypes.WinError(ctypes.get_last_error()))


def shorten_turns() -> None:
    """No thread of this program waits long for the others. Python runs one at a time and lets a busy one
    go on for 5 ms before the next, or on Windows, where such a wait lasts until the next step of a
    clock, for up to 15.6. These steps are of 1 ms then, for this program only. Turns of less than such a
    step would let the waiting threads take the processor themselves: at 1000 samples a second that left
    the event loop up to a second behind (2026-12-25)."""
    sys.setswitchinterval(TURN_S)
    if sys.platform == "win32":
        ctypes.WinDLL("winmm").timeBeginPeriod(1)


def come_first() -> None:
    """This thread comes before those of all ordinary programs. For one that has little to do and must do
    it on time: on a busy computer it woke up to 8 ms late without that (2026-12-25). Only on Windows."""
    if sys.platform != "win32":
        return
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.GetCurrentThread.restype = ctypes.c_void_p
    this_thread = ctypes.c_void_p(kernel32.GetCurrentThread())
    kernel32.SetThreadPriority(this_thread, THREAD_PRIORITY_TIME_CRITICAL)
