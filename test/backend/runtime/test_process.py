"""The rig runtime's process (plan item DPR-06c; threemaze/runtime/process.py): the port report
from a real bind, shutdown on "shutdown" from stdin and on a broken pipe with the session's files
closed, the self-deadline, UTF-8 output, and the start of the session when the motion worker
connects. Each test runs the process as Electron does (stdin, stdout and stderr pipes,
THREEMAZE_PARENT_PIPE=1, no console window), on the simulated rig, on a free port (never the
end-to-end bench's 8765 or 8795). The five Electron cases are test/e2e's scenario lifecycle_v1.
"""
import json
import os
import queue
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from websockets.sync.client import connect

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
                 start="now"):
        self.data_root = Path(data_root)
        self.session = session
        program = [str(CHILD)] if child else ["-m", "threemaze.runtime.process"]
        args = [sys.executable, *program, "--rig", str(rig), "--experiment", "proc",
                "--world", "hallway", "--data-root", str(data_root), "--session-id", session,
                "--start", start, *extra]
        if not any(a == "--port" for a in extra):
            args += ["--port", "0"]
        env = {k: v for k, v in os.environ.items()
               if not k.upper().startswith("THREEMAZE_") and k.upper() not in
               ("PYTHONUTF8", "PYTHONIOENCODING")}
        env["THREEMAZE_PARENT_PIPE"] = "1"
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

    def shutdown(self):
        self.proc.stdin.write(b"shutdown")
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


@pytest.fixture
def runtimes():
    started = []

    def start(*args, **kwargs):
        runtime = Runtime(*args, **kwargs)
        started.append(runtime)
        return runtime
    yield start
    for runtime in started:
        runtime.kill()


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
    assert runtime.exit_code() == process_module.EXIT_USAGE
    assert b"WebSocket server ready" not in runtime.raw
    assert b"cannot use the rig file" in runtime.raw


# --- the start ------------------------------------------------------------------------------------

def test_process_starts_the_session_when_the_motion_worker_connects(runtimes, tmp_path):
    runtime = runtimes(tmp_path, start="client")
    port = runtime.port()
    runtime.wait_for(": armed")
    time.sleep(0.5)
    assert runtime.record()["state"] == "armed"  # nobody to take the samples yet
    hello = {"type": "hello", "t": 1, "id": "h1", "data": {
        "protocol": "three-maze/link", "version": "1.0", "role": "motion",
        "client": {"impl": "mock-worker", "version": "0.0.1"}, "session": runtime.session,
        "versions": {"electron": "44.7.0", "three": "0.169.0", "rapier3d-compat": "0.14.0"}}}
    with connect(f"ws://127.0.0.1:{port}", proxy=None, compression=None) as ws:
        ws.send(json.dumps(hello))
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


def test_process_at_the_deadline_the_recorder_closes_its_files_then_the_process_exits(
        monkeypatch, capfd):
    """What the deadline does, in the test's process: close the recorder's files, waiting at most
    EMERGENCY_CLOSE_S (the writer holds about the last second of lines), then exit with code 1,
    also when the close fails. The hung shutdown above cannot tell the close happened: the writer
    flushes on its own while the event loop hangs."""
    class Exited(BaseException):
        pass

    def exit_now(code):
        raise Exited(code)

    closed = []

    class Recorder:
        def close(self, timeout_s=None):
            closed.append(timeout_s)
            if len(closed) > 1:
                raise OSError("the disk is gone")

    monkeypatch.setattr(process_module.os, "_exit", exit_now)
    args = process_module.parse_args(["--rig", str(SIM_RIG), "--experiment", "proc", "--world",
                                      "hallway"])
    runtime = process_module.RuntimeProcess(args, rig=None, deadline_s=2.5)
    runtime.session = type("FakeSession", (), {"recorder": Recorder()})()
    for _ in range(2):
        with pytest.raises(Exited) as exited:
            runtime.deadline_reached()
        assert exited.value.args == (process_module.EXIT_DEADLINE,)
    assert closed == [process_module.EMERGENCY_CLOSE_S] * 2
    assert capfd.readouterr().err.count("shutdown did not finish within 2.5 s; exiting") == 2
