"""What a host needs when it runs `wptool serve` as a long-lived child process (#426):

1. a lost connection is found after a failed request, closed, and said with a `status` event; an early end of a read
   is "the connection to SENTIO was lost", not "no answer within 900 s";
2. `TCP_USER_TIMEOUT` on the driver's socket on Linux;
3. `ShowStatus { facts: false }` checks the connection without reading the machine;
4. `--no-log-file`;
5. `needsConnection` in describe (`tests/test_describe.py`);
6. the test command `_Sim`, which drives the simulator from outside the process.
"""

import errno
import json
import logging
import os
import socket
import sys
import time
import types
from pathlib import Path

import pytest
from conftest import SEAM, Listener, run_tool, write_config

from wptool import connection as connection_module
from wptool import driver as driver_module
from wptool.config import Config
from wptool.connection import UNACKNOWLEDGED_TIMEOUT_S, Connection
from wptool.driver import Machine, MachineTimeout, is_early_end, lost_text, timeout_text
from wptool.engine import Engine, Request
from wptool.simulator import SimulatedProber
from wptool.state import ToolState

MOCK = {"address": "mock", "port": 0}
LOST_MESSAGE = "Tool: wp-tool 0.1.0 | Machine: mock:0, not connected (the connection to the machine was lost)"
CLOSED = "The connection to the simulator is closed"
# A wait of n s may measure a little less than n s with time.monotonic() on Windows, whose clock ticks coarsely (seen in
# CI: 0.99999 s for a sleep of 1 s).
CLOCK_SLACK_S = 0.05


def execute(engine, command, **params):
    return engine.execute(Request(command=command, params=params))


def status(machine, connected):
    return {"event": "status", "data": {"machine": machine, "proberConnected": connected}}


def names(sim):
    return [name for name, _ in sim.calls]


@pytest.fixture
def engine(mock_engine, sink):
    """Connected with --mock; the events and the calls of the simulator start empty."""
    assert execute(mock_engine, "Initialize").ok
    sink.events.clear()
    mock_engine.connection.simulator.calls.clear()
    return mock_engine


def drop(engine):
    """The machine goes away, through the test command, as a host does it (in the process here)."""
    reply = execute(engine, "_Sim", action="dropConnection")
    assert reply.data == {"message": "The simulator went away: every connection is dropped, and Initialize finds no machine"}
    engine.connection.simulator.calls.clear()


def reconnects(engine, sink):
    """After `_Sim restore`, Initialize connects again, and the status event says so."""
    assert execute(engine, "_Sim", action="restore").ok
    sink.events.clear()
    reply = execute(engine, "Initialize")
    assert reply.ok, reply
    assert reply.data["facts"]["errors"] == []
    assert sink.events == [status(engine.state.machine, True)]
    assert engine.connection.is_open


# 1. A lost connection is found and said


def test_a_machine_command_after_the_drop_keeps_its_error_and_the_status_event_follows(engine, sink):
    sim = engine.connection.simulator
    drop(engine)
    reply = execute(engine, "MoveChuckXY", x=1, y=0, position="Relative")
    # The error of today: the separation check gets no answer.
    assert reply.error == {"code": 503, "message": f"No answer from the machine to the position query: {CLOSED} (get_chuck_position)"}
    assert sink.events == [status(MOCK, False)]
    assert not engine.connection.is_open
    assert engine.state.machine == MOCK
    # The alive check sent nothing: the dead link refuses *LOCAL, the close disconnects it.
    assert names(sim) == ["is_alive", "disconnect"]
    # Every machine command then needs Initialize, as today.
    assert execute(engine, "LocalMode").error == {"code": 503, "message": "Not connected to a machine: run Initialize first"}
    reconnects(engine, sink)


def test_show_status_after_the_drop_answers_as_a_tool_that_is_not_connected(engine, sink):
    drop(engine)
    reply = execute(engine, "ShowStatus")
    assert reply.ok, reply
    assert reply.data == {"message": LOST_MESSAGE, "machine": MOCK, "proberConnected": False}
    assert sink.events == [status(MOCK, False)]
    # No query was asked: the check came first.
    assert names(engine.connection.simulator) == ["is_alive", "disconnect"]
    reconnects(engine, sink)


def test_show_status_without_facts_on_a_live_connection_only_checks_it(engine, sink):
    sim = engine.connection.simulator
    given_back = sim.local_mode_calls
    reply = execute(engine, "ShowStatus", facts=False)
    assert reply.data == {"message": "Tool: wp-tool 0.1.0 | Machine: mock:0, connected", "machine": MOCK, "proberConnected": True}
    # The alive check only: no query, no local_mode(), no event.
    assert sim.calls == [("is_alive", ())]
    assert sim.local_mode_calls == given_back
    assert sink.events == []
    assert engine.connection.is_open


def test_show_status_without_facts_finds_the_drop(engine, sink):
    drop(engine)
    reply = execute(engine, "ShowStatus", facts=False)
    assert reply.data == {"message": LOST_MESSAGE, "machine": MOCK, "proberConnected": False}
    assert sink.events == [status(MOCK, False)]
    assert names(engine.connection.simulator) == ["is_alive", "disconnect"]
    reconnects(engine, sink)


