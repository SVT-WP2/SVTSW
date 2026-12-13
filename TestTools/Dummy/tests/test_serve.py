"""The tool as a host runs it: `python -m dummytool serve --no-log-file` in a child process, driven with the JSON
lines of the contract. The documents travel as texts, as the database holds them: the test configuration as JSON,
the setup configuration as JSON5.

In a child process the kit sends at most one progress event per 0.5 s: a test reads the first one (sent at once) to
know that the test runs, and does not count the others.
"""

from __future__ import annotations

import json
import signal
import time

import pytest

from svt_tool_kit.harness import ServeSession

from conftest import (
    OUTPUT_OFF, TIMEOUT_S, WINDOWS, csv_lines, csv_steps, example_document, example_text, fast, log_actions,
    result_json, serve_argv,
)

READY = {"event": "ready", "tool": "dummy-tool", "version": "0.1.0", "contract": "0.2", "profiles": ["test/0.1"]}
STATUS = {"event": "status", "data": {}}
SWEEP = "test-config-voltage-sweep.json"
# instruments.log of a sweep that stopped at the start of step 3, before its voltage was set: the last line is the
# READ of step 2, and the clean-up did not run. For a host, this tail is the state of the setup.
UNTIL_STEP_2 = [
    "powerSupply 192.0.2.21 OUTPUT ON",
    "powerSupply 192.0.2.21 SET 10.000 V",
    "voltmeter 192.0.2.20 READ 0.009957 A",
    "powerSupply 192.0.2.21 SET 15.000 V",
    "voltmeter 192.0.2.20 READ 0.014961 A",
]


def params(test_config: dict, output_dir, test_type: str = "VoltageSweep") -> dict:
    """The parameters of a RunTest as an agent sends them."""
    return {
        "testType": test_type,
        "testConfig": json.dumps(test_config),
        "setupConfig": example_text("setup-config.json5"),
        "dut": {"name": "CHIP-0001"},
        "outputDir": str(output_dir),
    }


def start(session: ServeSession) -> None:
    """The first two lines of the tool: ready, with the profile, and the status event, which is {} and never changes."""
    assert session.wait_ready(timeout=TIMEOUT_S) == READY
    assert session.read(timeout=TIMEOUT_S) == STATUS


def read_reply(session: ServeSession, request_id: str) -> tuple[dict, list[dict]]:
    """Read until the reply of `request_id`. Returns it and the events before it."""
    events = []
    deadline = time.monotonic() + TIMEOUT_S
    while True:
        line = session.read(timeout=max(0.1, deadline - time.monotonic()))
        if "event" in line:
            events.append(line)
            continue
        assert line.get("id") == request_id, line
        return line, events


def lines_within(session: ServeSession, seconds: float) -> list[dict]:
    """The lines that the tool writes within `seconds`."""
    lines = []
    deadline = time.monotonic() + seconds
    while (left := deadline - time.monotonic()) > 0:
        try:
            lines.append(session.read(timeout=left))
        except TimeoutError:
            break
    return lines


def wait_for_log(session: ServeSession, text: str) -> None:
    """Wait until the error output of the tool (its log) has `text`."""
    deadline = time.monotonic() + TIMEOUT_S
    while text not in session.stderr_text():
        if time.monotonic() > deadline:
            raise TimeoutError(f"no {text!r} in the log of the tool:\n{session.stderr_text()[-3000:]}")
        time.sleep(0.05)


def test_the_session_of_the_plan(tmp_path):
    first, second = tmp_path / "first", tmp_path / "second"
    with ServeSession(serve_argv(), cwd=tmp_path) as session:
        start(session)
        # The sweep of the plan with the wait of the example file, 0.2 s: the abort comes long before its end.
        session.start_request("RunTest", params(example_document(SWEEP), first), request_id="7")
        assert session.read(timeout=TIMEOUT_S) == {
            "id": "7", "event": "progress", "data": {"step": 1, "totalSteps": 19, "percent": 5.3, "message": "10 V"},
        }
        session.abort("7")
        reply, events = read_reply(session, "7")
        assert all(event["event"] == "progress" and event["id"] == "7" for event in events)
        assert reply["status"] == "Success"
        data = reply["data"]
        assert data["resultStatus"] == "CANCELLED"
        points = data["summary"]["points"]
        assert points < 19
        assert data["message"] == f"VoltageSweep CANCELLED: after step {points} of 19"
        assert data["files"] == ["instruments.log", "result.json", "sweep.csv"]
        assert csv_steps(first) == list(range(1, points + 1))
        # The clean-up ran: the output is off.
        assert log_actions(first)[-2:] == OUTPUT_OFF
        assert result_json(first)["resultStatus"] == "CANCELLED"

        # The tool keeps running: a second RunTest, in another folder, runs to its end.
        reply, _ = session.request("RunTest", params(fast(example_document(SWEEP)), second), request_id="8", timeout=TIMEOUT_S)
        assert reply["data"]["resultStatus"] == "SUCCESS"
        assert reply["data"]["message"] == "VoltageSweep SUCCESS: 19 of 19 points"
        session.request("Shutdown", request_id="9", timeout=TIMEOUT_S)
        assert session.wait_exit(timeout=TIMEOUT_S) == 0


