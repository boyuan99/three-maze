"""The rig runtime as a process: its entry point and lifecycle (plan item DPR-06c).

    python -m threemaze.runtime.process --rig rigs/sim.json --experiment hallway04 --world hallway
        [--experiment-file FILE] [--subject-file FILE] [--rig-info-file FILE]
        [--port 8765] [--port-tries 10] [--session-id ID]
        [--data-root DIR] [--ball-port PORT] [--water-output CARD/CHANNEL]
        [--start ready|client|now] [--allow-failed-clock] [--rehearsal] [--shutdown-deadline-s 10]

It configures a session from the rig file, serves it on the link server (threemaze/link), arms it,
starts it once the stimulus is ready and its frame clock checked (the render host's ready report and
the result of its self-test, link protocol, R2) and runs until it is told to shut down.
Electron's main process starts one for each session (electron/runtime.cjs), as it starts the v0.3
backend, so its lifecycle is that backend's (backend/src/main.py):

- Rig report. The first line on stdout is "Rig: " and what the rig file says, as JSON
  (config/describe.py): with it the launcher sets up the picture, or tells people what is wrong with
  the file.

- Chosen for this computer. --data-root, --ball-port and --water-output hold in the place of what the
  rig file says (config/rig.py, Chosen), in all that is opened, told and recorded. The copy in the
  session folder is that of the file as it is, and session.json has what was replaced (rig.replaced).

- Port report. The link server's own socket is bound for real, on the loopback interface, from
  --port on, trying up to --port-tries ports; once it listens, the process prints
  "WebSocket server ready on port <N>" on stdout, the line that the launcher waits for.
  The v0.3 backend probed each port with a throw-away socket that set SO_REUSEADDR
  (find_available_port), which on Windows binds a port another socket holds, so a busy 8765 went
  unnoticed and the real bind then failed. Here the bind that decides is the server's own: on
  Windows with SO_EXCLUSIVEADDRUSE, so a socket that holds the loopback address and port makes it
  fail, and no later socket can take them from the runtime. A listener on the wildcard address
  (0.0.0.0) does not make it fail; connections to 127.0.0.1 then reach the runtime, whose address
  is the more specific (checked on the development PC, 2026-10-26). No free port: exit code 3.
- Parent pipe. With THREEMAZE_PARENT_PIPE=1 (Electron sets it) a thread watches stdin for the word of
  the launcher, "shutdown" or "abort", and for the end of the pipe, which comes when Electron
  exits or crashes. Behind a colon the word has the reason, up to the end of the line: "shutdown: the
  control window was closed". Electron starts the runtime detached, so the runtime outlives a crash and
  still ends its session. On Windows stdin is polled with PeekNamedPipe every 0.2 s: while a thread
  waits in a blocking read of stdin, other threads hang when they touch the standard handles (found in
  the v0.3 backend, _poll_parent_pipe_windows).
- Shutdown. "shutdown" stops a running session (complete); "abort", a broken pipe, Ctrl+C, or a session
  that had not started yet aborts it, with the reason. A step of the session's start that is under way
  (arming, starting) finishes first. The session's end makes every output safe, stops and closes
  the devices, and closes the session's files and the session record; the link server ends the
  session on the link (the final session.state, close 4004) and closes. Exit code 0.
- End of the task. The motion worker, which runs the experiment's task, reports its end (task_end,
  link protocol, section 10). It ends the session as "shutdown" does (complete), or aborts it with
  what the task_fault before it said. The process goes on serving the session's last state until it
  is told to shut down. A second end changes nothing, and neither does one that comes once the
  session is ending or, from an older epoch, stale; a task_fault raises a session alarm whenever it
  comes. An end that comes before the session runs, which no task sends, aborts it: it would run
  without a task. If the task has asked for a last reward, often at the very sample of its end, the
  session ends once that has been given: the end closes the valve at once, and would take from the
  animal what its last trial has earned. Anybody else who asks for the end gets it at once.
- Picture lost. When the scene goes (its window was closed or has crashed, or it could not draw), or
  hardly draws any more, the animal does not see what the session goes on with. The session is
  aborted at once, with that as the reason, whether it runs already or not (link protocol, R5; owner
  decision DEC-068). Nothing changes if its end was asked for before. So a launcher that ends a
  session must leave the window open until the session has ended: its word is read up to 0.2 s late,
  and a window that is closed meanwhile seems to go first. The launcher may know what was behind it:
  somebody has closed the window, its page has died, or the launcher itself is gone, whose pipe breaks
  up to 0.15 s after the connection of its window (measured on the development PC, 2026-12-25). So once
  the outputs are safe and the devices closed, it has LAUNCHER_WAIT_S to say so with "abort", and that
  is the reason then. Until that the state stopping has what was seen on the link; aborted has the last
  word. A "shutdown" that comes after the loss does not make such a session complete.
  Frames that nobody sees are for the launcher to notice, since they go on: it ends the session when the
  window is minimised or hidden, when the computer is locked or goes to sleep, and when the display is
  unplugged, tells the operator when a window of its own lies over the picture, and holds off the
  display's sleep while a session runs (electron/v1Session.cjs). A window of another program over it,
  or a question of Windows, nobody notices.
- Ball lost. When no sample has come for T_fault (link protocol, S4), the picture stands still just as
  well, and the session is aborted in the same way. What the guard does before that, and when the motion
  worker is silent for a moment, is told in guard.py.
- Experiment file. --experiment-file is read once, at the start, and copied into the session folder.
  The scene reads the same file itself, and its ready report has the hash of what it read. If that is
  another file by then, the session is aborted before its first sample: its folder would show an
  experiment that did not run.
- Animal. What the operator has filled in about it comes in a file (--subject-file,
  threemaze/config/subject.py), which is read once, at the start: once the port is reported the
  launcher may delete it. On the command line every program of the computer could read it. What is
  wrong with it is said by the field and the rule, and not by what somebody has typed: that would
  stand in the log.
- Displays and graphics card. What the launcher knows of them comes in a file as well
  (--rig-info-file), as `npm run rig:info` writes it, and goes into the record as it is. Without it, or
  with one that cannot be read, the session runs all the same, and the record says that nobody said.
- Frame clock. A self-test that has failed aborts the session before its first sample, with what it
  measured as the reason, and so does one without a result 15 s after ready, as in a window that
  draws no frames; unless the launcher has allowed that with --allow-failed-clock (owner decision
  D8 a). Then an alarm says so, the only one for the clock. If it has passed, the first later result
  that fails raises that alarm.
- Rehearsal. With --rehearsal the session has stand-ins for all devices of the rig file, and its data lie
  among the rehearsals (rehearsal.py): what the rig report says of devices and folder is that. Its frame
  clock need not pass, as no animal looks on; the alarm says so all the same.
- Operator. A monitor that has the operator's token may act in the running session (link protocol,
  C6 and section 13), and end it, as the end of its task does. The token is what the launcher sets
  THREEMAZE_OPERATOR_TOKEN to, 32 lower-case hexadecimal digits; the process takes it out of its
  environment before it starts any other program, so that none inherits it. Without one nobody may
  operate. Whoever or whatever ends a running session, the state stopping or aborted says so.
- Self-deadline. Once a shutdown is requested, the process ends within --shutdown-deadline-s
  (10 s, the v0.3 backend's SHUTDOWN_DEADLINE_S) however the cleanup goes: at the deadline it
  closes the valve, if that has not come to it yet, and the session's files, waiting at most 1 s for
  each, and exits with code 1.
  Its session.json then still says running, and the next session on the same data root marks it
  crashed (docs/data-format-v1.md, section 10). The session's writer flushes every file about once
  a second, so even a kill loses at most about the last second.
- Output in UTF-8. stdout and stderr are written in UTF-8 whatever the console's code page (the
  v0.3 backend's log turned '±' into mojibake when piped, plan item DPR-15a); the launcher sets
  PYTHONUTF8=1 as well (electron/runtime.cjs).

Exit codes: 0 after a shutdown; 1 the self-deadline; 2 bad arguments, an invalid rig file, an
experiment file that is not the experiment's, a description of the animal that cannot be used, or a
malformed operator's token; 3 no free port. A session that fails to arm or to start is aborted, and
the process keeps serving its state until it is told to shut down, so that the control window can
show why.

RuntimeProcess holds the steps, so that a test can wrap one (test/e2e/lifecycle/child_runtime.py).
"""
import argparse
import asyncio
import contextlib
import json
import logging
import os
import re
import signal
import socket
import sys
import threading
import time
from collections.abc import Callable, MutableMapping
from pathlib import Path
from typing import Any