def test_show_status_without_facts_and_without_a_connection(mock_engine, sink):
    reply = execute(mock_engine, "ShowStatus", facts=False)
    assert reply.data == {"message": "Tool: wp-tool 0.1.0 | Machine: none, not connected", "machine": None, "proberConnected": False}
    assert mock_engine.connection._simulator is None or mock_engine.connection.simulator.calls == []
    assert sink.events == []


def test_show_status_with_facts_on_a_live_connection_checks_it_first(engine, sink):
    sim = engine.connection.simulator
    reply = execute(engine, "ShowStatus")
    assert reply.data["facts"]["errors"] == []
    assert reply.data["message"].startswith("Tool: wp-tool 0.1.0 | Machine: mock:0, connected | Chuck: ")
    assert names(sim)[0] == "is_alive" and names(sim)[-1] == "local_mode"
    assert names(sim).count("is_alive") == 1
    assert sink.events == []


def test_show_status_with_facts_that_failed_on_a_live_connection_keeps_the_facts(engine, sink):
    sim = engine.connection.simulator
    sim.fail_next("get_chuck_z", RuntimeError("no z"))
    reply = execute(engine, "ShowStatus")
    assert reply.ok and reply.data["proberConnected"] is True
    assert reply.data["facts"]["errors"] == ["get_chuck_z: no z"]
    # Checked before the read and again after its error; the engine does not check a third time.
    assert names(sim).count("is_alive") == 2
    assert names(sim)[-2:] == ["is_alive", "local_mode"]
    assert sink.events == []
    assert engine.connection.is_open


def test_show_status_whose_read_finds_the_machine_gone_has_no_facts(engine, sink):
    sim = engine.connection.simulator
    original = sim.get_current_index

    def gone_in_the_middle():
        original()
        sim.go_away()
        raise ConnectionError("the machine went away")

    sim.get_current_index = gone_in_the_middle
    reply = execute(engine, "ShowStatus")
    assert reply.data == {"message": LOST_MESSAGE, "machine": MOCK, "proberConnected": False}
    assert sink.events == [status(MOCK, False)]
    assert not engine.connection.is_open


def test_local_mode_after_the_drop_is_a_success_with_errors_and_the_status_event_follows(engine, sink):
    drop(engine)
    reply = execute(engine, "LocalMode")
    # A failed read of the facts never fails the command: the reply is as today.
    assert reply.ok, reply
    assert len(reply.data["facts"]["errors"]) == 7
    assert reply.data["facts"]["errors"][0] == f"get_current_index: {CLOSED} (get_current_index)"
    assert sink.events == [status(MOCK, False)]
    assert not engine.connection.is_open
    reconnects(engine, sink)


def test_a_refusal_of_the_separation_check_on_a_live_connection_keeps_it(engine, sink):
    sim = engine.connection.simulator
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(engine, "MoveChuckXY", x=1, y=0, position="Relative")
    assert reply.error["code"] == 409
    # The query of the check, the alive check (it found the connection alive), then the machine is given back.
    assert names(sim) == ["get_chuck_position", "is_alive", "local_mode"]
    assert sink.events == []
    assert engine.connection.is_open


@pytest.mark.parametrize(
    "command, params, code",
    [
        ("MoveChuckXY", {"x": "far", "y": 0, "position": "Relative"}, 400),
        ("_Fail", {}, 500),
        ("_Fail", {"code": 503}, 503),
    ],
)
def test_a_failure_that_did_not_touch_the_machine_sends_nothing(engine, sink, command, params, code):
    sim = engine.connection.simulator
    given_back = sim.local_mode_calls
    reply = execute(engine, command, **params)
    assert reply.error["code"] == code
    # No alive check, no local_mode(): the request did not touch the machine.
    assert sim.calls == []
    assert sim.local_mode_calls == given_back
    assert sink.events == []
    assert engine.connection.is_open


def test_initialize_with_mock_while_the_machine_is_gone_closes_the_dead_connection(engine, sink):
    drop(engine)
    reply = execute(engine, "Initialize")
    assert reply.error == {"code": 503, "message": "The machine at mock:0 is not reachable"}
    assert sink.events == [status(MOCK, False)]
    assert not engine.connection.is_open
    assert engine.state.machine == MOCK
    reconnects(engine, sink)


def test_a_failed_initialize_keeps_a_live_old_connection(sink, closed_port, seam, log_file):
    # The test seam: Initialize of another machine gets the real TCP check.
    seam_engine = Engine(Config(log=str(log_file)), events=sink)
    listener = Listener()
    try:
        assert execute(seam_engine, "Initialize", address="127.0.0.1", port=listener.port).ok
        sink.events.clear()
        reply = execute(seam_engine, "Initialize", address="127.0.0.1", port=closed_port)
        assert reply.error == {"code": 503, "message": f"The machine at 127.0.0.1:{closed_port} is not reachable"}
        # The old connection was alive: it stays, as before #426.
        assert seam_engine.connection.is_open
        assert sink.events == []
        assert seam_engine.state.machine == {"address": "127.0.0.1", "port": listener.port}
    finally:
        seam_engine.connection.close()
        listener.close()


