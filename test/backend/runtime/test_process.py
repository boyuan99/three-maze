"""The rig runtime's process (plan item DPR-06c; threemaze/runtime/process.py): the port report
from a real bind, shutdown on "shutdown" from stdin and on a broken pipe with the session's files
closed, the self-deadline, UTF-8 output, and the start of the session when the motion worker
connects. Each test runs the process as Electron does (stdin, stdout and stderr pipes,
THREEMAZE_PARENT_PIPE=1, no console window), on the simulated rig, on a free port (never the
end-to-end bench's 8765 or 8795). The five Electron cases are test/e2e's scenario lifecycle_v1.
"""
import asyncio
import contextlib
import json
import os
import queue
import socket
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from websockets.asyncio.client import connect as connect_async
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

from test_link_recording import frame_record
from threemaze.config import Chosen, load_rig
from threemaze.config.describe import describe_file
from threemaze.config.rig import chosen_by
from threemaze.link import server as link_server, telemetry
from threemaze.record import read_log
from threemaze.record.formats import EVENTS
from threemaze.record.session import SESSION_JSON
from threemaze.runtime import Session, TaskSource
from threemaze.runtime import process as process_module

REPO = Path(__file__).resolve().parents[3]
CHILD = Path(__file__).with_name("process_child.py")
SIM_RIG = REPO / "rigs" / "sim.json"
TABLES = ("samples.tsv", "pose.tsv", "events.jsonl", "commands.jsonl", "trials.tsv", "frames.tsv",
          "longtasks.jsonl")


class Runtime:
    """The runtime's process with Electron's pipes; its stdout lines read on a thread."""

    def __init__(self, data_root, *extra, rig=SIM_RIG, child=False, session="ses-proc",
                 start="now", env=None):
        self.data_root = Path(data_root)
        self.session = session
        program = [str(CHILD if child is True else child)] if child else ["-m", "threemaze.runtime.process"]
        args = [sys.executable, *program, "--rig", str(rig), "--experiment", "proc",
                "--world", "hallway", "--data-root", str(data_root), "--session-id", session,
                "--start", start, *extra]
        if not any(a == "--port" for a in extra):
            args += ["--port", "0"]
        env = {k: v for k, v in os.environ.items()
               if not k.upper().startswith("THREEMAZE_") and k.upper() not in
               ("PYTHONUTF8", "PYTHONIOENCODING")} | {"THREEMAZE_PARENT_PIPE": "1"} | (env or {})
        self.proc = subprocess.Popen(args, cwd=REPO, env=env, stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.lines: queue.Queue = queue.Queue()
        self.raw = bytearray()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.proc.stdout:
            self.raw.extend(line)
            self.lines.put(line.decode("utf-8", errors="replace").rstrip("\r\n"))
        self.lines.put(None)

    def wait_for(self, text, timeout=20.0):
        """The first stdout line that contains text; AssertionError if the process ends first."""
        deadline = time.monotonic() + timeout
        while True:
            try:
                line = self.lines.get(timeout=max(0.0, deadline - time.monotonic()))
            except queue.Empty:
                raise AssertionError(f"no line with {text!r} within {timeout} s") from None
            if line is None:
                raise AssertionError(f"the process ended before a line with {text!r}:\n"
                                     + self.raw.decode("utf-8", errors="replace"))
            if text in line:
                return line

    def port(self):
        return int(self.wait_for("WebSocket server ready on port").rsplit(" ", 1)[1])

    def shutdown(self, word=b"shutdown"):
        self.proc.stdin.write(word)
        self.proc.stdin.close()

    def close_pipe(self):
        self.proc.stdin.close()

    def exit_code(self, timeout=20.0):
        return self.proc.wait(timeout)

    def kill(self):
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(10)

    @property
    def folder(self):
        return self.data_root / self.session

    def record(self):
        return json.loads((self.folder / SESSION_JSON).read_text(encoding="utf-8"))


def bindable(port):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def whole_lines(folder):
    """Every table and log is empty or ends with a line end: nothing cut off mid-line."""
    return {name: data == b"" or data.endswith(b"\n")
            for name, data in ((name, (folder / name).read_bytes()) for name in TABLES)}


# --- the port -------------------------------------------------------------------------------------

def test_process_binds_the_link_servers_own_socket_exclusively():
    sock = process_module.bind_socket("127.0.0.1", 0)
    try:
        port = sock.getsockname()[1]
        assert not bindable(port)
        if os.name == "nt":  # with SO_REUSEADDR Windows would let a second socket bind it
            with socket.socket() as other:
                other.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                with pytest.raises(OSError):
                    other.bind(("127.0.0.1", port))
    finally:
        sock.close()


def test_process_a_busy_port_is_detected_and_the_next_one_taken(runtimes, tmp_path):
    with socket.socket() as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        port = busy.getsockname()[1]
        refused = runtimes(tmp_path / "a", "--port", str(port), "--port-tries", "1")
        assert refused.exit_code() == process_module.EXIT_PORT
        assert b"WebSocket server ready" not in refused.raw and b"no free port" in refused.raw
        moved = runtimes(tmp_path / "b", "--port", str(port), "--port-tries", "5")
        reported = moved.port()
        assert port < reported < port + 5 and not bindable(reported)
        moved.shutdown()
        assert moved.exit_code() == 0 and bindable(reported)


def test_process_a_client_that_breaks_off_does_not_stop_the_others_from_coming(runtimes, tmp_path):
    """A connection that is reset while it is being accepted, as by a program that is killed then: on
    Windows asyncio would stop listening, for as long as the runtime lives."""
    runtime = runtimes(tmp_path)
    port = runtime.port()
    for _ in range(500):
        with socket.socket() as sock:
            sock.settimeout(5)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("hh", 1, 0))  # a reset
            sock.connect(("127.0.0.1", port))
    with connect(f"ws://127.0.0.1:{port}", proxy=None) as ws:
        ws.send(hello())
        assert json.loads(ws.recv(5))["type"] == "welcome"
    runtime.shutdown()
    assert runtime.exit_code() == 0


