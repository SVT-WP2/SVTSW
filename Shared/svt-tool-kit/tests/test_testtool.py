"""The test profile in this process: `RunTest` of the example test tool through `harness.run_test`.

The checks of step 1, the two documents, the outcome of each way a test ends, the clean-up, the summary,
result.json, the progress events and their limit, and the registration of a test tool. Through a child process (the
control line, Ctrl+C, the signals, the modes): tests/test_serve_abort.py and tests/test_testtool_modes.py.
"""

import _thread
import asyncio
import contextlib
import inspect
import itertools
import json
import logging
import os
import re
import sys
import time
from pathlib import Path

import example_test_tool
import pytest
from conftest import TEST_TOOL, result_json
from test_abort import AbortingSink

import svt_tool_kit.testtool as testtool
from svt_tool_kit import AbortFlag, Param, ToolError
from svt_tool_kit.abort import AbortGate
from svt_tool_kit.engine import Engine, Request, run_steps
from svt_tool_kit.harness import run_request, run_test
from svt_tool_kit.modes.describe import describe_tool
from svt_tool_kit.testtool import ProgressLimit, TestResult, TestTool, parse_document, progress_data

CALLS = example_test_tool.CALLS
SWEEP = {"startVoltage": 10, "stopVoltage": 20, "stepVoltage": 5}
SETUP = {"voltmeter": {"model": "SIM-VM-6", "address": "192.0.2.20"}}
TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z")


def run(test_type, output_dir, test_config=None, setup_config=None, **kwargs):
    return run_test(
        TEST_TOOL, test_type, test_config=test_config if test_config is not None else {},
        setup_config=setup_config if setup_config is not None else {}, output_dir=output_dir, **kwargs,
    )


def outcome(reply):
    """The reply of a RunTest that ran: always Success, with a resultStatus."""
    assert reply.ok, reply
    return reply.data


def progress_events(events):
    return [event["data"] for event in events if event["event"] == "progress"]


@pytest.fixture
def every_event(monkeypatch):
    """The limit of the progress events of the example test tool off, for a test that aborts at the n-th event (an
    engine of its own; `run_test` turns the limit off by itself)."""
    monkeypatch.setattr(TEST_TOOL, "progress_interval_seconds", 0)


# Step 1: the checks. A refusal is an Error reply; nothing ran and no file was written.


def refused(tmp_path, code, start, **params):
    out = tmp_path / "out"
    request = {"testType": "Sweep", "testConfig": SWEEP, "setupConfig": SETUP, "dut": {"name": "CHIP-0001"}, "outputDir": str(out)}
    request.update(params)
    request = {key: value for key, value in request.items() if value is not None}
    reply, events = run_request(TEST_TOOL, "RunTest", request)
    assert not reply.ok, reply
    assert reply.error["code"] == code, reply.error
    assert reply.error["message"].startswith(start), reply.error["message"]
    assert events == []
    assert not out.exists()
    assert CALLS == []
    return reply.error["message"]


def test_an_unknown_test_type_is_400_with_the_list(tmp_path):
    message = refused(tmp_path, 400, "Nope is not a test type of example-test-tool", testType="Nope")
    assert message.endswith("(its test types: BadSummary, Cleanups, Crash, CtrlC, Echo, Interrupt, Loop, NoAbort, Program, "
                            "Progress, RemoveOutput, Result, Sweep, WrongReturn)")


@pytest.mark.parametrize("params, start", [
    ({"testType": None}, "Missing required parameter 'testType' for RunTest"),
    ({"testConfig": None}, "Missing required parameter 'testConfig' for RunTest"),
    ({"setupConfig": None}, "Missing required parameter 'setupConfig' for RunTest"),
    ({"dut": None}, "Missing required parameter 'dut' for RunTest"),
    ({"outputDir": None}, "Missing required parameter 'outputDir' for RunTest"),
    ({"testConfig": 5}, "Invalid type for 'testConfig': expected document"),
    ({"setupConfig": ["a"]}, "Invalid type for 'setupConfig': expected document"),
    ({"dut": "CHIP-0001"}, "Invalid type for 'dut': expected object"),
    ({"meta": [1]}, "Invalid type for 'meta': expected object"),
    ({"user": "someone"}, "Unknown parameter 'user' for RunTest"),
    ({"outputDir": "  "}, "outputDir is empty"),
    ({"testConfig": "{not json"}, "testConfig is not JSON"),
    ({"setupConfig": "[1, 2]"}, "setupConfig must be a JSON object, not a list"),
    ({"testConfig": {**SWEEP, "speed": 1}}, "testConfig: unknown key 'speed'"),
    ({"testConfig": {"startVoltage": 10, "stopVoltage": 20}}, "testConfig: missing required key 'stepVoltage'"),
    ({"testConfig": {**SWEEP, "stepVoltage": None}}, "testConfig: missing required key 'stepVoltage'"),
    ({"testConfig": {**SWEEP, "startVoltage": "ten"}}, "testConfig: invalid type for 'startVoltage': expected number"),
    ({"testConfig": {**SWEEP, "stepVoltage": 0}}, "testConfig: invalid value for 'stepVoltage': 0 is below the minimum 0.001"),
    ({"setupConfig": {}}, "setupConfig: missing required key 'voltmeter'"),
    ({"setupConfig": {"voltmeter": "SIM-VM-6"}}, "setupConfig: invalid type for 'voltmeter': expected object"),
    ({"setupConfig": '{"voltmeter": {}, "powerSupply": 5}'}, "setupConfig: invalid type for 'powerSupply': expected object"),
    ({"dut": {}}, "dut: missing required key 'name'"),
    ({"dut": {"name": None}}, "dut: missing required key 'name'"),
    ({"dut": {"name": 7}}, "dut: invalid type for 'name': expected string"),
    ({"dut": {"name": " "}}, "dut: the name is empty"),
    ({"dut": {"name": "CHIP", "weight": 1e400}}, "dut is not JSON"),
    ({"meta": {"x": float("inf")}}, "meta is not JSON"),
])
def test_each_refusal_of_step_1(tmp_path, params, start):
    refused(tmp_path, 400, start, **params)


