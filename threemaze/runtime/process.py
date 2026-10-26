"""The rig runtime as a process: its entry point and lifecycle (plan item DPR-06c).

    python -m threemaze.runtime.process --rig rigs/sim.json --experiment hallway04 --world hallway
        [--port 8765] [--port-tries 10] [--data-root DIR] [--session-id ID] [--start client|now]
        [--shutdown-deadline-s 10]

It configures a session from the rig file, serves it on the link server (threemaze/link), arms it,
starts it (once the motion worker has connected, or at once with --start now) and runs until it
is told to shut down. Its lifecycle is the step-0 backend's (backend/src/main.py:995-1139), which
Electron's launcher relies on (electron/main.js:276-314, :503-627):

- Port report. The link server's own socket is bound for real, on the loopback interface, from
  --port on, trying up to --port-tries ports; once it listens, the process prints
  "WebSocket server ready on port <N>" on stdout, the line Electron reads (electron/main.js:563).
  The step-0 backend probed each port with a throw-away socket that set SO_REUSEADDR
  (backend/src/main.py:53), which on Windows binds a port another socket holds, so a busy 8765 went
  unnoticed and the real bind then failed. Here the bind that decides is the server's own: on
  Windows with SO_EXCLUSIVEADDRUSE, so a socket that holds the loopback address and port makes it
  fail, and no later socket can take them from the runtime. A listener on the wildcard address
  (0.0.0.0) does not make it fail; connections to 127.0.0.1 then reach the runtime, whose address
  is the more specific (checked on the development PC, 2026-10-26). No free port: exit code 3.
- Parent pipe. With THREEMAZE_PARENT_PIPE=1 (Electron sets it) a thread watches stdin for the line
  "shutdown" (Electron's stopPythonBackend) and for the end of the pipe, which comes when Electron
  exits or crashes. Electron starts the runtime detached, so the runtime outlives a crash and still
  ends its session. On Windows stdin is polled with PeekNamedPipe every 0.2 s: while a thread waits
  in a blocking read of stdin, other threads hang when they touch the standard handles (the step-0
  backend's finding, backend/src/main.py:1050-1058).
- Shutdown. "shutdown" stops a running session (complete); a broken pipe, Ctrl+C, or a session that
  had not started yet aborts it, with the reason. A step of the session's start that is under way
  (arming, starting) finishes first. The session's end makes every output safe, stops and closes
  the devices, and closes the recorder's files and the session record; the link server ends the
  session on the link (the final session.state, close 4004) and closes. Exit code 0.
- Self-deadline. Once a shutdown is requested, the process ends within --shutdown-deadline-s
  (10 s, the step-0 backend's SHUTDOWN_DEADLINE_S) however the cleanup goes: at the deadline it
  closes the recorder's files, waiting at most 1 s for their last lines, and exits with code 1.
  Its session.json then still says running, and the next session on the same data root marks it
  crashed (docs/data-format-v1.md, section 10). The recorder's writer flushes every file about once
  a second, so even a kill loses at most about the last second.
- Output in UTF-8. stdout and stderr are written in UTF-8 whatever the console's code page (the
  step-0 backend's log turned '±' into mojibake when piped, plan item DPR-15a); the launcher also
  sets PYTHONUTF8=1 (plan item TS-19a).

Exit codes: 0 after a shutdown; 1 the self-deadline; 2 bad arguments or an invalid rig file; 3 no
free port. A session that fails to arm or to start is aborted, and the process keeps serving its
state until it is told to shut down, so that the control window can show why.

RuntimeProcess holds the steps, so that a test can wrap one (test/e2e/lifecycle/child_runtime.py).
"""
import argparse
import asyncio
import contextlib
import logging
import os
import signal
import socket
import sys
import threading
import time
from collections.abc import Callable
from typing import Any

from ..config.rig import RigConfig, RigFileError, load_rig
from ..core.states import SessionState
from ..link import LinkServer
from .session import Session, TaskSource

log = logging.getLogger("threemaze.runtime.process")

S = SessionState

HOST = "127.0.0.1"
DEFAULT_PORT = 8765           # where Electron looks for the step-0 backend (8765 to 8775)
PORT_TRIES = 10
SHUTDOWN_DEADLINE_S = 10.0    # backend/src/main.py:998
EMERGENCY_CLOSE_S = 1.0       # at the deadline, how long the recorder may take to close its files
PIPE_POLL_S = 0.2
READY_LINE = "WebSocket server ready on port {port}"

EXIT_OK, EXIT_DEADLINE, EXIT_USAGE, EXIT_PORT = 0, 1, 2, 3

# Why the process ends: (reason, graceful). A graceful end stops a running session (complete);
# any other end aborts it with the reason
SHUTDOWN = ("the launcher asked the runtime to shut down", True)
PIPE_BROKE = ("the launcher is gone: its pipe to the runtime broke", False)
INTERRUPT = ("the runtime was interrupted", False)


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


