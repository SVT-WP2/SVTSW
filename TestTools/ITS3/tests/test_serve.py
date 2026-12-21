"""The tool as the agent of a setup runs it: `python -m its3tool --config <the local file> serve --no-log-file` in a
child process (`ServeSession`), driven with the JSON lines of the contract. The abort during the program (a stand-in
that ends on the interrupt, one that ignores it, one that ignores the terminate too), during setup.sh, program_mts.py,
set_daq.py and RunTest, a signal to the tool, the end of the input, and a child that the program leaves: the test ends,
`CANCELLED`, and no process is left. And the safe state: after an abort it runs to its end, though the abort was asked,
and the whole end takes less than abortGraceSeconds; after a signal to the tool it runs too; a signal to the tool
while it runs cuts it (the kit's short way)."""

from __future__ import annotations

import json
import signal
import time

import pytest

from svt_tool_kit.harness import ServeSession

from conftest import (
    LINK_TEST_FIRMWARE, TEST_SYSTEM_FIRMWARE, TIMEOUT_S, example_text, log_lines, prepared_setup, result_json, run_params,
    sequence_document, serve_argv, setup_document, single_test_document, wait_for, wait_gone,
)

from its3tool.steps import ABORT_GRACE_SECONDS

SAFE_STATE = {"command": ["utility_scripts/standin_safe_state.py"]}

READY = {"event": "ready", "tool": "its3-tool", "version": "0.1.0", "contract": "0.2", "profiles": ["test/0.1"]}
STATUS = {"event": "status", "data": {}}


def start(bench, *more: str, **variables: str) -> ServeSession:
    session = ServeSession(serve_argv(bench.local_file, *more), cwd=bench.folder, env=bench.env(**variables))
    assert session.wait_ready(timeout=TIMEOUT_S) == READY
    assert session.read(timeout=TIMEOUT_S) == STATUS
    return session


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


def log_has(out, text: str, name: str = "RunSequence.log"):
    def look() -> bool:
        path = out / name
        return path.exists() and text in path.read_text(encoding="utf-8")

    return look


def program_pid(bench, program: str = "RunSequence") -> int:
    wait_for(lambda: bench.program_calls(program), what=f"the start of {program}")
    return bench.program_calls(program)[0]["pid"]


@pytest.mark.parametrize("block, stopped_with, exit_code, signal_number", [
    ({"hangAtStep": 2}, "interrupt", 130, None),
    ({"hangAtStep": 2, "ignoreInterrupt": True}, "terminate", None, 15),
    ({"hangAtStep": 2, "ignoreInterrupt": True, "ignoreTerminate": True}, "kill", None, 9),
])
def test_an_abort_during_the_program(bench, out, block, stopped_with, exit_code, signal_number):
    path = bench.sequence_file("aborted", **block)
    with start(bench) as session:
        session.start_request("RunTest", run_params({**sequence_document(), "sequence": path}, setup_document(), out), request_id="7")
        pid = program_pid(bench)
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        session.abort("7")
        reply, events = read_reply(session, "7")
        data = reply["data"]
        assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Sequence CANCELLED: RunSequence was ended")
        summary = data["summary"]
        # The summary says which step of the stop plan ended the program.
        assert (summary["stoppedWith"], summary["exitCode"], summary["signal"]) == (stopped_with, exit_code, signal_number)
        assert summary["stopSeconds"] is not None and summary["reportedResult"] is None
        assert wait_gone(pid), "RunSequence still runs"
        assert result_json(out)["resultStatus"] == "CANCELLED"
        if stopped_with == "interrupt":
            assert log_lines(out)[-1] == "Interrupted"
        # The tool keeps running: a second test runs to its end.
        reply, _ = session.request("RunTest", run_params(sequence_document(), setup_document(), out.parent / "second"),
                                   request_id="8", timeout=TIMEOUT_S)
        assert reply["data"]["resultStatus"] == "SUCCESS", reply["data"]["message"]
        session.request("Shutdown", request_id="9", timeout=TIMEOUT_S)
        assert session.wait_exit(timeout=TIMEOUT_S) == 0


