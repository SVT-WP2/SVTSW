"""run FILE: a plain list of steps, checked before the first one runs, one request each."""

import json

import pytest
from conftest import LAMP_OFF, TOOL, config_of, new_tool, run_tool

import example_tool
from svt_tool_kit.modes.run import run_file, run_mode

YAML_STEPS = """\
# Both forms of a step. A line with ": " in it (the JSON form) must be in quotes.
- ShowStatus
- _Echo text="a test" count=3
- '_Echo {"number": 2, "flag": true, "items": [1]}'
- command: _Echo
  params: {text: hello, items: [a, b]}
- command: ShowStatus
"""

JSON_STEPS = [
    "ShowStatus",
    '_Echo text="a test" count=3',
    '_Echo {"number": 2, "flag": true, "items": [1]}',
    {"command": "_Echo", "params": {"text": "hello", "items": ["a", "b"]}},
    {"command": "ShowStatus"},
]


def write(tmp_path, name, content):
    path = tmp_path / name
    path.write_text(content if isinstance(content, str) else json.dumps(content, indent=1), encoding="utf-8")
    return path


def run(path, config, tool=TOOL):
    replies = []
    code = run_file(tool, path, config, on_reply=lambda number, request, reply: replies.append((number, request, reply)))
    return code, replies


@pytest.mark.parametrize("name, content", [("steps.yaml", YAML_STEPS), ("steps.json", JSON_STEPS)])
def test_both_forms_run_in_order_and_end_with_0(tmp_path, config, name, content):
    code, replies = run(write(tmp_path, name, content), config)
    assert code == 0
    assert [(number, request.command) for number, request, _ in replies] == [
        (1, "ShowStatus"),
        (2, "_Echo"),
        (3, "_Echo"),
        (4, "_Echo"),
        (5, "ShowStatus"),
    ]
    assert all(reply.ok for _, _, reply in replies)
    assert replies[1][2].data["params"] == {"text": "a test", "count": 3, "mode": "normal"}
    assert replies[2][2].data["params"] == {"number": 2.0, "flag": True, "items": [1], "mode": "normal"}
    assert replies[3][2].data["params"] == {"text": "hello", "items": ["a", "b"], "mode": "normal"}


BAD_LAST_STEPS = [
    ("Nope", "Nope is not a command of example-tool"),
    ("_Echo count=many", "Invalid type for 'count': expected integer"),
    ("_Echo colour=purple", "Invalid value for 'colour': purple (allowed: Red, Green, Blue)"),
    ("_Echo user=someone", "Unknown parameter 'user' for _Echo"),
    ("_Wait", "Missing required parameter 'seconds' for _Wait"),
    ('_Echo name="a b', "Cannot read the line: No closing quotation"),
    # The precheck of a command runs for every step before step 1.
    ("Measure channel=3 volts=6", "Channel 3 takes at most 5 V"),
    ({"command": "_Echo", "params": {"level": 11}}, "Invalid value for 'level': 11 is above the maximum 10"),
    ({"command": "_Echo", "params": {"items": "[1"}}, "Invalid type for 'items': expected array"),
    ({"command": "_Echo", "args": {}}, "Unknown key 'args' in the step"),
    ({"params": {}}, "The step has no command"),
    ({"command": "_Echo", "params": [1]}, "The params of the step must be a map"),
    (5, "A step is a command line (a text) or a map"),
]


@pytest.mark.parametrize("last, reason", BAD_LAST_STEPS)
def test_a_bad_last_step_ends_with_2_and_runs_no_step(tmp_path, config, capsys, last, reason):
    steps = ["SwitchLamp on=true", *["ShowStatus"] * 28, last]
    code, replies = run(write(tmp_path, "steps.json", steps), config)
    assert code == 2
    # No step ran: the lamp of the first step is still off.
    assert replies == []
    assert example_tool.LAMP["on"] is False
    err = capsys.readouterr().err
    assert err.startswith("run: step 30 (")
    assert reason in err


@pytest.mark.parametrize(
    "content, reason",
    [
        ("ShowStatus\n", "must be a list of steps"),
        ("{command: ShowStatus}\n", "must be a list of steps"),
        ("- [unclosed\n", "is not valid YAML"),
        # Without quotes, YAML reads a line with ": " as a map, or cannot read it.
        ("- _Echo text: a\n", "Unknown key '_Echo text' in the step"),
        ('- _Echo {"text": "a"}\n', "is not valid YAML"),
    ],
)
def test_a_bad_file_ends_with_2(tmp_path, config, capsys, content, reason):
    code, replies = run(write(tmp_path, "steps.yaml", content), config)
    assert code == 2
    assert replies == []
    assert reason in capsys.readouterr().err


@pytest.mark.parametrize(
    "name, content, reason",
    [
        # A key given twice is refused in every form where it can be seen, as in the shell and in serve.
        ("steps.json", '[{"command": "_Echo", "params": {"count": 1, "count": 2}}]', "the key 'count' is given twice"),
        ("steps.json", '[{"command": "_Echo", "command": "ShowStatus"}]', "the key 'command' is given twice"),
        ("steps.yaml", "- command: _Echo\n  params:\n    count: 1\n    count: 2\n", "the key 'count' is given twice"),
        ("steps.yaml", "- command: _Echo\n  params: {count: 1, count: 2}\n", "the key 'count' is given twice"),
        ("steps.yaml", "- _Echo count=1 count=2\n", "The key 'count' is given twice"),
        ("steps.yaml", "- '_Echo {\"count\": 1, \"count\": 2}'\n", "The key 'count' is given twice"),
    ],
)
def test_a_key_given_twice_ends_with_2(tmp_path, config, capsys, name, content, reason):
    code, replies = run(write(tmp_path, name, content), config)
    assert code == 2
    assert replies == []
    assert reason in capsys.readouterr().err


