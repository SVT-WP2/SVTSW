"""`serve --abort-at-end-of-input`: the end of the input aborts the running request, and the requests that wait are not
run. A host starts its tools with it, so that a tool whose host died stops its test (contract, rule 8).

- The gate (`AbortGate.abort_all`) and the reader thread, in this process.
- `serve()` in this process, for the two orders of the two threads that a child process cannot force.
- The example test tool in `serve` mode as a child process, driven as a host drives it (`ServeSession`), with and
  without the option. The case "the host has gone" closes both pipes of the tool, so it drives the child process with
  `subprocess.Popen` itself: the thread of `ServeSession` that reads the output holds that pipe.
- The other modes refuse the option.
"""

import io
import json
import logging
import signal
import subprocess
import sys
import threading
import time

import pytest
from conftest import READY_TEST, STATUS_EMPTY, TEST_TOOL, TIMEOUT_S, config_of, read_until_reply, result_json, run_testtool, tool_env, wait_for
from conftest import testtool_argv as command_line  # not a test: pytest collects the names that start with test
from example_test_tool import SAFE

import svt_tool_kit.modes.serve as serve_module
from svt_tool_kit import cli
from svt_tool_kit.abort import AbortGate
from svt_tool_kit.harness import CREATE_NEW_PROCESS_GROUP, END_WAIT_S, _kill_tree
from svt_tool_kit.modes.serve import _EOF, LineBox, read_lines, serve

WINDOWS = sys.platform == "win32"
OPTION = "--abort-at-end-of-input"
CLEANUP = "Cleanup: output off"
ENDS = "The end of the input: the tool ends"


def loop(out, request_id="7", **test_config):
    """The request of a test of 1000 points, 0.05 s each: it runs until it is stopped."""
    return {
        "id": request_id,
        "command": "RunTest",
        "params": {
            "testType": "Loop",
            "testConfig": {"points": 1000, "pause": 0.05, **test_config},
            "setupConfig": {},
            "dut": {"name": "CHIP-0001"},
            "outputDir": str(out),
        },
    }


def start_loop(session, out, request_id="7", **test_config):
    """Start the loop and wait for its first progress event: the test runs."""
    session.send(loop(out, request_id, **test_config))
    first = session.read(timeout=TIMEOUT_S)
    assert (first["id"], first["event"], first["data"]["step"]) == (request_id, "progress", 1), first


def logged(session, text, count=1):
    """Wait until the error output of the tool has `text` `count` times (a thread reads it)."""
    wait_for(lambda: session.stderr_text().count(text) >= count, what=repr(text))
    assert session.stderr_text().count(text) == count


def no_more_lines(session):
    """The tool ended without another line: no reply for a request that waited."""
    with pytest.raises(EOFError):
        session.read(timeout=TIMEOUT_S)


# The gate.


def test_abort_all_before_a_start(caplog):
    gate = AbortGate()
    with caplog.at_level(logging.DEBUG, logger="svt_tool_kit.abort"):
        gate.abort_all()
    assert gate.all_aborted is True
    # Nothing runs: the end of the input of a tool that waits is its normal end, no line above DEBUG.
    assert [(r.levelname, r.message) for r in caplog.records] == [("DEBUG", "The end of the input: no request runs")]
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        # Every request that starts later is asked to stop at its start, when it is interruptible.
        flag = gate.start("1", "RunTest", True)
        assert flag.requested
        gate.finish()
        assert not gate.start("2", "_Wait", False).requested
        gate.finish()
        assert gate.start(None, "RunTest", True).requested
    assert caplog.messages == [
        "The end of the input: RunTest starts after it; it stops at its first abort point",
        "The end of the input: _Wait starts after it, and is not interruptible; it runs to its end",
        "The end of the input: RunTest starts after it; it stops at its first abort point",
    ]


