"""The serial port of the serial monitor (backend/src/monitor_port.py): it belongs to the window that opened
it, and an experiment that runs beside it notices nothing.

The windows are real WebSocket clients. pySerial's loopback port stands in for the device: it sends back
what is written to it, and reading it waits for bytes as on a real port. The page itself runs against the
backend in test/frontend/control/serialWithBackend.test.ts.
"""
import asyncio
import contextlib
import json
import threading
import time
from types import SimpleNamespace

import pytest
import serial
import websockets

from backend.src.monitor_port import MonitorPort

MISSING = "could not open port 'COM9': FileNotFoundError(2, 'The system cannot find the file specified.', None, 2)"
IN_USE = "could not open port 'COM3': PermissionError(13, 'Access is denied.', None, 5)"
COM3 = {"port": "COM3", "baudRate": 115200}


class Ports:
    """serial.Serial on a PC with COM3 alone, which can be open once at a time."""

    def __init__(self):
        self.opened = {}   # name -> what opened it last
        self.wait = lambda: None  # what opening one waits for

    def __call__(self, port, baudrate, **settings):
        self.wait()
        name = port.upper()
        if name != "COM3":
            raise serial.SerialException(MISSING)
        if name in self.opened and self.opened[name].is_open:
            raise serial.SerialException(IN_USE)
        self.opened[name] = serial.serial_for_url("loop://", baudrate, **settings)
        return self.opened[name]


@pytest.fixture
def ports(monkeypatch):
    stand_in = Ports()
    monkeypatch.setattr(serial, "Serial", stand_in)
    return stand_in


class Window:
    """A window: what it asks the backend, and what else the backend sends it."""

    def __init__(self, connection):
        self.connection = connection
        self.events = []

    async def ask(self, kind, data=None):
        await self.connection.send(json.dumps({"type": kind, "data": data or {}, "requestId": 1}))
        while True:
            message = json.loads(await self.connection.recv())
            if message.get("requestId"):
                return message["type"], message.get("data")
            self.events.append(message)

    async def next_event(self):
        return self.events.pop(0) if self.events else json.loads(await self.connection.recv())

    async def lines(self, count):
        """The next lines of its port, at least so many."""
        found = []
        while len(found) < count:
            event = await self.next_event()
            assert event["type"] == "serial_lines"
            assert abs(event["data"]["timestamp"] / 1000 - time.time()) < 5
            found += event["data"]["lines"]
        return found


@contextlib.asynccontextmanager
async def windows(server, count):
    async with websockets.serve(server.handle_client, "127.0.0.1", 0) as listening:
        port = listening.sockets[0].getsockname()[1]
        try:
            async with contextlib.AsyncExitStack() as stack:
                yield [Window(await stack.enter_async_context(websockets.connect(f"ws://127.0.0.1:{port}")))
                       for _ in range(count)]
        finally:
            for device in serial.Serial.opened.values():
                device.close()  # a port left open would keep the event loop from ending


async def until_closed(ports):
    """Until COM3 has been opened and closed again."""
    while "COM3" not in ports.opened or ports.opened["COM3"].is_open:
        await asyncio.sleep(0.01)


def test_the_lines_go_to_the_window_that_opened_the_port(new_server, ports, run):
    async def session():
        async with windows(new_server(), 2) as (monitor, scene):
            assert (await monitor.ask("serial_init", COM3))[0] == "serial_initialized"
            device = ports.opened["COM3"]
            device.write(b"50000,0,16\r\n100000,0,")
            assert await monitor.lines(1) == ["50000,0,16"]
            device.write(b"16\r\n\xff\xfe\r\n")
            assert await monitor.lines(2) == ["100000,0,16", "\ufffd\ufffd"]
            await scene.ask("ping")
            assert scene.events == []

    run(session())