# --- shutdown -------------------------------------------------------------------------------------

def test_process_shutdown_on_stdin_stops_the_session_and_closes_its_files(runtimes, tmp_path):
    runtime = runtimes(tmp_path)
    port = runtime.port()
    runtime.wait_for(": running")
    assert not bindable(port)  # the port Electron was told is the runtime's
    time.sleep(0.3)
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = runtime.record()
    assert (record["status"], record["state"]) == ("complete", "complete")
    assert record["recording"]["errors"] == []
    assert record["recording"]["files"]["samples.tsv"]["rows"]
    assert all(whole_lines(runtime.folder).values()) and bindable(port)
    events = read_log(runtime.folder / EVENTS).records
    states = [e["data"]["state"] for e in events if e["kind"] == "state"]
    assert states == ["armed", "running", "stopping", "complete"]
    # Nobody took the samples (no motion worker): the alarm the end raises is in both records
    [alarm] = record["alarms"]
    assert "the session ended without a motion client" in alarm["reason"]
    assert [e["data"]["reason"] for e in events if e["kind"] == "alarm"] == [alarm["reason"]]


def test_process_a_broken_pipe_aborts_the_session_and_closes_its_files(runtimes, tmp_path):
    runtime = runtimes(tmp_path)
    runtime.wait_for(": running")
    started = time.monotonic()
    runtime.close_pipe()  # Electron is gone
    assert runtime.exit_code() == 0
    assert time.monotonic() - started < 3  # the step-0 crash case allows 3 s
    record = runtime.record()
    assert record["status"] == "aborted" and "pipe to the runtime broke" in record["abort_reason"]
    assert record["recording"]["errors"] == [] and all(whole_lines(runtime.folder).values())


def test_process_shutdown_before_the_motion_client_aborts_the_armed_session(runtimes, tmp_path):
    runtime = runtimes(tmp_path, start="client")
    runtime.wait_for(": armed")
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = runtime.record()
    assert (record["status"], record["state"]) == ("aborted", "aborted")
    assert record["abort_reason"] == process_module.SHUTDOWN[0]


@pytest.mark.parametrize("start, state, word, status", [
    ("now", "running", "shutdown", "complete"), ("now", "running", "abort", "aborted"),
    ("client", "armed", "shutdown", "aborted")])
def test_process_the_record_says_why_the_launcher_has_ended_the_session(runtimes, tmp_path, start,
                                                                        state, word, status):
    """Who or what has ended it only the launcher knows: a window that was closed, a program that
    was quit, a screen that has gone. A session that is aborted while it runs says so twice: at once,
    when it begins to stop, and at its end."""
    runtime = runtimes(tmp_path, start=start)
    runtime.wait_for(f": {state}")
    why = "the control window was closed (窗口)"
    runtime.shutdown(f"{word}: {why}\n".encode())
    assert runtime.exit_code() == 0
    record = runtime.record()
    said = [(s["state"], s["reason"]) for s in record["states"] if s.get("reason")]
    assert (record["status"], said) == (status, [
        *([("stopping", why)] if state == "running" else []),
        *([("aborted", why)] if status == "aborted" else [])])


def test_process_waits_for_the_whole_line_of_the_launcher(runtimes, tmp_path):
    runtime = runtimes(tmp_path)
    runtime.wait_for(": running")
    runtime.proc.stdin.write(b"abort: the stimulus ")
    runtime.proc.stdin.flush()
    time.sleep(3 * process_module.PIPE_POLL_S)
    assert runtime.record()["state"] == "running"
    runtime.shutdown(b"window was minimised\n")
    assert runtime.exit_code() == 0
    assert runtime.record()["abort_reason"] == "the stimulus window was minimised"