from ..config.describe import describe_rig, problems_of
from ..config.experiment import load_experiment
from ..config.rig import RigConfig, RigFileError, add_chosen_arguments, chosen_by, load_rig
from ..config.subject import load_subject
from ..core.priority import raise_priority, shorten_turns
from ..core.states import SessionState
from ..link import LinkServer
from ..link.validate import LINK_SCHEMAS
from .rehearsal import placed, rehearsed
from .session import Session, TaskSource

log = logging.getLogger("threemaze.runtime.process")

S = SessionState

HOST = "127.0.0.1"
DEFAULT_PORT = 8765           # where Electron looks for the v0.3 backend (8765 to 8775)
PORT_TRIES = 10
SHUTDOWN_DEADLINE_S = 10.0    # as the v0.3 backend's
EMERGENCY_CLOSE_S = 1.0       # at the deadline, how long closing the valve may take, and the files
LAST_WATER_S = 10.0           # how long the task's end waits for its last reward at most
PIPE_POLL_S = 0.2
LAUNCHER_WAIT_S = 1.0         # how long the launcher may take to say why the picture is lost
CLOCK_CHECK_WAIT_S = 15.0     # R2: how long after ready to wait for the self-test, which takes 5 s
READY_LINE = "WebSocket server ready on port {port}"
RIG_LINE = "Rig: {rig}"
RIG_INFO = "three-maze/rig-info@1"   # as scripts/rig-info-format.mjs calls what it writes
OPERATOR_TOKEN_ENV = "THREEMAZE_OPERATOR_TOKEN"
_TOKEN = re.compile(LINK_SCHEMAS["common.schema.json"]["$defs"]["token"]["pattern"])

