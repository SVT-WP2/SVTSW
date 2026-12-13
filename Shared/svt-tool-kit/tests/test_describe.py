"""describe: the command list of the tool contract."""

import io
import json
import subprocess
import tomllib
from pathlib import Path

from conftest import TIMEOUT_S, TOOL, new_tool, run_tool, tool_argv, tool_env

import svt_tool_kit
from svt_tool_kit import Level, Param
from svt_tool_kit.modes.describe import describe_tool, write_describe

COMMAND_FIELDS = ["name", "summary", "level", "changesMachine", "context", "params", "long"]


def command(name, summary, level="Developer", params=None, changes=False, long=False, **extra):
    return {
        "name": name, "summary": summary, "level": level, "changesMachine": changes, "context": [],
        "params": params or {}, "long": long, **extra,
    }


# The whole object of the example tool.
EXAMPLE = {
    "tool": "example-tool",
    "version": "0.1.0",
    "contract": "0.2",
    "commands": [
        command("Greet", "Say hello", "User", {
            "who": {"type": "string", "required": True},
            "times": {"type": "integer", "required": False, "default": 1, "minimum": 1, "maximum": 10},
        }),
        command("Measure", "Measure the voltage of a channel", "User", {
            "channel": {"type": "integer", "required": True, "choices": [1, 2, 3]},
            "volts": {"type": "number", "required": False, "minimum": 0, "maximum": 10, "description": "the voltage that the channel should have"},
        }, long=True, unit="V"),
        command("ShowStatus", "Show the tool and its state", "User"),
        command("Shutdown", "Leave the hardware safe and end the tool", "User"),
        command("SwitchLamp", "Switch the lamp on or off", "Expert", {
            "on": {"type": "boolean", "required": True, "description": "true: on, false: off"},
        }, changes=True),
        command("_Echo", "Test: return the parameters that were given, converted", params={
            "text": {"type": "string", "required": False},
            "name": {"type": "string", "required": False},
            "file": {"type": "string", "required": False},
            "number": {"type": "number", "required": False, "description": "any number"},
            "count": {"type": "integer", "required": False},
            "flag": {"type": "boolean", "required": False},
            "options": {"type": "object", "required": False},
            "items": {"type": "array", "required": False},
            "colour": {"type": "string", "required": False, "choices": ["Red", "Green", "Blue"], "ignoreCase": True},
            "level": {"type": "integer", "required": False, "minimum": 0, "maximum": 10},
            "mode": {"type": "string", "required": False, "default": "normal", "choices": ["normal", "fast"]},
        }),
        command("_Fail", "Test: raise an exception, or a ToolError with the given code", params={
            "code": {"type": "integer", "required": False, "choices": [400, 404, 409, 500, 503]},
        }),
        command("_Interrupt", "Test: raise KeyboardInterrupt, as Ctrl+C while a command runs"),
        command("_Pid", "Test: the process id of the tool (on Windows the process of a venv's python.exe is a launcher)"),
        command("_Print", "Test: print a text to the standard output, as the code of a library may do", params={
            "text": {"type": "string", "required": False, "default": "printed by _Print ✅"},
        }),
        command("_Progress", "Test: send two progress events, then reply"),
        command("_Wait", "Test: send one progress event, then wait a number of seconds", params={
            "seconds": {"type": "number", "required": True, "minimum": 0, "maximum": 3600},
        }, long=True),
    ],
}


