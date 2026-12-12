"""The abort, in this process: the flag of a request, the gate, the control line of serve, and the reply 409 of a
plain interruptible command. The control line through a child process: tests/test_serve_abort.py."""

import logging
import threading
import time

import pytest
from conftest import TEST_TOOL, new_tool

from svt_tool_kit import AbortFlag, Aborted
from svt_tool_kit.abort import KEPT_IDS, SLICE_S, AbortGate
from svt_tool_kit.engine import Engine, Request
from svt_tool_kit.events import MemorySink
from svt_tool_kit.modes.serve import LineBox, control_line, read_lines

# The flag.


def test_the_flag_before_the_abort():
    flag = AbortFlag()
    assert flag.requested is False
    flag.check()
    started = time.monotonic()
    assert flag.wait(0.1) is False
    flag.sleep(0.1)
    assert time.monotonic() - started >= 0.19


def test_the_flag_after_the_abort():
    flag = AbortFlag()
    assert flag.request() is True
    assert flag.requested is True
    with pytest.raises(Aborted):
        flag.check()
    started = time.monotonic()
    assert flag.wait(30) is True
    with pytest.raises(Aborted) as e:
        flag.sleep(30)
    assert str(e.value) == ""
    # At once, every time.
    assert time.monotonic() - started < 1
    # A second abort changes nothing.
    assert flag.request() is False
    assert flag.wait(30) is True


@pytest.mark.parametrize("how", ["wait", "sleep"])
def test_an_abort_during_the_wait_ends_it_at_once(how):
    flag = AbortFlag()
    got = []

    def waiter():
        started = time.monotonic()
        try:
            got.append(flag.wait(30) if how == "wait" else flag.sleep(30))
        except Aborted:
            got.append("Aborted")
        got.append(time.monotonic() - started)

    thread = threading.Thread(target=waiter)
    thread.start()
    time.sleep(0.3)
    flag.request()
    thread.join(5)
    assert got[0] == (True if how == "wait" else "Aborted")
    # Woken by the abort, not at the end of a slice or of the 30 s.
    assert got[1] < 0.3 + SLICE_S + 0.5


def test_the_flag_waits_in_slices_of_a_quarter_second(monkeypatch):
    # One C call per slice: Ctrl+C and the signals reach Python between two slices, on Windows too.
    timeouts = []

    class Lock:
        def acquire(self, blocking=True, timeout=-1):
            timeouts.append(timeout)
            time.sleep(min(timeout, 0.01))
            return False

    flag = AbortFlag()
    flag._released = Lock()
    flag.wait(0.6)
    assert SLICE_S == 0.25
    assert timeouts and max(timeouts) <= 0.25
    assert len(timeouts) >= 3


def test_a_muted_flag_does_not_look_at_the_abort():
    # The clean-up of a test: check returns, wait and sleep wait their whole time; requested still tells the truth.
    flag = AbortFlag()
    flag.request()
    flag.mute()
    flag.check()
    started = time.monotonic()
    assert flag.wait(0.3) is False
    flag.sleep(0.3)
    assert time.monotonic() - started >= 0.55
    assert flag.requested is True


@pytest.mark.parametrize("seconds", [True, "1", None, float("nan")])
def test_a_wait_takes_a_number(seconds):
    with pytest.raises(TypeError, match="a time in seconds is a number"):
        AbortFlag().wait(seconds)


def test_a_negative_wait_returns_at_once():
    assert AbortFlag().wait(-5) is False


def test_aborted_is_an_exception_with_an_optional_message():
    assert issubclass(Aborted, Exception)
    assert str(Aborted()) == "" and Aborted().message == ""
    assert str(Aborted("the operator asked")) == "the operator asked"


# The gate.


def test_an_abort_reaches_the_running_interruptible_request():
    gate = AbortGate()
    flag = gate.start("7", "RunTest", True)
    gate.request_abort("7")
    assert flag.requested
    gate.finish()


def test_an_abort_without_an_id_reaches_the_running_request():
    gate = AbortGate()
    flag = gate.start(None, "RunTest", True)
    gate.request_abort(None)
    assert flag.requested


def test_an_abort_never_sets_the_flag_of_a_command_that_is_not_interruptible(caplog):
    gate = AbortGate()
    flag = gate.start("7", "_Wait", False)
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        gate.request_abort("7")
        gate.request_abort(None)
    assert not flag.requested
    assert caplog.messages == [
        "Abort of request 7: _Wait is not interruptible; the line is dropped",
        "Abort without an id: _Wait is not interruptible; the line is dropped",
    ]
    gate.finish()
    # Not kept either: the next request with this id is not aborted.
    assert not gate.start("7", "RunTest", True).requested


