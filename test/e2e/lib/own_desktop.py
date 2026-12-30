"""Runs a program on a desktop of its own (Windows): its windows are really shown there, one of them has the
focus and one can be full screen, and nobody sees any of it, because Windows shows another desktop. No
third-party packages.

  own_desktop.py <program> [arguments...]

The program writes to where this one writes, and its exit code is this one's. What it has started and leaves
behind has 30 s to end by itself, as a rig runtime does whose launcher was killed. If something is there still,
the exit code is 99. When this one ends, however that happens, all of it ends as well: nobody could close its
windows.
"""
import ctypes
import msvcrt
import os
import subprocess
import sys
import time
from ctypes import wintypes as wt

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
u32 = ctypes.WinDLL("user32", use_last_error=True)

GENERIC_ALL = 0x10000000
CREATE_SUSPENDED = 0x4
CREATE_NO_WINDOW = 0x08000000
STARTF_USESTDHANDLES = 0x100
JOB_ACCOUNTING = 1
JOB_EXTENDED_LIMITS = 9
JOB_KILL_ON_CLOSE = 0x2000
INFINITE = 0xFFFFFFFF
PATIENCE_S = 30
LEFT_BEHIND = 99


class StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wt.DWORD), ("reserved", wt.LPWSTR), ("desktop", wt.LPWSTR), ("title", wt.LPWSTR),
        ("x", wt.DWORD), ("y", wt.DWORD), ("width", wt.DWORD), ("height", wt.DWORD),
        ("columns", wt.DWORD), ("rows", wt.DWORD), ("fill", wt.DWORD), ("flags", wt.DWORD),
        ("show", wt.WORD), ("reserved2", wt.WORD), ("reserved3", ctypes.c_void_p),
        ("stdin", wt.HANDLE), ("stdout", wt.HANDLE), ("stderr", wt.HANDLE),
    ]


class ProcessInformation(ctypes.Structure):
    _fields_ = [("process", wt.HANDLE), ("thread", wt.HANDLE), ("pid", wt.DWORD), ("tid", wt.DWORD)]


class JobLimits(ctypes.Structure):
    """JOBOBJECT_EXTENDED_LIMIT_INFORMATION"""
    _fields_ = [
        ("process_time", wt.LARGE_INTEGER), ("job_time", wt.LARGE_INTEGER), ("flags", wt.DWORD),
        ("least_memory", ctypes.c_size_t), ("most_memory", ctypes.c_size_t), ("processes", wt.DWORD),
        ("affinity", ctypes.c_size_t), ("priority", wt.DWORD), ("scheduling", wt.DWORD),
        ("io", ctypes.c_uint64 * 6), ("memory", ctypes.c_size_t * 4),
    ]


class JobAccounting(ctypes.Structure):
    """JOBOBJECT_BASIC_ACCOUNTING_INFORMATION"""
    _fields_ = [("times", wt.LARGE_INTEGER * 4), ("faults", wt.DWORD), ("processes", wt.DWORD),
                ("running", wt.DWORD), ("terminated", wt.DWORD)]


u32.CreateDesktopW.restype = wt.HANDLE
u32.CreateDesktopW.argtypes = [wt.LPCWSTR, wt.LPCWSTR, ctypes.c_void_p, wt.DWORD, wt.DWORD, ctypes.c_void_p]
k32.CreateJobObjectW.restype = wt.HANDLE
k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wt.LPCWSTR]
k32.SetInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD]
k32.QueryInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD, ctypes.c_void_p]
k32.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
k32.CreateProcessW.argtypes = [
    wt.LPCWSTR, wt.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wt.BOOL, wt.DWORD, ctypes.c_void_p, wt.LPCWSTR,
    ctypes.POINTER(StartupInfo), ctypes.POINTER(ProcessInformation)]
k32.ResumeThread.argtypes = [wt.HANDLE]
k32.WaitForSingleObject.argtypes = [wt.HANDLE, wt.DWORD]
k32.GetExitCodeProcess.argtypes = [wt.HANDLE, ctypes.POINTER(wt.DWORD)]


def checked(result):
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())
    return result


def running(job):
    """How many processes of the job there are still"""
    seen = JobAccounting()
    checked(k32.QueryInformationJobObject(job, JOB_ACCOUNTING, ctypes.byref(seen), ctypes.sizeof(seen), None))
    return seen.running


def main(command):
    name = f"three-maze-bench-{os.getpid()}"
    checked(u32.CreateDesktopW(name, None, None, 0, GENERIC_ALL, None))
    job = checked(k32.CreateJobObjectW(None, None))
    limits = JobLimits(flags=JOB_KILL_ON_CLOSE)
    checked(k32.SetInformationJobObject(job, JOB_EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)))

    outputs = [msvcrt.get_osfhandle(stream.fileno()) for stream in (sys.stdout, sys.stderr)]
    for handle in outputs:
        os.set_handle_inheritable(handle, True)
    startup = StartupInfo(cb=ctypes.sizeof(StartupInfo), desktop=f"WinSta0\\{name}", flags=STARTF_USESTDHANDLES,
                          stdout=outputs[0], stderr=outputs[1])
    child = ProcessInformation()
    line = ctypes.create_unicode_buffer(subprocess.list2cmdline([os.path.abspath(command[0]), *command[1:]]))
    checked(k32.CreateProcessW(None, line, None, None, True, CREATE_SUSPENDED | CREATE_NO_WINDOW, None, None,
                               ctypes.byref(startup), ctypes.byref(child)))
    checked(k32.AssignProcessToJobObject(job, child.process))
    k32.ResumeThread(child.thread)
    k32.WaitForSingleObject(child.process, INFINITE)
    code = wt.DWORD()
    checked(k32.GetExitCodeProcess(child.process, ctypes.byref(code)))
    end = time.monotonic() + PATIENCE_S
    while running(job):
        if time.monotonic() > end:
            print(f"{command[0]} has left {running(job)} processes behind", file=sys.stderr)
            return LEFT_BEHIND
        time.sleep(0.1)
    return code.value


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