def test_the_precheck_of_the_test_type(tmp_path):
    over = {"voltmeter": {}, "powerSupply": {"maxVoltage": 15}}
    refused(tmp_path, 400, "stopVoltage 20 V is above the limit of the power supply, 15 V", setupConfig=over)
    # A ToolError keeps its code; another exception is 500.
    refused(tmp_path, 409, "The device LOCKED is in use", dut={"name": "LOCKED"})
    refused(tmp_path, 500, "The precheck of Sweep failed: the precheck broke", dut={"name": "BREAKS-THE-PRECHECK"})


def test_the_precheck_gets_the_checked_documents():
    got = []
    tool = small_tool()

    def precheck(test_config, setup_config, dut):
        got.append((test_config, setup_config, dut))

    tool.test_type(name="Checked", summary="A test", test_config={"n": Param("number", default=1)},
                   setup_config={"m": Param("integer")}, precheck=precheck)(lambda ctx: TestResult.success(""))
    tool.check_request("Checked", '{"n": "2"}', {"m": "3", "other": True}, {"name": "D"}, "out", None)
    assert got == [({"n": 2.0}, {"m": 3, "other": True}, {"name": "D"})]


def test_the_output_folder_is_a_file_or_not_empty(tmp_path):
    folder = tmp_path / "taken"
    folder.mkdir()
    (folder / "old.txt").write_text("old", encoding="utf-8")
    reply, _ = run("Loop", folder)
    assert reply.error == {"code": 409, "message": f"The output folder {folder} is not empty: every run needs its own folder"}
    file = tmp_path / "file"
    file.write_text("x", encoding="utf-8")
    reply, _ = run("Loop", file)
    assert reply.error == {"code": 409, "message": f"The output folder {file} is not a folder: every run needs its own folder"}
    assert sorted(p.name for p in folder.iterdir()) == ["old.txt"]
    assert CALLS == []


def test_the_output_folder_cannot_be_created(tmp_path):
    (tmp_path / "file").write_text("x", encoding="utf-8")
    reply, _ = run("Loop", tmp_path / "file" / "out")
    assert reply.error["code"] == 500
    assert reply.error["message"].startswith(f"The output folder {tmp_path / 'file' / 'out'} cannot be created: ")
    assert CALLS == []


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="the mode of a folder: Linux, not as root")
def test_the_output_folder_cannot_be_written(tmp_path):
    folder = tmp_path / "read-only"
    folder.mkdir()
    folder.chmod(0o500)
    try:
        reply, _ = run("Loop", folder)
    finally:
        folder.chmod(0o700)
    assert reply.error["code"] == 500
    assert reply.error["message"].startswith(f"The output folder {folder} cannot be written: ")
    assert list(folder.iterdir()) == []
    assert CALLS == []


def test_an_empty_folder_and_a_new_folder_with_its_parents(tmp_path):
    (tmp_path / "empty").mkdir()
    assert outcome(run("Loop", tmp_path / "empty", {"pause": 0})[0])["resultStatus"] == "SUCCESS"
    data = outcome(run("Loop", tmp_path / "a" / "b" / "c", {"pause": 0})[0])
    assert data["outputDir"] == str(tmp_path / "a" / "b" / "c")


