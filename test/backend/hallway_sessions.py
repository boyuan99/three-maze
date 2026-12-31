"""Whole sessions of an experiment file without a rig, for test_hallway_sessions.py.

trace_session() runs the backend's own BackendServer between stand-ins: a Teensy that streams once it
has got the init line, the NI-DAQ card, a disk that keeps nothing, and a scene window that answers
samples as src/scenes/serial/PythonCustomScene.vue does. The event loop never waits, it moves its
clock to the next timer: a session of 12 s takes about 0.1 s and is the same in every run.

A trace is everything the experiment lets out, in order, one line of text each with its time in ms:
the messages to the window, the rows and flushes of the data file, the log (INFO and above), what it
prints, and the calls to the serial port and the DAQ task.

To see what a change did to a session, compare the traces of two versions of backend/ and
experiments/: those of a commit, and those of the working tree if no commit is given.

    python test/backend/hallway_sessions.py hallway02 falls HEAD > before.txt
    python test/backend/hallway_sessions.py hallway02 falls > after.txt

--record writes hallway_sessions.json, the digests the test compares with, from the working tree. Do
that only after a change of behaviour that is meant.
"""
import asyncio
import builtins
import contextlib
import hashlib
import importlib
import io
import json
import logging
import os
import selectors
import subprocess
import sys
import tempfile
import zipfile
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import nidaqmx
import nidaqmx.constants  # noqa: F401  (loaded here, not by the first session)
import pytest
import serial

REPO = Path(__file__).resolve().parents[2]
RECORDED = Path(__file__).with_name("hallway_sessions.json")
TOKEN = "the operator's token"
EXPERIMENTS = ("hallway01", "hallway02", "hallway04")
os.environ["THREEMAZE_DATA_DIR"] = r"D:\three-maze-data"  # the same in every trace, whoever makes it

# ---------------------------------------------------------------------------------------------
# Scenarios
# ---------------------------------------------------------------------------------------------


def straight(counts):
    """A motion: sample number -> its counts x, forward and theta, and the lick signal. Straight
    ahead with licks now and then; 48 counts are 33.5 units/s, so a trial ends about every 2 s."""
    return lambda k: (0, counts, 0, int(k % 40 < 3))


