"""A control window beside a simulated session (hallway_sessions.py), in virtual time: it observes the
session and takes the steps of an operator, for the tests of backend/src/operator_console.py.

    async def script(window):
        await window.at(5)                  # s after the opening of the scene
        assert await window.step("reward") == {"ms": 70, "n": 1}

    found = operate("hallway01_experiment.py", script, seconds=8.0)
    found.window.events("reward")           # what it was told
    found.record                            # the lines of <data file>.operator.jsonl
    found.trace                             # what the stimulus window, the data file and the valve got
"""
import ast
import asyncio
import itertools
import json
import re
from types import SimpleNamespace

from backend.src import operator_console
from hallway_sessions import REPO, TOKEN, now, trace_session


class ControlWindow:
    """The backend's end of its connection, and what the page does with the messages."""
    remote_address = ("127.0.0.1", 50001)

    def __init__(self, server, rig):
        self.server, self.rig = server, rig
        self.got = []  # every message, in order
        self._to_backend, self._answers, self._numbers = asyncio.Queue(), {}, itertools.count(1)
        self._closed = asyncio.Event()
        self.connection = asyncio.create_task(server.handle_client(self))

    # What the backend uses of a connection
    async def wait_closed(self):
        await self._closed.wait()

    async def send(self, text):
        def no_json(name):
            raise AssertionError(f"a page cannot read {name}")
        message = json.loads(text, parse_constant=no_json)
        self.got.append(message)
        if message.get("requestId") in self._answers:
            self._answers.pop(message["requestId"]).set_result((message["type"], message["data"]))

    def __aiter__(self):
        return self

    async def __anext__(self):
        text = await self._to_backend.get()
        if text is None:
            raise StopAsyncIteration
        return text

    # What the page does
    def post(self, text):
        self._to_backend.put_nowait(text)

    def send_message(self, kind, data, number=None, age_ms=0):
        """A message that says it was sent so long ago, as one that has waited."""
        self.post(json.dumps({"type": kind, "data": data, "requestId": number,
                              "timestamp": operator_console._now() - age_ms}))

    async def ask(self, kind, data, age_ms=0):
        """The answer to a request: (type, data)."""
        number = next(self._numbers)
        answer = self._answers[number] = asyncio.get_running_loop().create_future()
        self.send_message(kind, data, number, age_ms)
        return await answer

    async def observe(self):
        assert (await self.ask("observe", {"token": TOKEN}))[0] == "observing"

    async def step(self, action, **arguments):
        """The result of a step."""
        kind, answer = await self.ask("operator", {"action": action, **arguments})
        assert (kind, answer["action"]) == ("operator_done", action), answer
        return answer["result"]

    async def refused(self, action, **arguments):
        """The words with which a step is refused."""
        kind, answer = await self.ask("operator", {"action": action, **arguments})
        assert (kind, answer["action"]) == ("operator_error", action), answer
        return answer["error"]

    async def at(self, seconds):
        await asyncio.sleep(self.rig.opened + seconds - now())

    async def until(self, condition):
        while not condition():
            await asyncio.sleep(0.001)

    async def valve_opens(self):
        await self.until(lambda: self.rig.valve_open_at is not None)

    async def session_ends(self):
        await self.until(lambda: self.server.console.session.is_over)

    async def leave(self):
        self.post(None)
        self._closed.set()
        await self.connection

    # What it was told
    def messages(self, kind):
        return [message["data"] for message in self.got if message["type"] == kind]

    def events(self, *kinds):
        return [event for event in self.messages("session_event") if not kinds or event["kind"] in kinds]

    @property
    def rows(self):
        return [row for message in self.messages("session_positions") for row in message["rows"]]

    @property
    def status(self):
        """What it knows of the session now."""
        return self.messages("session_status")[-1]


def sent(trace, kind):
    """The messages of a type that the stimulus window got, with their times: [(ms, data)]."""
    lines = (line.split(" window ") for line in trace if f' window {{"type": "{kind}"' in line)
    return [(float(ms), json.loads(message)["data"]) for ms, message in lines]


def record_in(trace):
    """The lines of the operator's record, from what a trace says was written."""
    lines, is_record = [], False
    for line in trace:
        if opened := re.search(r" data open (\S+)", line):
            is_record = opened[1].endswith(".operator.jsonl")
        elif line.endswith(" data close"):
            is_record = False
        elif is_record:
            text = ast.literal_eval(line.split(" data row ")[1])
            assert text.endswith("\n")
            lines += map(json.loads, text.splitlines())
    return lines


def operate(filename, script, root=REPO, **options):
    """A session (options: DEFAULTS of hallway_sessions.py) with a control window that observes it from the
    start to the end and runs script(window) meanwhile."""
    found = SimpleNamespace()

    async def beside(server, rig):
        found.window = window = ControlWindow(server, rig)
        await window.observe()
        await script(window)
        await window.session_ends()
        await asyncio.sleep(0.2)  # for the last messages
        await window.leave()

    found.trace = trace_session(filename, root, beside, **options)
    found.record = record_in(found.trace)
    return found
