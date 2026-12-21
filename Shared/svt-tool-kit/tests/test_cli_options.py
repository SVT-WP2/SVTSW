"""`--config` and `--mock` before the mode, after it, and in both places, in every mode; `describe` with them.

A host that appends the mode to the command of a tool (the agent of a setup runs `<words> serve ...` and
`<words> describe`) gives the tool its config file and `--mock` in `<words>`, before the mode. Given in both places, the
`--config` after the mode wins, and `--mock` is on when it stands in either place. `--log-level`, `--no-log-file` and
`--abort-at-end-of-input` stay after the mode.

The trap of argparse: the parser of a mode copies its defaults over what the main parser found. The matrix below finds
it: every place of each option, in every mode, with the other option in every place.

The runs of a whole mode use the local file tool (`tests/local_file_tool.py`) as a child process: its `Show` says
which config it got, whether `--mock` is on, and whether its config hook got `--mock`.
"""

from __future__ import annotations

import contextlib
import io
import itertools
import json
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import TIMEOUT_S, TOOL, tool_env, write_config

import local_file_tool
from svt_tool_kit import cli
from svt_tool_kit.modes.describe import describe_tool

LOCAL = Path(__file__).with_name("local_file_tool.py")
LOCAL_TOOL = local_file_tool.tool
PLACES = ("none", "before", "after", "both")


