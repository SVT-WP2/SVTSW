"""call: one command, its reply as one JSON line on the standard output, and the exit code."""

import io
import json
import subprocess

import pytest
from conftest import LAMP_OFF, TIMEOUT_S, config_of, new_tool, tool_argv, tool_env

import example_tool
from svt_tool_kit.modes.call import call


def reply_of(result) -> dict:
    """The only line of the standard output."""
    assert result.stdout.endswith(b"\n") and not result.stdout.endswith(b"\r\n"), result.stdout
    lines = result.stdout.decode("utf-8").split("\n")
    assert lines[-1] == "" and len(lines) == 2, f"not one line: {result.stdout!r}"
    return json.loads(lines[0])


def test_show_status(call_tool):
    result = call_tool("ShowStatus")
    assert result.returncode == 0, result.stderr
    assert reply_of(result) == {
        "status": "Success",
        "data": {"message": "Tool: example-tool 0.1.0", "tool": "example-tool", "version": "0.1.0", "lamp": "off"},
    }


def test_the_shutdown_path_runs_after_the_command(call_tool):
    result = call_tool("SwitchLamp", "on=true")
    assert result.returncode == 0, result.stderr
    assert reply_of(result) == {"status": "Success", "data": {"message": "The lamp is on"}}
    # No status event in call; the shutdown hook ran after the reply.
    assert LAMP_OFF in result.stderr.decode("utf-8")


def test_an_error_reply_ends_with_1(call_tool):
    result = call_tool("_Fail")
    assert result.returncode == 1
    assert reply_of(result) == {"status": "Error", "error": {"code": 500, "message": "_Fail failed: failed on purpose"}}


def test_a_parameter_error_is_a_reply(call_tool):
    result = call_tool("_Echo", "count=many")
    assert result.returncode == 1
    assert reply_of(result)["error"] == {"code": 400, "message": "Invalid type for 'count': expected integer"}


def test_mock_reaches_the_command(call_tool):
    result = call_tool("Measure", "channel=1")
    assert result.returncode == 1
    assert reply_of(result)["error"] == {"code": 503, "message": "There is no voltmeter: start the tool with --mock"}
    # --mock before the command is an option of the mode.
    result = call_tool("--mock", "Measure", "channel=1")
    assert result.returncode == 0, result.stderr
    assert reply_of(result)["data"] == {"message": "Channel 1: 1.5 V", "channel": 1, "volts": 1.5}


@pytest.mark.parametrize(
    "words, text",
    [
        (["Nope"], "Nope is not a command of example-tool"),
        (["Shutdown"], "Shutdown: call ends by itself"),
        (["_Echo", "count"], "Expected key=value, got 'count'"),
        (["_Echo", "a=1", "a=2"], "The key 'a' is given twice"),
        (["_Echo", '{"x": 1'], "Cannot read the parameters as JSON"),
    ],
)
def test_nothing_runs_and_the_exit_code_is_2(call_tool, words, text):
    result = call_tool(*words)
    assert result.returncode == 2
    assert result.stdout == b""
    assert text in result.stderr.decode("utf-8")
    # Nothing ran: not even the Shutdown path.
    assert LAMP_OFF not in result.stderr.decode("utf-8")


def test_one_word_is_one_pair(call_tool):
    # The shell of the system split the words and removed the quotes: 'text=a test' is one word.
    result = call_tool("_Echo", "text=a test", r"file=C:\My data\x.yaml", "name=a=b", 'mode="fast"', "items=[1, 2]")
    assert result.returncode == 1
    assert reply_of(result)["error"]["message"] == "Invalid value for 'mode': \"fast\" (allowed: normal, fast)"
    result = call_tool("_Echo", "text=a test", r"file=C:\My data\x.yaml", "name=a=b", "items=[1, 2]")
    assert result.returncode == 0, result.stderr
    assert reply_of(result)["data"]["params"] == {
        "text": "a test",
        "file": r"C:\My data\x.yaml",
        "name": "a=b",
        "items": [1, 2],
        "mode": "normal",
    }


def test_a_single_word_that_starts_with_a_brace_is_the_json_form(call_tool):
    result = call_tool("_Echo", '{"number": 1, "count": 2, "flag": false, "options": {"a": "b"}, "items": ["x"]}')
    assert result.returncode == 0, result.stderr
    assert reply_of(result)["data"]["params"] == {"number": 1.0, "count": 2, "flag": False, "options": {"a": "b"}, "items": ["x"], "mode": "normal"}