def test_abort_all_during_a_run(caplog):
    gate = AbortGate()
    assert gate.all_aborted is False
    flag = gate.start("7", "RunTest", True)
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        gate.abort_all()
    assert flag.requested
    assert caplog.messages == ["The end of the input: RunTest is asked to stop"]
    gate.finish()
    assert gate.start("8", "RunTest", True).requested


def test_abort_all_during_a_command_that_is_not_interruptible(caplog):
    gate = AbortGate()
    flag = gate.start("w", "_Wait", False)
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        gate.abort_all()
    assert not flag.requested
    assert caplog.messages == ["The end of the input: _Wait is not interruptible; it runs to its end"]


def test_abort_all_after_a_control_line(caplog):
    gate = AbortGate()
    flag = gate.start("7", "RunTest", True)
    gate.request_abort("7")
    with caplog.at_level(logging.INFO, logger="svt_tool_kit.abort"):
        gate.abort_all()
    assert flag.requested
    assert caplog.messages == ["The end of the input: RunTest was asked to stop already"]


def test_abort_all_twice_is_as_once(caplog):
    gate = AbortGate()
    flag = gate.start("7", "RunTest", True)
    with caplog.at_level(logging.DEBUG, logger="svt_tool_kit.abort"):
        gate.abort_all()
        gate.abort_all()
    assert flag.requested and gate.all_aborted
    assert [(r.levelname, r.message) for r in caplog.records] == [
        ("INFO", "The end of the input: RunTest is asked to stop"),
        ("DEBUG", "The end of the input: told already"),
    ]


def test_abort_all_also_uses_up_a_kept_id():
    gate = AbortGate()
    gate.request_abort("7")
    gate.abort_all()
    assert gate.start("7", "RunTest", True).requested
    assert gate._kept == {}


def test_two_threads_never_lose_the_end_of_the_input():
    # The reader thread tells the gate while the main thread starts a request: the request is asked to stop either way.
    for number in range(200):
        gate = AbortGate()
        thread = threading.Thread(target=gate.abort_all)
        thread.start()
        flag = gate.start(str(number), "RunTest", True)
        thread.join()
        assert flag.requested, number
        gate.finish()


# The reader thread.


class Recorder:
    """A gate and a box that write what they get into one list, in order."""

    def __init__(self):
        self.order = []

    def request_abort(self, request_id):
        self.order.append(("control line", request_id))

    def abort_all(self):
        self.order.append("abort_all")


class RecordingBox(LineBox):
    def __init__(self, recorder):
        super().__init__()
        self.recorder = recorder

    def put(self, line):
        self.recorder.order.append(line)
        super().put(line)


def test_the_reader_thread_tells_the_gate_after_the_last_line_and_before_the_end_marker():
    recorder = Recorder()
    chunks = iter([b'{"id": "1", "command": "A"}\n{"control": "abort"}\n{"id": "2", "command": "B"}', b""])
    read_lines(lambda: next(chunks), RecordingBox(recorder), recorder, abort_at_end=True)
    # The last line without its end of line is still a line, and comes before the gate is told.
    assert recorder.order == [
        b'{"id": "1", "command": "A"}', ("control line", None), b'{"id": "2", "command": "B"}', "abort_all", _EOF,
    ]


def test_without_the_option_the_reader_thread_does_not_tell_the_gate():
    recorder = Recorder()
    chunks = iter([b'{"id": "1", "command": "A"}\n', b""])
    read_lines(lambda: next(chunks), RecordingBox(recorder), recorder)
    assert recorder.order == [b'{"id": "1", "command": "A"}', _EOF]


def test_an_input_that_cannot_be_read_counts_as_its_end(caplog):
    recorder = Recorder()

    def broken():
        raise OSError("the pipe broke")

    read_lines(broken, RecordingBox(recorder), recorder, abort_at_end=True)
    assert recorder.order == ["abort_all", _EOF]
    assert "Cannot read the standard input: it counts as its end" in caplog.text