@pytest.mark.parametrize("received, is_all, says", [
    (b"", True, None), (b"shut", True, None), (b"shutdown", False, process_module.SHUTDOWN),
    (b"shutdown\r\n", False, process_module.SHUTDOWN), (b"shutdown: \n", False, process_module.SHUTDOWN),
    (b"shutdown: a\n", False, ("a", True)), (b"abort: a b \r\nshutdown", False, ("a b", False)),
    (b"abort: a", False, None), (b"abort: a", True, ("a", False)),
    (b"abort: \xff\n", False, ("\ufffd", False))])
def test_process_the_word_of_the_launcher(received, is_all, says):
    assert process_module.word_of_the_launcher(received, is_all=is_all) == says


def test_process_the_self_deadline_ends_a_hung_shutdown_with_the_files_closed(runtimes, tmp_path):
    """The end of the session hangs (process_child.py): the process exits with code 1 at the
    deadline, its tables end with whole lines, and the record left running is marked crashed by
    the next session on the data root."""
    runtime = runtimes(tmp_path, "--shutdown-deadline-s", "1.5", child=True)
    runtime.wait_for(": running")
    time.sleep(0.3)
    started = time.monotonic()
    runtime.close_pipe()
    runtime.wait_for("end_session: hanging")
    assert runtime.exit_code() == process_module.EXIT_DEADLINE
    took = time.monotonic() - started
    assert 1.5 <= took < 4.5, took
    assert b"shutdown did not finish within 1.5 s" in runtime.raw
    assert runtime.record()["status"] == "running"
    assert all(whole_lines(runtime.folder).values())
    after = Session()
    after.configure(SIM_RIG, data_root=tmp_path, session_id="ses-after")
    after.set_task(TaskSource("declarative", "proc"))
    after.arm()
    after.abort("test over")
    assert after.crashed_sessions == [runtime.session]
    assert runtime.record()["status"] == "crashed"


def test_process_ends_without_the_interpreters_own_cleanup(tmp_path):
    """On a busy Windows that has crashed now and then, long after the session was over. All that the
    process has said is out by then."""
    cleaned = tmp_path / "cleaned"
    program = ("import atexit, pathlib, runpy, sys; atexit.register(pathlib.Path(sys.argv.pop()).touch);"
               " runpy.run_module('threemaze.runtime.process', run_name='__main__')")
    done = subprocess.run([sys.executable, "-c", program, "--rig", str(tmp_path / "gone.json"),
                           "--experiment", "x", "--world", "w", str(cleaned)],
                          cwd=REPO, capture_output=True, timeout=60)
    assert (done.returncode, cleaned.exists()) == (process_module.EXIT_USAGE, False)
    assert done.stdout.splitlines()[-1] == b'Rig: {"problems": ["The file is not there"]}'


@pytest.mark.skipif(sys.platform != "win32", reason="the priorities and the clocks of Windows")
def test_process_waits_neither_for_ordinary_programs_nor_for_its_own_threads():
    """Else its heartbeats, the samples and the valve wait on a busy computer, or while one thread of it
    is busy: that one goes on until a wait of the others ends, which Windows does in steps of 15.6 ms."""
    program = """
import asyncio, ctypes, sys, threading, time
from threemaze.runtime import process
kernel32 = ctypes.WinDLL("kernel32")
kernel32.GetCurrentProcess.restype = ctypes.c_void_p
kernel32.GetPriorityClass.argtypes = [ctypes.c_void_p]

def in_the_place_of_the_session(work, **options):
    work.close()
    waits = []
    for _ in range(50):
        began = time.perf_counter()
        threading.Event().wait(0.002)
        waits.append(time.perf_counter() - began)
    print(hex(kernel32.GetPriorityClass(kernel32.GetCurrentProcess())), sys.getswitchinterval() < 0.005,
          sorted(waits)[25] < 0.010)

asyncio.run = in_the_place_of_the_session
process.main(["--rig", "rigs/sim.json", "--experiment", "x", "--world", "w"])
"""
    done = subprocess.run([sys.executable, "-c", program], cwd=REPO, capture_output=True, timeout=60)
    assert done.stdout.split()[-3:] == [b"0x8000", b"True", b"True"], done   # above normal


# --- output and arguments -------------------------------------------------------------------------

def test_process_output_is_utf8_whatever_the_console(runtimes, tmp_path):
    """No PYTHONUTF8 or PYTHONIOENCODING: a '±' in a logged path arrives as UTF-8 (the step-0
    backend's piped output was cp1252 on Windows, plan item DPR-15a)."""
    root = tmp_path / "data ± root"
    runtime = runtimes(root)
    line = runtime.wait_for("data root")
    assert "data ± root" in line
    runtime.shutdown()
    assert runtime.exit_code() == 0
    runtime.raw.decode("utf-8")  # strict: every byte is UTF-8