def test_an_abort_during_setup_sh(bench, out):
    bench.setup_script("echo 'waiting for the hardware'\nsleep 30\n")
    with start(bench) as session:
        session.start_request("RunTest", run_params(sequence_document(), setup_document(), out), request_id="1")
        wait_for(log_has(out, "waiting for the hardware", "environment.log"), what="setup.sh")
        session.abort("1")
        reply, _ = read_reply(session, "1")
        data = reply["data"]
        assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Sequence CANCELLED: setup.sh load was ended")
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert bench.program_calls() == []
    assert bench.environment_files() == []


def test_a_signal_to_the_tool_during_the_program(bench, out):
    with start(bench) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), setup_document(), out), request_id="1")
        pid = program_pid(bench)
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        session.send_signal(signal.SIGTERM)
        assert session.wait_exit(timeout=TIMEOUT_S) == 143
    assert wait_gone(pid)
    result = result_json(out)
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Sequence CANCELLED: the tool was stopped")


def test_a_signal_to_the_tool_during_setup_sh(bench, out):
    bench.setup_script("echo 'waiting for the hardware'\nsleep 30\n")
    with start(bench) as session:
        session.start_request("RunTest", run_params(sequence_document(), setup_document(), out), request_id="1")
        wait_for(log_has(out, "waiting for the hardware", "environment.log"), what="setup.sh")
        session.send_signal(signal.SIGTERM)
        assert session.wait_exit(timeout=TIMEOUT_S) == 143
    assert result_json(out)["resultStatus"] == "CANCELLED"
    assert bench.environment_files() == []


def test_the_end_of_the_input_with_abort_at_end_of_input(bench, out):
    with start(bench, "--abort-at-end-of-input") as session:
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), setup_document(), out), request_id="1")
        pid = program_pid(bench)
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        session.close_input()
        reply, _ = read_reply(session, "1")
        assert reply["data"]["resultStatus"] == "CANCELLED"
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert wait_gone(pid)


def test_an_abort_with_a_child_that_ignores_the_signals(bench, out):
    path = bench.sequence_file("child", child="withOutput", hangAtStep=1)
    with start(bench) as session:
        session.start_request("RunTest", run_params({**sequence_document(), "sequence": path}, setup_document(), out), request_id="1")
        pid = program_pid(bench)
        wait_for(log_has(out, "started a helper process"), what="the child of RunSequence")
        child = int(next(line for line in log_lines(out) if "started a helper process" in line).rsplit(" ", 1)[1])
        wait_for(log_has(out, "step 1 waits for the hardware"), what="the hang of RunSequence")
        session.abort("1")
        reply, _ = read_reply(session, "1")
        assert reply["data"]["resultStatus"] == "CANCELLED"
        assert reply["data"]["summary"]["stoppedWith"] == "interrupt"
    assert wait_gone(pid) and wait_gone(child), "a process of the test is left"


def test_the_documents_as_texts_in_json5(bench, out):
    # As the database holds them: the example setup configuration itself.
    params = {**run_params(sequence_document(), setup_document(), out), "setupConfig": example_text("setup-config.json5")}
    params["testConfig"] = json.dumps(sequence_document())
    with start(bench) as session:
        reply, events = session.request("RunTest", params, request_id="1", timeout=TIMEOUT_S)
        assert reply["data"]["resultStatus"] == "SUCCESS"
        assert events and all(event["event"] == "progress" for event in events)


# An abort during each step that prepares the setup, and during RunTest: the program of the step is ended, the later
# steps do not run, and the safe state runs (the setup was touched).


