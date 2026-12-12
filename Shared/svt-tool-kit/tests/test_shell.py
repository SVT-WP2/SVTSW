"""shell: a fake input (a list of lines) and a captured output; and the shell in its own process."""

import json
import os
import select
import signal
import subprocess
import sys
import time

import pytest
from conftest import LAMP_OFF, TIMEOUT_S, TOOL, config_of, new_tool, run_tool, tool_argv, tool_env

import example_tool
from svt_tool_kit import Level, Param
from svt_tool_kit.events import TextSink
from svt_tool_kit.modes.shell import prompt_of, run_shell

PROMPT = "exampletool> "


class FakeInput:
    """input(prompt) from a list of lines; then EOFError, or the exception given as a line."""

    def __init__(self, lines):
        self.lines = list(lines)
        self.prompts = []

    def __call__(self, prompt):
        self.prompts.append(prompt)
        if not self.lines:
            raise EOFError
        line = self.lines.pop(0)
        if isinstance(line, BaseException) or (isinstance(line, type) and issubclass(line, BaseException)):
            raise line
        return line


def shell(config, lines, tool=TOOL):
    out = []
    reader = FakeInput(lines)
    code = run_shell(tool, config, read_line=reader, write=out.append)
    return code, out, reader


def echoed(out):
    """The params of the first _Echo reply: `OK Echo`, then the other fields of data as indented JSON."""
    start = out.index("OK Echo") + 1
    end = out.index("}", start) + 1
    return json.loads("\n".join(out[start:end]))["params"]


def test_the_prompt_is_the_command_of_the_tool():
    assert prompt_of(TOOL) == PROMPT


def test_key_value_with_quotes(config):
    code, out, _ = shell(config, ['_Echo text="a test" name=\'a b\' count=3', "exit"])
    assert code == 0
    assert echoed(out) == {"text": "a test", "name": "a b", "count": 3, "mode": "normal"}


def test_the_json_form(config):
    code, out, _ = shell(config, ['_Echo {"number": 5, "flag": "no", "options": {"a": [1]}, "items": [1, "b"]}', "exit"])
    assert echoed(out) == {"number": 5.0, "flag": False, "options": {"a": [1]}, "items": [1, "b"], "mode": "normal"}


@pytest.mark.parametrize(
    "line, path",
    [
        (r"_Echo file=C:\data\flow.yaml", r"C:\data\flow.yaml"),
        (r'_Echo file="C:\My data\flow.yaml"', r"C:\My data\flow.yaml"),
        (r"_Echo file=\\server\share\flow.yaml", r"\\server\share\flow.yaml"),
    ],
)
def test_windows_paths_reach_the_command_unchanged(config, line, path):
    code, out, _ = shell(config, [line, "exit"])
    assert echoed(out)["file"] == path


def test_ok_with_the_other_fields_of_data(config):
    code, out, _ = shell(config, ["status"])
    assert out[1] == "OK Tool: example-tool 0.1.0"
    assert out[2:7] == ["{", '  "tool": "example-tool",', '  "version": "0.1.0",', '  "lamp": "off"', "}"]


def test_ok_without_other_fields_is_one_line(config):
    code, out, _ = shell(config, ["_Print text=x", "exit"])
    # No JSON after the OK line: the next line is the reply of exit.
    assert out[out.index("OK Printed") + 1] == "OK Shutting down"


def test_error_lines(config):
    code, out, _ = shell(config, ["_Fail", "_Fail code=409", "Greet who=nobody", "Sleep seconds=1", "_Echo count=x", "_Echo name=\"a", "nope=1", "exit"])
    assert code == 0
    assert out[1:8] == [
        "ERROR 500: _Fail failed: failed on purpose",
        "ERROR 409: Refused on purpose with 409",
        "ERROR 400: Nobody is not a name",
        "ERROR 404: Sleep is not a command of example-tool",
        "ERROR 400: Invalid type for 'count': expected integer",
        "ERROR 400: Cannot read the line: No closing quotation",
        "ERROR 404: nope=1 is not a command of example-tool",
    ]
    # A failed command does not end the shell.
    assert out[-1] == "OK Shutting down"


def test_help(config):
    code, out, _ = shell(config, ["help", "exit"])
    # One group, sorted by name.
    assert out[1] == "Commands:"
    names = [line.split()[0] for line in out[2:out.index("Words of the shell: help, help <Command>, status, exit, quit.")]]
    assert names == sorted(TOOL.commands) == sorted(names)
    assert "  Greet       Say hello" in out
    assert "  ShowStatus  Show the tool and its state" in out
    assert out[-2].startswith("A line: <Command> key=value ... or <Command> {JSON object}.")


def test_help_of_a_command(config):
    code, out, _ = shell(config, ["help Greet", "help SwitchLamp", "help Measure", "help Shutdown", "help _Echo", "help Nope", "help a b", "exit"])
    assert out[1:6] == [
        "Greet: Say hello",
        "  level: User",
        "  parameters:",
        "    who: string, required",
        "    times: integer, optional, default 1, minimum 1, maximum 10",
    ]
    lamp = out.index("SwitchLamp: Switch the lamp on or off")
    assert out[lamp + 1:lamp + 5] == ["  level: Expert", "  changes the hardware", "  parameters:", "    on: boolean, required: true: on, false: off"]
    measure = out.index("Measure: Measure the voltage of a channel")
    assert out[measure + 2] == "  can take more than 30 s"
    shutdown = out.index("Shutdown: Leave the hardware safe and end the tool")
    assert out[shutdown + 1:shutdown + 3] == ["  level: User", "  parameters: none"]
    assert "    mode: string, optional, default normal, one of normal, fast" in out
    assert "    colour: string, optional, one of Red, Green, Blue (any case)" in out
    assert "    number: number, optional: any number" in out
    assert "ERROR 404: Nope is not a command of example-tool" in out
    assert "ERROR 400: help takes one command name at most" in out
    # No line about ignored keys: a kit tool ignores none.
    assert not any("ignored" in line for line in out)


