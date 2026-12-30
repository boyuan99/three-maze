"""What the backend sends to a scene window: its answers (BackendServer.handle_message) and the
samples (serial_data_streamer), also while the window closes."""
import asyncio
import json
import logging

import pytest
from websockets.exceptions import ConnectionClosed, ConnectionClosedError, ConnectionClosedOK


class Connection:
    """The backend's end of a WebSocket; keeps what is sent."""

    def __init__(self):
        self.sent = []

    async def send(self, text):
        self.sent.append(json.loads(text))


class ClosedConnection:
    """What the backend's end is once either side has closed the connection."""

    async def send(self, text):
        raise ConnectionClosedOK(None, None)


@pytest.mark.parametrize("message", [
    {"type": "water_deliver", "data": {"amount": 1, "duration": 25}},
    {"type": "no_such_message", "data": {}},
])
def test_an_unknown_message_is_refused(new_server, run, message):
    """Only an experiment opens the valve: any program on this PC can reach the backend's port."""
    server, connection = new_server(), Connection()
    run(server.handle_message(connection, json.dumps({**message, "requestId": 7})))

    (reply,) = connection.sent
    assert (reply["type"], reply["data"]["code"], reply["requestId"]) == ("error", "UNKNOWN_MESSAGE_TYPE", 7)


def test_a_registration_names_a_file(new_server, run):
    server, connection = new_server(), Connection()
    run(server.handle_message(connection, json.dumps(
        {"type": "experiment_register", "data": {"experimentId": "hallway02"}, "requestId": 8})))

    (reply,) = connection.sent
    assert reply["type"] == "experiment_error" and reply["requestId"] == 8
    assert reply["data"] == {"error": "No experiment filename provided"}
    assert server.active_experiment is None


@pytest.fixture
def errors(caplog):
    caplog.set_level(logging.INFO, logger="backend.src.main")
    return lambda: [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]


def test_an_answer_to_a_closed_window_is_no_error(new_server, run, errors):
    """At a quit the backend closes the connection while the window still sends its positions."""
    with pytest.raises(ConnectionClosed):  # for handle_client, which ends the window's session
        run(new_server().handle_message(ClosedConnection(), '{"type": "position_update", "data": {}}'))
    assert errors() == []


def test_a_sample_for_a_closed_window_is_no_error(new_server, run, errors):
    server, connection = new_server(), ClosedConnection()
    server.active_clients.add(connection)

    async def stream():
        streamer = asyncio.create_task(server.serial_data_streamer(connection))
        await asyncio.sleep(0)
        server.client_queues[connection].put_nowait({"type": "serial_data"})
        await asyncio.wait_for(streamer, 1)

    run(stream())
    assert errors() == [] and server.client_queues == {}


def test_the_log_says_why_a_window_is_gone(new_server, run, caplog):
    class LostConnection:
        remote_address = ("127.0.0.1", 50000)

        async def __aiter__(self):
            raise ConnectionClosedError(None, None)
            yield

    caplog.set_level(logging.INFO, logger="backend.src.main")
    run(new_server().handle_client(LostConnection()))
    assert "Client disconnected: 127.0.0.1:50000 (no close frame received or sent)" in caplog.text
