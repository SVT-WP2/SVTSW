"""A test tool in the modes: `describe` and the `ready` event, `run` with a script file, `call`, and the shell. The
example test tool as a child process (`python tests/example_test_tool.py <mode>`)."""

import json

from conftest import TEST_TOOL, TOOL, run_testtool, result_json

from svt_tool_kit.config import ToolConfig
from svt_tool_kit.modes.describe import describe_tool
from svt_tool_kit.modes.shell import help_command_lines, run_shell


def number(required=False, **more):
    return {"type": "number", "required": required, **more}


def integer(required=False, **more):
    return {"type": "integer", "required": required, **more}


def string(required=False, **more):
    return {"type": "string", "required": required, **more}


def entry(name, summary, test_config=None, setup_config=None, grace=30):
    return {"name": name, "summary": summary, "abortGraceSeconds": grace, "testConfig": test_config or {}, "setupConfig": setup_config or {}}


DOCUMENT = "a JSON or JSON5 text, or an object"
# The whole object of the example test tool.
EXAMPLE_TEST = {
    "tool": "example-test-tool",
    "version": "0.1.0",
    "contract": "0.2",
    "profiles": ["test/0.1"],
    "family": "Example",
    "testTypes": [
        entry("BadSummary", "Test: a summary that is not JSON", {"kind": string(True, choices=["nan", "list", "context"])}),
        entry("Cleanups", "Test: several clean-up functions, some of which fail; then the test ends as asked", {
            "count": integer(default=3, minimum=0),
            "failing": {"type": "array", "required": False, "default": []},
            "interrupting": {"type": "array", "required": False, "default": []},
            "end": string(default="return", choices=["return", "raise", "abort"]),
        }),
        entry("Crash", "Test: raise an exception after a number of points", {"after": integer(default=2, minimum=0)}),
        entry("CtrlC", "Test: Ctrl+C, as the main thread sees it, while the test waits 60 s in ctx.sleep",
              {"after": number(default=0.3, minimum=0)}),
        entry("Echo", "Test: return what the test function got, in the summary", {
            "count": integer(default=1, minimum=0),
            "mode": string(default="fast", choices=["fast", "slow"], ignoreCase=True),
            "options": {"type": "object", "required": False},
        }, {"voltmeter": {"type": "object", "required": True}, "channels": integer(default=2)}),
        entry("Interrupt", "Test: Ctrl+C or a signal during the test, as an exception",
              {"kind": string(True, choices=["KeyboardInterrupt", "SystemExit", "RuntimeError"])}),
        entry("Loop", "Test: a loop of points, with an abort point and a wait at each", {
            "points": integer(default=5, minimum=1),
            "pause": number(default=0.05, minimum=0),
            "cleanupSleep": number(default=0.0, minimum=0, description="a wait with ctx.sleep in the clean-up"),
        }, grace=5),
        entry("NoAbort", "Test: a loop that never looks at the abort",
              {"points": integer(default=5, minimum=1), "pause": number(default=0.05, minimum=0)}),
        entry("Program", "Test: run a program with run_program, and one in the clean-up", {
            "words": {"type": "array", "required": True, "description": "the program and its arguments"},
            "cwd": string(description="its working folder; default the output folder"),
            "env": {"type": "object", "required": False, "description": "variables added to the environment of the tool"},
            "outputFile": string(default="program.log"),
            "timeoutSeconds": number(minimum=0.001),
            "interruptSeconds": number(default=10.0, minimum=0),
            "terminateSeconds": number(default=10.0, minimum=0),
            "progress": {"type": "boolean", "required": False, "default": False, "description": "each line is a progress message"},
            "abortAtLine": string(description="at this line on_line asks the abort, as a host does"),
            "failAtLine": string(description="at this line on_line raises an exception"),
            "cleanupWords": {"type": "array", "required": False,
                             "description": "a program that the clean-up runs: the step that makes a setup safe"},
            "cleanupTimeoutSeconds": number(minimum=0.001),
        }),
        entry("Progress", "Test: call ctx.progress a number of times, spread over a time",
              {"count": integer(default=1000, minimum=1), "seconds": number(default=1.0, minimum=0)}),
        entry("RemoveOutput", "Test: remove the output folder during the test"),
        entry("Result", "Test: return a TestResult with the given status", {
            "status": string(True, choices=["SUCCESS", "PARTIAL_SUCCESS", "FAILURE", "ERROR"]),
            "message": string(default=""),
            "summary": {"type": "object", "required": False},
        }),
        entry("Sweep", "Sweep a voltage and record the current", {
            "startVoltage": number(True),
            "stopVoltage": number(True),
            "stepVoltage": number(True, minimum=0.001),
            "settleSeconds": number(default=0.0, minimum=0, description="the wait at each point"),
        }, {"voltmeter": {"type": "object", "required": True}, "powerSupply": {"type": "object", "required": False}}, grace=10),
        entry("WrongReturn", "Test: return a dict, not a TestResult"),
    ],
    "commands": [
        {
            "name": "RunTest",
            "summary": "Run one test and write its result into its output folder",
            "level": "User",
            "changesMachine": True,
            "context": [],
            "params": {
                "testType": string(True, description="one of the test types of the tool"),
                "testConfig": {"type": "document", "required": True,
                               "description": f"the test type configuration, what to measure: {DOCUMENT}"},
                "setupConfig": {"type": "document", "required": True,
                                "description": f"the test setup configuration, the instruments and the settings of the setup: {DOCUMENT}"},
                "dut": {"type": "object", "required": True, "description": "the device under test; name is required"},
                "outputDir": string(True, description="the folder for the files of this run: new or empty"),
                "meta": {"type": "object", "required": False, "description": "anything the host wants in result.json; the tool copies it unread"},
            },
            "long": True,
            "interruptible": True,
        },
        {"name": "ShowStatus", "summary": "Show the tool and its state", "level": "User", "changesMachine": False,
         "context": [], "params": {}, "long": False},
        {"name": "Shutdown", "summary": "Leave the hardware safe and end the tool", "level": "User", "changesMachine": False,
         "context": [], "params": {}, "long": False},
        {"name": "_Count", "summary": "Test: count up to a number, one per pause, and stop at an abort", "level": "Developer",
         "changesMachine": False, "context": [], "params": {
             "to": integer(default=1000, minimum=1),
             "pause": number(default=0.05, minimum=0),
             "quiet": {"type": "boolean", "required": False, "default": False, "description": "on an abort reply with the count, not 409"},
         }, "long": True, "interruptible": True},
        {"name": "_Wait", "summary": "Test: send one progress event, then wait a number of seconds (not interruptible)",
         "level": "Developer", "changesMachine": False, "context": [],
         "params": {"seconds": number(True, minimum=0, maximum=3600)}, "long": True},
    ],
}


