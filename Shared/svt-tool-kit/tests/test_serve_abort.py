"""The control line abort, the end of the input, Ctrl+C and the signals during a test: the example test tool in
`serve` mode as a child process, driven as a host drives it (`ServeSession`).

The tool keeps its limit of the progress events here (one per 0.5 s, the first one at once).
"""

import signal
import sys
import time

import pytest
from conftest import TIMEOUT_S, read_until_reply, result_json, wait_for
from example_test_tool import SAFE

WINDOWS = sys.platform == "win32"
CLEANUP = "Cleanup: output off"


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


def test_an_abort_ends_the_running_test_and_the_tool_takes_the_next_request(testtool_session, tmp_path):
    session = testtool_session()
    start_loop(session, tmp_path / "a")
    time.sleep(0.3)
    started = time.monotonic()
    session.abort("7")
    reply, before = read_until_reply(session, "7")
    assert time.monotonic() - started < 5
    assert all(event["event"] == "progress" and event["id"] == "7" for event in before)
    data = reply["data"]
    assert reply["status"] == "Success"
    assert data["resultStatus"] == "CANCELLED"
    step = data["summary"]["points"]
    assert data["message"] == f"Loop CANCELLED: after step {step} of 1000"
    assert data["files"] == ["points.csv", "result.json"]
    assert result_json(tmp_path / "a")["resultStatus"] == "CANCELLED"
    # The tool goes on, and the abort does not reach the next request.
    reply, events = session.request("RunTest", loop(tmp_path / "b", points=3, pause=0)["params"], request_id="8")
    assert (reply["data"]["resultStatus"], reply["data"]["message"]) == ("SUCCESS", "Loop SUCCESS: All points measured")
    session.request("Shutdown", request_id="9")
    assert session.wait_exit() == 0
    err = session.stderr_text()
    assert err.count(CLEANUP) == 2
    assert err.count("Abort of request 7: RunTest is asked to stop") == 1


def test_a_request_and_its_abort_in_one_write_cancel_the_test_at_its_start(testtool_session, tmp_path):
    session = testtool_session()
    request = loop(tmp_path / "a")
    session.send_lines([request, {"control": "abort", "id": "7"}])
    reply, _ = read_until_reply(session, "7")
    data = reply["data"]
    assert data["resultStatus"] == "CANCELLED"
    # The reader thread saw the abort before the main thread started the request, as a rule: the test stops at its
    # first abort point. At the latest it stops at the wait after its first point.
    assert data["summary"].get("points", 0) <= 1, data
    assert data["message"] in ("Loop CANCELLED", "Loop CANCELLED: after step 1 of 1000")
    assert result_json(tmp_path / "a")["resultStatus"] == "CANCELLED"
    assert session.request("ShowStatus", request_id="8")[0]["status"] == "Success"
    logged(session, CLEANUP)


def test_aborts_that_match_nothing_are_dropped_and_the_tool_goes_on(testtool_session, tmp_path):
    session = testtool_session()
    assert session.request("ShowStatus", request_id="1")[0]["status"] == "Success"
    # The id of a request that ended, and no id while nothing runs: no reply, no harm.
    session.abort("1")
    session.abort()
    reply, events = session.request("RunTest", loop(tmp_path / "a", points=3, pause=0)["params"], request_id="2")
    assert reply["data"]["resultStatus"] == "SUCCESS"
    assert session.request("ShowStatus", request_id="3")[0]["id"] == "3"
    logged(session, "Abort without an id: no request runs; the line is dropped")
    logged(session, "Abort of request 1: no request with this id runs")


def test_an_abort_during_a_command_that_is_not_interruptible_is_dropped(testtool_session):
    session = testtool_session()
    session.send({"id": "w", "command": "_Wait", "params": {"seconds": 1}})
    assert session.read() == {"id": "w", "event": "progress", "data": {"message": "waiting"}}
    started = time.monotonic()
    session.abort("w")
    session.abort()
    reply = session.read(timeout=TIMEOUT_S)
    assert reply == {"id": "w", "status": "Success", "data": {"message": "Waited 1 s", "aborted": False}}
    assert time.monotonic() - started >= 0.5
    logged(session, "_Wait is not interruptible; the line is dropped", 2)


def test_a_wrong_control_line_gets_no_reply(testtool_session, tmp_path):
    session = testtool_session()
    # While nothing runs.
    session.send({"control": "pause"})
    assert session.request("ShowStatus", request_id="1")[0]["id"] == "1"
    # While a test runs: the next line that is not an event is the reply of the test.
    start_loop(session, tmp_path / "a")
    session.send_lines([{"control": "pause", "id": "7"}, {"control": "abort", "id": 7}, {"control": "abort", "id": "7", "now": True}])
    time.sleep(0.5)
    session.abort("7")
    reply, _ = read_until_reply(session, "7")
    assert reply["data"]["resultStatus"] == "CANCELLED"
    logged(session, "WARNING svt_tool_kit.modes: A control line is dropped", 4)