@pytest.mark.parametrize("same_machine", [True, False])
def test_a_failed_initialize_closes_a_dead_old_connection(sink, closed_port, seam, log_file, same_machine):
    engine = Engine(Config(log=str(log_file)), events=sink)
    listener = Listener()
    try:
        old = {"address": "127.0.0.1", "port": listener.port}
        assert execute(engine, "Initialize", **old).ok
        sink.events.clear()
        assert execute(engine, "_Sim", action="dropConnection").ok
        # With the test seam the TCP check is real: the test that owns the listener closes it.
        listener.close()
        target = old if same_machine else {"address": "127.0.0.1", "port": closed_port}
        reply = execute(engine, "Initialize", **target)
        assert reply.error == {"code": 503, "message": f"The machine at 127.0.0.1:{target['port']} is not reachable"}
        assert sink.events == [status(old, False)]
        assert not engine.connection.is_open
        # The lock is free: a new connection to the same address takes it.
        again = Listener()
        try:
            assert execute(engine, "_Sim", action="restore").ok
            sink.events.clear()
            reply = execute(engine, "Initialize", address="127.0.0.1", port=again.port)
            assert reply.ok, reply
            assert sink.events == [status({"address": "127.0.0.1", "port": again.port}, True)]
        finally:
            engine.connection.close()
            again.close()
    finally:
        engine.connection.close()
        listener.close()


def test_with_the_test_seam_a_drop_makes_initialize_fail_only_on_the_simulator(sink, seam, log_file):
    engine = Engine(Config(log=str(log_file)), events=sink)
    listener = Listener()
    try:
        reply = execute(engine, "_Sim", action="dropConnection")
        # The reply says so: here Initialize finds the machine until the listener is closed.
        assert reply.data == {
            "message": (
                "The simulator went away: every connection is dropped; the TCP check of Initialize is real here, so it "
                "finds the machine until the listener is closed"
            ),
        }
        machine = {"address": "127.0.0.1", "port": listener.port}
        reply = execute(engine, "Initialize", **machine)
        # The TCP check passes (the listener is open), the link of the simulator is dead: the facts fail, the alive
        # check closes the connection.
        assert reply.ok, reply
        assert len(reply.data["facts"]["errors"]) == 7
        # One status event: the state went from no machine to this machine, not connected.
        assert sink.events == [status(machine, False)]
        assert not engine.connection.is_open
    finally:
        engine.connection.close()
        listener.close()


# The early end of a read


def tcp_pair():
    """Two connected TCP sockets on this computer (the driver layer sets its limits on a TCP socket)."""
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    client = socket.create_connection(server.getsockname())
    peer, _ = server.accept()
    server.close()
    return client, peer


def os_timeout() -> TimeoutError:
    """What the keepalive of the socket, or TCP_USER_TIMEOUT, gives when the peer is gone: ETIMEDOUT."""
    error = OSError(errno.ETIMEDOUT, os.strerror(errno.ETIMEDOUT))
    assert isinstance(error, TimeoutError)
    return error


class EndsEarly:
    """A driver with a real TCP socket that answers the facts, until `ends` names a method: that call raises `error`
    after `after_s`, as a read that the operating system ends. An `error` that is a text is the answer instead, as the
    SENTIO driver's `get_chuck_position` gives an error ("Error: <error>")."""

    ANSWERS = {
        "get_current_index": "0,0,0",
        "get_dies_number": "1",
        "get_chuck_position": "In Separation",
        "get_current_working_area": "Probing",
        "get_chuck_xy": (0.0, 0.0),
        "get_chuck_z": 0.0,
        "get_project": "",
        "is_alive": True,
    }

    def __init__(self, sock, error, after_s=1.0):
        self.sock = sock
        self.error = error
        self.after_s = after_s
        self.ends: str | None = None
        self.calls: list[str] = []

    def _socket(self):
        return self.sock

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)

        def method(*args):
            self.calls.append(name)
            if name == self.ends:
                time.sleep(self.after_s)
                if isinstance(self.error, str):
                    return self.error
                raise self.error
            return self.ANSWERS.get(name)

        return method


@pytest.fixture
def early(listener, log_file, sink):
    """An engine without --mock on an `EndsEarly` driver, connected; its `driver` attribute is the driver."""
    client, peer = tcp_pair()
    driver = EndsEarly(client, os_timeout())
    state = ToolState()
    config = Config(log=str(log_file), machine=listener.machine)
    engine = Engine(config, events=sink, state=state, connection=Connection(config, state, driver_factory=lambda where: driver))
    engine.driver = driver
    assert execute(engine, "Initialize").ok
    sink.events.clear()
    yield engine
    engine.connection.close()
    client.close()
    peer.close()


