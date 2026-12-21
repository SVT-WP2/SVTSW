"""The safe state (the kit's `run_test`, in this process; the abort and the signals through `serve` are in
test_serve.py): it runs after every end that is not normal (the time limit, a step that failed, a program without
what the table needs, a crash, a program that cannot be started, an exception, Ctrl+C), and not after a normal end
(a Sequence with a result line, a SingleTest with the exit code 0 and no result line), unless `after: always`; a
command that fails, one that hangs, one that cannot be started; without the key; with `--mock`; a test that was refused
or that ended before it touched the setup runs nothing. And the time: the whole end fits in `abortGraceSeconds`."""

from __future__ import annotations

import json
import logging
import time
from types import SimpleNamespace

import pytest

from svt_tool_kit import programs as kit_programs
from svt_tool_kit.testtool import TestContext

from conftest import (
    CHIP, log_lines, prepared_setup, result_json, run_sequence, run_single_test, sequence_document, setup_document, single_test_document,
    wait_gone,
)

from its3tool import local, safe_state, steps
from its3tool.scope import capture
from its3tool.local import read_local_file
from its3tool.tool import tool

SAFE = ["utility_scripts/standin_safe_state.py"]
DONE_LOG = ["standin_safe_state.py: bringing the setup into its safe state", "standin_safe_state.py: done"]


def with_safe_state(bench, **keys):
    return bench.with_local(safeState={"command": SAFE, **keys})


def safe_state_calls(bench) -> list[dict]:
    return bench.program_calls("standin_safe_state.py")


def assert_it_ran(bench, out, data):
    """The safe state ran once, last, in the tree, with the environment of the programs, to its end."""
    [call] = safe_state_calls(bench)
    assert bench.calls()[-1] == call
    assert (call["args"], call["cwd"], call["loaded"]) == ([], str(bench.root), True)
    assert data["summary"]["safeState"] == "done"
    assert "safe_state.log" in data["files"]
    assert log_lines(out, "safe_state.log") == DONE_LOG
    assert "cleanupErrors" not in data


def assert_it_did_not_run(bench, out, data):
    assert safe_state_calls(bench) == []
    assert data["summary"]["safeState"] == "not needed"
    assert not (out / "safe_state.log").exists()


# After every end that is not normal.


def test_after_the_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(steps, "SECONDS_PER_MINUTE", 0.5)
    settings = with_safe_state(bench)
    reply, events = run_sequence(bench, out, sequence_document("standin_hangs", timeoutMinutes=1), settings=settings)
    data = reply.data
    assert data["message"] == "Sequence ERROR: RunSequence ran longer than 1 minutes and was ended"
    assert_it_ran(bench, out, data)
    assert events[-1]["data"]["message"] == "Bringing the setup into its safe state (safeState of the local file)"


def test_after_a_step_that_failed(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_PROGRAM_MTS", json.dumps({"exitCode": 3, "seconds": 0}))
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    assert reply.data["resultStatus"] == "ERROR"
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "standin_safe_state.py"]
    assert_it_ran(bench, out, reply.data)


def test_after_set_daq_that_failed(bench, out):
    settings = with_safe_state(bench)
    test_system = bench.test_system_file("ts_daq_fails", setDaqExitCode=2, setDaqSeconds=0)
    reply, _ = run_sequence(bench, out, setup=prepared_setup(testSystem=test_system), settings=settings)
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "set_daq.py", "standin_safe_state.py"]
    assert_it_ran(bench, out, reply.data)


@pytest.mark.parametrize("sequence", ["standin_no_result_line", "standin_unknown_result", "standin_crashes"])
def test_after_a_program_without_what_the_table_needs(bench, out, sequence):
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, sequence_document(sequence), settings=settings)
    assert reply.data["resultStatus"] == "ERROR"
    assert_it_ran(bench, out, reply.data)