def test_a_relative_output_folder_is_made_absolute(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    data = outcome(run("Loop", os.path.join("runs", "..", "run-1"), {"pause": 0})[0])
    # The same folder (on Windows the working directory may be written with short names).
    assert os.path.isabs(data["outputDir"]) and ".." not in data["outputDir"]
    assert Path(data["outputDir"]).samefile(tmp_path / "run-1")
    assert (tmp_path / "run-1" / "result.json").is_file()
    assert not (tmp_path / "runs").exists()


# The documents.


def echo(tmp_path, test_config, setup_config, **kwargs):
    data = outcome(run("Echo", tmp_path / "out", test_config, setup_config, **kwargs)[0])
    assert data["resultStatus"] == "SUCCESS", data
    return data["summary"]


def test_a_document_as_an_object(tmp_path):
    got = echo(tmp_path, {"count": "3", "mode": "SLOW"}, {"voltmeter": {"model": "SIM-VM-6"}})
    # Converted, with the defaults, and the form of the choices.
    assert got["testConfig"] == {"count": 3, "mode": "slow", "options": None}
    assert got["setupConfig"] == {"voltmeter": {"model": "SIM-VM-6"}, "channels": 2}
    # The text of a given object is its JSON.
    assert json.loads(got["testConfigText"]) == {"count": "3", "mode": "SLOW"}
    assert json.loads(got["setupConfigText"]) == {"voltmeter": {"model": "SIM-VM-6"}}


def test_a_document_as_a_json_text(tmp_path):
    text = '{"count": 2, "options": {"a": [1, 2]}}'
    got = echo(tmp_path, text, '{"voltmeter": {"address": "192.0.2.20"}}')
    assert got["testConfig"] == {"count": 2, "options": {"a": [1, 2]}, "mode": "fast"}
    # The text as given.
    assert got["testConfigText"] == text


def test_a_document_as_a_json5_text(tmp_path):
    text = """{
        // the instruments of the setup
        voltmeter: {model: 'SIM-VM-6', address: "192.0.2.20",},
        channels: 0x4,
        extra: [1, 2, 3,],
    }"""
    got = echo(tmp_path, "{count: 1, /* fast */ mode: 'fast'}", text)
    assert got["testConfig"] == {"count": 1, "mode": "fast", "options": None}
    assert got["setupConfig"] == {"voltmeter": {"model": "SIM-VM-6", "address": "192.0.2.20"}, "channels": 4, "extra": [1, 2, 3]}
    assert got["setupConfigText"] == text


def test_an_unknown_key_of_the_setup_config_reaches_the_test(tmp_path):
    # One setup configuration serves every test type of the setup.
    setup = {"voltmeter": {}, "powerSupply": {"maxVoltage": 120}, "notes": "bench 2"}
    got = echo(tmp_path, {}, setup)
    assert got["setupConfig"] == {"voltmeter": {}, "powerSupply": {"maxVoltage": 120}, "notes": "bench 2", "channels": 2}
    assert result_json(tmp_path / "out")["setupConfig"] == got["setupConfig"]


@pytest.mark.parametrize("text, message", [
    ('{"count": 1, "count": 2}', "testConfig: the key 'count' is given twice"),
    ("{count: 1, count: 2}", "testConfig: the key 'count' is given twice"),
    ("{options: {a: 1, a: 2}}", "testConfig: the key 'a' is given twice"),
    ("[1, 2]", "testConfig must be a JSON object, not a list"),
    ('"text"', "testConfig must be a JSON object, not a text"),
    ("null", "testConfig must be a JSON object, not null"),
    ("{count: NaN}", "testConfig is not JSON or JSON5: NaN is not a JSON value"),
    ('{"count": 1e400}', "testConfig is not JSON: a number is too large"),
    ("count = 1", "testConfig is not JSON or JSON5: "),
    ("", "testConfig is not JSON or JSON5: "),
])
def test_a_document_that_cannot_be_read(text, message):
    with pytest.raises(ToolError) as e:
        parse_document("testConfig", text)
    assert e.value.code == 400
    assert e.value.message.startswith(message), e.value.message


def test_a_key_given_twice_in_json_is_not_read_again_as_json5(monkeypatch):
    def no_second_try():
        raise AssertionError("JSON5 was tried")

    monkeypatch.setattr("svt_tool_kit.testtool._json5", no_second_try)
    with pytest.raises(ToolError, match="testConfig: the key 'a' is given twice"):
        parse_document("testConfig", '{"a": 1, "a": 2}')


def test_without_the_package_json5_a_text_is_json_only(monkeypatch):
    monkeypatch.setitem(sys.modules, "json5", None)
    assert parse_document("setupConfig", '{"a": 1}') == ({"a": 1}, '{"a": 1}')
    with pytest.raises(ToolError) as e:
        parse_document("setupConfig", "{a: 1}")
    assert e.value.message.startswith("setupConfig is not JSON: ")
    assert e.value.message.endswith("(JSON5 needs the extra json5 of svt-tool-kit)")


def test_the_documents_are_not_shared_with_the_request():
    config = {"options": {"a": [1]}}
    document, _ = parse_document("testConfig", config)
    document["options"]["a"].append(2)
    assert config == {"options": {"a": [1]}}


# The outcome: one test per row of the table of step 10.


@pytest.mark.parametrize("status", ["SUCCESS", "PARTIAL_SUCCESS", "FAILURE", "ERROR"])
def test_a_returned_result_gives_its_status_and_message(tmp_path, status):
    data = outcome(run("Result", tmp_path / "out", {"status": status, "message": "as asked"})[0])
    assert data["resultStatus"] == status
    assert data["message"] == f"Result {status}: as asked"
    # No summary in the result: ctx.summary as it is at the end.
    assert data["summary"] == {"fromContext": True}


def test_the_summary_of_the_result_wins_and_an_empty_message_has_no_colon(tmp_path):
    data = outcome(run("Result", tmp_path / "out", {"status": "FAILURE", "summary": {"leakage_A": 0.5}})[0])
    assert data["message"] == "Result FAILURE"
    assert data["summary"] == {"leakage_A": 0.5}


def test_an_abort_cancels_the_test_after_its_last_step(tmp_path, every_event):
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=2), gate=gate)
    reply = engine.execute(Request(id="7", command="RunTest", params={
        "testType": "Loop", "testConfig": {"points": 50, "pause": 0.01}, "setupConfig": {}, "dut": {"name": "CHIP-0001"},
        "outputDir": str(tmp_path / "out"),
    }))
    data = outcome(reply)
    assert data["resultStatus"] == "CANCELLED"
    assert data["message"] == "Loop CANCELLED: after step 2 of 50"
    # What the test had when it stopped.
    assert data["summary"] == {"points": 2}
    assert (tmp_path / "out" / "points.csv").read_text(encoding="utf-8") == "1\n2\n"
    assert CALLS == ["output off"]


def test_an_abort_at_the_start_has_no_step(tmp_path):
    gate = AbortGate()
    gate.request_abort("7")
    engine = Engine(TEST_TOOL, gate=gate)
    reply = engine.execute(Request(id="7", command="RunTest", params={
        "testType": "Loop", "testConfig": {}, "setupConfig": {}, "dut": {"name": "CHIP-0001"}, "outputDir": str(tmp_path / "out"),
    }))
    assert outcome(reply)["message"] == "Loop CANCELLED"
    assert outcome(reply)["summary"] == {}
    assert result_json(tmp_path / "out")["resultStatus"] == "CANCELLED"


def test_the_message_of_aborted_follows_the_step(tmp_path):
    data = outcome(run("Cleanups", tmp_path / "out", {"count": 0, "end": "abort"})[0])
    assert (data["resultStatus"], data["message"]) == ("CANCELLED", "Cleanups CANCELLED: stopped by the test")


def test_a_test_that_returns_after_its_abort_keeps_its_result(tmp_path, every_event):
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=1), gate=gate)
    reply = engine.execute(Request(command="RunTest", params={
        "testType": "NoAbort", "testConfig": {"points": 3, "pause": 0}, "setupConfig": {}, "dut": {"name": "D"},
        "outputDir": str(tmp_path / "out"),
    }))
    data = outcome(reply)
    assert (data["resultStatus"], data["message"]) == ("SUCCESS", "NoAbort SUCCESS: All 3 points measured")
    assert data["summary"] == {"points": 3, "aborted": True}


def test_an_exception_is_error_with_its_text_and_the_traceback_in_the_log(tmp_path, caplog):
    with caplog.at_level(logging.ERROR):
        data = outcome(run("Crash", tmp_path / "out", {"after": 3})[0])
    assert (data["resultStatus"], data["message"]) == ("ERROR", "Crash ERROR: the voltmeter did not answer")
    # What the test had when it broke.
    assert data["summary"] == {"points": 3}
    assert CALLS == ["output off"]
    record = next(r for r in caplog.records if r.name == "exampletesttool.tests.Crash")
    assert record.getMessage() == "Crash failed" and record.exc_info is not None


def test_a_function_that_returns_no_test_result_is_error(tmp_path):
    data = outcome(run("WrongReturn", tmp_path / "out")[0])
    assert (data["resultStatus"], data["message"]) == ("ERROR", "WrongReturn ERROR: the test function returned dict, not a TestResult")