def test_a_fault_with_the_last_line_still_tells_the_gate_and_puts_the_end_marker():
    recorder = Recorder()

    class Box(RecordingBox):
        def put(self, line):
            if line == b"last":
                raise RuntimeError("the box broke")
            super().put(line)

    chunks = iter([b"last", b""])
    with pytest.raises(RuntimeError, match="the box broke"):
        read_lines(lambda: next(chunks), Box(recorder), recorder, abort_at_end=True)
    assert recorder.order == ["abort_all", _EOF]


# serve() in this process: the two orders of the two threads.


class HeldInput:
    """A standard input that gives its bytes at once, then holds its end until `end` is set."""

    def __init__(self, data: bytes):
        self._data = data
        self.end = threading.Event()

    def read1(self, size=-1):
        data, self._data = self._data, b""
        if data:
            return data
        self.end.wait(TIMEOUT_S)
        return b""


def lines_of(out: io.BytesIO) -> list[dict]:
    return [json.loads(line) for line in out.getvalue().splitlines()]


def test_a_request_taken_just_before_the_end_of_the_input_stops_at_its_start(tmp_path, monkeypatch, caplog):
    """The main thread takes the line and checks the gate; right after the check, before the request starts, the reader
    thread tells the gate. Only the gate covers this order: the request is asked to stop at its start."""
    stdin = HeldInput(b'{"id": "c", "command": "_Count", "params": {"to": 1000, "pause": 0.05}}\n')

    class LateGate(AbortGate):
        @property
        def all_aborted(self):
            told = AbortGate.all_aborted.fget(self)
            if not told:
                # The reader thread at this moment: the end of the input, then its end marker.
                self.abort_all()
                stdin.end.set()
            return told

    monkeypatch.setattr(serve_module, "AbortGate", LateGate)
    out = io.BytesIO()
    with caplog.at_level(logging.INFO):
        assert serve(TEST_TOOL, config_of(tmp_path / "log", TEST_TOOL), stdin, out, abort_at_end_of_input=True) == 0
    assert lines_of(out)[2:] == [
        {"id": "c", "event": "progress", "data": {"count": 1}},
        {"id": "c", "status": "Error", "error": {"code": 409, "message": "_Count was aborted"}},
    ]
    assert "The end of the input: _Count starts after it; it stops at its first abort point" in caplog.messages


def test_a_line_taken_after_the_end_of_the_input_is_not_run(tmp_path, monkeypatch, caplog):
    """The gate was told before the main thread took the lines: none of them runs, also not a command that is not
    interruptible, a line that is not a request, or Shutdown. No reply, one log line each; the end as at every end."""

    class ToldGate(AbortGate):
        def __init__(self):
            super().__init__()
            self.abort_all()

    monkeypatch.setattr(serve_module, "AbortGate", ToldGate)
    stdin = io.BytesIO(
        b'{"id": "c", "command": "_Count", "params": {"to": 3, "pause": 0}}\n'
        b'{"id": "w", "command": "_Wait", "params": {"seconds": 0}}\n'
        b"not json\n"
        b"\n"
        b'{"command": "Shutdown"}\n'
    )
    out = io.BytesIO()
    with caplog.at_level(logging.INFO):
        assert serve(TEST_TOOL, config_of(tmp_path / "log", TEST_TOOL), stdin, out, abort_at_end_of_input=True) == 0
    assert lines_of(out) == [READY_TEST, STATUS_EMPTY]
    dropped = [r for r in caplog.records if "waited" in r.message]
    expected = [
        "The end of the input: request c (_Count) waited; it is not run, and gets no reply",
        "The end of the input: request w (_Wait) waited; it is not run, and gets no reply",
        "The end of the input: a line that waited is dropped without its reply (The line is not JSON: ",
        "The end of the input: a request without an id (Shutdown) waited; it is not run, and gets no reply",
    ]
    assert len(dropped) == len(expected), caplog.messages
    for record, text in zip(dropped, expected):
        assert record.levelname == "WARNING" and record.message.startswith(text), record.message
    assert not any("id=" in message for message in caplog.messages), "a request ran"
    assert SAFE in caplog.messages


