"""
The serial port of the serial monitor, a page of the control window (src/control/serial/port.ts).

Experiments open their port themselves (hallway_base.py). One may be running in the same event loop,
so whatever can wait for a device happens in a thread here.
"""

import asyncio
import logging
import time

import serial

logger = logging.getLogger(__name__)


class MonitorPort:
    """An open port. Its lines go to the window until close(), or until the device is gone."""

    BATCH_S = 0.02        # what arrives within this time goes to the window together
    # What has no line end, such as a prompt, or anything at a wrong baud rate, goes to the window
    LONGEST_LINE = 1000   # when it is longer than this many bytes
    LONGEST_PAUSE_S = 1   # or when nothing has followed it for so long

    @classmethod
    async def open(cls, name: str, baudrate: int, send) -> "MonitorPort":
        """Open a port; send(type, data) passes an event to the window. Raises serial.SerialException
        if the port is missing or in use."""
        port = await asyncio.to_thread(serial.Serial, port=name, baudrate=baudrate,
                                       timeout=cls.BATCH_S, write_timeout=1)
        logger.info(f"Serial port {name} open at {baudrate} baud")
        return cls(name, port, send)

    def __init__(self, name: str, port: serial.Serial, send):
        self.name = name
        self._port = port
        self._send = send
        self._closing = False
        self._loop = asyncio.get_running_loop()
        self._reading = self._loop.run_in_executor(None, self._read)

    @property
    def is_open(self) -> bool:
        return self._port.is_open

    async def write(self, line: str):
        await asyncio.to_thread(self._port.write, line.encode() + b"\n")

    async def close(self):
        self._closing = True
        await self._reading

    def _read(self):
        """In a thread, which also closes the port when it ends"""
        received, last = b"", 0
        try:
            while not self._closing:
                if new := self._port.read(65536):
                    last = time.monotonic()
                *lines, received = (received + new).split(b"\n")
                paused = time.monotonic() - last > self.LONGEST_PAUSE_S
                if len(received) > self.LONGEST_LINE or received and paused:
                    lines, received = [*lines, received], b""
                if lines:
                    texts = [line.decode("utf-8", "replace").rstrip("\r") for line in lines]
                    self._post("serial_lines", {"timestamp": time.time() * 1000, "lines": texts})
        except Exception as e:  # for example, the device was unplugged
            logger.error(f"Serial port {self.name} failed: {e}")
            self._post("serial_closed", {"error": str(e)})
        finally:
            self._port.close()
            logger.info(f"Serial port {self.name} closed")

    def _post(self, event_type: str, data: dict):
        self._loop.call_soon_threadsafe(self._send, event_type, data)