@pytest.mark.parametrize("kind, interrupt", [
    ("KeyboardInterrupt", KeyboardInterrupt),
    ("SystemExit", SystemExit),
    # Ctrl+C that came out as another exception is still Ctrl+C (engine.interruption).
    ("RuntimeError", KeyboardInterrupt),
])
def test_ctrl_c_or_a_signal_writes_result_json_and_goes_up(tmp_path, kind, interrupt):
    with pytest.raises(interrupt):
        run("Interrupt", tmp_path / "out", {"kind": kind}, meta={"testId": 123})
    # No reply: the tool ends. The clean-up ran and result.json says what happened.
    assert CALLS == ["output off"]
    result = result_json(tmp_path / "out")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Interrupt CANCELLED: the tool was stopped")
    assert result["summary"] == {"points": 1}
    assert result["meta"] == {"testId": 123}
    assert result["files"] == ["result.json"]


# The clean-up.


def test_the_clean_up_runs_the_last_one_first(tmp_path):
    data = outcome(run("Cleanups", tmp_path / "out", {"count": 3})[0])
    assert data["resultStatus"] == "SUCCESS"
    assert CALLS == ["clean-up 3", "clean-up 2", "clean-up 1"]
    assert "cleanupErrors" not in data


@pytest.mark.parametrize("end, status", [("return", "SUCCESS"), ("raise", "ERROR"), ("abort", "CANCELLED")])
def test_a_failing_clean_up_is_in_cleanup_errors_and_the_others_run(tmp_path, end, status):
    data = outcome(run("Cleanups", tmp_path / "out", {"count": 4, "failing": [2, 3], "end": end})[0])
    assert CALLS == ["clean-up 4", "clean-up 3", "clean-up 2", "clean-up 1"]
    assert data["cleanupErrors"] == ["clean-up 3 failed", "clean-up 2 failed"]
    # A failed clean-up does not change the outcome.
    assert data["resultStatus"] == status
    assert result_json(tmp_path / "out")["cleanupErrors"] == data["cleanupErrors"]


def test_ctrl_c_during_the_clean_up_does_not_stop_it(tmp_path):
    with pytest.raises(KeyboardInterrupt):
        run("Cleanups", tmp_path / "out", {"count": 4, "interrupting": [3, 2], "failing": [1]})
    assert CALLS == ["clean-up 4", "clean-up 3", "clean-up 2", "clean-up 1"]
    result = result_json(tmp_path / "out")
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Cleanups CANCELLED: the tool was stopped")
    assert result["cleanupErrors"] == ["clean-up 1 failed"]


def test_the_clean_up_after_an_abort_does_not_look_at_the_abort(tmp_path, every_event):
    gate = AbortGate()
    engine = Engine(TEST_TOOL, events=AbortingSink(gate, at=1), gate=gate)
    reply = engine.execute(Request(command="RunTest", params={
        "testType": "Loop", "testConfig": {"points": 50, "pause": 0.01, "cleanupSleep": 0.3}, "setupConfig": {},
        "dut": {"name": "D"}, "outputDir": str(tmp_path / "out"),
    }))
    assert outcome(reply)["resultStatus"] == "CANCELLED"
    assert "cleanupErrors" not in outcome(reply)
    # check_abort returned, ctx.sleep waited its whole time and did not raise; then the next clean-up ran.
    slept, aborted = re.fullmatch(r"slept (\S+) s, aborted (\w+)", CALLS[0]).groups()
    assert float(slept) >= 0.29 and aborted == "True"
    assert CALLS[1] == "output off"


# The summary and the failures of the kit itself: still a Success reply.


@pytest.mark.parametrize("kind, status, text", [
    ("nan", "ERROR", "the summary is not JSON"),
    ("list", "ERROR", "the summary is list, not a dict"),
    ("context", "FAILURE", "the summary is not JSON"),
])
def test_a_summary_that_is_not_json(tmp_path, kind, status, text):
    data = outcome(run("BadSummary", tmp_path / "out", {"kind": kind})[0])
    # A success becomes ERROR with the text of the failure; another status stays.
    assert data["resultStatus"] == status
    assert data["summary"] == {}
    assert len(data["cleanupErrors"]) == 1 and data["cleanupErrors"][0].startswith(text)
    if status == "ERROR":
        assert data["message"] == f"BadSummary ERROR: {data['cleanupErrors'][0]}"
    assert result_json(tmp_path / "out")["resultStatus"] == status


def test_the_output_folder_removed_during_the_test(tmp_path):
    out = tmp_path / "out"
    reply, _ = run("RemoveOutput", out)
    data = outcome(reply)
    assert data["resultStatus"] == "ERROR"
    assert data["files"] == []
    assert data["cleanupErrors"][0] == f"cannot list the files: the output folder {out} is gone"
    assert data["cleanupErrors"][1].startswith(f"cannot write result.json into {out}: ")
    assert data["message"] == f"RemoveOutput ERROR: cannot list the files: the output folder {out} is gone"
    assert not out.exists()


# The reply data and result.json.


