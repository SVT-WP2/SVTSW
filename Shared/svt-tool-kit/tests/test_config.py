"""The config file: the key `log` of the kit, the keys of the tool through its hook; `--no-log-file`; a wrong config
stops the tool with exit code 2."""

import json
import os
import sys

import pytest
from conftest import TOOL, new_tool, run_tool, write_config

import example_tool
from svt_tool_kit import ConfigError, cli
from svt_tool_kit.config import ToolConfig, load_config, parse_config, settings_of

DEFAULTS = example_tool.Settings()


def test_a_config_with_the_log_and_a_key_of_the_tool(tmp_path):
    path = tmp_path / "exampletool.yaml"
    path.write_text("log: tool.log\ngreeting: Good day\n", encoding="utf-8")
    config = load_config(TOOL, path, mock=False)
    assert config == ToolConfig(log="tool.log", settings=example_tool.Settings(greeting="Good day"), mock=False, path=str(path))


def test_the_same_as_json(tmp_path):
    path = tmp_path / "exampletool.json"
    # A JSON file is read as JSON: tabs are fine, which YAML refuses.
    path.write_text('{\n\t"greeting": "Hi",\n\t"log": "tool.log"\n}', encoding="utf-8")
    config = load_config(TOOL, path, mock=True)
    assert (config.log, config.settings.greeting, config.mock) == ("tool.log", "Hi", True)


def test_a_byte_order_mark_is_dropped(tmp_path):
    path = tmp_path / "exampletool.yaml"
    path.write_bytes("﻿log: x.log\n".encode("utf-8"))
    assert load_config(TOOL, path, mock=False).log == "x.log"


def test_no_config():
    # The default log file is <command>.log, and the hook gets {}.
    assert load_config(TOOL, None, mock=False) == ToolConfig(log="exampletool.log", settings=DEFAULTS, mock=False, path=None)
    assert load_config(TOOL, None, mock=True).mock is True
    assert load_config(new_tool(), None, mock=False) == ToolConfig(log="testtool.log", settings=None)


@pytest.mark.parametrize("text", ["", "# only a comment\n", "log:\n"])
def test_defaults(tmp_path, text):
    path = tmp_path / "exampletool.yaml"
    path.write_text(text, encoding="utf-8")
    config = load_config(TOOL, path, mock=False)
    assert (config.log, config.settings) == ("exampletool.log", DEFAULTS)


def test_the_hook_gets_the_map_without_log():
    seen = []
    tool = new_tool()
    tool.on_config(lambda raw: seen.append(raw) or "the settings")
    assert parse_config(tool, {"log": "a.log", "port": 5, "names": ["a"]}).settings == "the settings"
    assert parse_config(tool, None).settings == "the settings"
    assert seen == [{"port": 5, "names": ["a"]}, {}]


def test_a_tool_without_the_hook_accepts_no_other_key():
    tool = new_tool()
    assert parse_config(tool, {"log": "a.log"}) == ToolConfig(log="a.log")
    with pytest.raises(ConfigError) as e:
        parse_config(tool, {"log": "a.log", "port": 5})
    assert str(e.value) == "config: unknown key 'port'"


def test_a_config_error_of_the_hook_gets_its_prefix():
    tool = new_tool()

    def refuse(raw):
        raise ConfigError("port must be a number")

    tool.on_config(refuse)
    with pytest.raises(ConfigError) as e:
        settings_of(tool, {"port": "x"})
    assert str(e.value) == "config: port must be a number"


def test_any_other_error_of_the_hook_is_a_config_error_with_its_cause():
    tool = new_tool()

    def broken(raw):
        return raw["port"]

    tool.on_config(broken)
    with pytest.raises(ConfigError) as e:
        settings_of(tool, {})
    assert str(e.value) == "config: the config hook of test-tool failed: KeyError: 'port'"
    assert isinstance(e.value.__cause__, KeyError)


def test_ctrl_c_in_the_hook_is_still_ctrl_c():
    tool = new_tool()

    def interrupted(raw):
        try:
            raise KeyboardInterrupt
        finally:
            raise RuntimeError("release unlocked lock")

    tool.on_config(interrupted)
    with pytest.raises(KeyboardInterrupt):
        settings_of(tool, {})