def test_an_abort_without_an_id_when_nothing_runs_is_dropped(caplog):
    gate = AbortGate()
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        gate.request_abort(None)
    assert caplog.messages == ["Abort without an id: no request runs; the line is dropped"]
    assert not gate.start(None, "RunTest", True).requested


def test_an_abort_that_comes_before_its_request_is_kept():
    gate = AbortGate()
    gate.request_abort("7")
    flag = gate.start("7", "RunTest", True)
    assert flag.requested
    gate.finish()
    # Used up: a second request with the same id is not aborted.
    assert not gate.start("7", "RunTest", True).requested


def test_a_kept_abort_is_used_up_by_a_command_that_is_not_interruptible():
    gate = AbortGate()
    gate.request_abort("7")
    assert not gate.start("7", "_Wait", False).requested
    gate.finish()
    assert not gate.start("7", "RunTest", True).requested


def test_the_gate_keeps_the_last_100_ids():
    gate = AbortGate()
    for number in range(KEPT_IDS + 1):
        gate.request_abort(str(number))
    assert not gate.start("0", "RunTest", True).requested
    for number in (1, KEPT_IDS):
        assert gate.start(str(number), "RunTest", True).requested


def test_an_abort_of_a_request_that_ended_matches_nothing():
    gate = AbortGate()
    flag = gate.start("7", "RunTest", True)
    gate.finish()
    gate.request_abort("7")
    assert not flag.requested
    # The next request has its own flag.
    assert not gate.start("8", "RunTest", True).requested


def test_finish_does_not_need_the_lock():
    # Ctrl+C in the middle of start() could leave the lock taken: the finally of the request must still end.
    gate = AbortGate()
    gate.start("7", "RunTest", True)
    gate._lock.acquire()
    done = threading.Event()
    threading.Thread(target=lambda: (gate.finish(), done.set()), daemon=True).start()
    assert done.wait(5)
    gate._lock.release()


def test_two_threads_never_lose_an_abort():
    # The reader thread aborts "n" while the main thread starts request "n": the abort reaches it either way.
    for number in range(200):
        gate = AbortGate()
        request_id = str(number)
        thread = threading.Thread(target=gate.request_abort, args=(request_id,))
        thread.start()
        flag = gate.start(request_id, "RunTest", True)
        thread.join()
        assert flag.requested, number
        gate.finish()


# The engine: a plain interruptible command.


class AbortingSink(MemorySink):
    """Aborts the request at its progress event number `at`, as the reader thread would while the command runs."""

    def __init__(self, gate: AbortGate, at: int = 1, request_id: str | None = None):
        super().__init__()
        self.gate = gate
        self.at = at
        self.request_id = request_id

    def progress(self, request_id, data):
        super().progress(request_id, data)
        if len([e for e in self.events if e["event"] == "progress"]) == self.at:
            self.gate.request_abort(self.request_id)


def test_aborted_out_of_an_interruptible_command_is_409():
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=3), gate=gate)
    reply = engine.execute(Request(id="c", command="_Count", params={"to": 100, "pause": 0.01}))
    assert reply.to_dict() == {"id": "c", "status": "Error", "error": {"code": 409, "message": "_Count was aborted"}}
    # The abort does not reach the next request: each request gets a new flag.
    reply = engine.execute(Request(id="c", command="_Count", params={"to": 3, "pause": 0}))
    assert reply.data == {"message": "Counted to 3", "count": 3}


def test_an_interruptible_command_may_reply_after_its_abort():
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=2), gate=gate)
    reply = engine.execute(Request(command="_Count", params={"to": 100, "pause": 0.01, "quiet": True}))
    assert reply.data == {"message": "Stopped at 2", "count": 2}


def test_the_message_of_aborted_follows_the_409_text():
    tool = new_tool()

    @tool.command(name="Stop", summary="A test", level="Developer", interruptible=True)
    def stop(ctx):
        raise Aborted("the operator asked")

    @tool.command(name="Wrong", summary="A test", level="Developer")
    def wrong(ctx):
        raise Aborted("a command that is not interruptible")

    engine = Engine(tool)
    assert engine.execute(Request(command="Stop")).error == {"code": 409, "message": "Stop was aborted: the operator asked"}
    # A command that is not interruptible never gets an abort: Aborted out of it is a fault.
    assert engine.execute(Request(command="Wrong")).error == {"code": 500, "message": "Wrong failed: a command that is not interruptible"}