def test_after_a_program_that_cannot_be_started(bench, out):
    settings = with_safe_state(bench)
    (bench.root / "build" / "RunSequence").write_text("echo nothing\n", encoding="utf-8")
    reply, _ = run_sequence(bench, out, settings=settings)
    assert reply.data["message"].endswith("Exec format error")
    assert_it_ran(bench, out, reply.data)


def test_after_an_exception(bench, out, monkeypatch):
    def broken(ctx, settings):
        raise RuntimeError("the tool broke")

    monkeypatch.setattr(steps, "remove_status_file", broken)
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    assert (reply.data["resultStatus"], reply.data["message"]) == ("ERROR", "Sequence ERROR: the tool broke")
    assert bench.program_calls() == []
    assert_it_ran(bench, out, reply.data)


def test_after_ctrl_c(bench, out, monkeypatch):
    def interrupted(ctx, settings):
        raise KeyboardInterrupt

    monkeypatch.setattr(steps, "remove_status_file", interrupted)
    settings = with_safe_state(bench)
    with pytest.raises(KeyboardInterrupt):
        run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    # The tool ends after the clean-up and result.json: the safe state ran to its end.
    result = result_json(out)
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Sequence CANCELLED: the tool was stopped")
    assert_it_ran(bench, out, result)


def test_after_a_single_test_with_an_exit_code_and_no_result_line(bench, out):
    settings = with_safe_state(bench)
    path = bench.test_file("fails", exitCode=1)
    reply, _ = run_single_test(bench, out, {**single_test_document(), "test": path}, settings=settings)
    assert reply.data["resultStatus"] == "ERROR"
    assert_it_ran(bench, out, reply.data)


# Not after a normal end.


@pytest.mark.parametrize("sequence, status", [("quick", "SUCCESS"), ("standin_fails", "FAILURE"), ("standin_error", "ERROR"),
                                              ("standin_exit_code", "FAILURE")])
def test_not_after_a_sequence_with_a_result_line(bench, out, sequence, status):
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, sequence_document(sequence), prepared_setup(), settings=settings)
    assert reply.data["resultStatus"] == status
    assert_it_did_not_run(bench, out, reply.data)


def test_not_after_a_single_test_with_the_exit_code_0_and_no_result_line(bench, out):
    settings = with_safe_state(bench)
    reply, _ = run_single_test(bench, out, settings=settings)
    assert reply.data["message"] == f"SingleTest SUCCESS: quick on {CHIP} (RunTest gave no result line: exit code 0)"
    assert_it_did_not_run(bench, out, reply.data)


def test_after_always(bench, out):
    settings = with_safe_state(bench, after="always")
    reply, _ = run_sequence(bench, out, settings=settings)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert_it_ran(bench, out, reply.data)


# The command.