def test_only_what_the_person_sends_goes_to_the_device(new_server, ports, run):
    async def session():
        async with windows(new_server(), 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            await asyncio.sleep(0.1)
            assert await monitor.ask("serial_write", {"line": "10000,50,10,1"}) == ("serial_written", {})
            assert await monitor.lines(1) == ["10000,50,10,1"]  # the first thing the device got

    run(session())


def test_a_line_that_arrives_in_parts_does_not_stop_the_backend(new_server, ports, run):
    """An experiment may be running in the same event loop."""
    async def session():
        async with windows(new_server(), 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            ports.opened["COM3"].write(b"50000,0,")
            longest, last, end = 0, time.perf_counter(), time.perf_counter() + 0.3
            while last < end:
                await asyncio.sleep(0.001)
                now = time.perf_counter()
                longest, last = max(longest, now - last), now
            return longest

    assert run(session()) < 0.8  # s; waiting for the rest of the line in the event loop would take 1 s


def test_a_port_that_does_not_answer_does_not_stop_the_backend(new_server, ports, run):
    """Neither while it opens nor while it takes a line: another window gets its reply before either."""
    async def session():
        async with windows(new_server(), 2) as (monitor, scene):
            async def ask_meanwhile(done, kind, data):
                asking = asyncio.create_task(monitor.ask(kind, data))
                await asyncio.sleep(0.05)
                assert (await scene.ask("ping"))[0] == "pong" and not done()
                answers.set()
                return (await asking)[0]

            answers = threading.Event()
            ports.wait = lambda: answers.wait(2)
            assert await ask_meanwhile(lambda: ports.opened, "serial_init", COM3) == "serial_initialized"

            device, taken = ports.opened["COM3"], []
            assert device.write_timeout  # it may never take the line
            answers = threading.Event()
            device.write = lambda data: answers.wait(2) and taken.append(data)
            assert await ask_meanwhile(lambda: taken, "serial_write", {"line": "x"}) == "serial_written"
            assert taken == [b"x\n"]

    run(session())


def test_what_never_becomes_a_line_is_shown_in_pieces(new_server, ports, run):
    """As at a wrong baud rate."""
    async def session():
        async with windows(new_server(), 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            ports.opened["COM3"].write(b"?" * 2500)
            assert "".join(await monitor.lines(1)).startswith("?" * 1000)

    run(session())


def test_what_has_no_line_end_is_shown_after_a_pause(new_server, ports, run, monkeypatch):
    """Such as a prompt. The page would say that it is waiting for data."""
    monkeypatch.setattr(MonitorPort, "LONGEST_PAUSE_S", 0.1)

    async def session():
        async with windows(new_server(), 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            for text in ("READY> ", "OK> "):
                ports.opened["COM3"].write(text.encode())
                assert await monitor.lines(1) == [text]

    run(session())


def test_a_port_that_cannot_be_opened(new_server, ports, run):
    async def session():
        async with windows(new_server(), 2) as (monitor, other):
            assert await monitor.ask("serial_init", {**COM3, "port": "COM9"}) == ("serial_error", {"error": MISSING})
            await other.ask("serial_init", COM3)
            assert await monitor.ask("serial_init", COM3) == ("serial_error", {
                "error": f"{IN_USE}. A Serial Monitor window has this port open: close it there first"})
            kind, reply = await monitor.ask("serial_write", {"line": "x"})
            assert (kind, reply["error"]) == ("serial_error", "No serial port is open")

    run(session())


def test_close_and_open_again(new_server, ports, run):
    async def session():
        async with windows(new_server(), 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            first = ports.opened["COM3"]
            assert await monitor.ask("serial_init", COM3) == ("serial_initialized", {"port": "COM3"})
            second = ports.opened["COM3"]
            assert (first.is_open, second.is_open) == (False, True)  # a window has one port
            for _ in range(2):
                assert await monitor.ask("serial_close") == ("serial_closed", {})
                assert not second.is_open

    run(session())


@pytest.mark.parametrize("opening_takes", [0, 0.2])
def test_the_port_closes_when_its_window_leaves(new_server, ports, run, opening_takes):
    """Also when the window is gone before the port is open."""
    async def session():
        async with windows(new_server(), 2) as (monitor, scene):
            if opening_takes:
                ports.wait = lambda: time.sleep(opening_takes)
                await monitor.connection.send(json.dumps({"type": "serial_init", "data": COM3}))
                await asyncio.sleep(0.05)
            else:
                await monitor.ask("serial_init", COM3)
            await monitor.connection.close()
            await asyncio.wait_for(until_closed(ports), 5)
            assert (await scene.ask("ping"))[0] == "pong"

    run(session())


def test_an_experiment_ends_before_the_port_of_its_window_closes(new_server, ports, run, caplog):
    """Its valve cannot wait for a port, which can hang. The device goes on sending to the window that left."""
    was_open = []

    class Experiment:
        def __init__(self, experiment_id, **_):
            self.experiment_id = experiment_id

        async def initialize(self, config):
            return {}

        async def terminate(self):
            device = ports.opened["COM3"]
            device.write(b"50000,0,16\r\n")
            await asyncio.sleep(0.1)
            was_open.append(device.is_open)

    async def session():
        server = new_server()
        async with windows(server, 1) as (monitor,):
            await monitor.ask("serial_init", COM3)
            server.experiment_loader.load_experiment = lambda filename: Experiment
            assert (await monitor.ask("experiment_register", {"filename": "x.py"}))[0] == "experiment_registered"
            await monitor.connection.close()
            await asyncio.wait_for(until_closed(ports), 5)

    run(session())
    assert was_open == [True]
    assert not [record for record in caplog.records if record.levelname == "ERROR"]


def test_an_experiment_is_told_who_holds_its_port(new_server, ports, run):
    """And nothing about the window's port if it needs another one."""
    async def session():
        async with windows(new_server(), 2) as (monitor, scene):
            await monitor.ask("serial_init", {**COM3, "port": "com3"})  # Windows does not mind the case
            kind, reply = await scene.ask("experiment_register", {"filename": "hallway02_experiment.py"})
            assert (kind, reply) == ("experiment_error", {
                "error": f"{IN_USE}. A Serial Monitor window has this port open: close it there first"})
            assert await scene.ask("experiment_register", {
                "filename": "hallway02_experiment.py", "config": {"port": "COM9"}
            }) == ("experiment_error", {"error": MISSING})

    run(session())


def test_the_window_is_told_that_the_experiment_has_the_port(new_server, ports, run):
    ports("COM3", 115200)
    server = new_server()

    async def session():
        async with windows(server, 1) as (monitor,):
            server.active_experiment = SimpleNamespace(serial_port=SimpleNamespace(port="COM3"))
            assert await monitor.ask("serial_init", COM3) == ("serial_error", {
                "error": f"{IN_USE}. The running experiment has this port open"})
            server.active_experiment = None

    run(session())


def test_the_window_is_told_that_the_device_is_gone(new_server, ports, run):
    def unplugged(size):
        raise serial.SerialException("ClearCommError failed (PermissionError(13, 'Access is denied.', None, 5))")

    async def session():
        async with windows(new_server(), 2) as (monitor, other):
            await monitor.ask("serial_init", COM3)
            ports.opened["COM3"].read = unplugged
            event = await monitor.next_event()
            assert event["type"] == "serial_closed" and "ClearCommError failed" in event["data"]["error"]
            await until_closed(ports)
            ports("COM3", 115200)  # it is back, and another program has it: not that window
            assert await other.ask("serial_init", COM3) == ("serial_error", {"error": IN_USE})

    run(session())
