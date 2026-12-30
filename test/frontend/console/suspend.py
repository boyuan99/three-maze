"""Stops a process and those it has started, as on a computer that hangs, and lets them go on when
its own input ends. For a test of its own processes (sessionRuntime.test.ts).

    python suspend.py <pid>

says "stopped" once they are. On Windows the python.exe of a virtual environment starts the real
one, and both have to stop.
"""
import ctypes
import os
import signal
import sys


class _Entry(ctypes.Structure):   # PROCESSENTRY32W
    _fields_ = [("size", ctypes.c_uint32), ("usage", ctypes.c_uint32), ("pid", ctypes.c_uint32),
                ("heap", ctypes.c_size_t), ("module", ctypes.c_uint32),
                ("threads", ctypes.c_uint32), ("parent", ctypes.c_uint32),
                ("priority", ctypes.c_int32), ("flags", ctypes.c_uint32),
                ("name", ctypes.c_wchar * 260)]


def family(pid: int) -> list[int]:
    """The process and all that descend from it (Windows)."""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    snapshot = ctypes.c_void_p(kernel32.CreateToolhelp32Snapshot(2, 0))
    entry, parents = _Entry(size=ctypes.sizeof(_Entry)), {}
    is_there = kernel32.Process32FirstW(snapshot, ctypes.byref(entry))
    while is_there:
        parents[entry.pid] = entry.parent
        is_there = kernel32.Process32NextW(snapshot, ctypes.byref(entry))
    kernel32.CloseHandle(snapshot)
    found = [pid]
    for one in found:   # it grows meanwhile
        found += [child for child, parent in parents.items()
                  if parent == one and child not in found]
    return found


def wait() -> None:
    print("stopped", flush=True)
    sys.stdin.read()   # it ends with the test, too


def suspend(pid: int) -> None:
    if sys.platform != "win32":
        os.kill(pid, signal.SIGSTOP)
        wait()
        os.kill(pid, signal.SIGCONT)
        return
    kernel32, ntdll = ctypes.WinDLL("kernel32"), ctypes.WinDLL("ntdll")
    kernel32.OpenProcess.restype = ctypes.c_void_p
    handles = [ctypes.c_void_p(kernel32.OpenProcess(0x0800, False, one)) for one in family(pid)]
    try:
        for handle in handles:   # PROCESS_SUSPEND_RESUME
            if ntdll.NtSuspendProcess(handle):
                sys.exit(f"process {pid} could not be stopped")
        wait()
    finally:
        for handle in handles:
            ntdll.NtResumeProcess(handle)
            kernel32.CloseHandle(handle)


if __name__ == "__main__":
    suspend(int(sys.argv[1]))