def test_process_an_invalid_rig_file_exits_with_code_2(runtimes, tmp_path):
    rig = tmp_path / "rig.json"
    rig.write_text("{\"format\": \"three-maze-rig\"}", encoding="utf-8")
    runtime = runtimes(tmp_path, rig=rig)
    said = runtime.wait_for("Rig: ")
    assert runtime.exit_code() == process_module.EXIT_USAGE
    assert b"WebSocket server ready" not in runtime.raw
    assert b"cannot use the rig file" in runtime.raw
    assert json.loads(said.removeprefix("Rig: ")) == describe_file(rig)


def test_process_says_what_the_rig_file_says_before_anything_else(runtimes, tmp_path):
    """The launcher takes the settings of the picture from there: they are of the bytes that the
    session copies, whatever has become of the file since the launcher looked at it."""
    runtime = runtimes(tmp_path)
    runtime.port()
    first = runtime.raw.decode("utf-8").splitlines()[0]
    said = json.loads(first.removeprefix("Rig: "))
    assert said == describe_file(SIM_RIG, Chosen(data_root=str(tmp_path)))
    assert (said["dataRoot"], said["inFile"]) == (str(tmp_path), {"dataFolder": str(REPO / "data")})
    runtime.shutdown()
    assert runtime.exit_code() == 0


# --- the start ------------------------------------------------------------------------------------

EXAMPLES = REPO / "protocol" / "v1" / "examples"
READY = (EXAMPLES / "render.report--ready.json").read_text(encoding="utf-8")
LONG_TASKS = (EXAMPLES / "render.report--long-tasks.json").read_text(encoding="utf-8")
CLOCK = (EXAMPLES / "render.report--clock.json").read_text(encoding="utf-8")


# What the runtime says of a scene that closes its connection and gives no reason
GONE = "the scene has gone without a word, as when its window crashes (close code 1000)"


def clock(**changes):
    """The report of the frame clock, of the self-test unless `changes` says otherwise."""
    report = json.loads(CLOCK)
    report["data"].update(changes)
    return json.dumps(report)


def hello(session="ses-proc"):
    return json.dumps({"type": "hello", "t": 1, "id": "h1", "data": {
        "protocol": "three-maze/link", "version": "1.0", "role": "motion",
        "client": {"impl": "mock-worker", "version": "0.0.1"}, "session": session,
        "versions": {"electron": "44.7.0", "three": "0.169.0", "rapier3d-compat": "0.14.0"}}})


class InProcess(process_module.RuntimeProcess):
    """The runtime's steps on the test's own event loop, with the start rule it has by default."""

    def __init__(self, data_root, rig=SIM_RIG, arguments=(), **options):
        args = process_module.parse_args([
            "--rig", str(rig), "--experiment", "proc", "--world", "hallway", "--port", "0",
            "--data-root", str(data_root), "--session-id", "ses-proc", *arguments])
        super().__init__(args, load_rig(rig, chosen_by(args)), deadline_s=None, **options)

    async def until(self, state):
        while self.session is None or self.session.state.value != state:
            await asyncio.sleep(0.01)

    async def says_running(self):
        """Its samples flow before this, on a slow disk for a second: the state is recorded first."""
        while self.server.state != "running":
            await asyncio.sleep(0.001)

    async def client(self, *messages):
        """A motion client that has been welcomed and has sent these messages."""
        ws = await connect_async(self.server.url, proxy=None, compression=None)
        for message in (hello(), *messages):
            await ws.send(message)
        while self.server.motion is None:
            await asyncio.sleep(0.01)
        return ws

    def record(self):
        return json.loads((self.session.dir / SESSION_JSON).read_text(encoding="utf-8"))


# What the example of the protocol says of a clock that has not passed, and its numbers
FAILED = {"pass": False, "median_hz": 56.5, "display_hz": 60, "spread_us": 1100,
          "warnings": ["rate_differs_from_display", "interval_spread"]}
NUMBERS = ("56.5 frames per second on a display of 60 Hz, and the intervals between them vary by"
           " 1.1 ms (rate_differs_from_display, interval_spread)")


def alarms(record):
    """Those that are not about poses that are missing at the end: the clients here never send any,
    and on a busy computer others may not get to the last."""
    return [a for a in record["alarms"] if "but it was sent samples up to" not in a["reason"]]


