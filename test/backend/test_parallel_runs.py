"""A run in several processes (pytest.ini, conftest.py) must check what a run in one checks.
pytest-xdist does not start if a test has another id in another process; of two tests with the same
id it runs one and does not say so; and of two tests that start the backend on its one port at the
same time, one would find the port taken."""
import errno
import socket

import pytest


@pytest.mark.parametrize("thing", [object(), object()], ids=repr)
def test_an_id_has_a_number_in_place_of_an_address(request, thing):
    ids = [item.nodeid for item in request.session.items]
    assert " at 0x" not in request.node.nodeid and ids.count(request.node.nodeid) == 1


def test_the_tests_that_need_the_port_are_one_group(request):
    for item in request.session.items:
        if "backend_port_free" in item.fixturenames:
            assert item.get_closest_marker("xdist_group").args == ("backend port",), item.nodeid


@pytest.mark.parametrize("ci, outcome", [("", pytest.skip.Exception), ("1", pytest.fail.Exception)],
                         ids=["skips-the-test-here", "fails-it-in-ci"])
def test_a_taken_port(request, monkeypatch, ci, outcome):
    def taken(*_):
        raise OSError(errno.EADDRINUSE, "taken")

    monkeypatch.setattr(socket.socket, "bind", taken)
    monkeypatch.setenv("CI", ci)
    either = (pytest.skip.Exception, pytest.fail.Exception)
    with pytest.raises(either, match="port 8765 is in use") as got:
        request.getfixturevalue("backend_port_free")
    assert got.type is outcome