def test_two_aborts_are_as_one(testtool_session, tmp_path):
    session = testtool_session()
    start_loop(session, tmp_path / "a")
    session.send_lines([{"control": "abort", "id": "7"}, {"control": "abort", "id": "7"}])
    reply, _ = read_until_reply(session, "7")
    assert reply["data"]["resultStatus"] == "CANCELLED"
    # One reply, then the next request.
    assert session.request("ShowStatus", request_id="8")[0]["id"] == "8"
    logged(session, "RunTest was asked to stop already")
    logged(session, CLEANUP)


def test_a_request_line_after_an_abort_line_in_one_write_is_still_run(testtool_session):
    session = testtool_session()
    session.send({"id": "c", "command": "_Count", "params": {"to": 1000, "pause": 0.05}})
    assert session.read() == {"id": "c", "event": "progress", "data": {"count": 1}}
    session.send_lines([{"control": "abort", "id": "c"}, {"id": "s", "command": "ShowStatus"}])
    reply, _ = read_until_reply(session, "c")
    # A plain interruptible command that lets Aborted out.
    assert reply == {"id": "c", "status": "Error", "error": {"code": 409, "message": "_Count was aborted"}}
    reply, _ = read_until_reply(session, "s")
    assert reply["status"] == "Success"


def test_the_end_of_the_input_lets_the_test_finish(testtool_session, tmp_path):
    # A test survives the end of its host: it runs to its end, its reply is written, then the tool ends with 0.
    session = testtool_session()
    start_loop(session, tmp_path / "a", points=10, pause=0.1)
    session.close_input()
    reply, _ = read_until_reply(session, "7")
    assert (reply["data"]["resultStatus"], reply["data"]["summary"]) == ("SUCCESS", {"points": 10})
    assert session.wait_exit() == 0
    assert result_json(tmp_path / "a")["resultStatus"] == "SUCCESS"
    err = session.stderr_text()
    assert err.index(CLEANUP) < err.index("The end of the input: the tool ends") < err.index(SAFE)


SIGNALS = [("SIGBREAK", 149)] if WINDOWS else [("SIGTERM", 143), ("SIGHUP", 129)]


@pytest.mark.parametrize("name, code", SIGNALS)
def test_a_signal_during_a_test_writes_result_json_after_the_clean_up(testtool_session, tmp_path, name, code):
    # Windows: CTRL_BREAK_EVENT is SIGBREAK there; it reaches Python between two slices of the wait of ctx.sleep.
    session = testtool_session()
    start_loop(session, tmp_path / "a", pause=1)
    started = time.monotonic()
    session.send_signal(signal.CTRL_BREAK_EVENT if WINDOWS else getattr(signal, name))
    assert session.wait_exit() == code
    assert time.monotonic() - started < 5
    # No reply, no event: the tool has ended.
    with pytest.raises(EOFError):
        session.read()
    result = result_json(tmp_path / "a")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Loop CANCELLED: the tool was stopped")
    assert result["summary"] == {"points": 1}
    err = session.stderr_text()
    # The signal, the clean-up of the test, result.json, then the shutdown hooks of the tool.
    assert err.index(f"{name}: the tool ends") < err.index(CLEANUP) < err.index("Loop CANCELLED: the tool was stopped") < err.index(SAFE)


@pytest.mark.skipif(WINDOWS, reason="SIGINT cannot be sent to one process on Windows")
def test_ctrl_c_during_a_wait_of_60_s_ends_the_tool_within_a_second(testtool_session, tmp_path):
    session = testtool_session()
    start_loop(session, tmp_path / "a", points=2, pause=60)
    time.sleep(0.2)
    started = time.monotonic()
    session.send_signal(signal.SIGINT)
    assert session.wait_exit() == 130
    assert time.monotonic() - started < 3
    assert result_json(tmp_path / "a")["message"] == "Loop CANCELLED: the tool was stopped"
    assert CLEANUP in session.stderr_text()


def test_ctrl_c_during_a_wait_of_60_s_ends_the_tool_within_a_second_on_every_system(testtool_session, tmp_path):
    # Ctrl+C as the main thread sees it (`_thread.interrupt_main`, 0.3 s after the test starts its wait of 60 s): it
    # reaches Python only between two slices of the wait, as a signal on Windows. No real signal, so this runs on
    # Windows too (the model: tests/test_serve.py, test_ctrl_c_of_a_command_ends_serve_with_130).
    session = testtool_session()
    session.send({"id": "c", "command": "RunTest", "params": {
        "testType": "CtrlC", "testConfig": {"after": 0.3}, "setupConfig": {}, "dut": {"name": "D"}, "outputDir": str(tmp_path / "a"),
    }})
    assert session.read(timeout=TIMEOUT_S) == {"id": "c", "event": "progress", "data": {"message": "waiting 60 s"}}
    started = time.monotonic()
    assert session.wait_exit() == 130
    # 0.3 s, then at most one slice of 0.25 s, then the clean-up, result.json and the end of the tool.
    assert time.monotonic() - started < 3
    with pytest.raises(EOFError):
        session.read()
    result = result_json(tmp_path / "a")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "CtrlC CANCELLED: the tool was stopped")
    err = session.stderr_text()
    assert err.index(CLEANUP) < err.index(SAFE)