@pytest.mark.parametrize("arguments, result, says", [
    ((), {"pass": True}, []), (("--allow-failed-clock",), {"pass": True}, []),
    (("--allow-failed-clock",), FAILED, [
        f"the frame clock did not pass its self-test: {NUMBERS}; the launcher has allowed that"
        " (--allow-failed-clock)"])], ids=["passed", "passed-anyway", "failed-and-allowed"])
def test_process_starts_the_session_when_the_stimulus_is_ready_and_its_clock_checked(
        run, tmp_path, arguments, result, says):
    """Link protocol, R2: armed waits for the motion client's ready report and for the result of
    the frame-clock self-test; no other report counts. Until then no sample flows, so that the
    animal never moves in front of a black screen. One that has failed starts it only if the
    launcher has allowed that; an alarm says so, and it is the only one, however many results fail
    later."""
    async def main():
        runtime = InProcess(tmp_path, arguments=arguments)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client()
        waited = []
        for count, report in enumerate((LONG_TASKS, READY, clock(phase="rolling")), 1):
            await ws.send(report)
            await asyncio.sleep(0.2)
            assert runtime.server.counts["render_reports"] == count
            waited.append((runtime.session.state.value, runtime.server.stream.pushed))
        await ws.send(clock(**result))
        while json.loads(await ws.recv())["type"] != "sample.batch":
            pass
        for _ in range(2):
            await ws.send(clock(**result, phase="rolling"))
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, waited, await running

    runtime, waited, code = run(main(), timeout=20)
    assert waited == [("armed", 0)] * 3 and code == 0
    record = runtime.record()
    started = {s["state"]: s["perf_ns"] for s in record["states"]}["running"]
    assert record["status"] == "complete" and started >= record["render"]["t_host_ns"]
    assert [(a["source"], a["reason"]) for a in alarms(record)] == [("render", say) for say in says]


@pytest.mark.parametrize("changes, numbers", [
    (FAILED, NUMBERS),
    ({"pass": False, "median_hz": 59.94, "display_hz": None, "spread_us": 90.4,
      "warnings": ["display_rate_unknown"]},
     "59.94 frames per second on a display of unknown rate, and the intervals between them vary by"
     " 0.09 ms (display_rate_unknown)")], ids=["too-slow", "unknown-display"])
def test_process_a_failed_clock_check_ends_the_session_before_its_first_sample(
        run, tmp_path, changes, numbers):
    """R2: the frames of the whole session would come at wrong times. Its record says what was
    measured, and so does its scene to whoever stands there."""
    async def main():
        runtime = InProcess(tmp_path)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        result = json.loads(clock(**changes))
        if result["data"]["display_hz"] is None:
            del result["data"]["display_hz"]
        ws = await runtime.client(READY, json.dumps(result))
        said = []
        with pytest.raises(ConnectionClosed):
            while True:
                said.append(json.loads(await ws.recv()))
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, said, ws.close_code, await running

    runtime, said, close_code, code = run(main(), timeout=20)
    record = runtime.record()
    reason = f"the frame clock did not pass its self-test: {numbers}"
    assert (code, record["status"], record["abort_reason"]) == (0, "aborted", reason)
    assert [s["state"] for s in record["states"]] == ["configured", "armed", "aborted"]
    assert record["recording"]["files"]["samples.tsv"]["rows"] == 0 and record["alarms"] == []
    last = [m["data"] for m in said if m["type"] == "session.state"][-1]
    assert (last["state"], last["reason"], close_code) == ("aborted", reason, 4004)


@pytest.mark.parametrize("arguments, state", [((), "aborted"),
                                              (("--allow-failed-clock",), "running")],
                         ids=["by-default", "allowed"])
def test_process_a_clock_check_that_does_not_come_has_failed(run, tmp_path, monkeypatch, arguments,
                                                             state):
    """R2: a window that draws no frames never ends its self-test. No session starts in front of it,
    unless the launcher has allowed that. Then an alarm says so, and it is the only one, also if a
    result that has failed comes after all."""
    monkeypatch.setattr(process_module, "CLOCK_CHECK_WAIT_S", 0.5)

    async def main():
        runtime = InProcess(tmp_path, arguments=arguments)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY)
        await asyncio.sleep(0.2)
        waited = runtime.session.state.value
        await runtime.until(state)
        if state == "running":
            await ws.send(clock(**FAILED))
            while runtime.server.counts["render_reports"] < 2:
                await asyncio.sleep(0.01)
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, waited, await running

    runtime, waited, code = run(main(), timeout=20)
    record = runtime.record()
    said = ("the self-test of the frame clock has given no result within 0.5 s: the window hardly"
            " draws any frames")
    assert (waited, code) == ("armed", 0)
    if state == "aborted":
        assert (record["status"], record["abort_reason"], record["alarms"]) == ("aborted", said, [])
        assert record["recording"]["files"]["samples.tsv"]["rows"] == 0
        return
    assert record["status"] == "complete"
    assert [(a["source"], a["reason"], a["data"]) for a in alarms(record)] == [
        ("render", f"{said}; the launcher has allowed that (--allow-failed-clock)",
         {"code": "frame_clock"})]