def test_the_exact_object_of_the_example_test_tool(tmp_path):
    result = run_testtool(["describe"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout.decode("utf-8"))
    assert out == EXAMPLE_TEST
    assert describe_tool(TEST_TOOL) == EXAMPLE_TEST
    assert list(out) == ["tool", "version", "contract", "profiles", "family", "testTypes", "commands"]
    assert list(out["commands"][0]) == ["name", "summary", "level", "changesMachine", "context", "params", "long", "interruptible"]


def test_a_plain_tool_has_no_profiles_and_no_interruptible_command():
    out = describe_tool(TOOL)
    assert out["contract"] == "0.2"
    assert "profiles" not in out and "family" not in out and "testTypes" not in out
    assert not any("interruptible" in command for command in out["commands"])


# run: a script file.


def test_run_a_test_with_the_documents_as_maps(tmp_path):
    out = tmp_path / "out"
    (tmp_path / "sweep.yaml").write_text(f"""
- command: RunTest
  params:
    testType: Sweep
    testConfig: {{startVoltage: 10, stopVoltage: 20, stepVoltage: 5}}
    setupConfig:
      voltmeter: {{model: SIM-VM-6, address: 192.0.2.20}}
      bench: 2
    dut: {{name: CHIP-0001}}
    outputDir: {json.dumps(str(out))}
    meta: {{note: at the bench}}
""", encoding="utf-8")
    result = run_testtool(["run", str(tmp_path / "sweep.yaml"), "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    lines = result.stdout.decode("utf-8").splitlines()
    assert lines[0] == "[1/1] RunTest"
    assert lines[1] == 'progress: {"step": 1, "totalSteps": 3, "percent": 33.3, "message": "10 V"}'
    assert "OK Sweep SUCCESS: All points measured" in lines
    result = result_json(out)
    assert result["setupConfig"] == {"voltmeter": {"model": "SIM-VM-6", "address": "192.0.2.20"}, "bench": 2, "powerSupply": None}
    assert result["meta"] == {"note": "at the bench"}


def test_run_refuses_a_wrong_test_type_in_step_2_before_step_1(tmp_path):
    steps = [
        {"command": "RunTest", "params": {"testType": "Loop", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"},
                                          "outputDir": str(tmp_path / "one")}},
        {"command": "RunTest", "params": {"testType": "Nope", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"},
                                          "outputDir": str(tmp_path / "two")}},
    ]
    (tmp_path / "steps.json").write_text(json.dumps(steps), encoding="utf-8")
    result = run_testtool(["run", str(tmp_path / "steps.json"), "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 2
    assert result.stdout == b""
    assert "run: step 2 (" in result.stderr.decode("utf-8")
    assert "Nope is not a test type of example-test-tool" in result.stderr.decode("utf-8")
    assert not (tmp_path / "one").exists() and not (tmp_path / "two").exists()


def test_run_refuses_a_wrong_document_before_step_1(tmp_path):
    steps = [
        {"command": "_Wait", "params": {"seconds": 0}},
        {"command": "RunTest", "params": {"testType": "Sweep", "testConfig": "{startVoltage: 1,", "setupConfig": {},
                                          "dut": {"name": "D"}, "outputDir": str(tmp_path / "two")}},
    ]
    (tmp_path / "steps.json").write_text(json.dumps(steps), encoding="utf-8")
    result = run_testtool(["run", str(tmp_path / "steps.json"), "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 2
    assert "testConfig is not JSON or JSON5" in result.stderr.decode("utf-8")


# call: one command.


def test_call_run_test_with_the_json_form(tmp_path):
    out = tmp_path / "out"
    params = {"testType": "Sweep", "testConfig": '{"startVoltage": 10, "stopVoltage": 15, "stepVoltage": 5}',
              "setupConfig": {"voltmeter": {}}, "dut": {"name": "CHIP-0001"}, "outputDir": str(out)}
    result = run_testtool(["call", "--no-log-file", "RunTest", json.dumps(params)], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    lines = result.stdout.decode("utf-8").splitlines()
    assert len(lines) == 1
    reply = json.loads(lines[0])
    assert reply["status"] == "Success"
    assert reply["data"]["resultStatus"] == "SUCCESS" and reply["data"]["outputDir"] == str(out)
    # The progress events go to the error output.
    assert '"event": "progress"' in result.stderr.decode("utf-8")
    assert result_json(out)["testConfig"] == {"startVoltage": 10.0, "stopVoltage": 15.0, "stepVoltage": 5.0, "settleSeconds": 0.0}


def test_call_run_test_with_words(tmp_path):
    # The shell of the system split the words: each document is one word, a text.
    out = tmp_path / "out"
    result = run_testtool(["call", "--no-log-file", "RunTest", "testType=Echo", "testConfig={count: 2}",
                           'setupConfig={"voltmeter": {}}', 'dut={"name": "CHIP-0001"}', f"outputDir={out}"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    reply = json.loads(result.stdout.decode("utf-8"))
    assert reply["data"]["summary"]["testConfig"] == {"count": 2, "mode": "fast", "options": None}
    assert reply["data"]["summary"]["testConfigText"] == "{count: 2}"


def test_call_refuses_a_wrong_request_with_exit_code_1(tmp_path):
    result = run_testtool(["call", "--no-log-file", "RunTest", "testType=Nope", "testConfig={}", "setupConfig={}",
                           'dut={"name": "D"}', f"outputDir={tmp_path / 'out'}"], cwd=tmp_path)
    assert result.returncode == 1
    reply = json.loads(result.stdout.decode("utf-8"))
    assert reply["error"]["code"] == 400 and reply["error"]["message"].startswith("Nope is not a test type")
    assert not (tmp_path / "out").exists()


# The shell.


def test_the_help_of_run_test():
    lines = help_command_lines(TEST_TOOL, "RunTest")
    assert lines[:3] == [
        "RunTest: Run one test and write its result into its output folder",
        "  level: User",
        "  changes the hardware, can take more than 30 s, the host can abort it (serve)",
    ]
    assert "    testConfig: document, required: the test type configuration, what to measure: a JSON or JSON5 text, or an object" in lines


def test_run_test_in_the_shell(tmp_path):
    out = tmp_path / "out"
    line = 'RunTest {"testType": "Loop", "testConfig": "{points: 2, pause: 0}", "setupConfig": {}, "dut": {"name": "D"}, "outputDir": ' + json.dumps(str(out)) + "}"
    lines = iter([line, "exit"])
    written = []
    assert run_shell(TEST_TOOL, ToolConfig(log="unused.log"), read_line=lambda prompt: next(lines), write=written.append) == 0
    assert 'progress: {"step": 1, "totalSteps": 2, "percent": 50.0, "message": "point 1"}' in written
    assert "OK Loop SUCCESS: All points measured" in written
    assert result_json(out)["resultStatus"] == "SUCCESS"
