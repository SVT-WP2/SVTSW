"""The test type SingleTest (the kit's `run_test`, in this process): the command of RunTest word for word, with and
without -p; each row of its outcome (a result line decides, as for Sequence; without one, the exit code 0 is a
SUCCESS); the content form; the time limit; RunTest.log and the summary."""

from __future__ import annotations

import json

import pytest

from conftest import CHIP, TEST_SYSTEM, TESTS_FOLDER, log_lines, result_json, run_single_test, setup_document, single_test_document

from its3tool import steps

QUICK = f"{TESTS_FOLDER}/quick.json5"


def test_the_command_word_for_word(bench, out):
    reply, events = run_single_test(bench, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    [call] = bench.program_calls("RunTest")
    assert call["args"] == [QUICK, TEST_SYSTEM, "-c", CHIP, "-p", "smu", "-o", "staging"]
    assert (call["cwd"], call["loaded"]) == (str(bench.root), True)
    assert [event["data"]["message"] for event in events][:2] == [
        "setup.sh load: the environment of the test programs", f"RunTest quick on {CHIP}",
    ]


def test_without_a_profile_there_is_no_p(bench, out):
    # The impedance tests of today: RunTest without -p, and set_daq.py -s imp.
    run_single_test(bench, out, setup=setup_document(power={"profile": None, "daqProfile": "imp"}))
    assert bench.program_calls("RunTest")[0]["args"] == [QUICK, TEST_SYSTEM, "-c", CHIP, "-o", "staging"]


OUTCOMES = [
    # A result line decides, as for Sequence.
    ({"resultLine": True}, "SUCCESS", f"line on {CHIP}", 0, "SUCCESS"),
    ({"resultLine": True, "result": "PARTIAL_SUCCESS"}, "PARTIAL_SUCCESS", f"line on {CHIP}", 0, "PARTIAL_SUCCESS"),
    ({"resultLine": True, "result": "FAILURE"}, "FAILURE", f"line on {CHIP}", 0, "FAILURE"),
    ({"resultLine": True, "result": "ERROR"}, "ERROR", f"line on {CHIP}", 0, "ERROR"),
    ({"resultLine": True, "result": "FAILURE", "exitCode": 1}, "FAILURE", f"line on {CHIP} (exit code 1)", 1, "FAILURE"),
    ({"resultLine": True, "result": "MAYBE"}, "ERROR", 'RunTest reported the result "MAYBE", which the tool does not know', 0, "MAYBE"),
    # No result line: the exit code decides.
    ({}, "SUCCESS", f"line on {CHIP} (RunTest gave no result line: exit code 0)", 0, None),
    ({"exitCode": 1}, "ERROR", "RunTest ended with exit code 1 and without a result line: see RunTest.log", 1, None),
    ({"exitCode": 2, "result": "FAILURE"}, "ERROR", "RunTest ended with exit code 2 and without a result line: see RunTest.log", 2, None),
    ({"crashAtStep": 1}, "ERROR", "RunTest was ended by signal 11 and without a result line: see RunTest.log", None, None),
]


@pytest.mark.parametrize("block, status, message, exit_code, reported", OUTCOMES)
def test_each_row_of_the_outcome(bench, out, block, status, message, exit_code, reported):
    path = bench.test_file("line", **block)
    reply, _ = run_single_test(bench, out, {**single_test_document(), "test": path})
    data = reply.data
    assert (data["resultStatus"], data["message"]) == (status, f"SingleTest {status}: {message}")
    assert (data["summary"]["exitCode"], data["summary"]["reportedResult"]) == (exit_code, reported)
    assert result_json(out)["resultStatus"] == status


def test_the_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(steps, "SECONDS_PER_MINUTE", 0.5)
    path = bench.test_file("hangs", hangAtStep=1)
    reply, _ = run_single_test(bench, out, {**single_test_document(), "test": path, "timeoutMinutes": 1})
    assert reply.data["message"] == "SingleTest ERROR: RunTest ran longer than 1 minutes and was ended"
    assert log_lines(out, "RunTest.log")[-1] == "Interrupted"


def test_the_content_form(bench, out):
    settings = bench.with_local(allowContent=True)
    content = {"standin": {"name": "ContentTest", "steps": 1, "stepSeconds": 0, "resultLine": True, "result": "FAILURE"}}
    reply, _ = run_single_test(bench, out, {**single_test_document(), "test": None, "testContent": content}, settings=settings)
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("FAILURE", f"SingleTest FAILURE: test on {CHIP}")
    assert json.loads((out / "test.json5").read_text(encoding="utf-8")) == content
    assert bench.program_calls("RunTest")[0]["args"][0] == str(out / "test.json5")
    assert data["summary"]["description"] == "content"
    assert data["files"] == ["RunTest.log", "environment.log", "result.json", "test.json5"]


def test_the_log_and_the_summary(bench, out):
    path = bench.test_file("line", resultLine=True, name="ImpedanceMeasurementFloat")
    reply, _ = run_single_test(bench, out, {**single_test_document(), "test": path})
    data = reply.data
    lines = log_lines(out, "RunTest.log")
    assert not any(line.lstrip().startswith("LIVE") for line in lines)
    assert lines[-2].endswith("[SUMMARY] TestSequence: Overall result: SUCCESS")
    summary = data["summary"]
    assert summary["resultFolder"].endswith(f"_{CHIP}_ImpedanceMeasurementFloat")
    assert {key: summary[key] for key in ("program", "description", "chip", "fpga", "safeState")} == {
        "program": "RunTest", "description": path, "chip": CHIP, "fpga": {"loaded": [], "now": None}, "safeState": "not needed",
    }
    assert data["files"] == ["RunTest.log", "environment.log", "result.json"]
    assert (bench.results / summary["resultFolder"] / "test_summary.txt").read_text(encoding="utf-8") == "Test Outcome: SUCCESS\n"