def test_process_a_clock_that_fails_later_raises_one_alarm(run, tmp_path):
    """The display falls asleep in the middle of the session, say."""
    async def main():
        runtime = InProcess(tmp_path)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, CLOCK)
        await runtime.until("running")
        for changes in ({}, FAILED, {}, FAILED):
            await ws.send(clock(**changes, phase="rolling"))
        while runtime.server.counts["render_reports"] < 6:
            await asyncio.sleep(0.01)
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, await running

    runtime, code = run(main(), timeout=20)
    record = runtime.record()
    assert (code, record["status"]) == (0, "complete")
    assert [(a["source"], a["reason"], a["data"]["phase"]) for a in alarms(record)] == [
        ("render", f"the frame clock did not pass its check: {NUMBERS}", "rolling")]


@pytest.mark.parametrize("sent", [(), (READY,), (READY, CLOCK)],
                         ids=["before-ready", "ready-while-arming", "ready-and-checked"])
def test_process_a_scene_that_goes_before_the_start_ends_the_session(run, tmp_path, monkeypatch,
                                                                     sent):
    """R5: a scene whose stimulus cannot start leaves the link without a ready report; one that is
    closed while the session is being armed has reported ready and can show nothing either. No
    other motion client may take its place (rule C3), so there is nothing to wait for."""
    monkeypatch.setattr(process_module, "CLOCK_CHECK_WAIT_S", 0.05)
    gone = threading.Event()
    arm = Session.arm

    def arm_slowly(session):
        assert gone.wait(10)
        return arm(session)

    monkeypatch.setattr(Session, "arm", arm_slowly)

    async def main():
        runtime = InProcess(tmp_path)
        running = asyncio.create_task(runtime.run())
        await runtime.until("configured")
        while runtime.server is None:
            await asyncio.sleep(0.01)
        ws = await runtime.client(*sent)
        while runtime.server.counts["render_reports"] < len(sent):
            await asyncio.sleep(0.01)
        await ws.close()
        while runtime.server.motion is not None:
            await asyncio.sleep(0.01)
        gone.set()
        await runtime.until("aborted")
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, await running

    runtime, code = run(main(), timeout=20)
    record = runtime.record()
    assert (code, record["status"], record["abort_reason"]) == (0, "aborted", GONE)
    assert [s["state"] for s in record["states"]] == ["configured", "armed", "aborted"]
    assert record["recording"]["files"]["samples.tsv"]["rows"] == 0
    assert [alarm["source"] for alarm in record["alarms"]] == ["link"]   # and none of the clock


@pytest.mark.parametrize("says, why", [
    (process_module.PIPE_BROKE, process_module.PIPE_BROKE[0]),
    (("the page has died", False), "the page has died"),
    (("the session is over", True), GONE), ((process_module.SHUTDOWN[0], False), GONE), (None, GONE)],
    ids=["is-gone", "knows-why", "shuts-down", "gives-no-reason", "says-nothing"])
def test_process_the_launcher_says_what_is_behind_a_lost_picture(run, tmp_path, monkeypatch, says, why):
    """Whoever kills three-maze ends its window too, and the connection of the scene breaks some
    0.1 s before the pipe of the launcher does: the record is to name what was behind it. Until then
    everybody hears what was seen on the link."""
    monkeypatch.setattr(process_module, "LAUNCHER_WAIT_S", 30 if says else 0.1)

    async def main():
        runtime = InProcess(tmp_path)
        runtime.hears_launcher = True
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, CLOCK)
        await runtime.until("running")
        await ws.close()
        while not runtime.picture_lost:
            await asyncio.sleep(0.01)
        if says is None:
            await runtime.until("aborted")
        else:
            await asyncio.sleep(0.2)   # the devices are closed by then, and the runtime waits for a word
        runtime.request_shutdown(says or process_module.SHUTDOWN)
        return runtime, await running

    runtime, code = run(main(), timeout=20)
    record = runtime.record()
    assert (code, record["status"], record["abort_reason"]) == (0, "aborted", why)
    assert [(s["state"], s["reason"]) for s in record["states"][-2:]] == [("stopping", GONE),
                                                                         ("aborted", why)]


@pytest.mark.parametrize("beats", [20, 27, 34, 41])   # at any moment between two looks at the pipe
def test_process_a_launcher_that_crashes_with_its_window_is_what_the_record_names(
        runtimes, tmp_path, beats):
    """The window goes with it, and its connection may end before the pipe is seen to be broken."""
    runtime = runtimes(tmp_path, start="client")
    ws = connect(f"ws://127.0.0.1:{runtime.port()}", proxy=None, compression=None)
    ws.send(hello())
    runtime.wait_for(": running")
    for _ in range(beats):
        ws.recv(timeout=5)
    ws.socket.close()
    runtime.close_pipe()
    assert runtime.exit_code() == 0
    record = runtime.record()
    assert (record["status"], record["abort_reason"]) == ("aborted", process_module.PIPE_BROKE[0])