# The example test tool as a child process: with the option.


def test_the_end_of_the_input_stops_an_interruptible_command(testtool_session):
    session = testtool_session(OPTION)
    session.send({"id": "c", "command": "_Count", "params": {"to": 1000, "pause": 0.05}})
    assert session.read(timeout=TIMEOUT_S) == {"id": "c", "event": "progress", "data": {"count": 1}}
    started = time.monotonic()
    session.close_input()
    reply, events = read_until_reply(session, "c")
    # The command ended early (it counts for 50 s), with the reply of an aborted command.
    assert time.monotonic() - started < 5
    assert reply == {"id": "c", "status": "Error", "error": {"code": 409, "message": "_Count was aborted"}}
    assert len(events) < 999
    assert session.wait_exit() == 0
    no_more_lines(session)
    err = session.stderr_text()
    assert err.index("The end of the input: _Count is asked to stop") < err.index(ENDS) < err.index(SAFE)


def test_the_end_of_the_input_cancels_a_test(testtool_session, tmp_path):
    session = testtool_session(OPTION)
    start_loop(session, tmp_path / "a")
    started = time.monotonic()
    session.close_input()
    reply, events = read_until_reply(session, "7")
    assert time.monotonic() - started < 5
    assert all(event["event"] == "progress" and event["id"] == "7" for event in events)
    data = reply["data"]
    assert reply["status"] == "Success"
    assert data["resultStatus"] == "CANCELLED"
    step = data["summary"]["points"]
    assert step < 1000
    assert data["message"] == f"Loop CANCELLED: after step {step} of 1000"
    assert data["files"] == ["points.csv", "result.json"]
    result = result_json(tmp_path / "a")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", data["message"])
    assert session.wait_exit() == 0
    no_more_lines(session)
    err = session.stderr_text()
    # The abort, the clean-up of the test, result.json, the end of the tool, then its shutdown hooks.
    assert err.count(CLEANUP) == 1
    order = ["The end of the input: RunTest is asked to stop", CLEANUP, data["message"], ENDS, SAFE]
    assert [err.index(text) for text in order] == sorted(err.index(text) for text in order)


def test_the_requests_that_wait_are_not_run(testtool_session, tmp_path):
    session = testtool_session(OPTION)
    start_loop(session, tmp_path / "a")
    # Written before the end of the input, while the test runs: they wait in the box of the tool.
    session.send(loop(tmp_path / "b", request_id="8"))
    session.send({"id": "9", "command": "ShowStatus"})
    session.send_raw(b"not json\n")
    session.close_input()
    reply, _ = read_until_reply(session, "7")
    assert reply["data"]["resultStatus"] == "CANCELLED"
    # No reply for the lines that waited, and the second test did not start: no folder, no clean-up.
    no_more_lines(session)
    assert session.wait_exit() == 0
    assert not (tmp_path / "b").exists()
    logged(session, "The end of the input: request 8 (RunTest) waited; it is not run, and gets no reply")
    logged(session, "The end of the input: request 9 (ShowStatus) waited; it is not run, and gets no reply")
    logged(session, "The end of the input: a line that waited is dropped without its reply (The line is not JSON")
    logged(session, CLEANUP)