def test_an_error_of_the_system_before_the_limit_is_a_lost_connection(early, sink, listener):
    early.driver.ends = "get_chuck_position"
    started = time.monotonic()
    reply = execute(early, "_Move", x=15)
    assert time.monotonic() - started >= 1.0 - CLOCK_SLACK_S
    # Not "SENTIO did not answer within 900 s": only 1 s has passed.
    assert reply.error == {"code": 503, "message": f"The connection to SENTIO was lost: {os_timeout()}. Run Initialize again."}
    assert reply.error["message"] == lost_text(str(os_timeout()))
    # The connection is closed as after a timeout: nothing more but *LOCAL and the close.
    assert early.driver.calls[-3:] == ["get_chuck_position", "local_mode", "disconnect"]
    assert not early.connection.is_open
    assert sink.events == [status({"address": "127.0.0.1", "port": listener.port}, False)]


# The texts of an early end, as the SENTIO driver's get_chuck_position answers them ("Error: " and str() of the
# exception), in the form of each system. Both forms are read on every system (`EARLY_END_ERRORS`).
LINUX_EARLY_END = "[Errno 110] Connection timed out"
WINDOWS_EARLY_END = (
    "[WinError 10060] A connection attempt failed because the connected party did not properly respond after a period "
    "of time, or established connection failed because connected host has failed to respond"
)


@pytest.mark.parametrize("error", [LINUX_EARLY_END, WINDOWS_EARLY_END], ids=["linux", "windows"])
def test_an_early_end_of_the_position_query_is_a_lost_connection(early, sink, listener, error):
    """The SENTIO driver turns an error of `get_chuck_position` (the first query of the separation check) into the
    answer "Error: <error>". Before the limit, the text of the timeout error of the system is an early end, as for every
    other read (review of #426): the lost text, nothing more sent, the connection closed, the status event."""
    early.driver.error = f"Error: {error}"
    early.driver.after_s = 0.1
    early.driver.ends = "get_chuck_position"
    reply = execute(early, "_Move", x=15)
    assert reply.error == {"code": 503, "message": f"The connection to SENTIO was lost: {error}. Run Initialize again."}
    # The connection is closed as after a timeout, without an alive check: nothing more but *LOCAL and the close.
    assert early.driver.calls[-3:] == ["get_chuck_position", "local_mode", "disconnect"]
    assert not early.connection.is_open
    assert sink.events == [status({"address": "127.0.0.1", "port": listener.port}, False)]


def test_an_early_end_of_the_position_query_in_the_facts_stops_the_read(early, sink, listener):
    """In the read of the facts, the queries after the early end are not sent; the command keeps its Success."""
    early.driver.error = f"Error: {LINUX_EARLY_END}"
    early.driver.after_s = 0.0
    early.driver.ends = "get_chuck_position"
    reply = execute(early, "LocalMode")
    assert reply.ok, reply
    lost = lost_text(LINUX_EARLY_END)
    assert reply.data["facts"]["errors"][0] == f"get_chuck_position: {lost}"
    assert all(text.endswith(lost) for text in reply.data["facts"]["errors"])
    assert early.driver.calls[-3:] == ["get_chuck_position", "local_mode", "disconnect"]
    assert not early.connection.is_open
    assert sink.events == [status({"address": "127.0.0.1", "port": listener.port}, False)]


def test_the_same_text_of_the_position_query_after_the_limit_is_the_timeout(early):
    early.connection.machine.answer_timeout_s = 0.5
    early.driver.error = f"Error: {LINUX_EARLY_END}"
    early.driver.after_s = 1.0
    early.driver.ends = "get_chuck_position"
    reply = execute(early, "_Move", x=15)
    assert reply.error == {"code": 503, "message": timeout_text(0.5)}
    assert not early.connection.is_open


@pytest.mark.parametrize(
    "error",
    [
        # SENTIO's own refusal, with no errno.
        "The chuck position is not known",
        # An error of the system that is not its timeout: an ordinary failure, the alive check decides.
        "[Errno 104] Connection reset by peer",
        "[WinError 10054] An existing connection was forcibly closed by the remote host",
    ],
)
def test_another_error_of_the_position_query_is_still_the_503_of_the_separation_check(early, sink, error):
    early.driver.error = f"Error: {error}"
    early.driver.after_s = 0.0
    early.driver.ends = "get_chuck_position"
    reply = execute(early, "_Move", x=15)
    assert reply.error == {"code": 503, "message": f"No answer from the machine to the position query: {error}"}
    # The alive check found the connection alive (the fake's answer): it stays, no event, the machine given back.
    assert early.driver.calls[-3:] == ["get_chuck_position", "is_alive", "local_mode"]
    assert early.connection.is_open
    assert not early.connection.machine.timed_out
    assert sink.events == []


@pytest.mark.parametrize(
    "text, early_end",
    [
        (LINUX_EARLY_END, True),
        (WINDOWS_EARLY_END, True),
        ("[Errno 104] Connection reset by peer", False),
        ("[WinError 10054] An existing connection was forcibly closed by the remote host", False),
        ("[WinError 10052] The connection has been broken due to keep-alive activity", False),
        ("timed out", False),
        ("Errno 110 Connection timed out", False),
        ("The chuck failed [Errno 110]", False),
        ("", False),
    ],
)
def test_the_texts_of_an_early_end(text, early_end):
    assert is_early_end(text) is early_end