@pytest.mark.parametrize("first", ["shutdown", "loss"])
@pytest.mark.parametrize("hears_launcher", [False, True])
def test_process_what_came_first_ends_the_session(run, tmp_path, first, hears_launcher):
    """The launcher ends the session and closes its window: a loss that the loop learns of before it
    has seen the shutdown changes nothing. Or the scene crashes, and the launcher, which sees that,
    shuts the runtime down: the session has lost its picture, and is not complete."""
    async def main():
        runtime = InProcess(tmp_path)
        runtime.hears_launcher = hears_launcher
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, CLOCK)
        await runtime.until("running")
        if first == "shutdown":
            runtime.request_shutdown(process_module.SHUTDOWN)       # both in one turn of the loop
        runtime.on_link_picture_lost(runtime.server, GONE)
        if first == "loss":
            await asyncio.sleep(0.01)
            runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        await ws.close()
        return runtime.record()

    record = run(main(), timeout=30)
    end = next(s for s in record["states"] if s["state"] in ("stopping", "aborted"))
    assert (record["status"], end["reason"]) == (
        ("complete", process_module.SHUTDOWN[0]) if first == "shutdown" else ("aborted", GONE))


def test_process_a_ball_that_the_session_has_stopped_is_not_silent(run, tmp_path, monkeypatch):
    """The devices are closed while the launcher may still say what was behind the lost picture. The
    record would put it on the ball."""
    monkeypatch.setattr(process_module, "LAUNCHER_WAIT_S", 1.5)   # the ball may be silent for 1 s

    async def main():
        runtime = InProcess(tmp_path)
        runtime.hears_launcher = True
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, CLOCK)
        await runtime.until("running")
        await ws.close()
        while not runtime.picture_lost:
            await asyncio.sleep(0.01)
        before = len(runtime.session.alarms)
        await runtime.until("aborted")
        # On a slow computer a sample may have come just before the scene went, and not be sent any more
        after = [alarm["reason"] for alarm in runtime.session.alarms[before:]
                 if "never sent" not in alarm["reason"]]
        runtime.request_shutdown(process_module.SHUTDOWN)
        await running
        return after

    assert run(main(), timeout=20) == []


def test_process_a_picture_that_stands_still_ends_the_session(run, tmp_path, monkeypatch):
    """R5: the page hangs, or its window is minimised and draws now and then. The motion worker goes
    on and so would the task, in front of an animal that sees the same picture all the time."""
    for module in (telemetry, link_server):
        monkeypatch.setattr(module, "FRAMES_SILENT_S", 0.5)

    def drawn(first, n):
        return json.dumps({"type": "render.report", "t": 3, "data": {
            "kind": "frames", "time_origin_us": 1, "world": "hallway",
            "frames": [frame_record(first + k, 0, 0) for k in range(n)]}})

    async def main():
        runtime = InProcess(tmp_path)
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        ws = await runtime.client(READY, CLOCK)
        await runtime.until("running")
        for batch in range(20):                              # for a second, as it should be
            await ws.send(drawn(3 * batch, 3))
            await asyncio.sleep(0.05)
        before = runtime.session.state.value
        with contextlib.suppress(ConnectionClosed):
            for index in range(60, 1000):
                await ws.send(drawn(index, 1))
                await asyncio.sleep(0.1)
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, before, await running

    runtime, before, code = run(main(), timeout=20)
    record = runtime.record()
    said = ("the scene has reported fewer than 10 frames in 0.5 s: its picture stands still, or its window"
            " is hidden")
    assert (before, code, record["status"], record["abort_reason"]) == ("running", 0, "aborted", said)
    assert [(a["source"], a["reason"]) for a in alarms(record)] == [("link", said)]


