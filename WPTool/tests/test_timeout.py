"""The limit on the wait for an answer of SENTIO (`ANSWER_TIMEOUT_S`): the real shared driver and the real SENTIO
library, over TCP to a small fake SENTIO on a local port that answers, then goes silent. A short limit is patched in.

The fake answers as SENTIO does ("<code>,<cmd id>,<message>") the queries that the driver layer sends for the facts and
the separation check; `*RCS 1` and `*LOCAL` get no answer, as with SENTIO.
"""

import socket
import sys
import threading
import time

import pytest

from wptool import connection as connection_module
from wptool.config import Config, MachineConfig
from wptool.engine import Engine, Request

pytest.importorskip("sentio_prober_control.Sentio.ProberSentio", reason="the real SENTIO library (pip install -r requirements.txt)")

LIMIT_S = 0.5
GIVE_UP_S = 10.0
TIMEOUT_TEXT = f"SENTIO did not answer within {LIMIT_S:g} s: the connection is closed. Run Initialize again."

ANSWERS = {
    "map:die:get_current_index": "46,0,0",
    "map:get_num_dies Selected": "180",
    "status:get_prop Z_Position_Hint, chuck": "Separation",
    "get_chuck_position_hint": "Probing",
    # The library sends the reference Zero as "Z".
    "get_chuck_xy Wafer, Z": "1000.0,-2000.0",
    "get_chuck_z Z": "9800.0",
    "get_project Name": "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW",
}
NO_ANSWER = ("*RCS 1", "*LOCAL")
# The error code of an answer that refuses a command (any code but 0 is an error for the SENTIO library).
REFUSED_CODE = 2


def answer(line: str) -> str:
    if line.startswith("move_chuck_xy "):
        return "1015.0,-2000.0"  # the position after the move
    return ANSWERS.get(line, "OK")