def test_a_command_that_fails(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_SAFE_STATE", json.dumps({"exitCode": 3, "seconds": 0}))
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    data = reply.data
    # The outcome stays the one of the test; the failure is in the summary and in cleanupErrors.
    assert data["message"] == "Sequence ERROR: RunSequence ended with exit code 1 and without a result line: see RunSequence.log"
    assert data["summary"]["safeState"] == "failed"
    assert data["cleanupErrors"] == ["The safe state step failed (exit code 3): see safe_state.log"]
    assert result_json(out)["cleanupErrors"] == data["cleanupErrors"]


def test_a_command_that_hangs_meets_its_time_limit(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_SAFE_STATE", json.dumps({"seconds": 3600}))
    settings = with_safe_state(bench, timeoutSeconds=1)
    started = time.monotonic()
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    assert time.monotonic() - started < 10
    data = reply.data
    assert data["summary"]["safeState"] == "failed"
    assert data["cleanupErrors"] == ["The safe state step ran longer than 1 s and was ended: see safe_state.log"]
    assert log_lines(out, "safe_state.log")[-1] == "Interrupted"


def test_a_command_that_cannot_be_started(bench, out):
    settings = bench.with_local(safeState={"command": ["safe-state-that-is-not-there", "--all"]})
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    data = reply.data
    assert data["summary"]["safeState"] == "failed"
    assert data["cleanupErrors"] == [
        "The safe state step could not be started: the safe state: safe-state-that-is-not-there is not a program on the PATH of its environment"
    ]


def test_a_command_with_python_and_arguments(bench, out):
    # As a team may write it: a Python of the PATH of the environment of the programs, a script of the tree, arguments.
    settings = bench.with_local(safeState={"command": ["python3", "utility_scripts/standin_safe_state.py", "--all", "two words"]})
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    assert reply.data["summary"]["safeState"] == "done"
    assert safe_state_calls(bench)[0]["args"] == ["--all", "two words"]


def test_without_the_key(bench, out, caplog):
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"))
    data = reply.data
    assert data["summary"]["safeState"] == "not set"
    warnings = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
    assert warnings == [safe_state.NOT_SET_WARNING]
    assert safe_state.NOT_SET_WARNING == "No safe state step is set (safeState of the local file): the setup is as the programs left it"
    assert "cleanupErrors" not in data
    # Not after a normal end: no warning.
    caplog.clear()
    reply, _ = run_sequence(bench, out.parent / "normal")
    assert reply.data["summary"]["safeState"] == "not needed"
    assert not [record for record in caplog.records if record.levelno == logging.WARNING]


def test_with_mock_the_safe_state_of_the_stand_in_runs(bench, out):
    # --mock without the key: the script of the stand-in of the package, in the tree of the package.
    settings = read_local_file({"stop": {"interruptSeconds": 1, "terminateSeconds": 1}}, True)
    reply, _ = run_sequence(bench, out, {**sequence_document(), "sequence": "Configs/SequenceConfigs/standin_no_result_line.json5"},
                            settings=settings)
    data = reply.data
    assert data["summary"]["safeState"] == "done"
    [call] = safe_state_calls(bench)
    assert call["cwd"] == str(local.STANDIN_ROOT)
    assert log_lines(out, "safe_state.log") == DONE_LOG


def test_with_mock_the_memory_and_the_safe_state_of_a_real_local_file_are_not_used(bench, out, tmp_path):
    # A mocked run on the computer of the setup, with its real local file: the real safe state command must not run,
    # and the real fpga.json must not change.
    real_state = tmp_path / "real-state"
    real_state.mkdir()
    (real_state / "fpga.json").write_text('{"firmware": "the real one"}\n', encoding="utf-8")
    marker = tmp_path / "the real safe state ran"
    real_safe_state = tmp_path / "power_off"
    real_safe_state.write_text(f"#!/bin/sh\ntouch '{marker}'\n", encoding="utf-8")
    real_safe_state.chmod(0o755)
    settings = read_local_file({"stop": {"interruptSeconds": 1, "terminateSeconds": 1}, "stateDir": str(real_state),
                                "safeState": {"command": [str(real_safe_state)], "after": "always"}}, True)
    setup = prepared_setup(fpga={"programSetup": "prober_mit", "noSpi": True, "firmware": {"testSystem": "mosaix_test_system-v2.15.0.bit"}})
    reply, _ = run_sequence(bench, out, {**sequence_document(), "sequence": "Configs/SequenceConfigs/standin_no_result_line.json5"},
                            setup, settings=settings)
    data = reply.data
    assert data["summary"]["safeState"] == "done"
    assert data["summary"]["fpga"]["loaded"] == ["mosaix_test_system-v2.15.0.bit"]  # no memory: it loads
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "program_mts.py", "set_daq.py", "RunSequence", "standin_safe_state.py"]
    assert not marker.exists()
    assert sorted(path.name for path in real_state.iterdir()) == ["fpga.json"]
    assert (real_state / "fpga.json").read_text(encoding="utf-8") == '{"firmware": "the real one"}\n'


def test_a_progress_line_that_cannot_be_printed_does_not_stop_the_safe_state(bench, out, monkeypatch, caplog):
    # In run, shell and call the kit prints a progress event: Ctrl+C on `its3tool run x.yaml | tee log` ends tee too,
    # and the print raises BrokenPipeError. The safe state still runs to its end.
    progress = TestContext.progress

    def broken(self, **keys):
        if keys.get("message") == safe_state.PROGRESS:
            raise BrokenPipeError(32, "Broken pipe")
        progress(self, **keys)

    monkeypatch.setattr(TestContext, "progress", broken)
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    assert_it_ran(bench, out, reply.data)
    assert ("The clean-up could not send the progress event of the safe state ([Errno 32] Broken pipe): the safe state step runs "
            "anyway") in caplog.messages


@pytest.mark.parametrize("log", ["/dev/full", "no-such-folder/safe_state.log"], ids=["cannot-be-written", "cannot-be-opened"])
def test_a_log_that_cannot_be_written_does_not_stop_the_safe_state(bench, out, monkeypatch, caplog, log):
    # A full disk may be why the test broke: the log of the safe state is cosmetic, the command must run to its end.
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(safe_state, "LOG_FILE", log)
    monkeypatch.setenv("ITS3_STANDIN_SAFE_STATE", json.dumps({"seconds": 0.5}))
    settings = with_safe_state(bench)
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), settings=settings)
    data = reply.data
    assert data["summary"]["safeState"] == "done"
    assert "cleanupErrors" not in data
    [call] = safe_state_calls(bench)
    assert wait_gone(call["pid"])
    path = out / log
    reason = "No space left on device" if log == "/dev/full" else "No such file or directory"
    warnings = [message for message in caplog.messages if message.startswith("The output of the safe state step")]
    assert warnings == [f"The output of the safe state step cannot be written to {path} ({reason}): its lines go only to the log of the "
                        "tool now"]
    # The lines still reach the log of the tool (DEBUG), by the kit: the command printed both, so it ran to its end.
    expected = [f"the safe state: {line}" for line in DONE_LOG]
    assert [message for message in caplog.messages if message in expected] == expected