def test_a_command_that_is_not_interruptible_runs_to_its_end(testtool_session):
    session = testtool_session(OPTION)
    # 3 s: time enough for the reader thread to see the end of the input while the command runs, also on a slow
    # computer; else the request behind it would run before the end is known.
    session.send({"id": "w", "command": "_Wait", "params": {"seconds": 3}})
    assert session.read(timeout=TIMEOUT_S) == {"id": "w", "event": "progress", "data": {"message": "waiting"}}
    session.send({"id": "s", "command": "ShowStatus"})
    started = time.monotonic()
    session.close_input()
    reply = session.read(timeout=TIMEOUT_S)
    # Not cut short: its flag was never set, and it waited about its 3 s (here at least 1 s after the end of the
    # input, with 2 s for a slow start).
    assert reply == {"id": "w", "status": "Success", "data": {"message": "Waited 3 s", "aborted": False}}
    assert time.monotonic() - started >= 1
    # The request behind it is not run.
    no_more_lines(session)
    assert session.wait_exit() == 0
    logged(session, "The end of the input: _Wait is not interruptible; it runs to its end")
    logged(session, "The end of the input: request s (ShowStatus) waited; it is not run, and gets no reply")


@pytest.mark.parametrize("level", ["INFO", "DEBUG"])
def test_nothing_runs_the_tool_ends_with_0_as_without_the_option(testtool_session, level):
    session = testtool_session(OPTION, "--log-level", level)
    assert session.request("ShowStatus", request_id="1")[0]["status"] == "Success"
    session.close_input()
    assert session.wait_exit() == 0
    no_more_lines(session)
    err = session.stderr_text()
    assert ENDS in err and SAFE in err
    # No line above DEBUG about an abort that found nothing.
    # A line of the log is "<date> <time> <level> <logger>: <message>".
    lines = [line.split(" ", 2)[2] for line in err.splitlines() if "svt_tool_kit.abort" in line]
    assert lines == (["DEBUG svt_tool_kit.abort: The end of the input: no request runs"] if level == "DEBUG" else []), lines


def test_a_signal_during_a_test_does_not_change(testtool_session, tmp_path):
    # As without the option: the clean-up, result.json, then the tool ends with 128 + the signal, without a reply.
    name, sig, code = ("SIGBREAK", signal.CTRL_BREAK_EVENT, 149) if WINDOWS else ("SIGTERM", signal.SIGTERM, 143)
    session = testtool_session(OPTION)
    start_loop(session, tmp_path / "a", pause=1)
    session.send_signal(sig)
    assert session.wait_exit() == code
    no_more_lines(session)
    result = result_json(tmp_path / "a")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Loop CANCELLED: the tool was stopped")
    err = session.stderr_text()
    assert err.index(f"{name}: the tool ends") < err.index(CLEANUP) < err.index(SAFE)


# The example test tool as a child process: without the option, as before.


def test_without_the_option_the_test_and_the_requests_behind_it_run_to_their_end(testtool_session, tmp_path):
    session = testtool_session()
    start_loop(session, tmp_path / "a", points=10, pause=0.1)
    session.send(loop(tmp_path / "b", request_id="8", points=2, pause=0))
    session.close_input()
    reply, _ = read_until_reply(session, "7")
    assert (reply["data"]["resultStatus"], reply["data"]["summary"]) == ("SUCCESS", {"points": 10})
    reply, _ = read_until_reply(session, "8")
    assert (reply["data"]["resultStatus"], reply["data"]["summary"]) == ("SUCCESS", {"points": 2})
    assert session.wait_exit() == 0
    no_more_lines(session)
    assert result_json(tmp_path / "a")["resultStatus"] == result_json(tmp_path / "b")["resultStatus"] == "SUCCESS"
    assert "svt_tool_kit.abort" not in session.stderr_text()


def test_without_the_option_an_interruptible_command_runs_to_its_end(testtool_session):
    session = testtool_session()
    session.send({"id": "c", "command": "_Count", "params": {"to": 10, "pause": 0.05}})
    assert session.read(timeout=TIMEOUT_S) == {"id": "c", "event": "progress", "data": {"count": 1}}
    session.close_input()
    reply, _ = read_until_reply(session, "c")
    assert reply == {"id": "c", "status": "Success", "data": {"message": "Counted to 10", "count": 10}}
    assert session.wait_exit() == 0


# The host has gone: the input and the output of the tool are both closed during a test.