def test_a_command_that_is_not_interruptible_gets_a_flag_that_is_never_set():
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=1, request_id="w"), gate=gate)
    reply = engine.execute(Request(id="w", command="_Wait", params={"seconds": 0.3}))
    assert reply.data == {"message": "Waited 0.3 s", "aborted": False}


def test_a_refused_request_uses_up_its_kept_abort():
    gate = AbortGate()
    engine = Engine(TEST_TOOL, gate=gate)
    gate.request_abort("x")
    assert engine.execute(Request(id="x", command="_Count", params={"to": "many"})).error["code"] == 400
    reply = engine.execute(Request(id="x", command="_Count", params={"to": 2, "pause": 0}))
    assert reply.ok, reply


# The control line, as the reader thread sees it.


class Gate:
    def __init__(self):
        self.aborts = []

    def request_abort(self, request_id):
        self.aborts.append(request_id)


@pytest.mark.parametrize("line, request_id", [
    (b'{"control": "abort", "id": "7"}', "7"),
    (b'{"control": "abort"}', None),
    (b'  {"id": "7", "control": "abort"}\r', "7"),
])
def test_a_control_line_goes_to_the_gate(line, request_id):
    gate = Gate()
    assert control_line(line, gate) is True
    assert gate.aborts == [request_id]


@pytest.mark.parametrize("line, reason", [
    (b'{"control": "pause", "id": "7"}', 'unknown control "pause" (the control is abort)'),
    (b'{"control": "abort", "id": "7", "command": "RunTest"}', "unknown field 'command' (the fields are control and id)"),
    (b'{"control": "abort", "id": 7}', "the id of a control line must be a text"),
    (b'{"control": "abort", "id": null}', "the id of a control line must be a text"),
    (b'{"control": null}', "unknown control null"),
    (b'{"control": "abort", "control": "abort"}', "not strict JSON"),
    (b'{"control": "abort", "id": NaN}', "not strict JSON"),
])
def test_a_wrong_control_line_is_dropped_with_a_warning(caplog, line, reason):
    gate = Gate()
    with caplog.at_level(logging.WARNING, logger="svt_tool_kit.modes"):
        assert control_line(line, gate) is True
    assert gate.aborts == []
    assert len(caplog.records) == 1 and caplog.records[0].levelname == "WARNING"
    assert reason in caplog.messages[0]


@pytest.mark.parametrize("line", [
    b'{"id": "1", "command": "_Echo", "params": {"text": "\\"control\\""}}',
    b'{"id": "1", "command": "_Echo", "params": {"control": "abort"}}',
    b'["control"]',
    b'"control"',
    b'not json "control"',
    b'{"control": "abort"' + b"\xff}",
])
def test_a_line_that_is_not_a_control_line_goes_to_the_main_thread(line):
    gate = Gate()
    assert control_line(line, gate) is False
    assert gate.aborts == []


def test_the_reader_thread_gives_control_lines_to_the_gate():
    # A request and its abort in one write, then a request after an abort line: the requests go into the box in
    # their order, the aborts to the gate at once.
    gate = Gate()
    lines = LineBox()
    chunks = iter([
        b'{"id": "1", "command": "RunTest"}\n{"control": "abort", "id": "1"}\n',
        b'{"control": "abort"}\n{"id": "2", "command": "ShowStatus"}\n{"control": "abort", "id": "3"}',
        b"",
    ])
    read_lines(lambda: next(chunks), lines, gate)
    assert gate.aborts == ["1", None, "3"]
    assert lines.get(0) == b'{"id": "1", "command": "RunTest"}'
    assert lines.get(0) == b'{"id": "2", "command": "ShowStatus"}'
    assert len(lines) == 1  # the end marker


def test_without_a_gate_a_control_line_is_a_line():
    lines = LineBox()
    chunks = iter([b'{"control": "abort"}\n', b""])
    read_lines(lambda: next(chunks), lines)
    assert lines.get(0) == b'{"control": "abort"}'


def test_a_fault_of_the_gate_never_loses_the_line(caplog):
    class Broken:
        def request_abort(self, request_id):
            raise RuntimeError("broken")

    lines = LineBox()
    chunks = iter([b'{"control": "abort"}\n', b""])
    read_lines(lambda: next(chunks), lines, Broken())
    assert lines.get(0) == b'{"control": "abort"}'
    assert "Cannot check whether a line is a control line" in caplog.text
