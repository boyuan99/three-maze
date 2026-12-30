"""The control window beside a rehearsal (backend/src/rehearsal.py): it says that it is one and who moves the animal,
and every step of the operator works, but no water comes."""
import asyncio

from control_window import ControlWindow, operate
from hallway_sessions import trace_session  # noqa: F401  (control_window.py runs it)
from test_operator_steps import stay_open
from test_rehearsal import Window, lines, logged, rehearse, touched  # noqa: F401


def test_the_steps_of_the_operator_in_a_rehearsal(rehearse, touched, monkeypatch):  # noqa: F811
    import hallway_sessions
    from backend.src import rehearsal
    from types import SimpleNamespace
    monkeypatch.setattr(hallway_sessions, "SceneWindow", Window)
    monkeypatch.setattr(rehearsal, "time", SimpleNamespace(perf_counter=hallway_sessions.now))
    drivers = []

    async def script(window):
        await window.at(3)
        assert window.status["rehearsal"] is True and window.status["port"] == "stand-in for COM3"
        assert window.status["valve"] == {"available": True}
        assert (await window.ask("describe", {"filename": "hallway04_experiment.py"}))[0] == "describe_error"
        assert await window.step("reward") == {"ms": 70, "n": 1}
        assert await window.ask("walker", {"on": True}) == ("walker_done", {"on": True})
        await asyncio.sleep(0.11)
        drivers.append(window.status["driver"])  # at once, and not with the next status
        await window.at(4.5)
        await window.step("freeze", on=True)
        await window.at(5.5)
        await window.step("freeze", on=False)
        await window.step("teleport", to="start")
        await window.at(6)
        window.post('{"type": "drive", "data": {"turn": 1}}')  # a key pressed in the control window
        await window.at(6.3)
        await window.step("mark")
        await window.at(8)
        drivers.append(window.status["driver"])
        await window.ask("walker", {"on": True})
        await window.at(12)
        assert {key: window.status[key] for key in ("trials", "rewards", "manualRewards", "waterMs")} == {
            "trials": 1, "rewards": 1, "manualRewards": 1, "waterMs": 140}
        await window.step("endSession")
        assert window.status["state"] == "ended" and window.status["rehearsal"] is True

    found = operate("hallway04_experiment.py", script, seconds=14.0)
    assert touched == [] and lines(found.trace, "serial", "daq") == []
    assert drivers == ["walker", None] and "keys" in {status.get("driver") for status in found.window.messages("session_status")}
    assert sum("valve would have been open for 70 ms" in line for line in logged(found.trace)) == 2
    opened = [line for line in lines(found.trace, "data") if line.startswith("data open")]
    assert opened and all("\\\\rehearsals\\\\" in line or "\\rehearsals\\" in line for line in opened)


def test_a_rehearsal_does_not_say_that_the_real_valve_is_closed(rehearse):  # noqa: F811
    """A session could not close it, and the rehearsal after that only closes the stand-in."""
    said = []

    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        if not said:
            daq = server.active_experiment.daq_task
            daq.write = stay_open(daq)
        await window.ask("operator", {"action": "reward"})
        await window.session_ends()
        said.append((window.status.get("rehearsal"), window.status["valve"].get("mayBeOpen")))
        await window.leave()

    rehearse.in_turn(False, True, False)
    rehearse("hallway04_experiment.py", asks={}, beside=beside, scenes=3, seconds=4.0)
    assert said == [(None, True), (True, True), (None, None)]


def test_a_stand_in_that_does_not_close_lets_no_water_run(rehearse):  # noqa: F811
    async def beside(server, rig):
        window = ControlWindow(server, rig)
        await window.observe()
        await window.at(3)
        daq = server.active_experiment.daq_task
        daq.write = stay_open(daq)
        await window.ask("operator", {"action": "reward"})
        assert "VALVE_MAY_BE_OPEN" in [event.get("code") for event in window.events("warning")]  # as in a session
        await window.session_ends()
        assert "mayBeOpen" not in window.status["valve"]
        await window.leave()

    rehearse("hallway04_experiment.py", beside=beside, seconds=4.0)


def test_a_session_does_not_say_that_it_is_a_rehearsal():
    async def script(window):
        await window.at(3)
        assert "rehearsal" not in window.status and "driver" not in window.status
        assert (await window.ask("drive", {"forward": 1}))[0] == "drive_error"
        assert (await window.ask("walker", {"on": True}))[0] == "walker_error"

    operate("hallway04_experiment.py", script, seconds=4.0)