def test_a_yaml_merge_may_override_a_key(tmp_path, config):
    content = "- command: _Echo\n  params: &base {count: 1, text: a}\n- command: _Echo\n  params:\n    <<: *base\n    count: 2\n"
    code, replies = run(write(tmp_path, "steps.yaml", content), config)
    assert code == 0
    assert replies[1][2].data["params"] == {"count": 2, "text": "a", "mode": "normal"}


def test_the_command_name_is_taken_as_given(tmp_path, config, capsys):
    code, replies = run(write(tmp_path, "steps.json", [{"command": " ShowStatus"}]), config)
    assert code == 2
    assert " ShowStatus is not a command of example-tool" in capsys.readouterr().err


def test_status_lines_in_the_output(tmp_path, config):
    out = []
    assert run_mode(TOOL, write(tmp_path, "steps.json", ["SwitchLamp on=true", "SwitchLamp on=false"]), config, write=out.append) == 0
    assert out == [
        "[1/2] SwitchLamp", "OK The lamp is on", 'status: {"lamp": "on"}',
        "[2/2] SwitchLamp", "OK The lamp is off", 'status: {"lamp": "off"}',
    ]


def test_a_file_that_does_not_exist_ends_with_2(tmp_path, config, capsys):
    code, replies = run(tmp_path / "missing.yaml", config)
    assert code == 2
    assert "run: cannot read" in capsys.readouterr().err


def test_an_empty_list_runs_nothing(tmp_path, config):
    assert run(write(tmp_path, "steps.json", []), config) == (0, [])


def test_a_failing_step_ends_with_1_and_runs_no_step_after_it(tmp_path, config):
    code, replies = run(write(tmp_path, "steps.json", ["SwitchLamp on=true", "_Fail", "_Echo text=3"]), config)
    assert code == 1
    assert [(number, reply.status) for number, _, reply in replies] == [(1, "Success"), (2, "Error")]
    assert replies[1][2].error == {"code": 500, "message": "_Fail failed: failed on purpose"}
    # The Shutdown path ran: the hook switched the lamp off.
    assert example_tool.LAMP["on"] is False


def test_a_step_shutdown_ends_with_0(tmp_path, config):
    code, replies = run(write(tmp_path, "steps.json", ["ShowStatus", "Shutdown", "_Fail"]), config)
    assert code == 0
    assert [request.command for _, request, _ in replies] == ["ShowStatus", "Shutdown"]


def test_after_the_last_step_the_shutdown_path_runs(tmp_path, log_file):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    assert run(write(tmp_path, "steps.json", ["ShowStatus"]), config_of(log_file, tool), tool=tool)[0] == 0
    assert calls == ["shutdown"]


def test_ctrl_c_ends_with_130(tmp_path, config):
    code, replies = run(write(tmp_path, "steps.json", ["SwitchLamp on=true", "_Interrupt", "ShowStatus"]), config)
    assert code == 130
    assert len(replies) == 1
    assert example_tool.LAMP["on"] is False


def test_the_output_of_the_mode_run(tmp_path, config):
    out = []
    path = write(tmp_path, "steps.json", ["ShowStatus", "_Progress", "_Fail code=503", "ShowStatus"])
    assert run_mode(TOOL, path, config, write=out.append) == 1
    assert out == [
        "[1/4] ShowStatus",
        "OK Tool: example-tool 0.1.0",
        "{",
        '  "tool": "example-tool",',
        '  "version": "0.1.0",',
        '  "lamp": "off"',
        "}",
        "[2/4] _Progress",
        'progress: {"step": 1, "of": 2}',
        'progress: {"step": 2, "of": 2}',
        "OK Sent 2 progress events",
        "[3/4] _Fail",
        "ERROR 503: Refused on purpose with 503",
    ]


def test_run_through_the_command_line(tmp_path, config_file):
    path = write(tmp_path, "steps.yaml", "- ShowStatus\n- _Print text=Ωµ✅\n")
    result = run_tool(["run", str(path), "--config", str(config_file)], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8").splitlines()
    assert out[0] == "[1/2] ShowStatus"
    assert "[2/2] _Print" in out
    # UTF-8 on the standard output, also on a Windows pipe.
    assert "Ωµ✅" in out
    assert out[-1] == "OK Printed"
    assert LAMP_OFF.encode() in result.stderr


def test_a_failing_step_through_the_command_line_ends_with_1(tmp_path, config_file):
    path = write(tmp_path, "steps.yaml", "- Greet who=world\n- Measure channel=1\n- Greet who=again\n")
    result = run_tool(["run", str(path), "--config", str(config_file)], cwd=tmp_path)
    assert result.returncode == 1
    out = result.stdout.decode("utf-8").splitlines()
    assert out[-1] == "ERROR 503: There is no voltmeter: start the tool with --mock"
    assert "[3/3] Greet" not in out
    # With --mock the same file runs to its end.
    result = run_tool(["run", str(path), "--config", str(config_file), "--mock"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.decode("utf-8").splitlines()[-1] == "OK Hello again."


def test_a_bad_file_through_the_command_line_ends_with_2(tmp_path, config_file):
    result = run_tool(["run", str(tmp_path / "missing.yaml"), "--config", str(config_file)], cwd=tmp_path)
    assert result.returncode == 2
    assert b"run: cannot read" in result.stderr
    assert result.stdout == b""