def turning(k):
    """Back and forth, with turns, side steps, licks and speeds beyond the limit."""
    if k % 97 == 0:
        return -400, 500, 0, 0
    forward = 30 + k * 7 % 40
    turn = (1, 0.25, 0, -0.25, -1, 0)[k // 9 % 6]
    return (k % 11 - 5) * 0.75, forward if k % 200 < 120 else -forward, turn, int(k % 7 == 0)


# Times are in s after the opening of the scene; the experiment sends the init line at 2 s and has
# loaded at 2.5 s. Periods are (from, to).
DEFAULTS = dict(
    config={},          # config of experiment_register; the scene window sends an empty one
    seconds=11.0,       # when the session ends
    end="close",        # close: the scene is closed; crash: its window is gone without a word;
                        # quit: the backend shuts down; quit_in_pulse: with the valve open
    scenes=1,           # how many times the scene is opened, one after the other
    windows=1,          # how many windows show it at once
    motion=straight(48),
    period_ms=50,       # between two samples
    odd_lines=False,    # other lines between the samples
    unplugged=None,     # when the port starts to fail
    port="ok",          # or missing
    daq="ok",           # or missing, or refuses: it takes no voltage
    folder="ok",        # or missing
    fps=60,             # frames per second of the window
    delay_ms=0,         # how late the backend's messages reach it
    stalls=(),          # periods without a frame
    falls=(),           # periods in which the player is off the floor's edge
    fall_step=0.9,      # by how much its height changes per frame then
)

# At 7.5 units/s the player moves 0.125 per frame and stands exactly on 30.125 at the end of a trial
ALL_KEYS = {"trialEndY": 30.125, "playerRadius": 0.4, "playerHeight": 1.5, "maxVelocity": 7.5,
            "waterVoltage": 4.0, "waterDurationMs": 120, "port": "COM7", "baudRate": 57600,
            "daqDevice": "Dev2", "daqChannel": "ao1"}

SCENARIOS = {
    "running": dict(motion=turning, seconds=20.0),
    # two short falls, one that times out, one past the end of the trial
    "falls": dict(falls=((3, 3.6), (5, 5.05), (7, 13), (17, 21)), seconds=24.0),
    # slowly through the heights at which a fall starts and ends
    "edge": dict(falls=((3, 3.32), (5, 5.7), (7.5, 9.5)), fall_step=0.01, seconds=14.0),
    "config": dict(config=ALL_KEYS, falls=((9, 9.5),), seconds=16.0),
    "no_daq": dict(daq="missing", seconds=6.0),
    "daq_refuses": dict(daq="refuses", seconds=6.0),
    "no_port": dict(port="missing", seconds=1.0),
    "no_folder": dict(folder="missing", seconds=4.0),
    "unplugged": dict(unplugged=6.0, seconds=6.02),
    "odd_lines": dict(odd_lines=True, seconds=9.0),
    "slow_window": dict(fps=15, delay_ms=30, stalls=((5, 5.4), (8, 9.5)), falls=((12, 12.5),),
                        motion=straight(160), seconds=15.0),
    "250_hz": dict(period_ms=4, falls=((3.2, 3.4),), seconds=7.0),
    "1000_hz": dict(period_ms=1, stalls=((3, 3.5),), seconds=5.5),
    "window_crash": dict(end="crash", falls=((5.5, 9),), seconds=6.0),
    "quit": dict(end="quit", seconds=7.0),
    "quit_while_loading": dict(end="quit", seconds=2.2),
    "quit_in_pulse": dict(end="quit_in_pulse", seconds=5.0),
    "two_scenes": dict(scenes=2, seconds=6.0),
    "two_windows": dict(windows=2, falls=((3, 3.6),), seconds=8.0),
}

# Lines that are not samples: banners, a separator, nothing, too few fields, a field that is no
# number, bytes that are no text, a fraction where a count belongs
ODD_LINES = [b"[INFO] sensor ok\r\n", b"Time(us),A_X\r\n", b"--- end ---\r\n", b"\r\n", b"123,4,5\r\n",
             b"x1,2,3,4,5,6,7,8,9,10,11,12,13\r\n", b"1,2,3,4,5,6,7,8,oops,10,11,12,13\r\n",
             b"\xff\xfe\xfa,1,2\r\n", b"1,2,3,4,5,6,7,8,9,10,1.5,12,13\r\n"]


# ---------------------------------------------------------------------------------------------
# Virtual time
# ---------------------------------------------------------------------------------------------

class VirtualTimeLoop(asyncio.SelectorEventLoop):
    """An event loop whose clock jumps to the next timer instead of waiting for it."""

    class Selector(selectors.SelectSelector):
        loop = None

        def select(self, timeout=None):
            assert timeout is not None, "the session is stuck: nothing is due"
            self.loop.now += max(timeout, 0)
            return []

    def __init__(self):
        self.now = 0.0
        selector = self.Selector()
        selector.loop = self
        super().__init__(selector)
        self._clock_resolution = 1e-9  # timers run one by one, not all those of the next 15.6 ms

    def time(self):
        return self.now

    def run_in_executor(self, executor, function, *args):
        """At once: a thread would take its time beside a clock that jumps."""
        done = self.create_future()
        try:
            done.set_result(function(*args))
        except Exception as e:
            done.set_exception(e)
        return done


def now():
    return asyncio.get_running_loop().time()


class VirtualDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 1, 2, 3, 4, 5) + timedelta(seconds=now())


