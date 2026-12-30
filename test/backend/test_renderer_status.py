"""renderer_status reports (frame-clock checks) are kept with the session data.

The renderer reports every few seconds. The backend appends each report to a sidecar of the
experiment's data file (<data file>.renderer.jsonl), passes it to the experiment's
on_renderer_status hook (awaited if it is a coroutine), logs only changes in the warnings, and
reports a sidecar it cannot write once instead of on every report.

That the renderer has lost its picture, or shows one again, is told to the operator and kept too.
"""
import ast
import asyncio
import json
import logging
import re

import pytest

import hallway_sessions
from backend.src.operator_console import NO_PICTURE
from control_window import ControlWindow, operate
from hallway_sessions import trace_session
from test_hallway_base import trials

OK = {"level": "info", "kinds": [], "message": "Frame clock OK: 60.00 Hz",
      "details": {"effectiveHz": 60.0}}
RATE_WARNING = {"level": "warning", "kinds": ["rate"], "message": "Frames run at 144.0 Hz",
                "details": {"vrGain": 2.4}}
REPORTS = [OK, OK, OK, RATE_WARNING, RATE_WARNING]


class HookExperiment:
    experiment_id = "hook"

    def __init__(self, data_file_path):
        self.data_file_path = str(data_file_path)
        self.seen = []

    async def on_renderer_status(self, data):
        await asyncio.sleep(0)  # suspends, so a hook that is not awaited records nothing
        self.seen.append(data)


@pytest.fixture
def send_reports(new_server, run, caplog):
    """send_reports(experiment, reports): deliver reports to a server running `experiment`."""
    caplog.set_level(logging.INFO, logger="backend.src.main")
    server = new_server()

    def send(experiment, reports):
        server.active_experiment = experiment

        async def deliver():
            for report in reports:
                assert await server._handle_renderer_status(report) is None  # no reply is sent
        run(deliver())
    return send


def messages(caplog, prefix):
    return [r for r in caplog.records if r.name == "backend.src.main" and r.getMessage().startswith(prefix)]


def test_every_report_goes_to_sidecar(send_reports, tmp_path):
    send_reports(HookExperiment(tmp_path / "hallway02-20261006.txt"), REPORTS)

    sidecar = tmp_path / "hallway02-20261006.renderer.jsonl"
    records = [json.loads(line) for line in sidecar.read_text(encoding="utf-8").splitlines()]
    assert [r["message"] for r in records] == [r["message"] for r in REPORTS]
    assert records[3]["details"]["vrGain"] == 2.4
    assert all(isinstance(r["time"], float) for r in records)


def test_async_hook_is_awaited(send_reports, tmp_path):
    experiment = HookExperiment(tmp_path / "hallway02-20261006.txt")
    send_reports(experiment, REPORTS)

    assert experiment.seen == REPORTS


def test_log_shows_only_changes(send_reports, tmp_path, caplog):
    send_reports(HookExperiment(tmp_path / "hallway02-20261006.txt"), REPORTS)

    logged = messages(caplog, "[renderer]")
    assert [r.levelno for r in logged] == [logging.INFO, logging.WARNING]
    assert "Frames run at 144.0 Hz" in logged[1].getMessage()


def test_unwritable_sidecar_reported_once(send_reports, tmp_path, caplog):
    experiment = HookExperiment(tmp_path / "missing-folder" / "x.txt")
    send_reports(experiment, [OK, OK])

    assert len(messages(caplog, "Cannot write renderer status")) == 1
    assert experiment.seen == [OK, OK]  # the hook still gets every report


# --- A lost picture --------------------------------------------------------------------------------

HALLWAY = "hallway04_experiment.py"


async def say(window, picture, **report):
    """The stimulus window says this of its picture."""
    (stimulus,) = window.server.active_clients
    stimulus.post("renderer_status", {"picture": picture, **report})
    await asyncio.sleep(0.001)


def kept(trace):
    """[s after the opening, what] of every line about the picture in the sidecar"""
    lines = (json.loads(ast.literal_eval(row[1])) for line in trace if (row := re.search(r" data row (.*picture.*)", line)))
    return [(round(line["time"] - 1_767_323_045, 3), line["picture"]) for line in lines]