def test_the_same_error_after_the_limit_is_the_timeout(early, monkeypatch):
    early.connection.machine.answer_timeout_s = 0.5
    early.driver.ends = "get_chuck_position"
    reply = execute(early, "_Move", x=15)
    assert reply.error == {"code": 503, "message": timeout_text(0.5)}
    assert not early.connection.is_open


def test_after_an_early_end_every_later_call_of_the_request_says_so():
    client, peer = tcp_pair()
    try:
        driver = EndsEarly(client, os_timeout(), after_s=0.0)
        machine = Machine(driver, "192.0.2.10:35555")
        assert machine.limit_answer_wait(900.0)
        driver.ends = "get_chuck_z"
        with pytest.raises(MachineTimeout) as first:
            machine.get_chuck_z()
        assert first.value.message == lost_text(str(os_timeout()))
        assert machine.timed_out and machine.lost == str(os_timeout())
        count = len(driver.calls)
        with pytest.raises(MachineTimeout) as later:
            machine.get_chuck_xy()
        assert later.value.message == lost_text(str(os_timeout()))
        assert len(driver.calls) == count  # not sent
        machine.local_mode()  # *LOCAL waits for no answer: still sent
        assert driver.calls[-1] == "local_mode"
    finally:
        client.close()
        peer.close()


def test_python_s_own_socket_timeout_is_the_limit_whenever_it_comes():
    """`socket.timeout` (TimeoutError "timed out", no errno) comes only at the limit of the socket: it is never an early
    end, also when a test fakes it at once."""
    client, peer = tcp_pair()
    try:
        driver = EndsEarly(client, TimeoutError("timed out"), after_s=0.0)
        machine = Machine(driver, "192.0.2.10:35555")
        assert machine.limit_answer_wait(900.0)
        driver.ends = "get_chuck_z"
        with pytest.raises(MachineTimeout) as e:
            machine.get_chuck_z()
        assert e.value.message == timeout_text(900.0)
        assert machine.lost is None
    finally:
        client.close()
        peer.close()


# 2. A machine that vanishes is found within 30 s


class SocketOnly:
    def __init__(self, sock):
        self.sock = sock

    def _socket(self):
        return self.sock


def test_the_constant():
    assert UNACKNOWLEDGED_TIMEOUT_S == connection_module.UNACKNOWLEDGED_TIMEOUT_S == 30.0
    assert connection_module.ANSWER_TIMEOUT_S == 900.0


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="TCP_USER_TIMEOUT is an option of Linux")
def test_tcp_user_timeout_is_set_on_linux():
    client, peer = tcp_pair()
    try:
        machine = Machine(SocketOnly(client), "192.0.2.10:35555")
        assert machine.limit_answer_wait(900.0, UNACKNOWLEDGED_TIMEOUT_S) is True
        assert client.getsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT) == 30000
        assert machine.unacknowledged_timeout_s == 30.0
        # The read timeout is still the long one: a long command is not touched.
        assert client.gettimeout() == 900.0 and machine.answer_timeout_s == 900.0
    finally:
        client.close()
        peer.close()


@pytest.mark.skipif(sys.platform.startswith("linux"), reason="on Linux the option is set")
def test_elsewhere_nothing_is_set_and_one_debug_line_says_so(caplog):
    caplog.set_level(logging.DEBUG, logger="wptool.machine")
    client, peer = tcp_pair()
    try:
        machine = Machine(SocketOnly(client), "192.0.2.10:35555")
        assert machine.limit_answer_wait(900.0, UNACKNOWLEDGED_TIMEOUT_S) is True
        assert machine.unacknowledged_timeout_s is None
        assert client.gettimeout() == 900.0
        lines = [r.getMessage() for r in caplog.records if "TCP_USER_TIMEOUT" in r.getMessage()]
        assert len(lines) == 1 and lines[0].startswith("machine: no limit on data that SENTIO does not acknowledge")
        assert all(r.levelno == logging.DEBUG for r in caplog.records if "TCP_USER_TIMEOUT" in r.getMessage())
    finally:
        client.close()
        peer.close()


def test_the_connection_asks_for_the_limit(early):
    machine = early.connection.machine
    assert machine.answer_timeout_s == 900.0
    expected = UNACKNOWLEDGED_TIMEOUT_S if sys.platform.startswith("linux") else None
    assert machine.unacknowledged_timeout_s == expected


class OptionsSocket:
    """A socket that records its options; with `refuse`, setsockopt fails as on a system that lacks the option."""

    def __init__(self, refuse: bool = False):
        self.timeout: float | None = None
        self.options: list[tuple[int, int, int]] = []
        self.refuse = refuse

    def settimeout(self, seconds):
        self.timeout = seconds

    def setsockopt(self, level, option, value):
        if self.refuse:
            raise OSError(errno.ENOPROTOOPT, os.strerror(errno.ENOPROTOOPT))
        self.options.append((level, option, value))


class OptionsDriver(SocketOnly):
    """A driver with only a socket, and the two calls that the close of a connection makes."""

    def local_mode(self):
        pass

    def disconnect(self):
        pass