# ---------------------------------------------------------------------------------------------
# The rig
# ---------------------------------------------------------------------------------------------

class Rig:
    """One scenario's options, and the trace that all stand-ins write to."""

    def __init__(self, options):
        self.__dict__.update(DEFAULTS, **options)
        self.trace = []
        self.opened = 0.0           # when the scene was opened
        self.valve_open_at = None   # since when the DAQ output is up; None at 0 V
        self._printed = ""

    def note(self, kind, *parts):
        self.trace.append(f"{now() * 1000:.3f} {kind} {' '.join(map(str, parts))}")

    def period(self, periods):
        """The end of the period that it is now, or None."""
        t = now() - self.opened
        return next((self.opened + end for begin, end in periods if begin <= t < end), None)

    def write(self, text):
        """As sys.stdout."""
        *lines, self._printed = (self._printed + text).split("\n")
        for line in lines:
            self.note("print", line)

    def flush(self):
        pass

    def makedirs(self, name, *args, **kwargs):
        """As os.makedirs and os.mkdir."""
        self.note("folder", name, args, kwargs)
        if self.folder == "missing":
            raise FileNotFoundError(3, "The system cannot find the path specified", "D:\\")


class LogLines(logging.Handler):
    """Notes what the experiment files log, INFO and above, while it is entered."""

    def __init__(self, rig):
        super().__init__()
        self._rig, self._logger = rig, logging.getLogger("experiments")

    def __enter__(self):
        self._before = self._logger.level, self._logger.propagate
        self._logger.setLevel(logging.INFO)
        self._logger.propagate = False
        self._logger.addHandler(self)

    def __exit__(self, *exc_info):
        self._logger.removeHandler(self)
        level, self._logger.propagate = self._before
        self._logger.setLevel(level)

    def emit(self, record):
        self._rig.note("log", record.name, record.levelname, record.getMessage())