def test_nothing_before_the_safe_state_command_stops_it(bench, monkeypatch, caplog):
    # Each step before the command (forget the firmware, wait out the progress interval, the progress event) is in its
    # own try: a failure of each is a WARNING, and the command runs.
    seen = []

    def run_program(ctx, words, **keys):
        seen.append(words)
        return SimpleNamespace(ended_by="itself", exit_code=0, seconds=0.1)

    def fails(*args, **keys):
        raise RuntimeError("it broke")

    monkeypatch.setattr(safe_state, "run_program", run_program)
    monkeypatch.setattr(safe_state.FpgaMemory, "delete", fails)
    ctx = SimpleNamespace(summary={"fpga": {"loaded": [], "now": "x.bit"}}, log=logging.getLogger("its3tool.tests.SafeState"),
                          progress=fails, sleep=fails)
    cleanup = safe_state.Cleanup(ctx, with_safe_state(bench), {})
    cleanup.run()
    assert seen == [SAFE]
    assert ctx.summary == {"fpga": {"loaded": [], "now": None}, "safeState": "done"}
    assert [message for message in caplog.messages if message.startswith("The clean-up could not")] == [
        f"The clean-up could not {what} (it broke): the safe state step runs anyway"
        for what in ("forget the loaded firmware", "wait out the progress interval", "send the progress event of the safe state")
    ]