def test_both_flags_in_one_line(config):
    tool = new_tool()
    tool.command(name="Heavy", summary="A test", level=Level.USER, changes_hardware=True, long=True,
                 params={"n": Param("integer")})(lambda ctx, n: {})
    code, out, _ = shell(config, ["help Heavy", "exit"], tool=tool)
    assert out[1:4] == ["Heavy: A test", "  level: User", "  changes the hardware, can take more than 30 s"]


def test_status_runs_show_status(config):
    code, out, _ = shell(config, ["status", "exit"])
    assert out[1] == "OK Tool: example-tool 0.1.0"


@pytest.mark.parametrize("word", ["exit", "quit", "Shutdown"])
def test_exit_quit_and_shutdown_end_the_shell(config, word):
    code, out, reader = shell(config, [word, "ShowStatus"])
    assert code == 0
    assert out[-1] == "OK Shutting down"
    # The line after it is never read.
    assert reader.lines == ["ShowStatus"]


def test_exit_with_a_parameter_is_an_error(config):
    code, out, _ = shell(config, ["exit now", "exit"])
    assert out[1] == "ERROR 400: exit takes no parameters"


def test_an_empty_line_does_nothing(config):
    code, out, reader = shell(config, ["", "   ", "exit"])
    assert out[1:] == ["OK Shutting down"]
    assert reader.prompts == [PROMPT] * 3


@pytest.mark.parametrize("end", [EOFError, KeyboardInterrupt])
def test_the_end_of_the_input_and_ctrl_c_at_the_prompt_run_shutdown(log_file, end):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    code, out, _ = shell(config_of(log_file, tool), ["status", end], tool=tool)
    assert code == 0
    assert out[-2:] == ["", "OK Shutting down"]
    assert calls == ["shutdown"]


def test_ctrl_c_while_a_command_runs_ends_with_130(config):
    example_tool.LAMP["on"] = True
    code, out, reader = shell(config, ["_Interrupt", "status"])
    assert code == 130
    # The Shutdown path ran: the hook switched the lamp off.
    assert example_tool.LAMP["on"] is False
    # It stops the tool, not only the command.
    assert reader.lines == ["status"]


def test_progress_events_are_one_line_each(config):
    code, out, _ = shell(config, ["_Progress", "exit"])
    assert out[1:4] == ['progress: {"step": 1, "of": 2}', 'progress: {"step": 2, "of": 2}', "OK Sent 2 progress events"]


def test_the_banner(config):
    code, out, _ = shell(config, [])
    assert out[0] == "example-tool 0.1.0: type help for the commands, exit to end."


def test_status_lines_after_a_change_of_the_state(config):
    code, out, _ = shell(config, ["SwitchLamp on=true", "ShowStatus", "SwitchLamp on=true", "SwitchLamp on=false", "exit"])
    # One line for people, after the reply, only when the snapshot changed.
    assert out[1:3] == ["OK The lamp is on", 'status: {"lamp": "on"}']
    assert out[3] == "OK Tool: example-tool 0.1.0"
    assert out.count('status: {"lamp": "on"}') == 1
    assert out[out.index("OK The lamp is off") + 1] == 'status: {"lamp": "off"}'


def test_the_status_line_for_people():
    out = []
    sink = TextSink(out.append)
    sink.status({})
    sink.status({"lamp": "on", "where": "µ"})
    assert out == ["status: {}", 'status: {"lamp": "on", "where": "µ"}']


def test_the_shell_in_its_own_process_with_streams_that_are_not_utf8(tmp_path, config_file):
    # tool_env gives the process ASCII streams: the tool sets UTF-8 on stdin, stdout and stderr itself, and a lone
    # surrogate or a byte that is not UTF-8 is replaced, it never ends the shell.
    stdin = "_Echo text=Ω✅\n".encode("utf-8") + b'_Echo {"text": "\\udc80"}\n' + b"_Echo text=a\xffb\n" + b"exit\n"
    result = run_tool(["shell", "--config", str(config_file)], cwd=tmp_path, stdin=stdin)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8")
    assert '"text": "Ω✅"' in out
    assert '"text": "?"' in out
    assert '"text": "a\ufffdb"' in out
    assert out.rstrip().endswith("OK Shutting down")
    assert b"Logging error" not in result.stderr
    assert b"Traceback" not in result.stderr
    assert LAMP_OFF.encode() in result.stderr


@pytest.mark.skipif(sys.platform == "win32", reason="SIGINT cannot be sent to one process on Windows")
def test_ctrl_c_at_the_prompt_in_its_own_process_runs_shutdown(tmp_path, config_file):
    proc = subprocess.Popen(
        tool_argv("shell", "--config", str(config_file)),
        cwd=tmp_path, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=tool_env(),
    )
    try:
        out = b""
        deadline = time.monotonic() + TIMEOUT_S
        while not out.endswith(PROMPT.encode()) and time.monotonic() < deadline:
            # Wait for the prompt without blocking for ever (this test runs on Linux only).
            ready, _, _ = select.select([proc.stdout], [], [], max(0.0, deadline - time.monotonic()))
            if ready:
                out += proc.stdout.read1(4096)
        assert out.endswith(PROMPT.encode()), out
        os.kill(proc.pid, signal.SIGINT)
        rest, err = proc.communicate(timeout=TIMEOUT_S)
        assert proc.returncode == 0
        assert rest.decode("utf-8").strip().endswith("OK Shutting down")
        assert LAMP_OFF.encode() in err
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=TIMEOUT_S)