@pytest.mark.parametrize("mode", [["shell"], ["serve"], ["call", "ShowStatus"]])
def test_a_fault_of_the_hook_ends_the_tool_with_one_line_its_traceback_and_exit_code_2(tmp_path, capsys, mode):
    tool = new_tool()

    @tool.on_config
    def broken(raw):
        return raw["port"]

    path = tmp_path / "testtool.yaml"
    path.write_text(f"log: {json.dumps(str(tmp_path / 'a.log'))}\n", encoding="utf-8")
    assert cli.main(tool, [mode[0], "--config", str(path), *mode[1:]]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    lines = captured.err.splitlines()
    assert lines[0] == "config: the config hook of test-tool failed: KeyError: 'port'"
    assert lines[1] == "Traceback (most recent call last):"
    assert lines[-1] == "KeyError: 'port'"
    assert 'return raw["port"]' in captured.err
    # Nothing ran: no log file either.
    assert not (tmp_path / "a.log").exists()


ERRORS = [
    ({"log": 5}, "config: log must be the path of a file"),
    ({"log": ""}, "config: log must be the path of a file"),
    ({"log": "  "}, "config: log must be the path of a file"),
    (["log"], "config: the file must be a map"),
    ("log: a.log", "config: the file must be a map"),
    # The keys of the tool: its hook refuses them.
    ({"greeting": 5}, "config: greeting must be a text"),
    ({"colour": "red"}, "config: unknown key 'colour' (the key of example-tool is greeting)"),
]


@pytest.mark.parametrize("raw, message", ERRORS)
def test_each_error_names_its_key(raw, message):
    with pytest.raises(ConfigError) as e:
        parse_config(TOOL, raw)
    assert str(e.value) == message


@pytest.mark.parametrize("raw, message", ERRORS)
@pytest.mark.parametrize("mode", [["shell"], ["serve"], ["call"], ["run", "steps.yaml"]])
def test_each_error_ends_the_tool_with_exit_code_2(tmp_path, capsys, raw, message, mode):
    path = tmp_path / "exampletool.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    args = [*mode, "--config", str(path)]
    if mode == ["call"]:
        args.append("ShowStatus")
    assert cli.main(TOOL, args) == 2
    captured = capsys.readouterr()
    assert message in captured.err
    assert captured.out == ""


def test_an_unknown_key_of_a_tool_without_the_hook_ends_it_with_exit_code_2(tmp_path, capsys):
    path = tmp_path / "testtool.yaml"
    path.write_text("port: 5\n", encoding="utf-8")
    assert cli.main(new_tool(), ["call", "--config", str(path), "ShowStatus"]) == 2
    assert "config: unknown key 'port'" in capsys.readouterr().err


def test_a_config_error_of_the_hook_in_its_own_process(tmp_path):
    path = tmp_path / "exampletool.yaml"
    path.write_text("greeting: [1]\n", encoding="utf-8")
    result = run_tool(["serve", "--config", str(path)], cwd=tmp_path, stdin=b"")
    assert result.returncode == 2
    assert result.stdout == b""
    assert b"config: greeting must be a text" in result.stderr
    assert list(tmp_path.iterdir()) == [path]


@pytest.mark.parametrize(
    "content, message",
    [
        (None, "config: cannot read"),
        ("log: [unclosed\n", "is not valid YAML"),
        (b"log: \xff\n", "it is not UTF-8"),
    ],
)
def test_a_file_that_cannot_be_read_gives_exit_code_2(tmp_path, capsys, content, message):
    path = tmp_path / "exampletool.yaml"
    if isinstance(content, bytes):
        path.write_bytes(content)
    elif content is not None:
        path.write_text(content, encoding="utf-8")
    assert cli.main(TOOL, ["shell", "--config", str(path)]) == 2
    assert message in capsys.readouterr().err


@pytest.mark.parametrize(
    "name, content",
    [
        ("exampletool.yaml", "log: a.log\nlog: b.log\n"),
        ("exampletool.yaml", "greeting: Hi\ngreeting: Hello\n"),
        ("exampletool.json", '{"log": "a.log", "log": "b.log"}'),
    ],
)
def test_a_key_given_twice_gives_exit_code_2(tmp_path, capsys, name, content):
    path = tmp_path / name
    path.write_text(content, encoding="utf-8")
    assert cli.main(TOOL, ["shell", "--config", str(path)]) == 2
    assert "is given twice" in capsys.readouterr().err


def test_a_log_file_that_cannot_be_opened_gives_exit_code_2(tmp_path, capsys):
    path = tmp_path / "exampletool.yaml"
    path.write_text(f"log: {json.dumps(str(tmp_path / 'no-such-folder' / 'tool.log'))}\n", encoding="utf-8")
    assert cli.main(TOOL, ["shell", "--config", str(path)]) == 2
    assert "config: log: cannot open" in capsys.readouterr().err


def test_the_log_goes_to_the_file_of_the_config(tmp_path, call_tool, log_file):
    result = call_tool("ShowStatus")
    assert result.returncode == 0
    text = log_file.read_text(encoding="utf-8")
    assert "command=ShowStatus" in text
    # The file gets DEBUG too.
    assert "DEBUG svt_tool_kit: example-tool 0.1.0: mode call" in text
    # No log file in the working directory.
    assert not (tmp_path / "exampletool.log").exists()


def test_without_a_config_the_log_file_is_command_dot_log_in_the_working_directory(tmp_path):
    result = run_tool(["call", "ShowStatus"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert "command=ShowStatus" in (tmp_path / "exampletool.log").read_text(encoding="utf-8")


def test_the_settings_reach_the_command(tmp_path, log_file):
    path = write_config(tmp_path / "config.json", log_file, greeting="Good day")
    result = run_tool(["call", "--config", str(path), "Greet", "who=world"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"] == {"message": "Good day world."}


# --no-log-file


def steps_file(tmp_path):
    path = tmp_path / "steps.json"
    path.write_text(json.dumps(["ShowStatus"]), encoding="utf-8")
    return path


MODES = {
    "call": (["call", "{options}", "ShowStatus"], None),
    "run": (["run", "{steps}", "{options}"], None),
    "shell": (["shell", "{options}"], b"ShowStatus\nexit\n"),
    "serve": (["serve", "{options}"], b'{"id": "1", "command": "ShowStatus"}\n'),
}


def mode_args(mode, tmp_path, options):
    words, stdin = MODES[mode]
    args = []
    for word in words:
        if word == "{options}":
            args.extend(options)
        elif word == "{steps}":
            args.append(str(steps_file(tmp_path)))
        else:
            args.append(word)
    return args, stdin


@pytest.mark.parametrize("mode", list(MODES))
def test_no_log_file_with_the_option_also_when_the_config_names_one(tmp_path, log_file, mode):
    config = write_config(tmp_path / "config.json", log_file)
    work = tmp_path / "work"
    work.mkdir()
    args, stdin = mode_args(mode, tmp_path, ["--config", str(config), "--no-log-file"])
    result = run_tool(args, cwd=work, stdin=stdin)
    assert result.returncode == 0, result.stderr
    assert not log_file.exists()
    assert list(work.iterdir()) == []
    # The log on the error output is unchanged.
    assert b"command=ShowStatus" in result.stderr


def test_a_working_directory_where_the_log_cannot_be_written_no_longer_ends_the_tool(tmp_path):
    # exampletool.log, the default log file, cannot be opened there: a folder has its name (on any system).
    work = tmp_path / "work"
    (work / "exampletool.log").mkdir(parents=True)
    result = run_tool(["call", "ShowStatus"], cwd=work)
    assert result.returncode == 2
    assert b"config: log: cannot open exampletool.log" in result.stderr
    result = run_tool(["call", "--no-log-file", "ShowStatus"], cwd=work)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["status"] == "Success"


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="the mode of a folder: Linux, not as root")
def test_a_working_directory_that_cannot_be_written_no_longer_ends_the_tool(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    work.chmod(0o500)
    try:
        assert run_tool(["call", "ShowStatus"], cwd=work).returncode == 2
        result = run_tool(["call", "--no-log-file", "ShowStatus"], cwd=work)
        assert result.returncode == 0, result.stderr
        assert list(work.iterdir()) == []
    finally:
        work.chmod(0o700)


# The command line


def test_a_wrong_command_line_is_exit_code_2(capsys):
    assert cli.main(TOOL, ["nope"]) == 2
    assert cli.main(TOOL, ["run"]) == 2
    assert cli.main(TOOL, ["serve", "--log-level", "LOUD"]) == 2
    assert "usage: exampletool" in capsys.readouterr().err


def test_the_version(capsys):
    assert cli.main(TOOL, ["--version"]) == 0
    assert capsys.readouterr().out == "example-tool 0.1.0 (tool contract 0.2)\n"


def test_the_help_names_the_command_and_the_description(capsys):
    assert cli.main(TOOL, ["--help"]) == 0
    out = capsys.readouterr().out
    assert out.startswith("usage: exampletool [-h] [--version] [--config FILE] [--mock] MODE ...")
    assert "A tool made with the kit, for the tests of the kit." in out