def test_a_document_cannot_name_the_safe_state_or_the_status_file(bench, out):
    # Keys of the local file only (D7). At the top of a setup configuration an unknown key is kept and not used; in a
    # test type configuration it is refused.
    settings = with_safe_state(bench)
    (bench.root / "other.status").write_text("{}\n", encoding="utf-8")
    setup = prepared_setup(fpga=None, daq={"prepare": False, "removeStatusFile": True}, daqStatusFile="other.status",
                           safeState={"command": ["utility_scripts/set_daq.py"]})
    reply, _ = run_sequence(bench, out, sequence_document("standin_no_result_line"), setup, settings=settings)
    assert reply.data["summary"]["safeState"] == "done"
    assert [call["program"] for call in bench.calls()] == ["setup.sh", "RunSequence", "standin_safe_state.py"]
    assert (bench.root / "other.status").exists()
    for key in ("safeState", "daqStatusFile"):
        reply, _ = run_sequence(bench, out.parent / key, {**sequence_document(), key: "x"}, settings=settings)
        assert reply.error["message"] == f"testConfig: unknown key '{key}'"


# What runs nothing.


def test_a_refused_test_runs_nothing(bench, out):
    settings = with_safe_state(bench, after="always")
    reply, _ = run_sequence(bench, out, setup=setup_document(output="two words"), settings=settings)
    assert not reply.ok
    assert bench.calls() == [] and not out.exists()


def test_an_end_before_the_setup_was_touched_runs_nothing(bench, out):
    # setup.sh load is step 1: the setup is not touched yet, and the clean-up is not registered.
    settings = with_safe_state(bench, after="always")
    bench.setup_script("exit 3\n")
    reply, _ = run_sequence(bench, out, setup=prepared_setup(), settings=settings)
    assert reply.data["message"] == "Sequence ERROR: setup.sh load failed (exit code 3): see environment.log"
    assert_it_did_not_run(bench, out, reply.data)


def test_the_command_its_stop_and_a_cut(bench, monkeypatch):
    # The clean-up is registered after the environment, so it always has one; without one it would take the one of
    # the tool (env None). The stop plan of the command is short (5 s, 5 s), and a cut (Ctrl+C, a signal) leaves
    # "failed" in the summary.
    seen = {}

    def run_program(ctx, words, **keys):
        seen.update(keys, words=words)
        raise KeyboardInterrupt

    monkeypatch.setattr(safe_state, "run_program", run_program)
    ctx = SimpleNamespace(summary={}, log=logging.getLogger("its3tool.tests.SafeState"), progress=lambda **keys: None,
                          sleep=lambda seconds: None)
    cleanup = safe_state.Cleanup(ctx, with_safe_state(bench), None)
    with pytest.raises(KeyboardInterrupt):
        cleanup.run()
    on_line = seen.pop("on_line")
    assert on_line.__self__.__class__ is safe_state.SafeStateLog  # the tool writes safe_state.log itself
    assert seen == {"words": SAFE, "cwd": bench.root, "env": None, "timeout_seconds": 30, "interrupt_seconds": 5,
                    "terminate_seconds": 5, "name": "the safe state"}
    assert ctx.summary["safeState"] == "failed"


# The time.


def test_the_whole_end_fits_in_abort_grace_seconds():
    # The longest end after an abort: the stop of the program (interruptSeconds + terminateSeconds, then the kill, at
    # most KILL_WAIT_S for its end, and READ_END_WAIT_S for its pipe); the stop of the scope capture (no wait); the wait
    # of the progress interval (0.5 s); then the safe state to its time limit and its own stop (5 s, 5 s, the kill,
    # KILL_WAIT_S, READ_END_WAIT_S); then the wait for the scope capture, at most ABNORMAL_WAIT_S after an abort (#497).
    # The local file holds interruptSeconds + terminateSeconds + safeState.timeoutSeconds to END_SECONDS_MAX.
    kill_and_pipe = kit_programs.KILL_WAIT_S + kit_programs.READ_END_WAIT_S
    without_scope = local.END_SECONDS_MAX + kill_and_pipe + tool.progress_interval_seconds + 2 * safe_state.STOP_S + kill_and_pipe
    assert without_scope == 144.5
    longest = without_scope + capture.ABNORMAL_WAIT_S
    assert longest == 174.5
    assert longest < steps.ABORT_GRACE_SECONDS == 180