def test_the_reply_data_and_result_json_of_a_success(tmp_path):
    out = tmp_path / "out"
    setup = {**SETUP, "powerSupply": {"model": "SIM-PS-100", "address": "192.0.2.21", "maxVoltage": 120}}
    reply, events = run("Sweep", out, SWEEP, json.dumps(setup), dut={"name": "CHIP-0001", "batch": 7}, meta={"testId": 123})
    data = outcome(reply)
    assert list(data) == ["message", "resultStatus", "testType", "startedAt", "finishedAt", "outputDir", "files", "summary"]
    assert data["message"] == "Sweep SUCCESS: All points measured"
    assert (data["resultStatus"], data["testType"], data["outputDir"]) == ("SUCCESS", "Sweep", str(out))
    assert TIME.fullmatch(data["startedAt"]) and TIME.fullmatch(data["finishedAt"])
    assert data["startedAt"] <= data["finishedAt"]
    assert data["files"] == ["result.json", "setup-config.txt", "sweep.csv"]
    assert data["summary"] == {"plannedPoints": 3, "points": 3}
    assert progress_events(events) == [
        {"step": 1, "totalSteps": 3, "percent": 33.3, "message": "10 V"},
        {"step": 2, "totalSteps": 3, "percent": 66.7, "message": "15 V"},
        {"step": 3, "totalSteps": 3, "percent": 100.0, "message": "20 V"},
    ]
    result = result_json(out)
    assert result == {
        **data,
        "tool": {"name": "example-test-tool", "version": "0.1.0", "family": "Example"},
        "dut": {"name": "CHIP-0001", "batch": 7},
        "meta": {"testId": 123},
        "testConfig": {"startVoltage": 10.0, "stopVoltage": 20.0, "stepVoltage": 5.0, "settleSeconds": 0.0},
        "setupConfig": setup,
    }
    assert list(result)[-5:] == ["tool", "dut", "meta", "testConfig", "setupConfig"]
    # UTF-8, indented by 2.
    assert (out / "result.json").read_text(encoding="utf-8").startswith('{\n  "message": "Sweep SUCCESS: All points measured",\n')
    # The text of the setup configuration, as given, for the programs of a tool.
    assert (out / "setup-config.txt").read_text(encoding="utf-8") == json.dumps(setup)
    assert CALLS == ["output off"]


def test_result_json_of_an_abort_and_the_files_in_sub_folders(tmp_path):
    def with_files(ctx):
        (ctx.output_dir / "raw" / "deep").mkdir(parents=True)
        (ctx.output_dir / "raw" / "deep" / "z.bin").write_bytes(b"\0")
        (ctx.output_dir / "B.txt").write_text("b", encoding="utf-8")
        for step in range(1, 10):
            ctx.check_abort()
            ctx.summary["points"] = step
            ctx.progress(step=step, total_steps=9)
        return TestResult.success("All points")

    tool = small_tool(progress_interval_seconds=0)
    tool.test_type(name="Files", summary="A test", test_config={"points": Param("integer", default=9)})(with_files)
    gate = AbortGate()
    out = tmp_path / "out"
    reply = Engine(tool, events=AbortingSink(gate, at=2), gate=gate).execute(Request(command="RunTest", params={
        "testType": "Files", "testConfig": {}, "setupConfig": {"bench": 2}, "dut": {"name": "D"}, "outputDir": str(out),
    }))
    data = outcome(reply)
    assert data["message"] == "Files CANCELLED: after step 2 of 9"
    assert data["summary"] == {"points": 2}
    # The regular files under the folder, relative, with /, sorted.
    assert data["files"] == ["B.txt", "raw/deep/z.bin", "result.json"]
    result = result_json(out)
    assert result == {
        **data,
        "tool": {"name": "small-test-tool", "version": "1.0.0", "family": "Small"},
        "dut": {"name": "D"},
        "meta": {},
        "testConfig": {"points": 9},
        "setupConfig": {"bench": 2},
    }


def test_the_test_cannot_change_what_result_json_holds(tmp_path):
    got = echo(tmp_path, {"count": 4}, {"voltmeter": {}}, meta={"a": 1})
    assert got["meta"] == {"a": 1}
    result = result_json(tmp_path / "out")
    # Echo changed its copies after it took the summary.
    assert result["testConfig"] == {"count": 4, "mode": "fast", "options": None}
    assert result["setupConfig"] == {"voltmeter": {}, "channels": 2}


def test_what_the_test_function_gets(tmp_path):
    got = echo(tmp_path, {}, {"voltmeter": {}}, dut={"name": "CHIP-0001"}, mock=True, settings="the settings")
    assert got["testType"] == "Echo"
    assert got["dut"] == {"name": "CHIP-0001"} and got["meta"] == {}
    assert got["mock"] is True and got["settings"] == "'the settings'"
    assert got["outputDir"] == str(tmp_path / "out") and got["outputDirEmpty"] is True
    assert got["logger"] == "exampletesttool.tests.Echo"


def test_the_harness_default_dut(tmp_path):
    assert echo(tmp_path, {}, {"voltmeter": {}})["dut"] == {"name": "TEST-DUT"}


# Progress.


def test_the_data_of_a_progress_event():
    assert progress_data(step=2, total_steps=19, message="15 V") == {"step": 2, "totalSteps": 19, "percent": 10.5, "message": "15 V"}
    assert progress_data(step=1, total_steps=19) == {"step": 1, "totalSteps": 19, "percent": 5.3}
    assert progress_data(step=3, total_steps=3) == {"step": 3, "totalSteps": 3, "percent": 100.0}
    # A percent that is given is kept; a step beyond the total is 100.
    assert progress_data(step=1, total_steps=4, percent=12) == {"step": 1, "totalSteps": 4, "percent": 12}
    assert progress_data(step=5, total_steps=4) == {"step": 5, "totalSteps": 4, "percent": 100.0}
    # A percent that is given is kept within 0 to 100, as the contract says: never refused, so the test goes on.
    assert progress_data(percent=150) == {"percent": 100}
    assert progress_data(percent=-5) == {"percent": 0}
    assert progress_data(percent=100.00000000000001) == {"percent": 100}
    assert progress_data(step=0, total_steps=0) == {"step": 0, "totalSteps": 0}
    assert progress_data(step=4) == {"step": 4}
    assert progress_data(message="warming up") == {"message": "warming up"}
    assert progress_data() == {}


@pytest.mark.parametrize("kwargs", [{"step": 1.5}, {"step": True}, {"total_steps": -1}, {"percent": "50"},
                                    {"percent": float("nan")}, {"message": 5}])
def test_a_wrong_progress_value_is_a_fault_of_the_test(kwargs):
    with pytest.raises(TypeError, match="progress: "):
        progress_data(**kwargs)


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now


class Events:
    def __init__(self):
        self.sent = []

    def progress(self, data):
        self.sent.append(data)