EXIT_OK, EXIT_DEADLINE, EXIT_USAGE, EXIT_PORT = 0, 1, 2, 3

# Why the process ends: (reason, graceful). A graceful end stops a running session (complete);
# any other end aborts it with the reason
SHUTDOWN = ("the launcher asked the runtime to shut down", True)
PIPE_BROKE = ("the launcher is gone: its pipe to the runtime broke", False)
INTERRUPT = ("the runtime was interrupted", False)


def take_operator_token(environ: MutableMapping[str, str]) -> str | None:
    """The operator's token, which is then no longer in the environment; None if there is none.
    ValueError, without it, for one that no hello can bring: nobody could ever operate."""
    token = environ.pop(OPERATOR_TOKEN_ENV, None) or None
    if token is not None and not _TOKEN.search(token):
        raise ValueError(f"{OPERATOR_TOKEN_ENV} is not 32 lower-case hexadecimal digits")
    return token


class PortError(OSError):
    """No port of the range could be bound."""


def bind_socket(host: str, port: int, tries: int = PORT_TRIES) -> socket.socket:
    """The link server's socket, bound (not yet listening) to the first free port from `port` on,
    `tries` ports at most; port 0 takes any free port. PortError if none is free."""
    ports = [0] if port == 0 else range(port, min(port + max(tries, 1), 65536))
    failures = []
    for candidate in ports:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if os.name == "nt":
                # Exclusive: refused while another socket holds the address and port, and no later
                # socket can bind them (with SO_REUSEADDR Windows lets a second socket bind them)
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                # POSIX: lets a restart bind a port whose old connections linger in TIME_WAIT; it
                # never lets a second socket listen on a port there
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((host, candidate))
            return sock
        except OSError as exc:
            sock.close()
            failures.append(f"{candidate}: {exc}")
    raise PortError(f"no free port on {host} from {port} ({len(ports)} tried): "
                    + "; ".join(failures))


# --- the parent pipe -----------------------------------------------------------------------------

def _is_pipe(fd: int) -> bool:
    if sys.platform == "win32":
        import ctypes
        import msvcrt
        from ctypes import wintypes
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetFileType.argtypes = [wintypes.HANDLE]
        kernel32.GetFileType.restype = wintypes.DWORD
        return kernel32.GetFileType(msvcrt.get_osfhandle(fd)) == 3  # FILE_TYPE_PIPE
    import stat
    mode = os.fstat(fd).st_mode
    return stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode)  # Node gives a child a socket pair


# The word of the launcher and, behind a colon, the reason; and what may still come behind it
_WORD = re.compile(rb"(shutdown|abort)(?:: *([^\r\n]+)([\r\n])?)?")
MAX_RECEIVED = 2000   # bytes of the pipe that are looked at, the longest reason with them


def word_of_the_launcher(received: bytes, *, is_all: bool = False) -> tuple[str, bool] | None:
    """Why the launcher ends the session, and whether gracefully, as request_shutdown() takes it;
    None as long as it has not said so to the end. is_all: nothing comes any more."""
    found = _WORD.search(received)
    if found is None:
        return None
    word, reason, line_end = found.groups()
    if reason is not None and line_end is None and not is_all:
        return None
    said = "" if reason is None else reason.decode("utf-8", errors="replace").strip()
    return said or SHUTDOWN[0], word == b"shutdown"


def _read_pipe_posix(fd: int) -> tuple[str, bool]:
    """Read stdin until the word of the launcher or the end of the pipe."""
    received = b""
    while True:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            chunk = b""
        received = (received + chunk)[-MAX_RECEIVED:]
        why = word_of_the_launcher(received, is_all=not chunk)
        if why is not None or not chunk:
            return why or PIPE_BROKE