def test_process_a_scene_that_comes_too_late_hears_why_there_is_no_session(run, tmp_path):
    """Arming fails within milliseconds, before the window has loaded: here because the launcher
    gives a session the name of one that lies there already. Whoever stands at the rig reads the
    reason on the screen. Of a session that is complete, it says that."""
    async def refused(runtime):
        ws = await connect_async(runtime.server.url, proxy=None, compression=None)
        await ws.send(hello())
        error = json.loads(await ws.recv())["data"]
        await ws.wait_closed()
        return error["code"], error["message"], ws.close_code

    async def session(at_the_end):
        runtime = InProcess(tmp_path, arguments=("--start", "now"))
        running = asyncio.create_task(runtime.run())
        while runtime.server is None:
            await asyncio.sleep(0.01)
        await runtime.until(at_the_end if at_the_end == "aborted" else "running")
        if at_the_end == "complete":
            await runtime.end_session("test over", graceful=True)
        while runtime.server.state != at_the_end:
            await asyncio.sleep(0.01)
        answer = await refused(runtime)
        runtime.request_shutdown(process_module.SHUTDOWN)
        return answer, await running

    async def main():
        return [await session(state) for state in ("complete", "aborted")]

    first, second = run(main(), timeout=20)
    assert first == (("session_mismatch", "the session is complete", 4005), 0)
    assert second == ((
        "session_mismatch", "the session is aborted: arming failed: the data root has a session"
        " 'ses-proc' already; a new session needs an id of its own", 4005), 0)
    assert [folder.name for folder in tmp_path.iterdir()] == ["ses-proc"]


def test_process_starts_the_session_when_the_motion_worker_connects(runtimes, tmp_path):
    runtime = runtimes(tmp_path, start="client")
    port = runtime.port()
    runtime.wait_for(": armed")
    time.sleep(0.5)
    assert runtime.record()["state"] == "armed"  # nobody to take the samples yet
    # max_queue: with 16 messages waiting, the client would stop reading and miss the runtime's close
    with connect(f"ws://127.0.0.1:{port}", proxy=None, compression=None, max_queue=None) as ws:
        ws.send(hello(runtime.session))
        samples = 0
        deadline = time.monotonic() + 10
        while samples == 0 and time.monotonic() < deadline:
            message = json.loads(ws.recv(timeout=5))
            if message["type"] == "sample.batch":
                samples += len(message["data"]["samples"])
        assert samples > 0
        runtime.wait_for(": running")
        runtime.shutdown()
        assert runtime.exit_code() == 0
    assert runtime.record()["status"] == "complete"


# --- more exit paths ------------------------------------------------------------------------------

def test_process_a_world_that_is_not_an_id_exits_with_code_2(runtimes, tmp_path):
    runtime = runtimes(tmp_path, "--world", "not an id")
    assert runtime.exit_code() == process_module.EXIT_USAGE
    assert b"WebSocket server ready" not in runtime.raw and b"Traceback" not in runtime.raw
    assert b"cannot serve the session: world 'not an id'" in runtime.raw
    assert not (tmp_path / runtime.session).exists()


def test_process_an_end_that_is_to_come_at_once_does_so_whoever_else_asks_for_it():
    """An operator ends the session, and in the same moment the task is through: that would have the
    end wait for its last reward."""
    args = process_module.parse_args(["--rig", str(SIM_RIG), "--experiment", "proc", "--world",
                                      "hallway"])
    for ends, at_once in (((True, False), True), ((False, True), True), ((False, False), False)):
        runtime = process_module.RuntimeProcess(args, rig=None)
        runtime._wake = threading.Event()
        for one in ends:
            runtime._end_session_with("why", graceful=True, at_once=one)
        assert runtime.ends_at_once == at_once


def test_process_at_the_deadline_the_session_closes_its_files_then_the_process_exits(
        monkeypatch, capfd):
    """What the deadline does, in the test's process: close the valve, if there is one yet, then the
    session's files (through the recorder, or without one while the session is being armed), waiting
    at most EMERGENCY_CLOSE_S (the writer holds about the last second of lines), then exit with code
    1, also when the close fails or the valve hangs. The hung shutdown above cannot tell the close
    happened: the writer flushes on its own while the event loop hangs."""
    class Exited(BaseException):
        pass

    def exit_now(code):
        raise Exited(code)

    closed = []

    class Files:
        def close(self, timeout_s=None):
            closed.append(timeout_s)
            if len(closed) > 1:
                raise OSError("the disk is gone")

    class Valve:
        def close(self):
            closed.append("valve")
            time.sleep(60)

    monkeypatch.setattr(process_module.os, "_exit", exit_now)
    monkeypatch.setattr(process_module, "EMERGENCY_CLOSE_S", 0.1)
    args = process_module.parse_args(["--rig", str(SIM_RIG), "--experiment", "proc", "--world",
                                      "hallway"])
    runtime = process_module.RuntimeProcess(args, rig=None, deadline_s=2.5)
    for session in ({"recorder": Files(), "water": Valve()},
                    {"recorder": None, "files": Files(), "water": None}):
        runtime.session = type("FakeSession", (), session)()
        with pytest.raises(Exited) as exited:
            runtime.deadline_reached()
        assert exited.value.args == (process_module.EXIT_DEADLINE,)
    assert closed == ["valve", 0.1, 0.1]
    assert capfd.readouterr().err.count("shutdown did not finish within 2.5 s; exiting") == 2