def _read_pipe_posix(fd: int) -> str:
    """Read stdin until "shutdown" or the end of the pipe."""
    received = b""
    while True:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            return "broken"
        if not chunk:
            return "broken"
        received = (received + chunk)[-64:]
        if b"shutdown" in received:
            return "shutdown"


def _poll_pipe_windows(fd: int) -> str:
    """Poll stdin with PeekNamedPipe until "shutdown" arrives or the pipe closes; read only what
    waits, so no read ever blocks (see the module docstring)."""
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
            return "broken"   # the launcher exited or crashed
        if available.value:
            try:
                received = (received + os.read(fd, available.value))[-64:]
            except OSError:
                return "broken"   # it broke between the peek and the read
            if b"shutdown" in received:
                return "shutdown"
        time.sleep(PIPE_POLL_S)


def watch_parent_pipe(on_end: Callable[[str], None]) -> bool:
    """Watch stdin on a daemon thread; on_end("shutdown") when the launcher writes "shutdown",
    on_end("broken") when the pipe ends. False, and nothing is watched, if stdin is not a pipe."""
    try:
        fd = sys.stdin.fileno() if sys.stdin is not None else -1
        if fd < 0 or not _is_pipe(fd):
            return False
    except (OSError, ValueError):
        return False
    watch = _poll_pipe_windows if sys.platform == "win32" else _read_pipe_posix

    def run() -> None:
        try:
            how = watch(fd)
        except Exception as exc:  # noqa: BLE001 - keep running rather than stop by mistake
            log.error("the parent pipe cannot be watched: %r", exc)
            return
        on_end(how)

    threading.Thread(target=run, name="parent-pipe", daemon=True).start()
    return True


# --- the process ---------------------------------------------------------------------------------

class RuntimeProcess:
    def __init__(self, args: argparse.Namespace, rig: RigConfig, *,
                 deadline_s: float | None = SHUTDOWN_DEADLINE_S):
        """args: parse_args(); rig: the validated rig file; deadline_s: the self-deadline once a
        shutdown is requested, None for none (a runtime inside another program, such as a test)."""
        self.args = args
        self.rig = rig
        self.deadline_s = deadline_s
        self.loop: asyncio.AbstractEventLoop | None = None
        self.session: Session | None = None
        self.server: LinkServer | None = None
        self.port: int | None = None
        self.end: tuple[str, bool] | None = None   # the first shutdown request
        self.client_joined = False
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

    def on_parent_pipe(self, how: str) -> None:
        self.request_shutdown(SHUTDOWN if how == "shutdown" else PIPE_BROKE)

    def _deadline(self) -> None:
        time.sleep(self.deadline_s)
        self.deadline_reached()

    def deadline_reached(self) -> None:
        """The shutdown did not finish within the deadline: close the recorder's files (at most
        EMERGENCY_CLOSE_S), then exit with code 1, whatever the other threads do."""
        message = f"shutdown did not finish within {self.deadline_s:g} s; exiting\n"
        with contextlib.suppress(OSError):
            os.write(2, message.encode("utf-8"))
        recorder = self.session.recorder if self.session is not None else None
        if recorder is not None:
            with contextlib.suppress(Exception):
                recorder.close(timeout_s=EMERGENCY_CLOSE_S)
        os._exit(EXIT_DEADLINE)

    # --- link listener ---------------------------------------------------------------------------

    def on_link_hello(self, server: LinkServer, role: str, data: dict[str, Any],
                      t_ns: int) -> None:
        """LinkServer listener: a client was welcomed (on the loop)."""
        if role == "motion":
            self.client_joined = True
            self._wake.set()

    # --- the steps -------------------------------------------------------------------------------

    async def run(self) -> int:
        """Configure, serve, arm and start the session, then wait for a shutdown request and end
        it; returns the exit code."""
        args = self.args
        self.loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        if os.environ.get("THREEMAZE_PARENT_PIPE") == "1" and not watch_parent_pipe(
                self.on_parent_pipe):
            log.warning("THREEMAZE_PARENT_PIPE is set but stdin is not a pipe; not watching it")
        session = Session(loop=self.loop)
        try:
            session.configure(self.rig, data_root=args.data_root, session_id=args.session_id)
            session.set_task(TaskSource("declarative", args.experiment))
        except ValueError as exc:  # a session id or a data root that cannot be used
            log.error("cannot configure the session: %s", exc)
            return EXIT_USAGE
        self.session = session
        try:
            sock = bind_socket(HOST, args.port, args.port_tries)
        except PortError as exc:
            log.error("%s", exc)
            return EXIT_PORT
        server = LinkServer()
        server.add_listener(self)
        self.port = await server.start(sock=sock)
        self.server = server
        try:
            server.attach(session, world=args.world)
        except ValueError as exc:  # a world that is not an id of the link protocol
            log.error("cannot serve the session: %s", exc)
            await server.close()
            return EXIT_USAGE
        log.info("session %s on rig %s, data root %s", session.session_id, self.rig.name,
                 session.data_root)
        self.ready(self.port)
        bring_up = asyncio.create_task(self.bring_up())
        while self.end is None:
            self._wake.clear()
            await self._wake.wait()
        await self.shut_down(bring_up)
        return EXIT_OK

    def ready(self, port: int) -> None:
        """The port report the launcher reads."""
        line = READY_LINE.format(port=port)
        log.info("%s", line)
        if sys.stdout is not None:
            with contextlib.suppress(OSError, ValueError):
                print(line, flush=True)

    async def bring_up(self) -> None:
        """Arm the session, wait for the motion client (--start client), start the session. A
        shutdown request stops this between steps; a step under way finishes first."""
        session = self.session
        try:
            if self.end is not None:
                return
            await asyncio.to_thread(session.arm)
            if self.args.start == "client":
                while not self.client_joined and self.end is None:
                    self._wake.clear()
                    await self._wake.wait()
            if self.end is not None or session.state is not S.ARMED:
                return
            await asyncio.to_thread(session.start)
        except Exception as exc:  # noqa: BLE001 - the session is aborted; its state is served
            log.error("session %s could not start: %s", session.session_id, exc)
        finally:
            self._wake.set()  # run() may wait for a shutdown request meanwhile; nothing is lost

    async def shut_down(self, bring_up: asyncio.Task) -> None:
        reason, graceful = self.end
        await bring_up
        await self.end_session(reason, graceful)
        server = self.server
        if server is not None:
            if server.finished is not None:
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(server.finished.wait(), self._end_wait_s(server))
            await server.close()

    async def end_session(self, reason: str, graceful: bool) -> None:
        """Stop a running session (graceful) or abort it; the recorder's files and the session
        record are closed when this returns."""
        session = self.session
        if session is None or session.state.final:
            return
        try:
            if graceful and session.state is S.RUNNING:
                await asyncio.to_thread(session.stop)
            else:
                await asyncio.to_thread(session.abort, reason)
        except Exception:  # noqa: BLE001 - the server still ends the link
            log.exception("session %s did not end cleanly", session.session_id)

    @staticmethod
    def _end_wait_s(server: LinkServer) -> float:
        # The longest the end of a session can take on the link (server.py, bounded waits)
        return server.drain_timeout_s + 3 * server.send_timeout_s + 2.0