# The number of TCP_USER_TIMEOUT on Linux.
LINUX_TCP_USER_TIMEOUT = 18


@pytest.fixture
def as_on_linux(monkeypatch):
    """The driver layer runs as on Linux, with the option of Linux: the tests of the option run on every system."""
    monkeypatch.setattr(driver_module, "sys", types.SimpleNamespace(platform="linux"))
    monkeypatch.setattr(socket, "TCP_USER_TIMEOUT", LINUX_TCP_USER_TIMEOUT, raising=False)


def test_on_linux_the_option_is_set_in_milliseconds_on_the_tcp_level(as_on_linux):
    sock = OptionsSocket()
    machine = Machine(OptionsDriver(sock), "192.0.2.10:35555")
    assert machine.limit_answer_wait(900.0, UNACKNOWLEDGED_TIMEOUT_S) is True
    assert sock.options == [(socket.IPPROTO_TCP, LINUX_TCP_USER_TIMEOUT, 30000)]
    assert machine.unacknowledged_timeout_s == 30.0
    # The read timeout is still the long one.
    assert sock.timeout == 900.0 and machine.answer_timeout_s == 900.0


def test_a_system_that_refuses_the_option_still_connects(as_on_linux, listener, log_file, caplog):
    """An old kernel (or a sandbox) without TCP_USER_TIMEOUT: one warning, the 900 s limit, and the connection opens."""
    caplog.set_level(logging.WARNING, logger="wptool.machine")
    sock = OptionsSocket(refuse=True)
    config = Config(log=str(log_file), machine=listener.machine)
    connection = Connection(config, ToolState(), driver_factory=lambda where: OptionsDriver(sock))
    try:
        machine = connection.open(listener.machine)
        assert connection.is_open and connection.state.proberConnected
        assert sock.timeout == 900.0 and machine.answer_timeout_s == 900.0
        assert machine.unacknowledged_timeout_s is None
        lines = [r.getMessage() for r in caplog.records if r.name == "wptool.machine"]
        assert len(lines) == 1 and lines[0].startswith("machine: TCP_USER_TIMEOUT could not be set on the socket: ")
    finally:
        connection.close()


def test_the_connection_asks_for_the_30_s_on_every_system(as_on_linux, listener, log_file):
    """`Connection.open` passes `UNACKNOWLEDGED_TIMEOUT_S` to the driver layer (on Windows the real option is not set,
    so only this test sees it there)."""
    sock = OptionsSocket()
    config = Config(log=str(log_file), machine=listener.machine)
    connection = Connection(config, ToolState(), driver_factory=lambda where: OptionsDriver(sock))
    try:
        machine = connection.open(listener.machine)
        assert sock.options == [(socket.IPPROTO_TCP, LINUX_TCP_USER_TIMEOUT, 30000)]
        assert machine.unacknowledged_timeout_s == UNACKNOWLEDGED_TIMEOUT_S
    finally:
        connection.close()


# 4. The log file can be switched off


def steps_file(tmp_path: Path) -> Path:
    path = tmp_path / "steps.json"
    path.write_text(json.dumps(["ShowStatus"]), encoding="utf-8")
    return path


MODES = {
    "call": (["call", "{options}", "ShowStatus"], None),
    "run": (["run", "{steps}", "{options}"], None),
    "shell": (["shell", "{options}"], b"ShowStatus\nexit\n"),
    "serve": (["serve", "{options}"], b'{"id": "1", "command": "ShowStatus"}\n'),
}


def mode_args(mode: str, tmp_path: Path, options: list[str]) -> tuple[list[str], bytes | None]:
    words, stdin = MODES[mode]
    args = []
    for word in words:
        if word == "{options}":
            args.extend(options)
        elif word == "{steps}":
            args.append(str(steps_file(tmp_path)))
        else:
            args.append(word)
    return args, stdin


@pytest.mark.parametrize("mode", list(MODES))
def test_no_log_file_with_the_option_also_when_the_config_names_one(tmp_path, log_file, mode):
    config = write_config(tmp_path / "config.json", log_file)
    work = tmp_path / "work"
    work.mkdir()
    args, stdin = mode_args(mode, tmp_path, ["--config", str(config), "--mock", "--no-log-file"])
    result = run_tool(args, cwd=work, stdin=stdin)
    assert result.returncode == 0, result.stderr
    assert not log_file.exists()
    assert list(work.iterdir()) == []
    # The log on the error output is unchanged.
    assert b"command=ShowStatus" in result.stderr


