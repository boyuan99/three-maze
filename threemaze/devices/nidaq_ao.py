"""Driver "nidaq_ao": a valve on an analog output of an NI-DAQ card, wired as v0.3's rigs are
(_new_daq_task and _open_valve in backend/src/hallway_base.py): one voltage holds it open, another
closed, and the output keeps the last one that it was given, whatever becomes of the program.

So a pulse has to end, and at the right moment. Who sees to that depends on the card, which is asked
when the session is armed:

- One whose analog output has a clock of its own plays the whole pulse by itself: it gets the open
  voltage for so long and the closed one behind it, all at once, before the valve opens. Then
  nothing has to come from the computer any more, neither on time nor at all. (Whether NI-DAQmx lets
  the pulse of a program go on that has been killed, nobody has tried with a real card yet.) Before
  the driver relies on the clock, the card has to play such a pulse with the closed voltage, which
  moves nothing.
- For any other the driver writes first the one voltage and then the other, on time to a fraction of
  a millisecond. v0.3 waited with asyncio.sleep, whose timer goes in steps of 15.6 ms on Windows:
  its 70 ms lasted 47 to 78 ms. If the runtime is killed during such a pulse, the valve stays open
  until the next session is armed, or somebody closes it: that protection is the rig's (ADR-0002).

The record says which of the two it was: `output_timing` hardware or software (device protocol v1,
section 8.4). Nobody measures the valve itself either way.

nidaqmx, the package of National Instruments, is imported when such a device is opened, and only
then: it needs numpy, and their driver to do anything.
"""
import sys
import threading
import time
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..api import DeviceContext, DeviceError, OutputDevice, Pulse, register
from ..api.devices import first_line
from ..core.priority import come_first

# A pulse that the card plays: so many samples of the open voltage and one of the closed. They are
# few enough for the memory of any card, and enough for the first to come out at once
SAMPLES = 100
TRIAL_US = 10_000        # the pulse with the closed voltage
PATIENCE_NS = 100_000_000   # how long after its end a card may take to say that a pulse is over

# A pulse that is timed here. A thread that sleeps wakes up to 0.5 ms late, and some ms if another one of
# the program is at work then, which Python lets go on until its turn is over (core/priority.py). So the
# turns are shorter at the end of a pulse, and the thread does not sleep to it. Only at the end: at 1000
# samples a second they hold up the event loop, by 0.1 s in a pulse of 0.3 (2026-12-25)
SPIN_NS = 2_000_000
TURN_S = 0.0005
AT_THE_END_NS = 6_000_000
NAP_NS = 5_000_000       # ... and is up now and then, in case the session ends meanwhile

TRIES, RETRY_S = 3, 0.02   # to close the valve
HANGS_S = 1.0              # so long the end waits for a card that does not come back from a call
NOT_CLOSED = "the card did not take the voltage that closes the valve"


@dataclass
class _Given:
    """The pulse that is being given, in the session's clock."""

    width_us: int
    called_ns: int                 # just before the card was told to open the valve,
    on_ns: int = 0                 # ... and when it had done so
    off_ns: int | None = None      # the same of the closing
    is_cut: bool = False           # safe_state() has come meanwhile,
    was_over: bool = False         # ... but the card had come to the end of the pulse by itself