def test_the_exact_object_of_the_example_tool(tmp_path):
    result = run_tool(["describe"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout.decode("utf-8"))
    assert out == EXAMPLE
    # The same object in this process, and the fields in the order of the contract.
    assert describe_tool(TOOL) == EXAMPLE
    assert list(out) == ["tool", "version", "contract", "commands"]
    for entry in out["commands"]:
        assert list(entry)[:len(COMMAND_FIELDS)] == COMMAND_FIELDS
    # No config, no log file, nothing on the error output.
    assert list(tmp_path.iterdir()) == []
    assert result.stderr == b""


def test_describe_is_utf8_indented_and_ends_with_newline_only(tmp_path):
    result = run_tool(["describe"], cwd=tmp_path)
    assert b"\r\n" not in result.stdout
    assert result.stdout.endswith(b"}\n")
    assert result.stdout.startswith(b'{\n  "tool": "example-tool",\n')
    # UTF-8, not escaped, also with standard streams that are not UTF-8 (tool_env).
    assert "✅".encode("utf-8") in result.stdout


def test_the_commands_are_sorted_by_name():
    tool = new_tool()
    for name in ("Zeta", "Alpha", "_Test", "Mid"):
        tool.command(name=name, summary="A test", level=Level.USER)(lambda ctx: {})
    names = [entry["name"] for entry in describe_tool(tool)["commands"]]
    assert names == sorted(names) == ["Alpha", "Mid", "ShowStatus", "Shutdown", "Zeta", "_Test"]


def test_the_fields_of_extra_follow_long():
    tool = new_tool()
    tool.command(name="Thing", summary="A test", level=Level.USER, long=True, extra={"kind": "OFFLINE", "zone": {"a": [1]}})(lambda ctx: {})
    entry = next(entry for entry in describe_tool(tool)["commands"] if entry["name"] == "Thing")
    assert list(entry) == [*COMMAND_FIELDS, "kind", "zone"]
    assert entry["kind"] == "OFFLINE" and entry["zone"] == {"a": [1]}


def test_a_test_only_command_is_listed_like_any_other():
    assert "_Echo" in [entry["name"] for entry in describe_tool(TOOL)["commands"]]


def test_every_field_of_a_parameter():
    tool = new_tool()
    tool.command(name="Thing", summary="A test", level=Level.USER, params={
        "a": Param("number", default=1, minimum=0, maximum=5, description="the a"),
        "b": Param("string", required=True, choices=["X", "Y"], ignore_case=True),
        "c": Param("array", default=[1, 2]),
    })(lambda ctx, a, b, c: {})
    params = next(entry for entry in describe_tool(tool)["commands"] if entry["name"] == "Thing")["params"]
    assert params == {
        "a": {"type": "number", "required": False, "default": 1.0, "minimum": 0, "maximum": 5, "description": "the a"},
        "b": {"type": "string", "required": True, "choices": ["X", "Y"], "ignoreCase": True},
        "c": {"type": "array", "required": False, "default": [1, 2]},
    }


def test_the_version_is_the_one_of_the_package():
    pyproject = tomllib.loads((Path(__file__).parent.parent / "pyproject.toml").read_text(encoding="utf-8"))
    assert pyproject["project"]["version"] == svt_tool_kit.__version__
    assert svt_tool_kit.CONTRACT_VERSION == describe_tool(TOOL)["contract"] == "0.2"


def test_an_output_that_cannot_be_written_ends_describe_with_1(capsys):
    class Broken(io.BytesIO):
        def write(self, data):
            raise BrokenPipeError(32, "Broken pipe")

    assert write_describe(TOOL, Broken()) == 1
    assert capsys.readouterr().err == "exampletool: describe: the output cannot be written: Broken pipe\n"


def test_a_reader_that_has_gone_ends_describe_with_1_not_120(tmp_path):
    with open(tmp_path / "stderr.log", "wb") as stderr:
        proc = subprocess.Popen(tool_argv("describe"), cwd=tmp_path, stdout=subprocess.PIPE, stderr=stderr, env=tool_env())
        try:
            proc.stdout.close()
            assert proc.wait(timeout=TIMEOUT_S) == 1
        finally:
            if proc.poll() is None:
                proc.kill()
    err = (tmp_path / "stderr.log").read_text(encoding="utf-8", errors="replace")
    assert "Traceback" not in err and "Exception ignored" not in err, err
    assert "describe: the output cannot be written" in err, err