class FakeSentio:
    """A local TCP server that reads SENTIO's commands, records them, and answers until `silent` is set."""

    def __init__(self):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen(8)
        self.port = self.sock.getsockname()[1]
        self.silent = False
        # The first word of a command -> the message of an error answer that SENTIO gives it (#426).
        self.refused: dict[str, str] = {}
        self.lines: list[str] = []
        self._conns = []
        threading.Thread(target=self._accept, daemon=True).start()

    @property
    def machine(self) -> MachineConfig:
        return MachineConfig("127.0.0.1", self.port)

    def _accept(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            self._conns.append(conn)
            threading.Thread(target=self._serve, args=(conn,), daemon=True).start()

    def _serve(self, conn):
        pending = b""
        while True:
            try:
                chunk = conn.recv(4096)
            except OSError:
                return
            if not chunk:
                return
            pending += chunk
            while b"\n" in pending:
                raw, pending = pending.split(b"\n", 1)
                line = raw.decode("ascii").strip()
                self.lines.append(line)
                if self.silent and line not in NO_ANSWER:
                    # A guard for the tests, not SENTIO: when the tool has no limit (a bug), hang up after a while, so
                    # that its test fails instead of hanging.
                    give_up = threading.Timer(GIVE_UP_S, conn.close)
                    give_up.daemon = True
                    give_up.start()
                if self.silent or line in NO_ANSWER:
                    continue
                refused = self.refused.get(line.split(" ", 1)[0])
                if refused is not None:
                    # An error code in the first field: the SENTIO library raises ProberException.
                    conn.sendall(f"{REFUSED_CODE},0,{refused}\n".encode("ascii"))
                    continue
                conn.sendall(f"0,0,{answer(line)}\n".encode("ascii"))

    def wait_for(self, line: str, after: int = 0, timeout: float = 10.0) -> None:
        """Wait until `line` came, after the first `after` lines."""
        deadline = time.monotonic() + timeout
        while line not in self.lines[after:] and time.monotonic() < deadline:
            time.sleep(0.02)

    def hang_up(self):
        """End every connection, as a SENTIO that stopped: the tool sees the end of its connection (#426)."""
        for conn in self._conns:
            try:
                conn.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            conn.close()

    def close(self):
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()
        for conn in self._conns:
            conn.close()


@pytest.fixture
def sentio():
    server = FakeSentio()
    yield server
    server.close()


@pytest.fixture
def engine(sentio, log_file, sink, monkeypatch):
    monkeypatch.setattr(connection_module, "ANSWER_TIMEOUT_S", LIMIT_S)
    started = Engine(Config(log=str(log_file), machine=sentio.machine), events=sink)
    yield started
    started.connection.close()


def test_the_limit_is_on_the_socket_of_the_sentio_driver(sentio, log_file):
    engine = Engine(Config(log=str(log_file), machine=sentio.machine))
    try:
        reply = engine.execute(Request(command="Initialize"))
        assert reply.ok, reply
        assert reply.data["facts"]["errors"] == []
        # The open project through the real library (#409): `get_project Name`, the message of the answer.
        assert reply.data["facts"]["projectName"] == "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
        assert "get_project Name" in sentio.lines
        machine = engine.connection.machine
        assert machine.answer_timeout_s == connection_module.ANSWER_TIMEOUT_S == 900.0
        assert machine._driver._socket().gettimeout() == 900.0
    finally:
        engine.connection.close()


def test_a_command_without_an_answer_is_503_and_closes_the_connection(engine, sentio, sink):
    assert engine.execute(Request(command="Initialize")).ok
    sentio.wait_for("*LOCAL")  # the give-back of Initialize reached the fake
    sink.events.clear()
    sentio.silent = True
    count = len(sentio.lines)
    started = time.monotonic()
    reply = engine.execute(Request(command="_Move", params={"x": 15}))
    assert reply.error == {"code": 503, "message": TIMEOUT_TEXT}
    assert time.monotonic() - started < LIMIT_S + 5
    assert not engine.connection.is_open
    assert engine.state.proberConnected is False
    assert sink.events[-1]["data"]["proberConnected"] is False
    sentio.wait_for("*LOCAL", after=count)
    # The separation check's query got no answer: no move was sent, then *LOCAL, which waits for no answer; nothing
    # after it (a late answer is never read as the answer of another command).
    assert sentio.lines[count:] == ["status:get_prop Z_Position_Hint, chuck", "*LOCAL"]
    # The next request starts with Initialize.
    assert engine.execute(Request(command="LocalMode")).error["code"] == 503
    sentio.silent = False
    assert engine.execute(Request(command="Initialize")).ok
    assert engine.execute(Request(command="_Move", params={"x": 15})).ok


def test_the_facts_without_an_answer_keep_the_success_and_close_the_connection(engine, sentio, sink):
    sentio.silent = True
    reply = engine.execute(Request(command="Initialize"))
    # The command has run: a failed read of the facts never changes the status of the reply.
    assert reply.ok, reply
    facts = reply.data["facts"]
    assert facts["errors"] == [f"get_current_index: {TIMEOUT_TEXT}"]
    assert {facts[name] for name in facts if name != "errors"} == {None}
    assert not engine.connection.is_open
    assert sink.events[-1] == {"event": "status", "data": {"machine": {"address": "127.0.0.1", "port": sentio.port}, "proberConnected": False}}
    sentio.wait_for("*LOCAL")
    # One query, no more: then *LOCAL.
    assert sentio.lines == ["*RCS 1", "map:die:get_current_index", "*LOCAL"]


def test_after_a_timeout_nothing_more_is_sent(engine, sentio):
    assert engine.execute(Request(command="Initialize")).ok
    sentio.wait_for("*LOCAL")
    machine = engine.connection.machine
    sentio.silent = True
    with pytest.raises(Exception) as e:
        machine.get_chuck_z()
    assert e.value.code == 503
    count = len(sentio.lines)
    with pytest.raises(Exception):
        machine.move_chuck_xy(1.0, 1.0, "Relative")
    assert len(sentio.lines) == count
    machine.local_mode()
    sentio.wait_for("*LOCAL", after=count)
    assert sentio.lines[count:] == ["*LOCAL"]


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="TCP_USER_TIMEOUT is an option of Linux")
def test_the_unacknowledged_limit_is_on_the_socket_of_the_sentio_driver(engine, sentio):
    """#426: data that SENTIO does not acknowledge ends the read after 30 s, on the real socket of the shared driver."""
    assert engine.execute(Request(command="Initialize")).ok
    machine = engine.connection.machine
    assert machine.unacknowledged_timeout_s == connection_module.UNACKNOWLEDGED_TIMEOUT_S == 30.0
    assert machine._driver._socket().getsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT) == 30000


