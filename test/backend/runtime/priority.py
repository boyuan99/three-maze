"""Puts this process before the computer's other programs, for a test that keeps to real time: on a
busy computer it could else wait some tenths of a second for its turn. Only on Windows."""
import ctypes
import sys

HIGH = 0x80  # HIGH_PRIORITY_CLASS


def set_priority(priority_class):
    """Returns the class that the process had. It has to do this itself: whoever starts the
    python.exe of a venv has the handle of a launcher, whose child the interpreter is."""
    if sys.platform != "win32":
        return None
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    kernel32.GetPriorityClass.argtypes = (ctypes.c_void_p,)
    kernel32.SetPriorityClass.argtypes = ctypes.c_void_p, ctypes.c_uint32
    this = kernel32.GetCurrentProcess()
    before = kernel32.GetPriorityClass(this)
    if not kernel32.SetPriorityClass(this, priority_class):
        raise ctypes.WinError(ctypes.get_last_error())
    return before