@pytest.mark.parametrize("step, program, log, waiting", [
    ("program_mts.py", "program_mts.py", "program_mts.log", "programming the FPGA"),
    ("set_daq.py", "set_daq.py", "set_daq.log", "setting the DAQ"),
    ("RunTest", "RunTest", "RunTest.log", "step 1 waits for the hardware"),
])
def test_an_abort_during_each_step(bench, out, step, program, log, waiting):
    bench.with_local(safeState=SAFE_STATE)
    setup = prepared_setup()
    test = single_test_document()
    variables = {}
    if step == "program_mts.py":
        variables["ITS3_STANDIN_PROGRAM_MTS"] = json.dumps({"seconds": 60})
    elif step == "set_daq.py":
        setup = prepared_setup(testSystem=bench.test_system_file("ts_daq_hangs", setDaqSeconds=60))
    else:
        test = {**test, "test": bench.test_file("hangs", hangAtStep=1)}
    with start(bench, **variables) as session:
        session.start_request("RunTest", run_params(test, setup, out, test_type="SingleTest"), request_id="1")
        pid = program_pid(bench, program)
        wait_for(log_has(out, waiting, log), what=f"the wait of {program}")
        session.abort("1")
        reply, _ = read_reply(session, "1")
        data = reply["data"]
        assert (data["resultStatus"], data["message"]) == ("CANCELLED", f"SingleTest CANCELLED: {program} was ended")
        assert data["summary"]["safeState"] == "done"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert wait_gone(pid)
    programs = [call["program"] for call in bench.calls()]
    # The step that was cut is the last of the test; then the safe state.
    assert programs[-2:] == [program, "standin_safe_state.py"]
    assert programs.count("RunTest") == (1 if step == "RunTest" else 0)
    assert log_lines(out, log)[-1] == "Interrupted"


def test_a_load_that_was_cut_leaves_no_memory(bench, out):
    # A link test: the test system firmware is loaded and remembered; the load of the link test firmware is cut.
    with start(bench, ITS3_STANDIN_PROGRAM_MTS=json.dumps({"seconds": 60, "firmware": LINK_TEST_FIRMWARE})) as session:
        session.start_request("RunTest", run_params(sequence_document(firmware="linkTest"), prepared_setup(), out), request_id="1")
        wait_for(log_has(out, f"with {LINK_TEST_FIRMWARE}", "program_mts.log"), what="the load of the link test firmware")
        assert not bench.memory_file.exists()  # deleted before the load
        session.abort("1")
        reply, _ = read_reply(session, "1")
        assert reply["data"]["message"] == "Sequence CANCELLED: program_mts.py was ended"
        assert reply["data"]["summary"]["fpga"] == {"loaded": [TEST_SYSTEM_FIRMWARE], "now": None}
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    # What is loaded is not known: the next test loads.
    assert not bench.memory_file.exists()
    assert bench.fpga_has() is None


# The safe state through serve.


def test_after_an_abort_the_safe_state_runs_to_its_end(bench, out):
    bench.with_local(safeState=SAFE_STATE)
    seconds = 2
    with start(bench, ITS3_STANDIN_SAFE_STATE=json.dumps({"seconds": seconds})) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), prepared_setup(), out), request_id="1")
        pid = program_pid(bench)
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        aborted = time.monotonic()
        session.abort("1")
        reply, events = read_reply(session, "1")
        took = time.monotonic() - aborted
        data = reply["data"]
        assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Sequence CANCELLED: RunSequence was ended")
        # The abort was asked, and the safe state still ran its whole time: the summary says so.
        assert data["summary"]["safeState"] == "done"
        assert "cleanupErrors" not in data
        assert log_lines(out, "safe_state.log") == ["standin_safe_state.py: bringing the setup into its safe state", "standin_safe_state.py: done"]
        assert result_json(out)["summary"]["safeState"] == "done"
        # The whole end: the stop of the program, then the safe state; within abortGraceSeconds.
        assert seconds <= took < ABORT_GRACE_SECONDS
        assert events[-1]["data"]["message"] == "Bringing the setup into its safe state (safeState of the local file)"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
    assert wait_gone(pid)
    # The safe state started after the program had ended.
    assert [call["program"] for call in bench.calls()][-2:] == ["RunSequence", "standin_safe_state.py"]
    assert wait_gone(bench.program_calls("standin_safe_state.py")[0]["pid"])