def test_the_end_of_the_input_during_a_sweep(tmp_path):
    out = tmp_path / "out"
    with ServeSession(serve_argv(), cwd=tmp_path) as session:
        start(session)
        session.start_request("RunTest", params({**example_document(SWEEP), "settleSeconds": 0.05}, out), request_id="1")
        assert session.read(timeout=TIMEOUT_S)["event"] == "progress"  # the test runs
        session.close_input()
        # The sweep runs to its end, and its reply is written; then the tool ends.
        reply, _ = read_reply(session, "1")
        assert reply["data"]["resultStatus"] == "SUCCESS"
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert result_json(out)["resultStatus"] == "SUCCESS"
    assert len(csv_steps(out)) == 19


def test_with_abort_at_end_of_input_the_end_of_the_input_cancels_the_sweep(tmp_path):
    # As a host starts the tool, so that a tool whose host died stops its test: the sweep stops at its next abort point,
    # the clean-up switches the output off, and the tool ends.
    out = tmp_path / "out"
    with ServeSession([*serve_argv(), "--abort-at-end-of-input"], cwd=tmp_path) as session:
        start(session)
        # The sweep of the plan with the wait of the example file, 0.2 s: the end of the input comes long before its end.
        session.start_request("RunTest", params(example_document(SWEEP), out), request_id="1")
        assert session.read(timeout=TIMEOUT_S)["event"] == "progress"  # the test runs
        session.close_input()
        reply, _ = read_reply(session, "1")
        data = reply["data"]
        assert data["resultStatus"] == "CANCELLED"
        points = data["summary"]["points"]
        assert points < 19
        assert data["message"] == f"VoltageSweep CANCELLED: after step {points} of 19"
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert result_json(out)["resultStatus"] == "CANCELLED"
    assert csv_steps(out) == list(range(1, points + 1))
    assert log_actions(out)[-2:] == OUTPUT_OFF


def test_a_hang_gets_no_reply_after_the_abort(tmp_path):
    out = tmp_path / "out"
    with ServeSession(serve_argv(), cwd=tmp_path) as session:
        start(session)
        session.start_request("RunTest", params(fast(example_document("test-config-voltage-sweep-hangs.json")), out), request_id="1")
        wait_for_log(session, "Simulated: the test hangs at step 3")
        session.abort("1")
        # The host waits (here 1 s): no reply comes, only progress events that were on the way.
        assert all(line.get("event") == "progress" for line in lines_within(session, 1.0))
        # The tool still runs; the host must end it.
        with pytest.raises(TimeoutError):
            session.wait_exit(timeout=0.1)
        session.kill()
        assert session.wait_exit(timeout=TIMEOUT_S) != 0
    # Killed: no clean-up and no result.json. The state of the setup is unknown: the output was not switched off.
    assert not (out / "result.json").exists()
    assert csv_steps(out) == [1, 2]
    assert log_actions(out) == UNTIL_STEP_2


def test_a_signal_still_ends_a_hang(tmp_path):
    # time.sleep in slices of 1 s: the signal reaches Python, the clean-up runs and result.json is written.
    out = tmp_path / "out"
    sig, code = (signal.CTRL_BREAK_EVENT, 149) if WINDOWS else (signal.SIGTERM, 143)
    with ServeSession(serve_argv(), cwd=tmp_path) as session:
        start(session)
        session.start_request("RunTest", params(fast(example_document("test-config-voltage-sweep-hangs.json")), out), request_id="1")
        wait_for_log(session, "Simulated: the test hangs at step 3")
        session.send_signal(sig)
        assert session.wait_exit(timeout=TIMEOUT_S) == code
    result = result_json(out)
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "VoltageSweep CANCELLED: the tool was stopped")
    assert log_actions(out)[-2:] == OUTPUT_OFF


def test_a_crash_ends_the_tool_at_once(tmp_path):
    out = tmp_path / "out"
    with ServeSession(serve_argv(), cwd=tmp_path) as session:
        start(session)
        session.start_request("RunTest", params(fast(example_document("test-config-voltage-sweep-crashes.json")), out), request_id="1")
        lines = []
        with pytest.raises(EOFError):
            while True:
                lines.append(session.read(timeout=TIMEOUT_S))
        # The output ended without a reply.
        assert all(line.get("event") == "progress" for line in lines)
        assert session.wait_exit(timeout=TIMEOUT_S) == 3
    assert not (out / "result.json").exists()
    # The rows before the crash are in the file; the clean-up did not run.
    assert csv_steps(out) == [1, 2]
    assert log_actions(out) == UNTIL_STEP_2


def test_two_tools_at_once(tmp_path):
    # Two setups, one tool each: each sweep in its own folder, at the same time.
    config = {**example_document(SWEEP), "settleSeconds": 0.05}
    with ServeSession(serve_argv(), cwd=tmp_path) as one, ServeSession(serve_argv(), cwd=tmp_path) as two:
        start(one)
        start(two)
        one.start_request("RunTest", params(config, tmp_path / "one"), request_id="1")
        two.start_request("RunTest", params(config, tmp_path / "two"), request_id="1")
        first, _ = read_reply(one, "1")
        second, _ = read_reply(two, "1")
    assert first["data"]["resultStatus"] == second["data"]["resultStatus"] == "SUCCESS"
    # They ran at the same time: each started before the other finished.
    assert first["data"]["startedAt"] < second["data"]["finishedAt"]
    assert second["data"]["startedAt"] < first["data"]["finishedAt"]
    assert csv_lines(tmp_path / "one") == csv_lines(tmp_path / "two")