# --- the command line ----------------------------------------------------------------------------

def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m threemaze.runtime.process",
        description="The three-maze rig runtime: one session from a rig file, served on the link"
                    " protocol (protocol/v1/SPEC.md) until the launcher shuts it down.")
    parser.add_argument("--rig", required=True, help="the rig file (docs/rig-file-v1.md)")
    parser.add_argument("--experiment", required=True,
                        help="the experiment's registry id, the session's task source")
    parser.add_argument("--world", required=True, help="the world the motion worker starts in")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT,
                        help=f"first port to try (default {DEFAULT_PORT}; 0: any free port)")
    parser.add_argument("--port-tries", type=int, default=PORT_TRIES,
                        help=f"ports to try from --port on (default {PORT_TRIES})")
    parser.add_argument("--data-root", help="replaces the rig file's dataRoot")
    parser.add_argument("--session-id", help="default: ses-<local time>_rig-<rig name>")
    parser.add_argument("--start", choices=("client", "now"), default="client",
                        help="start the session when the motion worker connects (default) or"
                             " right after arming")
    parser.add_argument("--shutdown-deadline-s", type=float, default=SHUTDOWN_DEADLINE_S,
                        help=f"exit this long after a shutdown request at the latest (default"
                             f" {SHUTDOWN_DEADLINE_S:g})")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535 or args.port_tries < 1:
        parser.error("--port: 0 to 65535; --port-tries: 1 or more")
    if not args.shutdown_deadline_s > 0:
        parser.error("--shutdown-deadline-s: more than 0")
    return args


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
    handler = logging.StreamHandler(sys.stdout) if sys.stdout is not None else logging.NullHandler()
    logging.basicConfig(level=logging.INFO, handlers=[handler],
                        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
    try:
        rig = load_rig(args.rig)
    except (RigFileError, OSError) as exc:
        log.error("cannot use the rig file %s: %s", args.rig, exc)
        return EXIT_USAGE
    process = process_class(args, rig, deadline_s=args.shutdown_deadline_s)
    # Ctrl+C (and Ctrl+Break, SIGTERM where they exist) end the session like a broken pipe. The
    # handlers are in place before asyncio.run, which then leaves them alone
    for name in ("SIGINT", "SIGBREAK", "SIGTERM"):
        number = getattr(signal, name, None)
        if number is not None:
            with contextlib.suppress(OSError, ValueError):
                signal.signal(number, lambda *_: process.request_shutdown(INTERRUPT))
    return asyncio.run(process.run())


if __name__ == "__main__":
    sys.exit(main())