def test_without_the_option_the_log_file_of_the_config_is_written(tmp_path, log_file):
    config = write_config(tmp_path / "config.json", log_file)
    result = run_tool(["call", "--config", str(config), "ShowStatus"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert "command=ShowStatus" in log_file.read_text(encoding="utf-8")


def test_a_working_directory_where_the_log_cannot_be_written_no_longer_ends_the_tool(tmp_path):
    # wptool.log, the default log file, cannot be opened there: a folder has its name (on any system).
    work = tmp_path / "work"
    (work / "wptool.log").mkdir(parents=True)
    result = run_tool(["call", "--mock", "ShowStatus"], cwd=work)
    assert result.returncode == 2
    assert b"config: log: cannot open wptool.log" in result.stderr
    result = run_tool(["call", "--mock", "--no-log-file", "ShowStatus"], cwd=work)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["status"] == "Success"


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="the mode of a folder: Linux, not as root")
def test_a_working_directory_that_cannot_be_written_no_longer_ends_the_tool(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    work.chmod(0o500)
    try:
        assert run_tool(["call", "--mock", "ShowStatus"], cwd=work).returncode == 2
        result = run_tool(["call", "--mock", "--no-log-file", "ShowStatus"], cwd=work)
        assert result.returncode == 0, result.stderr
        assert list(work.iterdir()) == []
    finally:
        work.chmod(0o700)


# 6. _Sim, through serve in a child process, as a host uses it


def start_mock(serve_tool, *args, env=None):
    process = serve_tool("--mock", *args, env=env)
    assert process.read()["event"] == "ready"
    assert process.read() == status(None, False)
    return process


def connect(process, request_id="init"):
    reply = process.request({"id": request_id, "command": "Initialize"})
    assert reply["status"] == "Success", reply
    assert process.read() == status(MOCK, True)
    return reply


def sim(process, request_id, **params):
    return process.request({"id": request_id, "command": "_Sim", "params": params})


def test_sim_drop_connection_and_restore_through_serve(serve_tool):
    process = start_mock(serve_tool)
    connect(process)
    assert sim(process, "1", action="dropConnection")["status"] == "Success"
    # The machine command after the drop: its error, then the status event.
    reply = process.request({"id": "2", "command": "LocalMode"})
    assert reply["status"] == "Success" and len(reply["data"]["facts"]["errors"]) == 7
    assert process.read() == status(MOCK, False)
    # While the machine is gone, Initialize finds nothing.
    reply = process.request({"id": "3", "command": "Initialize"})
    assert reply == {"id": "3", "status": "Error", "error": {"code": 503, "message": "The machine at mock:0 is not reachable"}}
    assert process.request({"id": "4", "command": "ShowStatus", "params": {"facts": False}})["data"]["proberConnected"] is False
    assert sim(process, "5", action="restore")["status"] == "Success"
    connect(process, "6")
    assert process.request({"id": "7", "command": "Shutdown"})["status"] == "Success"
    assert process.wait() == 0


def test_sim_show_status_finds_the_drop_while_nobody_sends_commands(serve_tool):
    process = start_mock(serve_tool)
    connect(process)
    assert process.request({"id": "1", "command": "ShowStatus", "params": {"facts": False}})["data"]["proberConnected"] is True
    assert sim(process, "2", action="dropConnection")["status"] == "Success"
    reply = process.request({"id": "3", "command": "ShowStatus", "params": {"facts": False}})
    assert reply["data"] == {"message": LOST_MESSAGE, "machine": MOCK, "proberConnected": False}
    assert process.read() == status(MOCK, False)


def test_sim_fail_next_through_serve(serve_tool):
    process = start_mock(serve_tool)
    connect(process)
    assert sim(process, "1", action="failNext", method="move_chuck_xy", message="SENTIO refused")["status"] == "Success"
    reply = process.request({"id": "2", "command": "MoveChuckXY", "params": {"x": 1, "y": 0, "position": "Relative"}})
    assert reply["error"] == {"code": 500, "message": "MoveChuckXY failed: SENTIO refused"}
    # Once only, and the connection is alive: no status event, the next move runs.
    reply = process.request({"id": "3", "command": "MoveChuckXY", "params": {"x": 1, "y": 0, "position": "Relative"}})
    assert reply["status"] == "Success", reply
    # The default text.
    assert sim(process, "4", action="failNext", method="get_chuck_z")["status"] == "Success"
    reply = process.request({"id": "5", "command": "LocalMode"})
    assert reply["data"]["facts"]["errors"] == ["get_chuck_z: The simulator failed this call on purpose (_Sim failNext)"]
    # restore clears a pending failNext.
    assert sim(process, "6", action="failNext", method="get_chuck_z")["status"] == "Success"
    assert sim(process, "7", action="restore")["status"] == "Success"
    assert process.request({"id": "8", "command": "LocalMode"})["data"]["facts"]["errors"] == []


def test_sim_delay_through_serve(serve_tool):
    process = start_mock(serve_tool)
    connect(process)
    assert sim(process, "1", action="delay", method="get_chuck_z", seconds=0.5)["status"] == "Success"
    for request_id in ("2", "3"):
        started = time.monotonic()
        assert process.request({"id": request_id, "command": "LocalMode"})["status"] == "Success"
        # Every call, until restore.
        assert time.monotonic() - started >= 0.5 - CLOCK_SLACK_S
    assert sim(process, "4", action="restore")["status"] == "Success"
    started = time.monotonic()
    assert process.request({"id": "5", "command": "LocalMode"})["status"] == "Success"
    assert time.monotonic() - started < 0.5


@pytest.mark.parametrize(
    "params, message",
    [
        ({"action": "failNext", "method": "no_such_method"}, "The simulator has no method no_such_method"),
        ({"action": "delay", "method": "is_alive", "seconds": 1}, "The simulator has no method is_alive"),
        ({"action": "failNext"}, "_Sim failNext needs the parameter method"),
        ({"action": "delay", "method": "get_chuck_z"}, "_Sim delay needs the parameter seconds"),
        ({"action": "failNext", "method": "get_chuck_z", "seconds": 1}, "_Sim failNext does not take the parameter seconds"),
        ({"action": "restore", "method": "get_chuck_z"}, "_Sim restore does not take the parameter method"),
        ({"action": "drop"}, "Invalid value for 'action': drop (allowed: dropConnection, failNext, delay, restore)"),
        ({"action": "delay", "method": "get_chuck_z", "seconds": 3601}, "Invalid value for 'seconds': 3601"),
        ({}, "Missing required parameter 'action' for _Sim"),
    ],
)
def test_sim_refuses_wrong_parameters_with_400(mock_engine, params, message):
    reply = mock_engine.execute(Request(command="_Sim", params=params))
    assert reply.error["code"] == 400, reply
    assert reply.error["message"].startswith(message), reply.error


def test_sim_works_only_on_the_simulator(serve_tool):
    process = serve_tool()
    assert process.read()["event"] == "ready"
    process.read()
    reply = sim(process, "1", action="restore")
    assert reply["error"] == {"code": 400, "message": "_Sim works only on the simulator"}


def test_sim_works_with_the_test_seam(serve_tool, tmp_path, log_file):
    listener = Listener()
    try:
        config = write_config(tmp_path / "seam.json", log_file, listener.machine)
        process = serve_tool(config=config, env=SEAM)
        assert process.read()["event"] == "ready"
        process.read()
        machine = {"address": "127.0.0.1", "port": listener.port}
        assert process.request({"id": "1", "command": "Initialize"})["status"] == "Success"
        assert process.read() == status(machine, True)
        assert sim(process, "2", action="dropConnection")["status"] == "Success"
        reply = process.request({"id": "3", "command": "MoveChuckXY", "params": {"x": 1, "y": 0, "position": "Relative"}})
        assert reply["error"]["code"] == 503
        assert process.read() == status(machine, False)
        # The lock is free: a second tool takes it.
        second = serve_tool(config=write_config(tmp_path / "second.json", log_file.with_name("second.log")), env=SEAM)
        assert second.read()["event"] == "ready"
        second.read()
        reply = second.request({"id": "a", "command": "Initialize", "params": machine})
        assert reply["status"] == "Success", reply
        assert second.read() == status(machine, True)
    finally:
        listener.close()


def test_sim_is_unknown_without_wptool_testing(tmp_path):
    line = b'{"id": "1", "command": "_Sim", "params": {"action": "restore"}}\n'
    result = run_tool(["serve", "--mock", "--no-log-file"], cwd=tmp_path, stdin=line, testing=False)
    assert result.returncode == 0, result.stderr
    reply = json.loads(result.stdout.decode("utf-8").splitlines()[2])
    assert reply["id"] == "1" and reply["error"]["code"] == 404
    describe = run_tool(["describe"], cwd=tmp_path, testing=False)
    assert "_Sim" not in {command["name"] for command in json.loads(describe.stdout)["commands"]}


def test_sim_is_listed_by_describe_with_wptool_testing(tmp_path):
    describe = run_tool(["describe"], cwd=tmp_path)
    commands = {command["name"]: command for command in json.loads(describe.stdout)["commands"]}
    assert commands["_Sim"]["kind"] == "OFFLINE"
    assert commands["_Sim"]["needsConnection"] is False
    assert commands["_Sim"]["params"]["action"]["choices"] == ["dropConnection", "failNext", "delay", "restore"]


# The simulator's hooks


def test_go_away_and_restore():
    sim = SimulatedProber()
    first = sim.link()
    sim.go_away()
    assert sim.gone and not first.is_alive()
    # A new link while the machine is gone is dead from the start.
    second = sim.link()
    assert not second.is_alive()
    with pytest.raises(ConnectionError):
        second.get_chuck_z()
    sim.delay("get_chuck_z", 1)
    sim.fail_next("get_chuck_xy", RuntimeError("no"))
    sim.restore()
    assert not sim.gone and sim.delays == {}
    # The dropped links stay dead, as after a restart: only a new one works.
    assert not first.is_alive() and not second.is_alive()
    third = sim.link()
    assert third.is_alive()
    assert third.get_chuck_xy() == (sim.x, sim.y)


def test_a_delay_is_for_every_call_of_the_method():
    sim = SimulatedProber()
    link = sim.link()
    sim.delay("get_chuck_z", 0.2)
    for _ in range(2):
        started = time.monotonic()
        link.get_chuck_z()
        assert time.monotonic() - started >= 0.2 - CLOCK_SLACK_S
    started = time.monotonic()
    link.get_chuck_xy()
    assert time.monotonic() - started < 0.2
    with pytest.raises(ValueError, match="The simulator has no method nothing"):
        sim.delay("nothing", 1)