def test_a_lost_picture_is_told_as_long_as_it_is_lost(caplog):
    """The animal sees black, and nothing else would say so: the session goes on, and its frame clock finds nothing."""
    caplog.set_level(logging.INFO, logger="backend.src.main")

    async def script(window):
        await window.at(3)
        for at in (3, 5):  # the second time soon after the first
            await window.at(at)
            await say(window, "lost")
            (*_, told) = window.events("warning")
            assert (told["text"], told["code"], round(told["t"] - 1_767_323_045_000)) == (NO_PICTURE, "PICTURE_LOST", 1000 * at)
            await say(window, "lost")  # which is known
            await window.at(at + 1)
            assert window.status["window"]["picture"] == "lost"
            await say(window, "shown")
            await asyncio.sleep(0.1)
            assert window.status["window"]["picture"] == "shown"
        await window.at(8)
        await say(window, "lost", level="info", kinds=["rate"], message="Slow", details={"effectiveHz": 50.0})
        await asyncio.sleep(0.1)
        assert window.status["window"]["warnings"] == ["Slow"] and window.status["window"]["fps"] == 50

    found = operate(HALLWAY, script, seconds=9.0)
    assert len(found.window.events("warning")) == 4 and found.window.status["window"]["picture"] == "lost"
    assert kept(found.trace) == [(3, "lost"), (4, "shown"), (5, "lost"), (6, "shown"), (8, "lost")]
    assert [record.getMessage() for record in messages(caplog, "[renderer] The stimulus")] == [
        f"[renderer] {NO_PICTURE}", "[renderer] The stimulus has its picture back"] * 2 + [f"[renderer] {NO_PICTURE}"]
    assert trials(found.trace) == trials(trace_session(HALLWAY, seconds=9.0)) and len(trials(found.trace)) > 2


def test_a_picture_that_was_lost_before_the_session_is_told_as_it_begins(monkeypatch):
    class Dark(hallway_sessions.SceneWindow):
        def post(self, kind, data, request_id=None):
            if kind == "experiment_register":
                super().post("renderer_status", {"picture": "lost"})
            super().post(kind, data, request_id)

    async def script(window):
        await window.at(1)
        assert [message["type"] for message in window.got[:3]] == ["observing", "session_status", "session_event"]
        assert window.got[1]["data"]["window"]["picture"] == "lost" and window.got[2]["data"]["code"] == "PICTURE_LOST"
        await window.at(4)
        await say(window, "shown")

    monkeypatch.setattr(hallway_sessions, "SceneWindow", Dark)
    found = operate(HALLWAY, script, seconds=5.0)
    assert len(found.window.events("warning")) == 1 and kept(found.trace) == [(0, "lost"), (4, "shown")]


def test_only_the_stimulus_window_of_the_session_counts(caplog):
    """Not a Serial Monitor, a window that was refused, nor one of an earlier session."""
    async def beside(server, rig):
        window, other = ControlWindow(server, rig), ControlWindow(server, rig)
        await window.observe()
        for picture in ("lost", "shown", "lost", "dark", None, ["lost"]):
            other.send_message("renderer_status", {"picture": picture})
        await window.at(4)
        assert window.status["window"]["picture"] == "shown" and not window.events("warning")
        await other.leave()
        assert server._lost_pictures == {}
        await window.session_ends()
        await window.leave()

    assert kept(trace_session(HALLWAY, beside=beside, scenes=2, seconds=5.0)) == []
    assert "[renderer] A picture is 'lost' or 'shown', and not 'dark'" in caplog.text and NO_PICTURE not in caplog.text


def test_a_picture_that_comes_and_goes_all_the_time():
    async def script(window):
        await window.at(3)
        for _ in range(20):
            await say(window, "lost")
            await asyncio.sleep(0.05)
            await say(window, "shown")
            await asyncio.sleep(0.05)
        await asyncio.sleep(0.1)
        assert window.status["window"]["picture"] == "shown" and len(window.events("warning")) == 20

    assert len(kept(operate(HALLWAY, script, seconds=6.0).trace)) == 40


def test_after_the_end_only_the_status_tells_of_the_picture():
    async def script(window):
        await window.at(3)
        await window.step("endSession")
        await say(window, "lost")
        await asyncio.sleep(0.1)
        assert window.status["window"]["picture"] == "lost" and not window.events("warning")

    assert kept(operate(HALLWAY, script, seconds=4.0).trace) == []