class Teensy:
    """serial.Serial with the device behind it."""

    def __init__(self, rig, **settings):
        rig.note("serial", "open", settings)
        if rig.port == "missing":
            raise serial.SerialException(f"could not open port {settings['port']!r}: not found")
        self.port, self.is_open = settings["port"], True
        self._rig, self._start, self._sent, self._lines = rig, None, 0, []

    def write(self, data):
        if not self.is_open:
            raise serial.PortNotOpenError()
        self._rig.note("serial", "write", data)
        self._start = now()
        return len(data)

    @property
    def in_waiting(self):
        rig, period_us = self._rig, self._rig.period_ms * 1000
        if not self.is_open or (rig.unplugged and now() - rig.opened >= rig.unplugged):
            raise serial.SerialException("ClearCommError failed")
        while self._start is not None and self._start + (self._sent + 1) * period_us / 1e6 <= now() + 1e-9:
            self._sent += 1
            k = self._sent
            x, forward, theta, lick = rig.motion(k)
            line = (f"{k * period_us},{x},{forward},{period_us},{x},{forward},{period_us},"
                    f"{x},{forward},{theta},{lick},0,{k}\r\n").encode()
            if rig.odd_lines and k % 6 == 0:
                self._lines.append(ODD_LINES[k // 6 % len(ODD_LINES)])
            # Now and then a line arrives in two parts, and readline() returns the first part alone
            self._lines += [line[:30], line[30:]] if rig.odd_lines and k % 70 == 0 else [line]
        return sum(map(len, self._lines))

    def readline(self):
        return self._lines.pop(0) if self._lines else b""

    def close(self):
        self._rig.note("serial", "close")
        self.is_open = False


class AnalogOutput:
    """nidaqmx.Task. Like the real one it refuses a write once it is closed."""

    def __init__(self, rig):
        rig.note("daq", "create")
        if rig.daq == "missing":
            raise RuntimeError("Could not find an installation of NI-DAQmx")

        class Timing:
            def __setattr__(self, name, value):
                rig.note("daq", name, value)

        self._rig, self._closed, self.timing = rig, False, Timing()
        self.ao_channels = SimpleNamespace(
            add_ao_voltage_chan=lambda *args, **kwargs: rig.note("daq", "channel", args, kwargs))

    def write(self, data, auto_start=None):
        if self._closed:
            raise RuntimeError("Task specified is invalid or does not exist")
        self._rig.note("daq", "write", data, auto_start)
        if self._rig.daq == "refuses" and data[0] > 0:
            raise RuntimeError("Attempted writing analog data that is too large or too small")
        self._rig.valve_open_at = now() if data[0] > 0 else None

    def close(self):
        self._rig.note("daq", "close")
        self._closed = True


class DataFile:
    """What open() returns for a file to write; the text stays in memory."""

    def __init__(self, rig, path, *args, **kwargs):
        rig.note("data", "open", path, args, kwargs)
        self._rig, self._file = rig, io.TextIOWrapper(io.BytesIO(), **{"encoding": "ascii", **kwargs})

    def write(self, text):
        self._file.write(text)
        self._rig.note("data", "row", repr(text))

    def flush(self):
        self._file.flush()
        self._rig.note("data", "flush")

    def close(self):
        self._file.close()
        self._rig.note("data", "close")

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        self.close()


class SceneWindow:
    """The page of the scene as the backend sees it: its end of the WebSocket and its frames.

    It works with numbers rounded to 6 decimals, as they stand in the trace: the last bits of a sine
    depend on the processor and must not add up.
    """
    remote_address = ("127.0.0.1", 50000)

    def __init__(self, rig):
        self._rig, self._to_backend, self._replies = rig, asyncio.Queue(), {}
        self._on_the_way = deque()  # what the backend has sent and the page has not got yet
        self._closed = asyncio.Event()
        self._sample = self._confirm = None  # the newest of each; the next frame takes them
        self._x = self._z = self._heading = self._vx = self._vz = 0.0
        self._y = 0.5

    # What BackendServer uses of a connection
    async def wait_closed(self):
        await self._closed.wait()

    async def send(self, text):
        message = json.loads(text, parse_float=lambda digits: round(float(digits), 6) + 0.0)
        if message["type"] != "connected":
            self._rig.note("window", json.dumps(message))
            self._on_the_way.append(message)
            asyncio.get_running_loop().call_later(self._rig.delay_ms / 1000, self._receive)

    def __aiter__(self):
        return self

    async def __anext__(self):
        text = await self._to_backend.get()
        if text is None:
            raise StopAsyncIteration
        return text

    # What the page does
    def post(self, kind, data, request_id=None):
        self._to_backend.put_nowait(json.dumps({"type": kind, "data": data, "requestId": request_id}))

    async def request(self, kind, data):
        reply = self._replies[kind] = asyncio.get_running_loop().create_future()
        self.post(kind, data, request_id=kind)
        return await reply

    def close(self):
        self._to_backend.put_nowait(None)
        self._closed.set()

    def _receive(self):
        # The oldest one, whichever timer runs: asyncio runs those of the same moment in any order, a
        # WebSocket keeps the order of its messages
        message = self._on_the_way.popleft()
        if message.get("requestId"):
            self._replies.pop(message["requestId"]).set_result(message)
        elif message["type"] == "serial_data":
            self._sample = message["data"]
        elif message["type"] == "position_confirm":
            self._confirm = message["data"]

    async def draw(self):
        start, n = now(), 0
        while True:
            n += 1
            await asyncio.sleep(max(start + n / self._rig.fps - now(), 0))
            if stalled_until := self._rig.period(self._rig.stalls):
                await asyncio.sleep(stalled_until - now())
            self._frame()
            if n % 300 == 0:  # the backend keeps these reports beside the experiment's data file
                self.post("renderer_status", {"level": "info", "kinds": [], "message": "Frame clock OK"})

    def _frame(self):
        sample, self._sample = self._sample, None
        confirm, self._confirm = self._confirm, None
        if sample:
            self._vx, self._vz = sample["velocity"]["x"], sample["velocity"]["z"]
            self._heading += sample["deltaTheta"]
        if confirm and confirm.get("action") == "set":
            self._x, self._y, self._z = confirm["x"], confirm["y"], confirm["z"]
            self._heading = confirm["theta"]
            self._vx = self._vz = 0.0
            sample = None
        self._x += self._vx / 60
        self._z += self._vz / 60
        if self._rig.period(self._rig.falls):
            self._y = max(self._y - self._rig.fall_step, -40.0)
        else:
            self._y = min(self._y + self._rig.fall_step, 0.5)
        if sample:
            self.post("position_update", {"seq": sample["seq"], "x": self._x, "y": self._y, "z": self._z,
                                          "theta": self._heading})


# ---------------------------------------------------------------------------------------------
# A session
# ---------------------------------------------------------------------------------------------

def running_state(experiment):
    """The state of an experiment that runs, else None."""
    return experiment.get_state() if getattr(experiment, "is_active", True) else None


async def run_scene(rig, server, filename, beside=None):
    """A scene from its opening to its end, and what happens beside it (control_window.py)."""
    rig.opened = now()
    companion = asyncio.create_task(beside(server, rig)) if beside else None
    windows = [SceneWindow(rig) for _ in range(rig.windows)]
    clients = [asyncio.create_task(server.handle_client(window)) for window in windows]
    frames = [asyncio.create_task(window.draw()) for window in windows]
    registrations = []
    for window in windows:
        window.post("connect", {"clientId": "three-maze-renderer"})
        registrations.append(asyncio.create_task(
            window.request("experiment_register", {"filename": filename, "config": rig.config})))

    await asyncio.sleep(rig.seconds)
    experiment = server.active_experiment
    if experiment:
        rig.note("state", json.dumps(running_state(experiment)))
    if rig.end == "quit_in_pulse":
        experiment.reward_ms = lambda: 70  # some tasks give less than 20 ms, or nothing straight ahead
        pulse, patience = None, now() + 5
        while rig.valve_open_at is None or now() - rig.valve_open_at < 0.02:
            if pulse is None and now() > patience:  # in this maze a trial does not end straight ahead
                pulse = asyncio.create_task(experiment._deliver_water())
            await asyncio.sleep(0.001)
    if rig.end.startswith("quit"):  # what BackendServer.start() does then
        server._shutting_down = True
        await server._release_session("backend shutdown")
        await asyncio.sleep(1.0)
    for window in windows:
        if rig.end == "close":
            for kind in ("experiment_unregister", "experiment_stop", "disconnect"):
                window.post(kind, {})
        window.close()
    await asyncio.gather(*registrations, *clients)
    for task in frames:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    if experiment:
        rig.note("state", json.dumps(experiment.get_state()), running_state(experiment),
                 await experiment.process_position_update({"seq": 1, "x": 1, "y": 2, "z": 3, "theta": 4}))
    if companion:
        await companion


def trace_session(filename, root=REPO, beside=None, **options):
    """The trace of a session with <root>/experiments/<filename>; options: see DEFAULTS. The coroutine
    beside(server, rig), if there is one, runs with each scene, which waits for its end."""
    from backend.src import main

    rig = Rig(options)
    real_open = builtins.open

    def open_(path, mode="r", *args, **kwargs):
        if mode.strip("bt") == "r":
            return real_open(path, mode, *args, **kwargs)
        return DataFile(rig, path, mode, *args, **kwargs)

    async def run():
        server = main.BackendServer(host="localhost", port=0)  # never started: it gets its clients here
        load = server.experiment_loader.load_experiment

        def load_with_virtual_clock(*args):
            cls = load(*args)
            for base in cls.__mro__[:-1]:
                patch.setattr(sys.modules[base.__module__], "datetime", VirtualDatetime, raising=False)
            return cls

        server.experiment_loader.load_experiment = load_with_virtual_clock
        async with asyncio.timeout(100):
            for _ in range(rig.scenes):
                await run_scene(rig, server, filename, beside)

    with (pytest.MonkeyPatch.context() as patch, LogLines(rig),
          asyncio.Runner(loop_factory=VirtualTimeLoop) as runner):
        patch.chdir(root)  # ExperimentLoader looks for ./experiments
        patch.setenv("THREEMAZE_OPERATOR_TOKEN", TOKEN)
        for module in (main, sys.modules.get("backend.src.operator_console")):
            if module:  # an older commit has none
                patch.setattr(module, "time", SimpleNamespace(time=lambda: 1_767_323_045 + now(), monotonic=now))
        with contextlib.suppress(ImportError):  # an older commit has none
            # Before the experiment is loaded: a later change of what all experiments share is told as one of its own
            patch.setattr(importlib.import_module("backend.src.hallway_base"), "datetime", VirtualDatetime)
        patch.setattr(serial, "Serial", lambda **settings: Teensy(rig, **settings))
        patch.setattr(nidaqmx, "Task", lambda: AnalogOutput(rig))
        for module, name, stand_in in ((os, "makedirs", rig.makedirs), (os, "mkdir", rig.makedirs),
                                       (builtins, "open", open_), (io, "open", open_)):  # pathlib's
            patch.setattr(module, name, stand_in)
        patch.setattr(sys, "stdout", rig)
        runner.run(run())
    return rig.trace


def left_open(trace):
    """The openings of the valve that the next write to the DAQ does not end. Whoever opens it closes
    it again: the 0 V that ends every session may come half an hour later."""
    writes = [line for line in trace if " daq write " in line]
    return [write for write, after in zip(writes, [*writes[1:], ""])
            if " daq write [0.0] " not in write and " daq write [0.0] " not in after]


# ---------------------------------------------------------------------------------------------
# Digests, and the command line
# ---------------------------------------------------------------------------------------------

BLOCK = 50  # lines per digest


def digests(trace):
    """The number of lines, and a digest of every BLOCK of them to say where two traces part."""
    blocks = ("\n".join(trace[i:i + BLOCK]) for i in range(0, len(trace), BLOCK))
    return [str(len(trace)), *(hashlib.sha256(block.encode()).hexdigest()[:8] for block in blocks)]


def main():
    logging.basicConfig(handlers=[logging.NullHandler()])  # keep the backend's own log out of the output
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        # Compile the sources anew: Python takes a .pyc for current when only the file's size and the
        # second of its last change agree, which an edit such as 70 -> 71 can leave as they were
        sys.pycache_prefix = str(Path(folder, "pycache"))
        if sys.argv[1:] == ["--record"]:
            sys.path.insert(0, str(REPO))
            recorded = {
                f"{name} {scenario}": " ".join(digests(trace_session(f"{name}_experiment.py", **options)))
                for scenario, options in SCENARIOS.items() for name in EXPERIMENTS}
            RECORDED.write_text(json.dumps(recorded, indent=1) + "\n", encoding="utf-8", newline="\n")
            return
        name, scenario, *commit = sys.argv[1:]
        root = REPO
        if commit:
            archive = subprocess.run(["git", "archive", "--format=zip", *commit, "backend", "experiments"],
                                     cwd=REPO, check=True, stdout=subprocess.PIPE).stdout
            root = Path(folder, "commit")
            zipfile.ZipFile(io.BytesIO(archive)).extractall(root)
        sys.path.insert(0, str(root))
        trace = trace_session(f"{name}_experiment.py", root, **SCENARIOS[scenario])
    sys.stdout.reconfigure(encoding="utf-8")
    print("\n".join(trace))


if __name__ == "__main__":
    main()