@register("nidaq_ao")
class NiAnalogOutput(OutputDevice):
    driver_version = "1"

    @classmethod
    def check_config(cls, config: Mapping[str, Any], rig_dir: Path) -> list[tuple[str, str]]:
        if config["openV"] == config["closedV"]:
            return [("/openV", "the same as closedV: the valve would never move")]
        return []

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        super().__init__(name, config, ctx)
        self._output = f"{config['device']}/{config['channel']}"
        self._ni: Any = None               # nidaqmx, while the device is open
        self._lock = threading.Lock()      # held for every call of the card
        self._task: Any = None             # one at a time: it has the output for itself
        self._is_clocked = False           # ... a pulse that the card plays, not single voltages
        self._has_clock = False
        self._highest_rate = 0.0
        self._card: str | None = None
        self._given: _Given | None = None

    # --- lifecycle ----------------------------------------------------------------------------

    def open(self) -> None:
        try:
            import nidaqmx
            import nidaqmx.system
        except ImportError as exc:
            raise DeviceError(f"device {self.name!r}: the Python package nidaqmx cannot be loaded:"
                              f" {exc}") from None
        self._ni = nidaqmx
        with self._lock:
            try:
                self._write(self.config["closedV"])   # an earlier session may have left it open
                card = nidaqmx.system.Device(self.config["device"])
                self._card = card.product_type
                self._has_clock = self._try_clock(card)
                if not self._has_clock:
                    # The task of all pulses. To make one and to give it its first voltage takes a
                    # card its time, by which the first pulse of the session would be shorter
                    self._write(self.config["closedV"])
            except Exception as exc:  # noqa: BLE001 - DaqError, DaqNotFoundError and what else is
                raise DeviceError(f"device {self.name!r}: the output {self._output} cannot be used:"
                                  f" {first_line(exc)}{self._cards()}") from None

    def close(self) -> None:
        if not self._lock.acquire(timeout=HANGS_S):
            self.ctx.log.error("device %s: the card hangs, so its task is left as it is", self.name)
            return
        try:
            _try(self._clear)   # the output keeps its voltage
            self._ni = None
        finally:
            self._lock.release()

    def describe(self) -> dict[str, Any]:
        return {**super().describe(), "output": self._output, "card": self._card,
                "output_timing": "hardware" if self._has_clock else "software"}

    def _cards(self) -> str:
        """What this computer has, for somebody whose rig file names another."""
        try:
            names = self._ni.system.System.local().devices.device_names
        except Exception:  # noqa: BLE001 - without the driver of the cards nobody can say
            return ""
        return f" (this computer has {', '.join(names) or 'no NI-DAQ card'})"

    # --- the card: with the lock --------------------------------------------------------------

    def _clear(self) -> None:
        """Give the output free. If the card is playing a pulse, that stops, wherever it is."""
        task, self._task, self._is_clocked = self._task, None, False
        if task is not None:
            task.close()

    def _new_task(self) -> Any:
        self._clear()
        lowest, highest = sorted((self.config["closedV"], self.config["openV"]))
        task = self._task = self._ni.Task()
        task.ao_channels.add_ao_voltage_chan(self._output, min_val=float(lowest),
                                             max_val=float(highest))
        return task

    def _write(self, volts: float) -> None:
        """Put the output at a voltage, now."""
        try:
            task = self._new_task() if self._task is None or self._is_clocked else self._task
            task.write([float(volts)], auto_start=True)
        except Exception:
            self._task, task = None, self._task   # a card that comes back takes no old task
            if task is not None:
                _try(task.close)
            raise

    def _shut(self) -> None:
        """Close the valve; raises if the card does not take the voltage after TRIES."""
        for tries_left in reversed(range(TRIES)):
            try:
                return self._write(self.config["closedV"])
            except Exception:  # noqa: BLE001
                if not tries_left:
                    raise
                time.sleep(RETRY_S)

    def _play(self, volts: float, width_us: int) -> float:
        """Have the card give a pulse by its own clock. Returns how long it is: no clock can do
        every rate."""
        constants = self._ni.constants
        n = max(1, min(SAMPLES, int(width_us * self._highest_rate / 1e6)))
        task, self._is_clocked = self._new_task(), True
        task.timing.cfg_samp_clk_timing(n * 1e6 / width_us, samps_per_chan=n + 1,
                                        sample_mode=constants.AcquisitionType.FINITE)
        task.write([float(volts)] * n + [float(self.config["closedV"])], auto_start=False)
        task.start()
        return n * 1e6 / task.timing.samp_clk_rate

    def _try_clock(self, card: Any) -> bool:
        """Whether the card can end a pulse by itself, as it says, and does. If not, this computer
        times the pulses."""
        try:
            if not card.ao_samp_clk_supported:
                return False
            self._highest_rate = card.ao_max_rate
            self._play(self.config["closedV"], TRIAL_US)
            until = time.monotonic_ns() + PATIENCE_NS
            while not self._task.is_task_done():
                if time.monotonic_ns() > until:
                    raise DeviceError("it did not come to an end")
                time.sleep(0.001)
            return True
        except Exception as exc:  # noqa: BLE001
            self.ctx.log.warning("device %s: the card has not ended a pulse by its own clock, so"
                                 " this computer times the pulses: %s", self.name, first_line(exc))
            return False
        finally:
            _try(self._clear)

    # --- pulses -------------------------------------------------------------------------------

    def fire(self, cmd_id: int, width_us: int) -> None:
        now_ns = self.ctx.clock.now_ns
        with self._lock:
            if self._ni is None:
                raise DeviceError(f"device {self.name!r} is not open")
            given = self._given = _Given(width_us, now_ns())
            if self._has_clock:
                given.width_us = round(self._play(self.config["openV"], width_us))
            else:
                self._write(self.config["openV"])
            given.on_ns = now_ns()

    def outcome(self) -> Pulse:
        given = self._given
        if self._has_clock:
            return self._wait_for_card(given)
        come_first()
        # Both writes take the card about as long, so this is the time between the two voltages
        ends_ns = given.called_ns + given.width_us * 1000
        self._wait(given, ends_ns - AT_THE_END_NS)
        turn_s = sys.getswitchinterval()
        sys.setswitchinterval(TURN_S)
        try:
            self._wait(given, ends_ns, SPIN_NS)
            return self._end(given)
        finally:
            sys.setswitchinterval(turn_s)

    def _wait_for_card(self, given: _Given) -> Pulse:
        ends_ns = given.on_ns + given.width_us * 1000
        self._wait(given, ends_ns)
        while True:
            with self._lock:
                if given.was_over:
                    return self._played(given)
                if given.is_cut:
                    break
                try:
                    if self._task.is_task_done():
                        self._clear()
                        return self._played(given)
                except Exception as exc:  # noqa: BLE001 - it says nothing of the pulse any more
                    self.ctx.log.error("device %s: %s", self.name, first_line(exc))
                    break
            if self.ctx.clock.now_ns() > ends_ns + PATIENCE_NS:   # the valve may still be open
                break
            time.sleep(0.001)
        return self._end(given)

    @staticmethod
    def _played(given: _Given) -> Pulse:
        return Pulse("done", given.width_us, "hardware", times={"t_on_ns": given.on_ns})

    def _has_played(self) -> bool:
        """Whether the card has come to the end of its pulse; with the lock."""
        try:
            return self._is_clocked and self._task is not None and self._task.is_task_done()
        except Exception:  # noqa: BLE001 - it says nothing of the pulse any more
            return False

    def _wait(self, given: _Given, until_ns: int, spin_ns: int = 0) -> None:
        while not given.is_cut and (left := until_ns - self.ctx.clock.now_ns()) > 0:
            if left > spin_ns:
                time.sleep(min(left - spin_ns, NAP_NS) / 1e9)

    def _end(self, given: _Given) -> Pulse:
        """Close the valve, unless safe_state() has, and say how long it was open."""
        with self._lock:
            if given.off_ns is None:
                try:
                    self._shut()
                except Exception as exc:  # noqa: BLE001
                    return Pulse("failed", reason=f"{NOT_CLOSED}: {first_line(exc)}",
                                 is_closed=False)
                given.off_ns = self.ctx.clock.now_ns()
        return Pulse("done", (given.off_ns - given.on_ns) // 1000, "software",
                     times={"t_on_ns": given.on_ns, "t_off_ns": given.off_ns})

    def safe_state(self) -> None:
        if self._given is not None:
            self._given.is_cut = True   # whoever waits for the end of the pulse goes on
        with self._lock:
            if self._ni is None:
                return
            # When this whole program has stood still, whoever closes the valve can be back before outcome()
            if self._given is not None and self._given.off_ns is None and self._has_played():
                self._given.was_over = True
            try:
                self._shut()
            except Exception as exc:  # noqa: BLE001
                raise DeviceError(f"device {self.name!r}: {NOT_CLOSED}: {first_line(exc)}"
                                  ) from None
            if self._given is not None and self._given.off_ns is None:
                self._given.off_ns = self.ctx.clock.now_ns()




def _try(call: Any) -> None:
    try:
        call()
    except Exception:  # noqa: BLE001 - there was an error already, and that one is told
        pass