def test_an_option_after_the_command_is_a_parameter(call_tool):
    # --mock after <Command> is a word of the command: a word without =.
    result = call_tool("ShowStatus", "--mock")
    assert result.returncode == 2
    assert "Expected key=value, got '--mock'" in result.stderr.decode("utf-8")
    result = call_tool("_Echo", "--log-level=DEBUG")
    assert result.returncode == 1
    assert reply_of(result)["error"]["message"] == "Unknown parameter '--log-level' for _Echo"
    result = call_tool("_Echo", "text=--config")
    assert reply_of(result)["data"]["params"]["text"] == "--config"


def test_only_the_reply_line_is_on_the_standard_output(call_tool):
    result = call_tool("_Print", "text=printed ✅ by a library")
    assert result.returncode == 0, result.stderr
    assert reply_of(result) == {"status": "Success", "data": {"message": "Printed"}}
    # What the command prints goes to the error output, in UTF-8.
    assert "printed ✅ by a library" in result.stderr.decode("utf-8")


def test_progress_events_go_to_the_error_output(call_tool):
    result = call_tool("_Progress")
    assert reply_of(result)["data"] == {"message": "Sent 2 progress events"}
    err = result.stderr.decode("utf-8").splitlines()
    assert '{"event": "progress", "data": {"step": 1, "of": 2}}' in err
    assert '{"event": "progress", "data": {"step": 2, "of": 2}}' in err


def test_utf8_in_and_out(call_tool):
    result = call_tool("_Echo", "text=Ωµ✅ é")
    assert reply_of(result)["data"]["params"]["text"] == "Ωµ✅ é"
    assert "Ωµ✅ é".encode("utf-8") in result.stdout


def test_a_lone_surrogate_in_a_word(call_tool, log_file):
    # On Linux a byte of argv that is not UTF-8 becomes a lone surrogate (\udc80 for 0x80); on Windows the word
    # carries it as it is. The reply line stays valid JSON, and the log file keeps the request.
    result = call_tool("_Echo", "text=\udc80")
    assert result.returncode == 0, result.stderr
    assert b'"text": "\\udc80"' in result.stdout
    assert reply_of(result)["data"]["params"]["text"] == "\udc80"
    assert b"Logging error" not in result.stderr
    assert 'command=_Echo params={"text": "\\udc80"}' in log_file.read_text(encoding="utf-8")


def test_ctrl_c_runs_the_shutdown_path_and_ends_with_130(config):
    example_tool.LAMP["on"] = True
    out = io.BytesIO()
    assert call(example_tool.tool, config, "_Interrupt", [], out) == 130
    assert out.getvalue() == b""
    assert example_tool.LAMP["on"] is False


def test_the_shutdown_path_runs_once_after_the_command(log_file):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    out = io.BytesIO()
    assert call(tool, config_of(log_file, tool), "ShowStatus", [], out) == 0
    assert calls == ["shutdown"]
    assert json.loads(out.getvalue())["status"] == "Success"


class _BrokenOutput(io.BytesIO):
    def write(self, data):
        raise BrokenPipeError(32, "Broken pipe")


def test_a_reply_that_cannot_be_written_ends_with_1_after_the_shutdown_path(log_file, caplog):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    assert call(tool, config_of(log_file, tool), "ShowStatus", [], _BrokenOutput()) == 1
    assert calls == ["shutdown"]
    assert "The reply cannot be written ([Errno 32] Broken pipe)" in caplog.text


def test_a_reader_that_has_gone_ends_call_with_1_not_120(tmp_path, config_file):
    """The reader of the standard output closed its end before the reply: exit code 1 and one log line, not 120 and
    "Exception ignored" for the flush of the rest of the buffer at the exit of Python (as in serve)."""
    with open(tmp_path / "stderr.log", "wb") as stderr:
        proc = subprocess.Popen(
            tool_argv("call", "--config", str(config_file), "ShowStatus"),
            cwd=tmp_path, stdout=subprocess.PIPE, stderr=stderr, env=tool_env(),
        )
        try:
            proc.stdout.close()
            assert proc.wait(timeout=TIMEOUT_S) == 1
        finally:
            if proc.poll() is None:
                proc.kill()
    err = (tmp_path / "stderr.log").read_text(encoding="utf-8", errors="replace")
    assert "Traceback" not in err and "Exception ignored" not in err, err
    assert err.count("The reply cannot be written") == 1, err