def test_the_host_sees_the_safe_state_step_while_it_runs(bench, out):
    # The kit sends the last progress event of the test right before the clean-up; the tool waits out its progress
    # interval, so that the event of the safe state goes out at once, not with the reply.
    bench.with_local(safeState=SAFE_STATE)
    with start(bench, ITS3_STANDIN_SAFE_STATE=json.dumps({"seconds": 4})) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), setup_document(), out), request_id="1")
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        session.abort("1")
        deadline = time.monotonic() + TIMEOUT_S
        while True:
            line = session.read(timeout=max(0.1, deadline - time.monotonic()))
            assert "event" in line, f"the reply came before the progress event of the safe state: {line}"
            if line["event"] == "progress" and line["data"]["message"] == "Bringing the setup into its safe state (safeState of the local file)":
                break
        # The safe state command still runs when the host learns of it.
        log = out / "safe_state.log"
        assert not log.exists() or "standin_safe_state.py: done" not in log.read_text(encoding="utf-8")
        pid = program_pid(bench, "standin_safe_state.py")
        assert not wait_gone(pid, seconds=0.5)
        reply, _ = read_reply(session, "1")
        assert reply["data"]["summary"]["safeState"] == "done"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0


def test_after_a_signal_to_the_tool_the_safe_state_runs(bench, out):
    bench.with_local(safeState=SAFE_STATE)
    with start(bench) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), setup_document(), out), request_id="1")
        pid = program_pid(bench)
        wait_for(log_has(out, "step 2 waits for the hardware"), what="the hang of RunSequence")
        session.send_signal(signal.SIGTERM)
        assert session.wait_exit(timeout=TIMEOUT_S) == 143
    assert wait_gone(pid)
    result = result_json(out)
    assert (result["resultStatus"], result["summary"]["safeState"]) == ("CANCELLED", "done")
    assert log_lines(out, "safe_state.log")[-1] == "standin_safe_state.py: done"


def test_a_signal_to_the_tool_while_the_safe_state_runs_cuts_it(bench, out):
    # The kit's short way: SIGTERM to the safe state command, 2 s, the kill. The setup may not be safe: the summary
    # says failed, and the tool ends.
    bench.with_local(safeState=SAFE_STATE)
    with start(bench, ITS3_STANDIN_SAFE_STATE=json.dumps({"seconds": 60})) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_no_result_line"), setup_document(), out), request_id="1")
        pid = program_pid(bench, "standin_safe_state.py")
        wait_for(log_has(out, "bringing the setup into its safe state", "safe_state.log"), what="the safe state")
        cut = time.monotonic()
        session.send_signal(signal.SIGTERM)
        assert session.wait_exit(timeout=TIMEOUT_S) == 143
        assert time.monotonic() - cut < 10
    assert wait_gone(pid)
    result = result_json(out)
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Sequence CANCELLED: the tool was stopped")
    assert result["summary"]["safeState"] == "failed"
    assert log_lines(out, "safe_state.log") == ["standin_safe_state.py: bringing the setup into its safe state"]


def test_an_abort_while_the_safe_state_runs_does_not_cut_it(bench, out):
    bench.with_local(safeState=SAFE_STATE)
    with start(bench, ITS3_STANDIN_SAFE_STATE=json.dumps({"seconds": 1.5})) as session:
        session.start_request("RunTest", run_params(sequence_document("standin_no_result_line"), setup_document(), out), request_id="1")
        wait_for(log_has(out, "bringing the setup into its safe state", "safe_state.log"), what="the safe state")
        session.abort("1")
        reply, _ = read_reply(session, "1")
        data = reply["data"]
        # The test had ended before the abort: its outcome stays, and the safe state ran to its end.
        assert data["message"] == "Sequence ERROR: RunSequence ended with exit code 1 and without a result line: see RunSequence.log"
        assert data["summary"]["safeState"] == "done"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