def test_the_limit_keeps_the_newest_call_and_sends_it_late_enough_or_before_the_reply():
    clock, events = Clock(), Events()
    limit = ProgressLimit(events, 0.5, clock)
    limit.update(step=1)  # the first one at once
    clock.now += 0.125
    limit.update(step=2)  # kept
    clock.now += 0.125
    limit.update(step=3)  # kept, in place of step 2
    assert events.sent == [{"step": 1}]
    clock.now += 0.25
    limit.update(step=4)  # 0.5 s after the last one sent: at once, the newest
    assert events.sent == [{"step": 1}, {"step": 4}]
    clock.now += 0.25
    limit.update(step=5, total_steps=9)
    limit.flush()  # before the reply
    limit.flush()
    assert events.sent == [{"step": 1}, {"step": 4}, {"step": 5, "totalSteps": 9, "percent": 55.6}]
    assert limit.last_step == (5, 9)


def test_with_the_limit_1000_calls_in_a_second_send_a_few_events(tmp_path):
    started = time.monotonic()
    reply, events = run("Progress", tmp_path / "out", {"count": 1000, "seconds": 1}, progress_interval_seconds=0.5)
    took = time.monotonic() - started
    assert outcome(reply)["resultStatus"] == "SUCCESS"
    sent = progress_events(events)
    # One at once, at most one per 0.5 s after it, and the last one before the reply: 3 when the second is a second.
    assert 2 <= len(sent) <= 2 + took / 0.5, (took, sent)
    assert sent[0]["step"] == 1
    assert sent[-1] == {"step": 1000, "totalSteps": 1000, "percent": 100.0, "message": "sample 1000"}


def test_without_the_limit_every_call_is_an_event(tmp_path):
    reply, events = run("Progress", tmp_path / "out", {"count": 1000, "seconds": 0})
    assert [data["step"] for data in progress_events(events)] == list(range(1, 1001))


def test_the_tool_keeps_its_own_limit_after_the_harness():
    assert TEST_TOOL.progress_interval_seconds == 0.5


# The registration.


def small_tool(**kwargs) -> TestTool:
    options = {"name": "small-test-tool", "version": "1.0.0", "command": "smalltesttool", "family": "Small",
               "description": "A test tool of one test."}
    options.update(kwargs)
    return TestTool(**options)


def ok(ctx):
    return TestResult.success("ok")


def test_a_test_tool_has_the_profile_and_run_test():
    tool = small_tool()
    assert tool.profiles == ("test/0.1",)
    spec = tool.commands["RunTest"]
    assert (spec.level.value, spec.changes_hardware, spec.long, spec.interruptible) == ("User", True, True, True)
    assert list(spec.params) == ["testType", "testConfig", "setupConfig", "dut", "outputDir", "meta"]
    assert sorted(tool.commands) == ["RunTest", "ShowStatus", "Shutdown"]
    assert tool.progress_interval_seconds == 0.5


def test_a_test_type_twice():
    tool = small_tool()
    tool.test_type(name="A", summary="A test")(ok)
    with pytest.raises(ValueError, match="Test type A is registered twice"):
        tool.test_type(name="A", summary="Another test")(ok)


@pytest.mark.parametrize("grace", [0, -1, True, "10", float("inf"), float("nan")])
def test_abort_grace_seconds_is_a_number_above_0(grace):
    with pytest.raises(ValueError, match="abort_grace_seconds is a number above 0"):
        small_tool().test_type(name="A", summary="A test", abort_grace_seconds=grace)(ok)


@pytest.mark.parametrize("kwargs, text", [
    ({"name": ""}, "test type name ''"),
    ({"name": " A"}, "test type name ' A'"),
    ({"name": 5}, "test type name 5"),
    ({"summary": " "}, "A: the summary is a text that is not empty"),
    ({"test_config": {"a": "number"}}, "A: test_config: key 'a' is not a Param"),
    ({"setup_config": {"a b": Param("number")}}, "A: setup_config: key 'a b'"),
    ({"test_config": {"n": Param("integer", default=0, minimum=1)}}, "A: test_config: the default of 'n' does not pass its own check"),
    ({"precheck": "no"}, "A: the precheck is not a function"),
    ({"precheck": lambda test_config: None}, "A: the precheck must take 3 arguments"),
])
def test_a_wrong_test_type(kwargs, text):
    options = {"name": "A", "summary": "A test"}
    options.update(kwargs)
    with pytest.raises(ValueError) as e:
        small_tool().test_type(**options)(ok)
    assert str(e.value).startswith(text), str(e.value)


@pytest.mark.parametrize("func", [lambda: None, lambda ctx, other: None, "no"])
def test_a_wrong_test_function(func):
    with pytest.raises(ValueError, match="A: the test function"):
        small_tool().test_type(name="A", summary="A test")(func)


@pytest.mark.parametrize("kwargs, text", [
    ({"family": ""}, "family ''"),
    ({"family": "Dummy "}, "family 'Dummy '"),
    ({"progress_interval_seconds": -1}, "progress_interval_seconds is a number of 0 or more"),
])
def test_a_wrong_test_tool(kwargs, text):
    with pytest.raises(ValueError, match=re.escape(text)):
        small_tool(**kwargs)


def test_a_test_tool_without_a_test_type_cannot_start():
    tool = small_tool()
    with pytest.raises(ValueError, match="small-test-tool has no test type: register one with @tool.test_type"):
        describe_tool(tool)
    with pytest.raises(ValueError, match="has no test type"):
        Engine(tool)
    assert tool.main(["describe"]) == 1


def test_the_test_types_are_read_only():
    with pytest.raises(TypeError):
        TEST_TOOL.test_types["X"] = None


def test_test_result():
    assert TestResult.success("ok") == TestResult("SUCCESS", "ok", None)
    assert TestResult.partial_success("half", {"a": 1}).status == "PARTIAL_SUCCESS"
    assert TestResult.failure("no").status == "FAILURE"
    assert TestResult.error("broken").status == "ERROR"
    with pytest.raises(ValueError, match="a test is cancelled by raising Aborted"):
        TestResult("CANCELLED", "stopped")
    with pytest.raises(TypeError, match="the message of a TestResult is a text"):
        TestResult.success(None)
    with pytest.raises(TypeError, match="the summary of a TestResult is a dict"):
        TestResult.success("ok", [1])