def _poll_pipe_windows(fd: int, poll_s: float) -> tuple[str, bool]:
    """Poll stdin with PeekNamedPipe until the word of the launcher arrives or the pipe closes; read
    only what waits, so no read ever blocks (see the module docstring)."""
    import ctypes
    import msvcrt
    from ctypes import wintypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.PeekNamedPipe.argtypes = [
        wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
    kernel32.PeekNamedPipe.restype = wintypes.BOOL
    handle = msvcrt.get_osfhandle(fd)
    available = wintypes.DWORD()
    received = b""
    while True:
        if not kernel32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
            # The launcher has closed its end, or it exited or crashed
            return word_of_the_launcher(received, is_all=True) or PIPE_BROKE
        if available.value:
            with contextlib.suppress(OSError):   # it broke since the peek, as the next one says
                received = (received + os.read(fd, available.value))[-MAX_RECEIVED:]
            why = word_of_the_launcher(received)
            if why is not None:
                return why
        time.sleep(poll_s)


def watch_parent_pipe(on_end: Callable[[tuple[str, bool]], None], *,
                      poll_s: float = PIPE_POLL_S) -> bool:
    """Watch stdin on a daemon thread; on_end gets why the session is to end, as request_shutdown()
    takes it, when the launcher says so or the pipe ends. poll_s: how often it is looked at where nobody
    may wait for it, on Windows. False, and nothing is watched, if stdin is not a pipe."""
    try:
        fd = sys.stdin.fileno() if sys.stdin is not None else -1
        if fd < 0 or not _is_pipe(fd):
            return False
    except (OSError, ValueError):
        return False

    def run() -> None:
        try:
            why = _poll_pipe_windows(fd, poll_s) if sys.platform == "win32" else _read_pipe_posix(fd)
        except Exception as exc:  # noqa: BLE001 - keep running rather than stop by mistake
            log.error("the parent pipe cannot be watched: %r", exc)
            return
        on_end(why)

    threading.Thread(target=run, name="parent-pipe", daemon=True).start()
    return True


# --- the process ---------------------------------------------------------------------------------

class RuntimeProcess:
    def __init__(self, args: argparse.Namespace, rig: RigConfig, *,
                 deadline_s: float | None = SHUTDOWN_DEADLINE_S,
                 operator_token: str | None = None, not_there: str | None = None):
        """args: parse_args(); rig: the validated rig file, or that of a rehearsal (rehearsal.py);
        deadline_s: the self-deadline once a shutdown is requested, None for none (a runtime inside
        another program, such as a test); operator_token: from take_operator_token(); not_there: why the
        data of a rehearsal are not where the rig file has them."""
        self.args = args
        self.rig = rig
        self.deadline_s = deadline_s
        self.operator_token = operator_token
        self.not_there = not_there
        self.hears_launcher = False   # its pipe is watched
        self.picture_lost = False     # the animal sees none any more
        self.loop: asyncio.AbstractEventLoop | None = None
        self.session: Session | None = None
        self.server: LinkServer | None = None
        self.port: int | None = None
        self.end: tuple[str, bool] | None = None   # the first shutdown request
        # The end of the session by its task, an operator or the loss of its picture, the first of
        # them, in the same form; and whose it is (Session.ended_by)
        self.session_end: tuple[str, bool] | None = None
        self.ended_by: str | None = None
        self.ends_at_once = False                  # or once the task's last reward has been given
        self.task_fault: str | None = None
        self.client_joined = False
        self.stimulus_ready = False
        self.clock_checked = False   # its result is there, or is not waited for any more
        self.clock_failed = False    # a result has failed, and an alarm has said so
        self._lock = threading.Lock()
        self._wake: asyncio.Event | None = None

    # --- shutdown requests, from any thread ------------------------------------------------------

    def request_shutdown(self, why: tuple[str, bool]) -> None:
        """End the session and the process: (reason, graceful). The first request counts and
        starts the self-deadline; later ones are logged."""
        with self._lock:
            if self.end is not None:
                log.info("shutdown already under way (%s); %s", self.end[0], why[0])
                return
            self.end = why
        log.info("shutdown requested: %s", why[0])
        if self.deadline_s is not None:
            threading.Thread(target=self._deadline, name="shutdown-deadline", daemon=True).start()
        loop = self.loop
        if loop is not None:
            with contextlib.suppress(RuntimeError):  # the loop has closed: nothing waits any more
                loop.call_soon_threadsafe(self._wake.set)

    def _deadline(self) -> None:
        time.sleep(self.deadline_s)
        self.deadline_reached()

    def deadline_reached(self) -> None:
        """The shutdown did not finish within the deadline: close the valve and the session's files,
        each for at most EMERGENCY_CLOSE_S, then exit with code 1, whatever the other threads do."""
        message = f"shutdown did not finish within {self.deadline_s:g} s; exiting\n"
        with contextlib.suppress(OSError):
            os.write(2, message.encode("utf-8"))
        session = self.session
        if session is not None and session.water is not None:   # a card keeps its last voltage
            closing = threading.Thread(target=session.water.close, daemon=True)
            closing.start()
            closing.join(EMERGENCY_CLOSE_S)
        files = None if session is None else session.recorder or session.files
        if files is not None:
            with contextlib.suppress(Exception):
                files.close(timeout_s=EMERGENCY_CLOSE_S)
        os._exit(EXIT_DEADLINE)

    # --- link listener ---------------------------------------------------------------------------

    def on_link_hello(self, server: LinkServer, role: str, data: dict[str, Any],
                      t_ns: int) -> None:
        """LinkServer listener: a client was welcomed (on the loop)."""
        if role == "motion":
            self.client_joined = True
            self._wake.set()

    def on_link_report(self, server: LinkServer, data: dict[str, Any], t_ns: int) -> None:
        """LinkServer listener: a report of the render host (on the loop)."""
        if data["kind"] == "ready":
            self._check_experiment(data)
            self.stimulus_ready = True
            self.loop.call_later(CLOCK_CHECK_WAIT_S, self._clock_overdue)
        elif data["kind"] == "clock":
            self._on_clock(data)
        else:
            return
        self._wake.set()

    def _check_experiment(self, ready: dict[str, Any]) -> None:
        """The copy in the session folder has to be the file that the scene shows."""
        file = self.session.task.file
        why = None if file is None else file.not_shown(ready.get("assets", ()))
        if why is not None:
            self._end_session_with(why, graceful=False)

    def _on_clock(self, data: dict[str, Any]) -> None:
        """A result of the frame-clock check: of its self-test, or a later one (rolling)."""
        is_self_test = data["phase"] == "self_test"
        is_waited_for = is_self_test and self._waits_for_clock()
        self.clock_checked = self.clock_checked or is_self_test
        if not data["pass"]:
            what = "self-test" if is_self_test else "check"
            self._clock_fails(f"the frame clock did not pass its {what}: {clock_numbers(data)}",
                              is_waited_for, data)

    def _clock_overdue(self) -> None:
        """The self-test has said nothing for too long, as in a window that draws no frames."""
        if self._waits_for_clock() and self.end is None and self.session_end is None:
            self.clock_checked = True
            self._clock_fails("the self-test of the frame clock has given no result within"
                              f" {CLOCK_CHECK_WAIT_S:g} s: the window hardly draws any frames",
                              True, {})
            self._wake.set()

    def _waits_for_clock(self) -> bool:
        return self.args.start == "ready" and not self.clock_checked

    def _clock_fails(self, said: str, is_waited_for: bool, data: dict[str, Any]) -> None:
        """Ends a session that waits for a clock that has passed, unless the launcher has allowed any, or
        it is a rehearsal. One that starts or runs with such a clock has an alarm for it, the first time."""
        is_rehearsal = self.rig.is_rehearsal
        if is_waited_for and not self.args.allow_failed_clock and not is_rehearsal:
            self._end_session_with(said, graceful=False)
        elif not self.clock_failed:
            self.clock_failed = True
            if is_waited_for:
                said += ("; a rehearsal runs all the same" if is_rehearsal else
                         "; the launcher has allowed that (--allow-failed-clock)")
            self.session.raise_alarm("render", said, code="frame_clock", **{
                name: data[name] for name in ("phase", "median_hz", "display_hz", "spread_us",
                                              "warnings") if name in data})

    def on_link_event(self, server: LinkServer, message: dict[str, Any], t_ns: int) -> None:
        """LinkServer listener: an event of the motion client that is not stale (on the loop)."""
        data = message["data"]
        if data["kind"] == "task_fault":
            self.task_fault = data["message"]
            # One that comes while the session is ending no longer aborts it: this then tells of it
            self.session.raise_alarm("task", f"the task stopped: {self.task_fault}",
                                     code="task_fault", seq=data["seq"])
        elif data["kind"] == "task_end":
            reason = data["reason"]
            if reason == "fault":
                why = self.task_fault or "it did not say why"
                self._end_session_with(f"the task stopped: {why}", graceful=False, by="task")
            else:
                self._end_session_with(f"the task has ended ({reason})", graceful=True, by="task",
                                       at_once=False)

    def on_link_picture_lost(self, server: LinkServer, why: str) -> None:
        """LinkServer listener: the animal has no picture any more (on the loop)."""
        self.picture_lost = True
        if self.end is None:
            self._end_session_with(why, graceful=False, by="scene")

    def on_link_ball_lost(self, server: LinkServer, why: str) -> None:
        """LinkServer listener: no sample comes any more, and the picture stands still (on the loop)."""
        fault = self.session.stream_fault
        self._end_session_with(why if fault is None else f"the stream of the motion device failed:"
                               f" {fault}", graceful=False)

    def _why_lost(self, seen: str) -> str:
        """Why the picture is lost: what the launcher says of it, or else what was seen on the link. A
        "shutdown" says nothing of it: the launcher has heard of the loss, too. On a thread that may
        wait."""
        until = time.monotonic() + (LAUNCHER_WAIT_S if self.hears_launcher else 0)
        while self.end is None and time.monotonic() < until:
            time.sleep(0.02)
        reason, graceful = self.end or (seen, False)
        if self.end is None or graceful or reason == SHUTDOWN[0]:
            return seen
        self.session.ended_by = "launcher"
        return reason

    def on_link_end(self, server: LinkServer, reason: str) -> None:
        """LinkServer listener: an operator ends the session (on the loop)."""
        self._end_session_with(reason, graceful=True, by="operator")

    def on_output(self, session: Session, output: dict[str, Any]) -> None:
        """Session listener: the valve has closed (on the loop)."""
        self._wake.set()

    def _end_session_with(self, reason: str, *, graceful: bool, by: str | None = None,
                          at_once: bool = True) -> None:
        self.ends_at_once = self.ends_at_once or at_once
        if self.session_end is None:
            self.session_end, self.ended_by = (reason, graceful), by
            log.info("the session is to end: %s", reason)
        self._wake.set()

    def may_start(self) -> bool:
        """Whether the armed session may start, by the rule of --start."""
        if self.args.start == "ready":
            return self.stimulus_ready and self.clock_checked
        return self.args.start == "now" or self.client_joined

    # --- the steps -------------------------------------------------------------------------------

    async def _wait_until(self, condition: Callable[[], Any]) -> None:
        """Wait until condition() holds; whatever may change it sets _wake."""
        while not condition():
            self._wake.clear()
            await self._wake.wait()

    async def run(self) -> int:
        """Configure, serve, arm and start the session, then wait for a shutdown request and end
        it, unless its task, an operator or the loss of its picture has ended it before; returns the
        exit code."""
        args = self.args
        self.loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        if os.environ.get("THREEMAZE_PARENT_PIPE") == "1":
            self.hears_launcher = watch_parent_pipe(self.request_shutdown)
            if not self.hears_launcher:
                log.warning("THREEMAZE_PARENT_PIPE is set but stdin is not a pipe; not watching it")
        session = Session(loop=self.loop)
        try:
            session.configure(self.rig, session_id=args.session_id)
            file = None
            if args.experiment_file is not None:
                file = load_experiment(args.experiment_file, args.experiment)
            session.set_task(TaskSource("declarative", args.experiment, file))
            if args.subject_file is not None:
                session.set_subject(load_subject(args.subject_file))
            session.rig_info = rig_info_in(args.rig_info_file)
        except (OSError, ValueError) as exc:  # an id, a data root or a file that cannot be used
            log.error("cannot configure the session: %s", exc)
            return EXIT_USAGE
        self.session = session
        session.add_listener(self)
        try:
            sock = bind_socket(HOST, args.port, args.port_tries)
        except PortError as exc:
            log.error("%s", exc)
            return EXIT_PORT
        server = LinkServer(operator_token=self.operator_token)
        server.add_listener(self)
        self.port = await server.start(sock=sock)
        self.server = server
        try:
            server.attach(session, world=args.world)
        except ValueError as exc:  # a world that is not an id of the link protocol
            log.error("cannot serve the session: %s", exc)
            await server.close()
            return EXIT_USAGE
        log.info("%s %s on rig %s, data root %s", "rehearsal" if self.rig.is_rehearsal else "session",
                 session.session_id, self.rig.name, session.data_root)
        if self.not_there is not None:
            session.warn("data_elsewhere", self.not_there)
        log.info("%s may operate the session", "nobody" if self.operator_token is None
                 else "a monitor that has the operator's token")
        self.ready(self.port)
        bring_up = asyncio.create_task(self.bring_up())
        await self._wait_until(lambda: self.end or self.session_end)
        if self.session_end is not None:
            await bring_up
            with contextlib.suppress(asyncio.TimeoutError):   # of a valve whose device hangs
                await asyncio.wait_for(self._wait_until(
                    lambda: self.end or self.ends_at_once or not session.owes_water), LAST_WATER_S)
            session.ended_by = self.ended_by
            await self.end_session(*self.session_end)
            await self._wait_until(lambda: self.end)
        await self.shut_down(bring_up)
        return EXIT_OK

    def ready(self, port: int) -> None:
        """The port report the launcher reads."""
        line = READY_LINE.format(port=port)
        log.info("%s", line)
        tell_launcher(line)

    async def bring_up(self) -> None:
        """Arm the session, wait until it may start, start it. Whatever ends the session stops this
        between steps; a step under way finishes first."""
        session = self.session
        try:
            if self.end is not None:
                return
            await asyncio.to_thread(session.arm)
            await self._wait_until(lambda: self.may_start() or self.end or self.session_end)
            if self.end or self.session_end or session.state is not S.ARMED:
                return
            await asyncio.to_thread(session.start)
        except Exception as exc:  # noqa: BLE001 - the session is aborted; its state is served
            log.error("session %s could not start: %s", session.session_id, exc)
        finally:
            self._wake.set()  # run() may wait for a shutdown request meanwhile; nothing is lost

    async def shut_down(self, bring_up: asyncio.Task) -> None:
        reason, graceful = self.end
        await bring_up
        if self.session is not None and not self.session.state.final:
            self.session.ended_by = "launcher"
        await self.end_session(reason, graceful)
        server = self.server
        if server is not None:
            if server.finished is not None:
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(server.finished.wait(), self._end_wait_s(server))
            await server.close()

    async def end_session(self, reason: str, graceful: bool) -> None:
        """Stop a running session (graceful) or abort it; the session's files and the session record
        are closed when this returns."""
        session = self.session
        if session is None or session.state.final:
            return
        try:
            if graceful and session.state is S.RUNNING:
                await asyncio.to_thread(session.stop, reason)
            elif self.picture_lost:
                await asyncio.to_thread(session.abort, lambda: self._why_lost(reason), reason)
            else:
                await asyncio.to_thread(session.abort, reason)
        except Exception:  # noqa: BLE001 - the server still ends the link
            log.exception("session %s did not end cleanly", session.session_id)

    @staticmethod
    def _end_wait_s(server: LinkServer) -> float:
        # The longest the end of a session can take on the link (server.py, bounded waits)
        return server.drain_timeout_s + 3 * server.send_timeout_s + 2.0


def rig_info_in(path: str | None) -> dict[str, Any] | None:
    """What a file of the launcher says of the displays and the graphics card. No session fails for it."""
    if path is None:
        return None
    try:
        info = json.loads(Path(path).read_text(encoding="utf-8"))
        if info["schema"] != RIG_INFO:
            raise ValueError(f"its schema is not {RIG_INFO}")
        return info
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("%s does not say anything of this computer: %r", path, exc)
        return None


def clock_numbers(result: dict[str, Any]) -> str:
    """What the frame-clock check measured (link protocol, render.report clock), for a person."""
    display = f"of {result['display_hz']:g} Hz" if "display_hz" in result else "of unknown rate"
    warnings = ", ".join(result.get("warnings", ()))
    return (f"{result['median_hz']:g} frames per second on a display {display}, and the intervals"
            f" between them vary by {round(result['spread_us'] / 1000, 2):g} ms"
            + (f" ({warnings})" if warnings else ""))


# --- the command line ----------------------------------------------------------------------------

def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m threemaze.runtime.process",
        description="The three-maze rig runtime: one session from a rig file, served on the link"
                    " protocol (protocol/v1/SPEC.md) until the launcher shuts it down.")
    parser.add_argument("--rig", required=True, help="the rig file (docs/rig-file-v1.md)")
    parser.add_argument("--experiment", required=True,
                        help="the experiment's id, for an experiment file its name without"
                             " .experiment.json: a scene that has opened another one leaves the"
                             " session")
    parser.add_argument("--experiment-file",
                        help="the file itself, which is copied into the session folder: without it the"
                             " session cannot be run again from there")
    parser.add_argument("--subject-file",
                        help="a JSON file with what is known of the animal"
                             " (schema/subject-v1.schema.json), for the session's record")
    parser.add_argument("--rig-info-file",
                        help="a JSON file with the displays and the graphics card of this computer, as"
                             " npm run rig:info writes it, for the session's record")
    parser.add_argument("--world", required=True, help="the world the motion worker starts in")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT,
                        help=f"first port to try (default {DEFAULT_PORT}; 0: any free port)")
    parser.add_argument("--port-tries", type=int, default=PORT_TRIES,
                        help=f"ports to try from --port on (default {PORT_TRIES})")
    add_chosen_arguments(parser)
    parser.add_argument("--session-id",
                        help="the session's id and the name of its folder, which must not exist yet"
                             " (default: ses-<local time>_rig-<rig name>)")
    parser.add_argument("--start", choices=("ready", "client", "now"), default="ready",
                        help="start the session when the scene has reported its stimulus ready and"
                             " its frame clock checked (default); for tests, when the motion worker"
                             " connects or right after arming")
    parser.add_argument("--allow-failed-clock", action="store_true",
                        help="start the session although its frame clock has not passed its"
                             " self-test, which aborts it otherwise; an alarm in its record says so")
    parser.add_argument("--rehearsal", action="store_true",
                        help="rehearse the experiment: every device of the rig is simulated, an operator or"
                             " a walker rolls the ball, no water comes, and the data go to the folder"
                             " rehearsals in the data root")
    parser.add_argument("--shutdown-deadline-s", type=float, default=SHUTDOWN_DEADLINE_S,
                        help=f"exit this long after a shutdown request at the latest (default"
                             f" {SHUTDOWN_DEADLINE_S:g})")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535 or args.port_tries < 1:
        parser.error("--port: 0 to 65535; --port-tries: 1 or more")
    if args.rehearsal and args.subject_file is not None:
        parser.error("--subject-file: a rehearsal has no animal")
    if not args.shutdown_deadline_s > 0:
        parser.error("--shutdown-deadline-s: more than 0")
    return args