def run_local(args: list[str], cwd: Path, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    """`python tests/local_file_tool.py <args>` in its own process; stdout and stderr as bytes."""
    return subprocess.run([sys.executable, str(LOCAL), *args], cwd=cwd, input=stdin, capture_output=True, env=tool_env(),
                          timeout=TIMEOUT_S)


def parse(argv: list[str]):
    """The namespace of the command line of the example tool, or the exit code of argparse (its output is dropped)."""
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        try:
            return cli.build_parser(TOOL).parse_args(argv)
        except SystemExit as e:
            return e.code


def options(config_place: str, mock_place: str) -> tuple[list[str], list[str]]:
    """The words before and after the mode. `both`: a.yaml before, b.yaml after."""
    before, after = [], []
    if config_place in ("before", "both"):
        before += ["--config", "a.yaml"]
    if config_place in ("after", "both"):
        after += ["--config", "b.yaml"]
    if mock_place in ("before", "both"):
        before.append("--mock")
    if mock_place in ("after", "both"):
        after.append("--mock")
    return before, after


# The words of each mode: (the words before the options after the mode, the words after them).
MODES = {
    "shell": (["shell"], ["--log-level", "debug", "--no-log-file"]),
    "run": (["run", "steps.yaml"], ["--no-log-file"]),
    "serve": (["serve"], ["--no-log-file", "--log-level", "WARNING", "--abort-at-end-of-input"]),
    # call: the options after the mode stand before <Command>; every word after it is the command's.
    "call": (["call"], ["Greet", "who=world", "times=2"]),
}

# What the rest of the command line gives, as before the change: options of the mode keep their place.
REST = {
    "shell": {"log_level": "DEBUG", "no_log_file": True},
    "run": {"file": "steps.yaml", "no_log_file": True, "log_level": "INFO"},
    "serve": {"no_log_file": True, "log_level": "WARNING", "abort_at_end_of_input": True},
    "call": {"command": "Greet", "words": ["who=world", "times=2"], "no_log_file": False, "log_level": "INFO"},
}


@pytest.mark.parametrize("mode", list(MODES))
@pytest.mark.parametrize("config_place, mock_place", list(itertools.product(PLACES, PLACES)))
def test_each_option_in_each_place_with_the_other_in_each_place(mode, config_place, mock_place):
    before, after = options(config_place, mock_place)
    head, tail = MODES[mode]
    args = parse([*before, *head, *after, *tail])
    assert not isinstance(args, int), f"exit code {args}"
    expected_config = {"none": None, "before": "a.yaml", "after": "b.yaml", "both": "b.yaml"}[config_place]
    assert (args.mode, args.config, args.mock) == (mode, expected_config, mock_place != "none")
    for key, value in REST[mode].items():
        assert getattr(args, key) == value, key


@pytest.mark.parametrize("config_place, mock_place", [("none", "none"), ("before", "none"), ("none", "before"), ("before", "before")])
def test_describe_takes_the_options_before_the_mode(config_place, mock_place):
    before, _ = options(config_place, mock_place)
    args = parse([*before, "describe"])
    assert (args.mode, args.config, args.mock) == ("describe", "a.yaml" if config_place == "before" else None, mock_place == "before")


@pytest.mark.parametrize("argv", [
    # describe has no options of its own, as before.
    ["describe", "--config", "a.yaml"],
    ["describe", "--mock"],
    # The other options stay after the mode.
    ["--log-level", "DEBUG", "shell"],
    ["--no-log-file", "serve"],
    ["--abort-at-end-of-input", "serve"],
    # An option needs its value, before the mode too.
    ["--config"],
    ["--mock"],
    ["--config", "a.yaml"],
])
def test_what_stays_refused(argv):
    assert parse(argv) == 2


def test_the_words_after_the_command_of_call_stay_its_words():
    # As before: --mock and --config after <Command> are words of the command (and then refused as words).
    args = parse(["--config", "a.yaml", "call", "Greet", "who=x", "--mock", "--config", "b.yaml"])
    assert (args.config, args.mock, args.command, args.words) == ("a.yaml", False, "Greet", ["who=x", "--mock", "--config", "b.yaml"])


def test_the_last_config_of_one_place_wins_as_before():
    assert parse(["--config", "a", "--config", "b", "shell", "--config", "c", "--config", "d"]).config == "d"
    assert parse(["--config", "a", "--config", "b", "shell"]).config == "b"


# The help.


def help_text(argv: list[str], capsys) -> str:
    assert cli.main(TOOL, argv) == 0
    return capsys.readouterr().out


def test_the_help_of_the_tool_names_the_options_before_the_mode(capsys):
    out = help_text(["--help"], capsys)
    assert out.startswith("usage: exampletool [-h] [--version] [--config FILE] [--mock] MODE ...")
    # argparse wraps the help at the width of the terminal: the words, not the lines.
    words = " ".join(out.split())
    assert "--config FILE" in words and "also after the mode, where it wins" in words
    assert "--mock" in words and "also after the mode" in words


@pytest.mark.parametrize("mode", ["shell", "run", "serve", "call"])
def test_the_help_of_a_mode_names_the_options(capsys, mode):
    out = help_text([mode, "--help"], capsys)
    assert "--config FILE" in out
    assert "--mock" in out
    assert "--log-level LEVEL" in out


def test_the_help_of_describe_says_where_its_options_go(capsys):
    out = help_text(["--help"], capsys)
    assert "--config and --mock only before the mode" in " ".join(out.split())


# A whole mode, in its own process: the config and --mock reach the hook and the command.


def local_file(path: Path, tmp_path: Path, name: str) -> Path:
    """A local file of the local file tool: its folder of programs, and a name to read back."""
    programs = tmp_path / f"programs-{name}"
    programs.mkdir(exist_ok=True)
    return write_config(path, tmp_path / "log" / "unused.log", programDir=str(programs), name=name)


# (config before, mock before, config after, mock after) of each place; `both`: A before, B after, --mock in both.
PLACINGS = {
    "before": (True, True, False, False),
    "after": (False, False, True, True),
    "both": (True, True, True, True),
    "config before, mock after": (True, False, False, True),
    "mock before, config after": (False, True, True, False),
}


def mode_run(mode: str, before: list[str], after: list[str], tmp_path: Path) -> tuple[list[str], bytes | None]:
    """The command line and the input of one `Show` in `mode`."""
    if mode == "shell":
        return [*before, "shell", *after, "--no-log-file"], b"Show\nexit\n"
    if mode == "run":
        steps = tmp_path / "steps.json"
        steps.write_text(json.dumps(["Show"]), encoding="utf-8")
        return [*before, "run", str(steps), *after, "--no-log-file"], None
    if mode == "serve":
        return [*before, "serve", *after, "--no-log-file"], b'{"id": "1", "command": "Show"}\n'
    return [*before, "call", *after, "--no-log-file", "Show"], None


@pytest.mark.parametrize("placing", list(PLACINGS))
@pytest.mark.parametrize("mode", ["shell", "run", "serve", "call"])
def test_the_options_reach_the_tool_in_every_mode(tmp_path, mode, placing):
    config_before, mock_before, config_after, mock_after = PLACINGS[placing]
    a = local_file(tmp_path / "a.json", tmp_path, "A")
    b = local_file(tmp_path / "b.json", tmp_path, "B")
    before = [*(["--config", str(a)] if config_before else []), *(["--mock"] if mock_before else [])]
    after = [*(["--config", str(b)] if config_after else []), *(["--mock"] if mock_after else [])]
    args, stdin = mode_run(mode, before, after, tmp_path)
    result = run_local(args, cwd=tmp_path, stdin=stdin)
    assert result.returncode == 0, result.stderr.decode("utf-8", "replace")
    # The config after the mode wins; --mock in either place is on, for the command and for the config hook.
    name = "B" if config_after else "A"
    assert f"Show: name={name}, mock=True, config mock=True" in result.stdout.decode("utf-8")


@pytest.mark.parametrize("mode", ["shell", "run", "serve", "call"])
def test_without_mock_the_hook_gets_false_and_without_its_file_the_tool_cannot_start(tmp_path, mode):
    a = local_file(tmp_path / "a.json", tmp_path, "A")
    args, stdin = mode_run(mode, ["--config", str(a)], [], tmp_path)
    result = run_local(args, cwd=tmp_path, stdin=stdin)
    assert result.returncode == 0, result.stderr.decode("utf-8", "replace")
    assert "Show: name=A, mock=False, config mock=False" in result.stdout.decode("utf-8")
    # Neither --config nor --mock: the hook refuses, the tool ends with exit code 2 before anything runs.
    args, stdin = mode_run(mode, [], [], tmp_path)
    result = run_local(args, cwd=tmp_path, stdin=stdin)
    assert result.returncode == 2
    assert result.stdout == b""
    assert b"config: programDir is missing" in result.stderr


def test_the_example_tool_with_both_options_before_the_mode(tmp_path, log_file):
    # A tool whose config hook takes one argument, as before: --mock before the mode reaches the command.
    path = write_config(tmp_path / "config.json", log_file, greeting="Good day")
    result = subprocess.run([sys.executable, str(Path(__file__).with_name("example_tool.py")), "--config", str(path), "--mock",
                             "run", str(steps_of(tmp_path, ["Greet who=world", "Measure channel=2"]))],
                            cwd=tmp_path, capture_output=True, env=tool_env(), timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8").splitlines()
    assert "OK Good day world." in out
    assert "OK Channel 2: 3 V" in out
    # The log of the config before the mode.
    assert "mode run, config " in log_file.read_text(encoding="utf-8")


def steps_of(tmp_path: Path, steps: list) -> Path:
    path = tmp_path / "steps.json"
    path.write_text(json.dumps(steps), encoding="utf-8")
    return path


# describe


def describe_json(result: subprocess.CompletedProcess) -> dict:
    assert result.returncode == 0, result.stderr.decode("utf-8", "replace")
    return json.loads(result.stdout.decode("utf-8"))


def test_describe_without_options_reads_no_config(tmp_path):
    # As before. The local file tool cannot start without its file or --mock, but describe reads no config.
    work = tmp_path / "work"
    work.mkdir()
    assert describe_json(run_local(["describe"], cwd=work)) == describe_tool(LOCAL_TOOL)
    assert list(work.iterdir()) == []


def test_describe_with_mock_reads_no_config_and_changes_nothing(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    assert describe_json(run_local(["--mock", "describe"], cwd=work)) == describe_tool(LOCAL_TOOL)
    assert list(work.iterdir()) == []


@pytest.mark.parametrize("mock", [[], ["--mock"]])
def test_describe_with_a_good_config(tmp_path, mock):
    a = local_file(tmp_path / "a.json", tmp_path, "A")
    work = tmp_path / "work"
    work.mkdir()
    assert describe_json(run_local(["--config", str(a), *mock, "describe"], cwd=work)) == describe_tool(LOCAL_TOOL)
    # describe opens no log file: not the one of the config, not one in the working directory.
    assert not (tmp_path / "log").exists()
    assert list(work.iterdir()) == []


@pytest.mark.parametrize("content, message", [
    ({"programDir": 5}, "config: programDir: 5 is not a folder"),
    ({"colour": "red"}, "config: unknown key 'colour'"),
    # The hook gets mock False: without --mock its file must name the folder.
    ({"name": "A"}, "config: programDir is missing"),
    (["a list"], "config: the file must be a map"),
    ({"log": 5}, "config: log must be the path of a file"),
])
def test_describe_with_a_wrong_config_ends_with_exit_code_2_and_no_command_list(tmp_path, content, message):
    path = tmp_path / "wrong.json"
    path.write_text(json.dumps(content), encoding="utf-8")
    result = run_local(["--config", str(path), "describe"], cwd=tmp_path)
    assert result.returncode == 2
    assert result.stdout == b""
    assert message in result.stderr.decode("utf-8")


def test_describe_with_a_missing_file(tmp_path):
    result = run_local(["--config", str(tmp_path / "no-such-file.yaml"), "describe"], cwd=tmp_path)
    assert result.returncode == 2
    assert result.stdout == b""
    assert result.stderr.decode("utf-8").startswith("config: cannot read")


def test_describe_with_mock_and_a_file_without_the_folder(tmp_path):
    # With --mock the hook gets True, and the file may leave the folder out.
    path = write_config(tmp_path / "mock.json", tmp_path / "unused.log", name="M")
    assert describe_json(run_local(["--config", str(path), "--mock", "describe"], cwd=tmp_path)) == describe_tool(LOCAL_TOOL)
    assert run_local(["--config", str(path), "describe"], cwd=tmp_path).returncode == 2


def test_describe_runs_the_hook_once_with_mock_and_only_with_config(tmp_path, capsys):
    from conftest import new_tool

    seen = []
    tool = new_tool()
    tool.on_config(lambda raw, mock: seen.append((raw, mock)))
    path = tmp_path / "c.yaml"
    path.write_text("port: 5\n", encoding="utf-8")
    assert cli.main(tool, ["describe"]) == 0
    assert cli.main(tool, ["--mock", "describe"]) == 0
    assert seen == []
    assert cli.main(tool, ["--config", str(path), "describe"]) == 0
    assert cli.main(tool, ["--config", str(path), "--mock", "describe"]) == 0
    assert seen == [({"port": 5}, False), ({"port": 5}, True)]
    out = capsys.readouterr().out
    # Four command lists, the same each time.
    assert out.count('"tool": "test-tool"') == 4


def test_describe_with_a_fault_of_the_hook(tmp_path, capsys):
    from conftest import new_tool

    tool = new_tool()

    @tool.on_config
    def broken(raw):
        return raw["port"]

    path = tmp_path / "c.yaml"
    path.write_text("other: 1\n", encoding="utf-8")
    assert cli.main(tool, ["--config", str(path), "describe"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    lines = captured.err.splitlines()
    assert lines[0] == "config: the config hook of test-tool failed: KeyError: 'port'"
    assert lines[1] == "Traceback (most recent call last):"


# A config hook that prints: its text goes to the error output in every mode, never in front of the command list of
# describe or the ready line of serve (the standard output of describe, serve and call carries only JSON).

PRINTING_TOOL = """
import sys

from svt_tool_kit import Tool

tool = Tool(name="printing-tool", version="1.0.0", command="printingtool", description="A tool whose config hook prints.")


@tool.on_config
def read(raw):
    print("the config hook prints this")
    return None


if __name__ == "__main__":
    sys.exit(tool.main())
"""
HOOK_TEXT = "the config hook prints this"


@pytest.mark.parametrize("mode", ["describe", "serve", "call", "shell", "run"])
def test_what_the_config_hook_prints_goes_to_the_error_output(tmp_path, mode):
    script = tmp_path / "printing_tool.py"
    script.write_text(PRINTING_TOOL, encoding="utf-8")
    config = write_config(tmp_path / "config.json", tmp_path / "unused.log")
    stdin = None
    if mode == "describe":
        args = ["--config", str(config), "describe"]
    elif mode == "serve":
        args, stdin = ["--config", str(config), "serve", "--no-log-file"], b'{"id": "1", "command": "ShowStatus"}\n'
    elif mode == "call":
        args = ["--config", str(config), "call", "--no-log-file", "ShowStatus"]
    elif mode == "shell":
        args, stdin = ["--config", str(config), "shell", "--no-log-file"], b"exit\n"
    else:
        args = ["--config", str(config), "run", str(steps_of(tmp_path, ["ShowStatus"])), "--no-log-file"]
    result = subprocess.run([sys.executable, str(script), *args], cwd=tmp_path, input=stdin, capture_output=True, env=tool_env(),
                            timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8")
    assert HOOK_TEXT in result.stderr.decode("utf-8")
    assert HOOK_TEXT not in out
    lines = out.splitlines()
    if mode == "describe":
        assert json.loads(out)["tool"] == "printing-tool"
    elif mode == "serve":
        assert json.loads(lines[0])["event"] == "ready"
        assert [json.loads(line).get("id") for line in lines] == [None, None, "1"]
    elif mode == "call":
        assert json.loads(out)["status"] == "Success"
    elif mode == "shell":
        assert lines[0] == "printing-tool 1.0.0: type help for the commands, exit to end."
    else:
        assert lines[0] == "[1/1] ShowStatus"