def test_the_checks_of_a_request_run_once(tmp_path):
    """The engine runs the precheck of RunTest, then RunTest with the same values: the documents are parsed, and the
    precheck of the test type runs, once per request (not again in the command)."""
    calls = []
    tool = small_tool()
    tool.test_type(name="Once", summary="A test", test_config={"n": Param("number")},
                   precheck=lambda test_config, setup_config, dut: calls.append(test_config["n"]))(ok)
    reply, _ = run_test(tool, "Once", test_config='{"n": 1}', setup_config={}, output_dir=tmp_path / "a")
    assert reply.data["resultStatus"] == "SUCCESS"
    assert calls == [1.0]
    # The next request is checked anew: nothing of the one before is used.
    reply, _ = run_test(tool, "Once", test_config='{"n": 2}', setup_config={}, output_dir=tmp_path / "b")
    assert reply.data["resultStatus"] == "SUCCESS"
    assert calls == [1.0, 2.0]
    assert result_json(tmp_path / "b")["testConfig"] == {"n": 2.0}


# Ctrl+C or a signal after the test: every clean-up function runs, and result.json is written.


FULL_CLEANUP = ["clean-up 3", "clean-up 2", "clean-up 1"]


def _the_line_of_the_loop() -> int:
    lines, first = inspect.getsourcelines(run_steps)
    return first + next(n for n, line in enumerate(lines) if line.strip().startswith("for what, step, retry in steps"))


@contextlib.contextmanager
def ctrl_c_at_the_loop(when):
    """KeyboardInterrupt at the line of the loop of `engine.run_steps`, called by RunTest (not by the shutdown hooks
    after it), when `when()` says so: where CPython runs a signal handler at the jump back of the loop, between two
    steps, outside the `try` of a step. Once: a trace function that raises is removed."""
    code, line = run_steps.__code__, _the_line_of_the_loop()

    def local(frame, event, arg):
        if event == "line" and frame.f_lineno == line and when():
            raise KeyboardInterrupt
        return local

    def tracer(frame, event, arg):
        if frame.f_code is code and frame.f_back.f_code.co_filename == testtool.__file__:
            return local
        return None

    sys.settrace(tracer)
    try:
        yield
    finally:
        sys.settrace(None)


def stopped(out):
    result = result_json(out)
    assert (result["resultStatus"], result["message"]) == ("CANCELLED", "Cleanups CANCELLED: the tool was stopped")
    return result


def test_ctrl_c_at_the_start_of_the_clean_up(tmp_path, monkeypatch):
    original = AbortFlag.mute
    calls = []

    def mute(self):
        original(self)
        calls.append("mute")
        if len(calls) == 1:
            _thread.interrupt_main()  # Ctrl+C, as the main thread sees it: at its next step

    monkeypatch.setattr(AbortFlag, "mute", mute)
    with pytest.raises(KeyboardInterrupt):
        run("Cleanups", tmp_path / "out", {"count": 3})
    assert CALLS == FULL_CLEANUP
    assert stopped(tmp_path / "out")["files"] == ["result.json"]
    # The mute ran once more, as it is safe to repeat.
    assert calls == ["mute", "mute"]


def test_ctrl_c_between_two_clean_up_functions(tmp_path):
    with ctrl_c_at_the_loop(lambda: CALLS == ["clean-up 3"]), pytest.raises(KeyboardInterrupt):
        run("Cleanups", tmp_path / "out", {"count": 3})
    assert CALLS == FULL_CLEANUP
    stopped(tmp_path / "out")


def test_ctrl_c_while_the_error_of_a_clean_up_function_is_logged_keeps_the_error(tmp_path):
    # The error goes into cleanupErrors before it is logged: Ctrl+C while the log writes the traceback does not lose
    # it. (#467)
    tool = small_tool()

    def output_off():
        raise ValueError("the output did not go off")

    @tool.test_type(name="T", summary="A test")
    def with_cleanup(ctx):
        ctx.on_cleanup(output_off)
        return TestResult.success("ok")

    class Interrupting(logging.Handler):
        def emit(self, record):
            if record.exc_info:
                raise KeyboardInterrupt

    logger = logging.getLogger(f"{tool.command_name}.tests.T")
    handler = Interrupting(logging.ERROR)
    logger.addHandler(handler)
    try:
        with pytest.raises(KeyboardInterrupt):
            run_test(tool, "T", test_config={}, setup_config={}, output_dir=tmp_path / "out")
    finally:
        logger.removeHandler(handler)
    result = result_json(tmp_path / "out")
    assert (result["resultStatus"], result["cleanupErrors"]) == ("CANCELLED", ["the output did not go off"])


def test_ctrl_c_at_each_turn_of_the_steps_after_the_test(tmp_path):
    # A dry run counts the turns of the loops of run_steps (the steps of RunTest, and the clean-up inside them).
    turns = itertools.count(1)
    with ctrl_c_at_the_loop(lambda: next(turns) < 0):
        assert outcome(run("Cleanups", tmp_path / "dry", {"count": 3})[0])["resultStatus"] == "SUCCESS"
    total = next(turns) - 1
    # The steps of RunTest: 8, and the end of their loop; the clean-up: the mute and 3 functions, and the end.
    assert total == 9 + 5
    for turn in range(1, total + 1):
        CALLS.clear()
        counter = itertools.count(1)
        out = tmp_path / f"turn-{turn}"
        with ctrl_c_at_the_loop(lambda: next(counter) == turn), pytest.raises(KeyboardInterrupt):
            run("Cleanups", out, {"count": 3})
        # At the first turn the test has not started: it does not start, and has nothing to clean up.
        assert CALLS == ([] if turn == 1 else FULL_CLEANUP), turn
        if turn < total:
            stopped(out)
        else:
            # The last turn comes after result.json: the test had ended, and result.json says how. The tool then ends
            # without a reply.
            assert result_json(out)["resultStatus"] == "SUCCESS"


# result.json on Windows: a scanner may hold the new file for a moment.


def test_the_rename_of_result_json_is_tried_again(tmp_path, monkeypatch):
    real = os.replace
    tries = []

    def replace(source, target):
        tries.append(Path(source).name)
        if len(tries) == 1:
            raise PermissionError(32, "The process cannot access the file because it is being used by another process")
        real(source, target)

    monkeypatch.setattr(os, "replace", replace)
    data = outcome(run("Loop", tmp_path / "out", {"pause": 0})[0])
    assert data["resultStatus"] == "SUCCESS" and "cleanupErrors" not in data
    assert tries == ["result.json.part", "result.json.part"]
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == ["points.csv", "result.json"]
    assert result_json(tmp_path / "out")["resultStatus"] == "SUCCESS"