def test_a_sentio_that_hung_up_is_found_after_the_failed_request(engine, sentio, sink):
    """#426: the alive check of the real shared driver (select and a peek: it sends nothing) finds the end of the
    connection after a failed request; the connection is closed and the status event says so."""
    assert engine.execute(Request(command="Initialize")).ok
    sentio.wait_for("*LOCAL")
    sink.events.clear()
    sentio.hang_up()
    reply = engine.execute(Request(command="_Move", params={"x": 15}))
    # The error of today: the separation check gets no answer.
    assert reply.error["code"] == 503
    assert reply.error["message"].startswith("No answer from the machine to the position query"), reply.error
    assert not engine.connection.is_open
    assert sink.events == [{"event": "status", "data": {"machine": {"address": "127.0.0.1", "port": sentio.port}, "proberConnected": False}}]
    assert engine.execute(Request(command="LocalMode")).error["code"] == 503
    assert engine.execute(Request(command="Initialize")).ok


@pytest.mark.parametrize(
    "command, refused, error",
    [
        # An Error reply.
        ("_Move", "move_chuck_xy", True),
        # A Success whose facts have an error (a failed read never fails the command).
        ("LocalMode", "get_chuck_z", False),
    ],
)
def test_a_request_that_sentio_refused_on_a_live_connection_keeps_it(engine, sentio, sink, command, refused, error):
    """#426: after a request that went wrong on a live connection, the alive check of the real shared driver (select
    and a peek) finds it alive: it stays open, the alive check sends nothing (only *LOCAL follows the refused command),
    and no status event comes. The simulator's `is_alive` is a flag; this is the real one."""
    assert engine.execute(Request(command="Initialize")).ok
    sentio.wait_for("*LOCAL")
    sink.events.clear()
    count = len(sentio.lines)
    sentio.refused[refused] = "SENTIO refused it"
    reply = engine.execute(Request(command=command, params={"x": 15} if command == "_Move" else {}))
    if error:
        assert reply.error["code"] == 500 and "SENTIO refused it" in reply.error["message"], reply.error
    else:
        assert reply.ok, reply
        assert [text.split(":")[0] for text in reply.data["facts"]["errors"]] == ["get_chuck_z"]
    assert engine.connection.is_open
    assert engine.state.proberConnected is True
    assert sink.events == []
    sentio.wait_for("*LOCAL", after=count)
    time.sleep(0.2)
    sent = sentio.lines[count:]
    refused_at = next(i for i, line in enumerate(sent) if line.startswith(refused))
    # Nothing between the refused command and *LOCAL but the queries of the facts that a Success reads after it.
    assert sent[-1] == "*LOCAL" and sent.count("*LOCAL") == 1
    if error:
        assert sent[refused_at + 1:] == ["*LOCAL"]
    # The connection works: the next request runs on it.
    sentio.refused.clear()
    assert engine.execute(Request(command="_Move", params={"x": 15})).ok


def test_show_status_without_facts_sends_nothing_to_sentio(engine, sentio, sink):
    """#426: the alive check of the real shared driver sends nothing, and no *LOCAL follows it."""
    assert engine.execute(Request(command="Initialize")).ok
    sentio.wait_for("*LOCAL")
    count = len(sentio.lines)
    sink.events.clear()
    reply = engine.execute(Request(command="ShowStatus", params={"facts": False}))
    assert reply.data["proberConnected"] is True and "facts" not in reply.data
    time.sleep(0.3)
    assert sentio.lines[count:] == []
    assert sink.events == []
    sentio.hang_up()
    reply = engine.execute(Request(command="ShowStatus", params={"facts": False}))
    assert reply.data["proberConnected"] is False
    assert reply.data["message"].endswith("not connected (the connection to the machine was lost)")
    assert sink.events[-1]["data"]["proberConnected"] is False


def test_the_simulator_has_no_limit_and_its_timeout_error_is_an_ordinary_failure(mock_engine):
    assert mock_engine.execute(Request(command="Initialize")).ok
    assert mock_engine.connection.machine.answer_timeout_s is None
    mock_engine.connection.simulator.fail_next("get_chuck_z", TimeoutError("no answer"))
    reply = mock_engine.execute(Request(command="LocalMode"))
    assert reply.ok and reply.data["facts"]["errors"] == ["get_chuck_z: no answer"]
    assert mock_engine.connection.is_open