def event_loop() -> asyncio.AbstractEventLoop:
    """asyncio's own, but one that goes on listening. On Windows asyncio closes the listening socket at
    the first client whose connection breaks while it is being accepted, as when a program is killed
    in that moment: nobody could connect any more, and the session would run on without them."""
    if sys.platform != "win32":
        return asyncio.new_event_loop()
    # The specified network name is no longer available; connection aborted (of the system, of a
    # socket); connection reset; socket not connected
    broken = {64, 1236, 10053, 10054, 10057}

    class Proactor(asyncio.IocpProactor):
        def accept(self, listener: socket.socket) -> asyncio.Future:
            return asyncio.ensure_future(self._next_client(listener))

        async def _next_client(self, listener: socket.socket) -> Any:
            while True:
                try:
                    return await super().accept(listener)
                except OSError as exc:
                    if exc.winerror not in broken:
                        raise

    return asyncio.ProactorEventLoop(Proactor())


def tell_launcher(line: str) -> None:
    if sys.stdout is not None:
        with contextlib.suppress(OSError, ValueError):
            print(line, flush=True)


def utf8_output() -> None:
    """stdout and stderr in UTF-8, whatever the console's code page; line by line."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(OSError, ValueError):
                reconfigure(encoding="utf-8", errors="backslashreplace", line_buffering=True)


def main(argv: list[str] | None = None,
         process_class: type[RuntimeProcess] = RuntimeProcess) -> int:
    utf8_output()
    args = parse_args(argv)
    raise_priority()
    shorten_turns()
    handler = logging.StreamHandler(sys.stdout) if sys.stdout is not None else logging.NullHandler()
    logging.basicConfig(level=logging.INFO, handlers=[handler],
                        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
    try:
        operator_token = take_operator_token(os.environ)
    except ValueError as exc:
        log.error("%s", exc)
        return EXIT_USAGE
    try:
        rig = load_rig(args.rig, chosen_by(args))
    except (RigFileError, OSError) as exc:
        log.error("cannot use the rig file %s: %s", args.rig, exc)
        tell_launcher(RIG_LINE.format(rig=json.dumps({"problems": problems_of(exc)})))
        return EXIT_USAGE
    not_there = None
    if args.rehearsal:
        rig, not_there = placed(rehearsed(rig))
    tell_launcher(RIG_LINE.format(rig=json.dumps(describe_rig(rig))))
    process = process_class(args, rig, deadline_s=args.shutdown_deadline_s,
                            operator_token=operator_token, not_there=not_there)
    # Ctrl+C (and Ctrl+Break, SIGTERM where they exist) end the session like a broken pipe. The
    # handlers are in place before asyncio.run, which then leaves them alone
    for name in ("SIGINT", "SIGBREAK", "SIGTERM"):
        number = getattr(signal, name, None)
        if number is not None:
            with contextlib.suppress(OSError, ValueError):
                signal.signal(number, lambda *_: process.request_shutdown(INTERRUPT))
    return asyncio.run(process.run(), loop_factory=event_loop)


if __name__ == "__main__":
    code = main()
    # Every file is closed by now. On a busy Windows 12 of 3300 such processes ended with an access
    # violation while Python took itself apart, which is of no use here and keeps the launcher waiting
    for output in (sys.stdout, sys.stderr):
        if output is not None:
            with contextlib.suppress(OSError, ValueError):
                output.flush()
    os._exit(code)