def test_after_a_second_of_failed_renames_result_json_is_written_directly(tmp_path, monkeypatch, caplog):
    def replace(source, target):
        raise PermissionError(5, "Access is denied")

    monkeypatch.setattr(os, "replace", replace)
    monkeypatch.setattr(testtool, "REPLACE_WAIT_S", 0.2)
    data = outcome(run("Loop", tmp_path / "out", {"pause": 0})[0])
    assert data["resultStatus"] == "SUCCESS" and "cleanupErrors" not in data
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == ["points.csv", "result.json"]
    assert result_json(tmp_path / "out")["resultStatus"] == "SUCCESS"
    assert "Cannot rename result.json.part to result.json (Access is denied): it is written directly" in caplog.text


def held_side_file(monkeypatch, times):
    """os.replace always fails (result.json is written directly), and the removal of result.json.part fails `times`
    times, as when a scanner holds it. Returns the list of the tries of the removal."""
    real = Path.unlink
    tries = []

    def unlink(self, missing_ok=False):
        if self.name == "result.json.part":
            tries.append(self.exists())
            if len(tries) <= times:
                raise PermissionError(32, "The process cannot access the file because it is being used by another process")
        return real(self, missing_ok=missing_ok)

    monkeypatch.setattr(os, "replace", lambda source, target: (_ for _ in ()).throw(PermissionError(5, "Access is denied")))
    monkeypatch.setattr(testtool, "REPLACE_WAIT_S", 0.2)
    monkeypatch.setattr(Path, "unlink", unlink)
    return tries


def test_the_removal_of_the_side_file_is_tried_again(tmp_path, monkeypatch):
    tries = held_side_file(monkeypatch, times=1)
    out = tmp_path / "out"
    data = outcome(run("Loop", out, {"pause": 0})[0])
    assert data["resultStatus"] == "SUCCESS" and "cleanupErrors" not in data
    assert tries == [True, True]
    assert sorted(p.name for p in out.iterdir()) == ["points.csv", "result.json"]


def test_a_side_file_that_cannot_be_removed_stays_and_is_logged(tmp_path, monkeypatch, caplog):
    # A scanner that holds it for longer than REPLACE_WAIT_S, or a folder that lost its write permission: the test's
    # result is still in result.json, and the warning names the side file.
    tries = held_side_file(monkeypatch, times=1000)
    out = tmp_path / "out"
    started = time.monotonic()
    data = outcome(run("Loop", out, {"pause": 0})[0])
    assert data["resultStatus"] == "SUCCESS" and "cleanupErrors" not in data
    assert data["files"] == ["points.csv", "result.json"]
    assert 1 < len(tries) < 1000 and time.monotonic() - started < 30
    assert sorted(p.name for p in out.iterdir()) == ["points.csv", "result.json", "result.json.part"]
    assert result_json(out)["resultStatus"] == "SUCCESS"
    assert f"Cannot remove {out / 'result.json.part'}: The process cannot access the file" in caplog.text


def test_when_result_json_cannot_be_written_no_side_file_stays(tmp_path, monkeypatch):
    real = Path.write_bytes

    def write_bytes(self, data):
        if self.name == "result.json":
            raise PermissionError(13, "Permission denied")
        return real(self, data)

    monkeypatch.setattr(os, "replace", lambda source, target: (_ for _ in ()).throw(OSError(18, "Invalid cross-device link")))
    monkeypatch.setattr(Path, "write_bytes", write_bytes)
    out = tmp_path / "out"
    data = outcome(run("Loop", out, {"pause": 0})[0])
    assert data["resultStatus"] == "ERROR"
    assert data["message"] == f"Loop ERROR: cannot write result.json into {out}: Permission denied"
    assert data["files"] == ["points.csv"]
    assert sorted(p.name for p in out.iterdir()) == ["points.csv"]


# The last progress event, and exceptions that are not an Exception.


def test_a_progress_event_of_the_clean_up_is_sent_before_the_reply(tmp_path):
    def with_progress(ctx):
        ctx.on_cleanup(lambda: ctx.progress(message="output off"))
        ctx.progress(step=1, total_steps=1)
        return TestResult.success("done")

    tool = small_tool()
    tool.test_type(name="A", summary="A test")(with_progress)
    reply, events = run_test(tool, "A", test_config={}, setup_config={}, output_dir=tmp_path / "out", progress_interval_seconds=30)
    assert outcome(reply)["resultStatus"] == "SUCCESS"
    assert progress_events(events) == [{"step": 1, "totalSteps": 1, "percent": 100.0}, {"message": "output off"}]


def test_a_base_exception_of_a_library_is_error_not_the_end_of_the_tool(tmp_path):
    def cancelled(ctx):
        ctx.on_cleanup(lambda: CALLS.append("output off"))
        ctx.on_cleanup(_raise_cancelled)
        raise asyncio.CancelledError("the task of the instrument was cancelled")

    tool = small_tool()
    tool.test_type(name="A", summary="A test")(cancelled)
    data = outcome(run_test(tool, "A", test_config={}, setup_config={}, output_dir=tmp_path / "out")[0])
    assert (data["resultStatus"], data["message"]) == ("ERROR", "A ERROR: the task of the instrument was cancelled")
    # One of a clean-up function goes into cleanupErrors, and the others still run.
    assert data["cleanupErrors"] == ["CancelledError"]
    assert CALLS == ["output off"]


def _raise_cancelled():
    raise asyncio.CancelledError


def test_a_base_exception_of_the_precheck_of_a_test_type_is_500(tmp_path):
    def precheck(test_config, setup_config, dut):
        raise asyncio.CancelledError("cancelled")

    tool = small_tool()
    tool.test_type(name="A", summary="A test", precheck=precheck)(ok)
    reply, _ = run_test(tool, "A", test_config={}, setup_config={}, output_dir=tmp_path / "out")
    assert reply.error == {"code": 500, "message": "The precheck of A failed: cancelled"}
    assert not (tmp_path / "out").exists()