def host_dies_during_a_loop(tmp_path, options, **test_config):
    """Start the example test tool as a host does, start a loop, and close both pipes once the test runs, the output
    first: from then on the tool cannot write a line. Returns the exit code and the error output of the tool."""
    # In a process group of its own, as ServeSession starts a tool, so that the end of the test can kill the tool with
    # what it started (on Windows the python.exe of a venv is a launcher, and the tool runs in its child).
    group = {"creationflags": CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
    with open(tmp_path / "stderr.log", "wb") as stderr:
        proc = subprocess.Popen(
            command_line("serve", "--no-log-file", *options),
            cwd=tmp_path, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, env=tool_env(), **group,
        )
        try:
            assert json.loads(proc.stdout.readline()) == READY_TEST
            assert json.loads(proc.stdout.readline()) == STATUS_EMPTY
            proc.stdin.write(json.dumps(loop(tmp_path / "a", **test_config)).encode("utf-8") + b"\n")
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline())["event"] == "progress"  # the test runs
            proc.stdout.close()
            proc.stdin.close()
            code = proc.wait(timeout=TIMEOUT_S)
        finally:
            # The kill of the harness: the tree of the tool, if it still runs (as ServeSession.close()).
            _kill_tree(proc, time.monotonic() + END_WAIT_S)
    return code, (tmp_path / "stderr.log").read_text(encoding="utf-8", errors="replace")


def test_the_host_has_gone_the_test_is_cancelled_and_the_tool_ends_with_1(tmp_path):
    started = time.monotonic()
    code, err = host_dies_during_a_loop(tmp_path, [OPTION])
    # The broken output: one log line, exit code 1. The clean-up and result.json came before.
    assert code == 1, err
    assert time.monotonic() - started < TIMEOUT_S / 2
    result = result_json(tmp_path / "a")
    assert result["resultStatus"] == "CANCELLED"
    assert result["summary"]["points"] < 1000
    assert "Traceback" not in err and "example-test-tool failed" not in err and "Exception ignored" not in err, err
    assert err.count("The output of the tool cannot be written") == 1, err
    order = ["The end of the input: RunTest is asked to stop", CLEANUP, result["message"], "The output of the tool cannot be written", SAFE]
    assert [err.index(text) for text in order] == sorted(err.index(text) for text in order), err


def test_without_the_option_the_host_has_gone_the_test_runs_to_its_end(tmp_path):
    code, err = host_dies_during_a_loop(tmp_path, [], points=10, pause=0.1)
    assert code == 1, err
    result = result_json(tmp_path / "a")
    assert (result["resultStatus"], result["summary"]) == ("SUCCESS", {"points": 10})
    assert err.count("The output of the tool cannot be written") == 1, err
    assert "svt_tool_kit.abort" not in err


# The other modes refuse the option.


@pytest.mark.parametrize("args, text", [
    (["shell", OPTION], f"unrecognized arguments: {OPTION}"),
    (["run", "steps.yaml", OPTION], f"unrecognized arguments: {OPTION}"),
    (["call", OPTION, "ShowStatus"], f"unrecognized arguments: {OPTION}"),
    # After <Command> it is a word of the command, as any option there.
    (["call", "ShowStatus", OPTION], f"Expected key=value, got '{OPTION}'"),
    (["describe", OPTION], f"unrecognized arguments: {OPTION}"),
])
def test_the_other_modes_refuse_the_option_with_exit_code_2(tmp_path, args, text):
    result = run_testtool(args, cwd=tmp_path)
    assert result.returncode == 2
    assert result.stdout == b""
    assert text in result.stderr.decode("utf-8")


def test_the_help_of_serve_names_the_option(capsys):
    assert cli.main(TEST_TOOL, ["serve", "--help"]) == 0
    assert OPTION in capsys.readouterr().out
    assert cli.main(TEST_TOOL, ["shell", "--help"]) == 0
    assert OPTION not in capsys.readouterr().out
