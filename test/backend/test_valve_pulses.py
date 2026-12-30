"""Every water-valve pulse ends at 0 V, also when it is cancelled half-way.

The NI-DAQ analog output keeps its last value, so a pulse that never writes 0 V leaves the valve
open. A cancelled pulse must still write 0 V on its way out (try/finally around the wait). At the end
of a session the valve comes first, because closing the serial port can hang.

Every file in experiments/ that opens the valve is tested, a new one without being named here. A
simulated session (hallway_sessions.py) also shows that the file runs at all.

The cancellation test cancels while the output is high: it steps the event loop until the fake
output has been driven high (no wall-clock sleep), and the pulse lasts 10 s, so the timing cannot
flake.
"""
import asyncio
import re
from pathlib import Path

import pytest

from backend.src.experiment_loader import ExperimentLoader
from backend.src.hallway_base import HallwayExperiment
from hallway_sessions import left_open, trace_session


def valve_files(folder):
    """The experiment files that open the valve themselves: the class has a _deliver_water(), also if
    it inherits it, or the file uses nidaqmx. One that does not load counts too, and its tests say
    why."""
    loader, found = ExperimentLoader(folder), []
    for name in loader.get_available_experiments():
        try:
            valve = hasattr(loader.load_experiment(name), "_deliver_water")
        except Exception:
            valve = True
        if valve or b"nidaqmx" in (folder / name).read_bytes():
            found.append(name)
    return found


VALVE_FILES = valve_files(Path(__file__).resolve().parents[2] / "experiments")


def new_experiment(cls, ao, duration_ms):
    """An experiment with `ao` as its valve and only what _deliver_water reads: its __init__ might
    open the hardware. The reward lasts duration_ms, whatever the experiment's own rule and limit."""
    assert hasattr(cls, "_deliver_water"), (
        f"{cls.__module__} opens the DAQ but has no method _deliver_water(), so nothing checks that its "
        "valve closes. Build it on backend/src/hallway_base.py, or give the pulse in that method")
    exp = cls.__new__(cls)
    if isinstance(exp, HallwayExperiment):
        HallwayExperiment.__init__(exp, "test", {})  # this one opens nothing
    exp.daq_task, exp.num_rewards, exp.experiment_id = ao, 0, "test"
    exp.WATER_VOLTAGE, exp.WATER_DURATION_MS, exp.reward_ms = 5.0, duration_ms, lambda: duration_ms
    exp.MAX_REWARD_MS = duration_ms
    return exp


def test_a_new_file_is_found(tmp_path):
    no_valve = "class Experiment: initialize = process_serial_data = get_state = terminate = print"
    for name, code in {
        "base": "from backend.src.hallway_base import HallwayExperiment\n"
                "class Experiment(HallwayExperiment): pass",
        "daq": f"import nidaqmx\n{no_valve}",
        "derived": "from experiments.hallway04_experiment import Experiment as Hallway04\n"
                   "class Experiment(Hallway04): pass",
        "without": no_valve,
        "mistake": "class Experiment(",
    }.items():
        (tmp_path / f"{name}.py").write_text(code, encoding="utf-8")
    assert valve_files(tmp_path) == ["base.py", "daq.py", "derived.py", "mistake.py"]


@pytest.mark.parametrize("filename", VALVE_FILES)
def test_pulse_ends_at_zero_volts(filename, experiment_class, make_ao, run):
    ao = make_ao()
    exp = new_experiment(experiment_class(filename), ao, duration_ms=20)

    assert run(exp._deliver_water()) is True
    assert ao.writes == [5.0, 0.0]
    assert exp.num_rewards == 1


@pytest.mark.parametrize("filename", VALVE_FILES)
def test_cancelled_pulse_ends_at_zero_volts(filename, experiment_class, make_ao, run, wait_until):
    ao = make_ao()
    exp = new_experiment(experiment_class(filename), ao, duration_ms=10_000)

    async def cancel_mid_pulse():
        pulse = asyncio.create_task(exp._deliver_water())
        await wait_until(lambda: ao.writes)
        assert ao.writes == [5.0]  # the valve is open
        pulse.cancel()
        with pytest.raises(asyncio.CancelledError):
            await pulse

    run(cancel_mid_pulse())
    assert ao.writes == [5.0, 0.0]
    assert exp.num_rewards == 0


@pytest.mark.parametrize("filename", VALVE_FILES)
def test_a_reward_that_the_card_answers_with_an_error_ends_at_zero_volts(filename, experiment_class, make_ao, run, caplog):
    """At once: the error does not say that the valve is closed, and the next write can be minutes away."""
    ao = make_ao()
    write = ao.write

    def fail_after_all(data, auto_start):
        write(data)
        if data != [0.0]:
            raise RuntimeError("the card does not answer")

    ao.write = fail_after_all
    exp = new_experiment(experiment_class(filename), ao, duration_ms=20)
    assert run(exp._deliver_water()) is False
    assert ao.writes == [5.0, 0.0] and exp.num_rewards == 0
    assert "the card does not answer" in caplog.text and "may still be open" not in caplog.text


@pytest.mark.parametrize("filename", VALVE_FILES)
def test_the_valve_closes_before_the_serial_port(filename):
    """The backend quits during a pulse. Closing a port can hang: the pulse would then never end, and the
    output keeps its voltage when the backend gives up."""
    trace = trace_session(filename, end="quit_in_pulse")

    calls = [re.sub(r"^\S+ | (True|None)$", "", line) for line in trace
             if re.search(r" (daq write|serial close)", line)]
    assert calls[-3] != "daq write [0.0]"  # the pulse
    assert calls[-2:] == ["daq write [0.0]", "serial close"]


def test_a_reward_that_goes_on_does_not_open_the_valve_again(make_ao, fake_serial, run, wait_until, caplog):
    """A session ends during the first of three pulses, and closing the serial port takes a while."""
    class Experiment(HallwayExperiment):
        WATER_DURATION_MS = 20

        async def _deliver_water(self):
            for _ in range(3):
                await super()._deliver_water()

    async def slow_reader():
        try:
            await asyncio.sleep(10)
        finally:
            await asyncio.sleep(0.1)

    async def end_in_pulse():
        exp = Experiment("test", {})
        exp.daq_task, exp.serial_port, exp.is_active = ao, fake_serial, True
        exp.serial_read_task = asyncio.create_task(slow_reader())
        reward = asyncio.create_task(exp._deliver_water())
        await wait_until(lambda: ao.writes)
        await exp.terminate()
        await reward

    ao = make_ao()
    run(end_in_pulse())
    assert ao.writes == [5.0, 0.0]
    assert ao.value_at_close == 0.0 and not fake_serial.is_open
    assert "Water delivery error" in caplog.text and "may still be open" not in caplog.text  # it is closed


@pytest.mark.parametrize("filename", VALVE_FILES)
def test_a_session_runs_and_leaves_the_valve_closed(filename):
    """Eleven seconds straight ahead, then the backend shuts down."""
    trace = trace_session(filename, end="quit")

    assert not [line for line in trace if re.search(r' ERROR |"type": "(experiment_)?error"', line)]
    assert left_open(trace) == []
