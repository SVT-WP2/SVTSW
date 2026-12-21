"""A tool with a local file of its computer: the config hook that knows `--mock`, and the precheck of a test type that
gets the settings (what the config hook returned).

- The config hook: `func(raw)` as before, or `func(raw, mock)`; another number of arguments is refused at its
  registration. The helpers of the tests (`run_request`, `run_test`) give the hook their `mock`.
- The precheck of a test type: `precheck(test_config, setup_config, dut)` as before, or with a fourth argument,
  `settings`; another number is refused at the registration. With the settings it may look at the files of the
  computer. It gets them in every mode (`shell`, `run` for every step before step 1, `serve`, `call`) and through the
  helpers.

The modes run the local file tool (`tests/local_file_tool.py`) as a child process.
"""

from __future__ import annotations

import json
import logging
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import TIMEOUT_S, new_tool, result_json, tool_env, write_config

import local_file_tool
from svt_tool_kit import ConfigError, Param
from svt_tool_kit.config import load_config, parse_config, settings_of
from svt_tool_kit.engine import Engine, Request, validate
from svt_tool_kit.events import MemorySink, RequestEvents
from svt_tool_kit.harness import run_request, run_test
from svt_tool_kit.registry import CommandContext, make_spec
from svt_tool_kit.testtool import TestResult, TestTool

LOCAL = Path(__file__).with_name("local_file_tool.py")
LOCAL_TOOL = local_file_tool.tool
PRECHECKS = local_file_tool.PRECHECKS


@pytest.fixture(autouse=True)
def no_prechecks_yet():
    PRECHECKS.clear()
    yield
    PRECHECKS.clear()


def run_local(args: list[str], cwd: Path, stdin: bytes | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(LOCAL), *args], cwd=cwd, input=stdin, capture_output=True, env=tool_env(),
                          timeout=TIMEOUT_S)


def small_tool() -> TestTool:
    return TestTool(name="small-test-tool", version="1.0.0", command="smalltesttool", family="Small", description="A test tool of one test.")


def ok(ctx):
    return TestResult.success("ok")


# The config hook: one or two arguments.


def test_a_hook_with_one_argument_works_as_before():
    seen = []
    tool = new_tool()
    tool.on_config(lambda raw: seen.append(raw) or "settings")
    assert not tool.config_hook_takes_mock
    assert settings_of(tool, {"a": 1}) == "settings"
    assert settings_of(tool, {"a": 2}, mock=True) == "settings"
    assert parse_config(tool, {"b": 3}, mock=True).settings == "settings"
    assert seen == [{"a": 1}, {"a": 2}, {"b": 3}]


def test_a_hook_with_two_arguments_gets_mock():
    seen = []
    tool = new_tool()
    tool.on_config(lambda raw, mock: seen.append((raw, mock)) or mock)
    assert tool.config_hook_takes_mock
    # settings_of without mock, as the tests of before call it: mock is False.
    assert settings_of(tool, {}) is False
    assert settings_of(tool, {"a": 1}, mock=True) is True
    assert parse_config(tool, {"log": "x.log", "b": 2}, mock=True).settings is True
    assert load_config(tool, None, mock=False).settings is False
    assert seen == [({}, False), ({"a": 1}, True), ({"b": 2}, True), ({}, False)]


def test_a_hook_that_can_take_both_forms_gets_mock():
    seen = []
    tool = new_tool()

    @tool.on_config
    def read(raw, mock=False):
        seen.append(mock)

    settings_of(tool, {}, mock=True)
    other = new_tool()
    other.on_config(lambda *args: seen.append(args))
    settings_of(other, {"a": 1}, mock=True)
    assert seen == [True, ({"a": 1}, True)]


@pytest.mark.parametrize("hook", [lambda: None, lambda raw, mock, more: None, lambda *, raw: None])
def test_a_hook_with_another_number_of_arguments_is_refused(hook):
    tool = new_tool()
    with pytest.raises(ValueError) as e:
        tool.on_config(hook)
    assert str(e.value).startswith("on_config: the config hook takes 1 argument, func(raw), or 2, func(raw, mock):")
    # Nothing was registered: a right hook can still come.
    tool.on_config(lambda raw: None)


def test_the_hook_through_the_helpers_gets_their_mock(tmp_path):
    # run_request and run_test make the settings of an empty config with their mock.
    reply, _ = run_request(LOCAL_TOOL, "Show", mock=True)
    assert reply.data["message"] == "Show: name=local, mock=True, config mock=True"
    assert reply.data["settings"]["programDir"] == local_file_tool.MOCK_PROGRAMS
    reply, _ = run_test(LOCAL_TOOL, "Program", test_config={"program": local_file_tool.MOCK_PROGRAM}, setup_config={},
                        output_dir=tmp_path / "out", mock=True)
    assert reply.data["resultStatus"] == "SUCCESS", reply
    # Without mock the hook refuses an empty config, as the tool refuses to start without its file.
    with pytest.raises(ConfigError, match="config: programDir is missing"):
        run_request(LOCAL_TOOL, "Show")
    with pytest.raises(ConfigError, match="config: programDir is missing"):
        run_test(LOCAL_TOOL, "Program", test_config={"program": "x"}, setup_config={}, output_dir=tmp_path / "other")
    assert not (tmp_path / "other").exists()


def test_the_hook_with_one_argument_through_the_helpers():
    seen = []
    tool = new_tool()
    tool.on_config(lambda raw: seen.append(raw) or {"greeting": "Hi"})
    reply, _ = run_request(tool, "ShowStatus", mock=True)
    assert reply.ok
    assert seen == [{}]


# The hook with one argument in every mode: the example tool (its hook reads greeting), with --mock before the mode.


@pytest.mark.parametrize("mode", ["shell", "run", "serve", "call"])
def test_a_hook_with_one_argument_in_every_mode(tmp_path, log_file, mode):
    path = write_config(tmp_path / "config.json", log_file, greeting="Good day")
    example = [sys.executable, str(Path(__file__).with_name("example_tool.py")), "--config", str(path), "--mock"]
    stdin = None
    if mode == "shell":
        args, stdin = ["shell"], b"Greet who=world\nMeasure channel=2\nexit\n"
    elif mode == "run":
        steps = tmp_path / "steps.json"
        steps.write_text(json.dumps(["Greet who=world", "Measure channel=2"]), encoding="utf-8")
        args = ["run", str(steps)]
    elif mode == "serve":
        args = ["serve"]
        stdin = b'{"id": "1", "command": "Greet", "params": {"who": "world"}}\n{"id": "2", "command": "Measure", "params": {"channel": 2}}\n'
    else:
        args = ["call", "Greet", "who=world"]
    result = subprocess.run([*example, *args], cwd=tmp_path, input=stdin, capture_output=True, env=tool_env(), timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8")
    assert "Good day world." in out
    if mode != "call":
        assert "Channel 2: 3 V" in out


# The precheck of a test type: three or four arguments.


def test_a_precheck_with_four_arguments_gets_the_settings_and_three_do_not(tmp_path):
    got = []
    tool = small_tool()
    tool.test_type(name="Four", summary="A test", test_config={"n": Param("number")},
                   precheck=lambda test_config, setup_config, dut, settings: got.append(("four", settings)))(ok)
    tool.test_type(name="Three", summary="A test", precheck=lambda test_config, setup_config, dut: got.append(("three",)))(ok)
    assert tool.test_types["Four"].precheck_settings
    assert not tool.test_types["Three"].precheck_settings
    settings = {"programDir": "/opt/example"}
    reply, _ = run_test(tool, "Four", test_config={"n": 1}, setup_config={}, output_dir=tmp_path / "a", settings=settings)
    assert reply.data["resultStatus"] == "SUCCESS"
    reply, _ = run_test(tool, "Three", test_config={}, setup_config={}, output_dir=tmp_path / "b", settings=settings)
    assert reply.data["resultStatus"] == "SUCCESS"
    # The settings themselves, the object that the test gets as ctx.settings.
    assert got == [("four", settings), ("three",)]
    assert got[0][1] is settings


def test_the_precheck_gets_the_settings_of_an_empty_config_through_run_test(tmp_path):
    got = []
    tool = small_tool()
    tool.on_config(lambda raw, mock: {"mock": mock})
    tool.test_type(name="A", summary="A test", precheck=lambda t, s, d, settings: got.append(settings))(ok)
    run_test(tool, "A", test_config={}, setup_config={}, output_dir=tmp_path / "a")
    run_test(tool, "A", test_config={}, setup_config={}, output_dir=tmp_path / "b", mock=True)
    assert got == [{"mock": False}, {"mock": True}]


def test_the_calls_of_before_give_none_to_a_precheck_with_four_arguments():
    # check_request and validate with their parameters of before: the precheck gets None as the settings.
    got = []
    tool = small_tool()
    tool.test_type(name="A", summary="A test", precheck=lambda t, s, d, settings: got.append(settings))(ok)
    tool.check_request("A", {}, {}, {"name": "D"}, "out", None)
    validate(tool, Request(command="RunTest", params={"testType": "A", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"}, "outputDir": "out"}))
    assert got == [None, None]
    tool.check_request("A", {}, {}, {"name": "D"}, "out", None, settings="S")
    validate(tool, Request(command="RunTest", params={"testType": "A", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"}, "outputDir": "out"}), "T")
    assert got == [None, None, "S", "T"]


def test_the_engine_gives_its_settings_to_the_precheck(tmp_path):
    got = []
    tool = small_tool()
    tool.test_type(name="A", summary="A test", precheck=lambda t, s, d, settings: got.append(settings))(ok)
    engine = Engine(tool, settings="the settings", events=MemorySink())
    params = {"testType": "A", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"}, "outputDir": str(tmp_path / "out")}
    reply = engine.execute(Request(command="RunTest", params=params))
    assert reply.data["resultStatus"] == "SUCCESS"
    # Once per request: the command takes what the precheck found.
    assert got == ["the settings"]


def test_the_command_checks_again_when_it_gets_other_settings_than_the_precheck(tmp_path):
    # The precheck of RunTest keeps what it found for the command that runs right after it, with the same values and
    # the same settings. A call of the command with other settings checks again, with those.
    got = []
    tool = small_tool()
    tool.test_type(name="A", summary="A test", precheck=lambda t, s, d, settings: got.append(settings))(ok)
    spec = tool.commands["RunTest"]
    params = {"testType": "A", "testConfig": {}, "setupConfig": {}, "dut": {"name": "D"}, "outputDir": str(tmp_path / "out"), "meta": None}
    spec.precheck("first", **params)
    ctx = CommandContext(tool=tool, settings="second", mock=False, events=RequestEvents(MemorySink(), None),
                         log=logging.getLogger("smalltesttool.commands.RunTest"), shutdown=lambda: None)
    data = spec.func(ctx, **params)
    assert data["resultStatus"] == "SUCCESS"
    assert got == ["first", "second"]


@pytest.mark.parametrize("precheck", [lambda test_config, setup_config: None, lambda a, b, c, d, e: None, lambda: None])
def test_a_precheck_with_another_number_of_arguments_is_refused(precheck):
    with pytest.raises(ValueError) as e:
        small_tool().test_type(name="A", summary="A test", precheck=precheck)(ok)
    assert str(e.value) == ("A: the precheck must take 3 arguments, precheck(test_config, setup_config, dut), or 4, "
                            "precheck(test_config, setup_config, dut, settings)")


def test_a_precheck_that_can_take_both_forms_gets_the_settings(tmp_path):
    got = []
    tool = small_tool()
    tool.test_type(name="Default", summary="A test", precheck=lambda t, s, d, settings=None: got.append(settings))(ok)
    tool.test_type(name="Star", summary="A test", precheck=lambda *args: got.append(len(args)))(ok)
    run_test(tool, "Default", test_config={}, setup_config={}, output_dir=tmp_path / "a", settings="S")
    run_test(tool, "Star", test_config={}, setup_config={}, output_dir=tmp_path / "b", settings="S")
    assert got == ["S", 4]


def test_only_run_test_gives_the_settings_to_its_precheck():
    # The precheck of every other command gets only its parameters; tool.command has no option for the settings.
    tool = small_tool()
    assert tool.commands["RunTest"].precheck_settings
    assert not any(spec.precheck_settings for name, spec in tool.commands.items() if name != "RunTest")
    with pytest.raises(TypeError):
        tool.command(name="X", summary="x", level="User", precheck_settings=True)
    with pytest.raises(ValueError, match="the precheck takes the settings first, by position"):
        make_spec(name="X", summary="x", level="User", func=lambda ctx: {}, precheck=lambda **params: None, precheck_settings=True)
    with pytest.raises(ValueError, match="the precheck takes"):
        make_spec(name="X", summary="x", level="User", func=lambda ctx, a: {}, params={"a": Param("string")},
                  precheck=lambda settings, b: None, precheck_settings=True)
    spec = make_spec(name="X", summary="x", level="User", func=lambda ctx, a: {}, params={"a": Param("string")},
                     precheck=lambda settings, /, a: None, precheck_settings=True)
    assert spec.precheck_settings
    # Without a precheck the flag means nothing.
    assert not make_spec(name="Y", summary="y", level="User", func=lambda ctx: {}, precheck_settings=True).precheck_settings


# The precheck with the settings in every mode: the local file tool as a child process.


def local_setup(tmp_path: Path) -> tuple[Path, Path]:
    """A local file whose folder of programs has one program, `measure.sh`: the config file and the folder."""
    programs = tmp_path / "programs"
    programs.mkdir()
    (programs / "measure.sh").write_text("# a program\n", encoding="utf-8")
    config = write_config(tmp_path / "local.json", tmp_path / "unused.log", programDir=str(programs), name="bench")
    return config, programs


def run_test_params(program: str, out: Path) -> dict:
    return {"testType": "Program", "testConfig": json.dumps({"program": program}), "setupConfig": "{}", "dut": {"name": "CHIP-1"},
            "outputDir": str(out)}


def refusal(programs: Path, program: str = "missing.sh") -> str:
    return f"testConfig: program '{program}' is not a file of {programs}"


@pytest.mark.parametrize("place", ["before", "after"])
def test_the_precheck_gets_the_settings_in_call(tmp_path, place):
    config, programs = local_setup(tmp_path)
    options = ["--config", str(config)]
    before, after = (options, []) if place == "before" else ([], options)
    good, bad = tmp_path / "good", tmp_path / "bad"
    result = run_local([*before, "call", *after, "--no-log-file", "RunTest", json.dumps(run_test_params("measure.sh", good))], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    reply = json.loads(result.stdout)
    assert reply["data"]["resultStatus"] == "SUCCESS"
    assert reply["data"]["summary"] == {"program": "measure.sh", "programDir": str(programs)}
    assert result_json(good)["resultStatus"] == "SUCCESS"
    result = run_local([*before, "call", *after, "--no-log-file", "RunTest", json.dumps(run_test_params("missing.sh", bad))], cwd=tmp_path)
    assert result.returncode == 1
    assert json.loads(result.stdout)["error"] == {"code": 400, "message": refusal(programs)}
    assert not bad.exists()


def test_the_precheck_gets_the_settings_in_serve(tmp_path):
    config, programs = local_setup(tmp_path)
    good, bad = tmp_path / "good", tmp_path / "bad"
    lines = [{"id": "1", "command": "RunTest", "params": run_test_params("measure.sh", good)},
             {"id": "2", "command": "RunTest", "params": run_test_params("missing.sh", bad)}]
    stdin = "".join(json.dumps(line) + "\n" for line in lines).encode("utf-8")
    result = run_local(["--config", str(config), "serve", "--no-log-file"], cwd=tmp_path, stdin=stdin)
    assert result.returncode == 0, result.stderr
    replies = {line["id"]: line for line in map(json.loads, result.stdout.decode("utf-8").splitlines()) if "id" in line}
    assert replies["1"]["data"]["resultStatus"] == "SUCCESS"
    assert replies["2"]["error"] == {"code": 400, "message": refusal(programs)}
    assert good.is_dir()
    assert not bad.exists()


def test_the_precheck_gets_the_settings_in_shell(tmp_path):
    config, programs = local_setup(tmp_path)
    good, bad = tmp_path / "good", tmp_path / "bad"
    stdin = "".join(f"RunTest {json.dumps(run_test_params(program, out))}\n" for program, out in (("measure.sh", good), ("missing.sh", bad)))
    result = run_local(["--config", str(config), "shell", "--no-log-file"], cwd=tmp_path, stdin=(stdin + "exit\n").encode("utf-8"))
    assert result.returncode == 0, result.stderr
    # Each reply follows the prompt of the shell, on its line. Whole lines, never a "\n" in the text: on Windows the
    # shell prints through a text stream, and a line ends with \r\n there (tests/test_shell.py does the same).
    lines = result.stdout.decode("utf-8").splitlines()
    assert "localfiletool> OK Program SUCCESS: measure.sh of bench" in lines
    assert f"localfiletool> ERROR 400: {refusal(programs)}" in lines
    assert good.is_dir()
    assert not bad.exists()


def test_the_precheck_gets_the_settings_in_run_for_every_step_before_step_1(tmp_path):
    config, programs = local_setup(tmp_path)
    first, second, third = tmp_path / "first", tmp_path / "second", tmp_path / "third"
    steps = tmp_path / "steps.json"
    steps.write_text(json.dumps([{"command": "RunTest", "params": run_test_params("measure.sh", first)},
                                 {"command": "RunTest", "params": run_test_params("measure.sh", second)}]), encoding="utf-8")
    result = run_local(["--config", str(config), "run", str(steps), "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.decode("utf-8").splitlines().count("OK Program SUCCESS: measure.sh of bench") == 2
    # Step 3 names a program that this computer does not have: refused before step 1 runs.
    steps.write_text(json.dumps([{"command": "RunTest", "params": run_test_params("measure.sh", third)},
                                 {"command": "RunTest", "params": run_test_params("missing.sh", tmp_path / "fourth")}]), encoding="utf-8")
    result = run_local(["run", str(steps), "--config", str(config), "--no-log-file"], cwd=tmp_path)
    assert result.returncode == 2
    assert result.stdout == b""
    assert result.stderr.decode("utf-8").startswith("run: step 2 (")
    assert refusal(programs) in result.stderr.decode("utf-8")
    assert not third.exists()
    assert not (tmp_path / "fourth").exists()


def test_the_precheck_gets_the_settings_of_mock_in_every_mode(tmp_path):
    # With --mock and no file the hook gives the folder of the stand-in: its program passes, another one does not.
    stand_in = local_file_tool.MOCK_PROGRAM
    out = tmp_path / "out"
    result = run_local(["--mock", "call", "--no-log-file", "RunTest", json.dumps(run_test_params(stand_in, out))], cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["summary"]["programDir"] == local_file_tool.MOCK_PROGRAMS
    result = run_local(["--mock", "call", "--no-log-file", "RunTest", json.dumps(run_test_params("measure.sh", tmp_path / "no"))], cwd=tmp_path)
    assert result.returncode == 1
    assert json.loads(result.stdout)["error"]["message"] == refusal(Path(local_file_tool.MOCK_PROGRAMS), "measure.sh")
    assert not (tmp_path / "no").exists()


def test_a_precheck_that_refuses_with_the_settings_through_the_helpers(tmp_path):
    config, programs = local_setup(tmp_path)
    settings = load_config(LOCAL_TOOL, config, mock=False).settings
    reply, events = run_test(LOCAL_TOOL, "Program", test_config={"program": "missing.sh"}, setup_config={}, output_dir=tmp_path / "out",
                             settings=settings)
    assert not reply.ok
    assert reply.error == {"code": 400, "message": refusal(programs)}
    assert events == []
    assert not (tmp_path / "out").exists()
    reply, _ = run_test(LOCAL_TOOL, "Program", test_config={"program": "measure.sh"}, setup_config={}, output_dir=tmp_path / "out",
                        settings=settings)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert PRECHECKS[-1] == ({"program": "measure.sh"}, {}, {"name": "TEST-DUT"}, settings)


# The precheck keeps a path of a document inside the folder of the local file (D7 and D8 of #472).


def outside_file(tmp_path: Path) -> Path:
    """A file of the computer that is not in the folder of the programs."""
    outside = tmp_path / "outside.sh"
    outside.write_text("# not a program of the folder\n", encoding="utf-8")
    return outside


def precheck_reply(tmp_path: Path, config: Path, program: str):
    settings = load_config(LOCAL_TOOL, config, mock=False).settings
    return run_test(LOCAL_TOOL, "Program", test_config={"program": program}, setup_config={}, output_dir=tmp_path / "out",
                    settings=settings)


@pytest.mark.parametrize("kind", ["absolute", "parent", "parent after a folder"])
def test_the_precheck_refuses_a_path_that_leaves_the_folder(tmp_path, kind):
    config, programs = local_setup(tmp_path)
    outside = outside_file(tmp_path)
    (programs / "sub").mkdir()
    # Each names a file that exists, but outside the folder. The absolute path is one of this system (a drive on Windows).
    program = {"absolute": str(outside), "parent": "../outside.sh", "parent after a folder": "sub/../../outside.sh"}[kind]
    reply, events = precheck_reply(tmp_path, config, program)
    assert reply.error == {"code": 400, "message": f"testConfig: program '{program}' must be a path inside programDir: no absolute "
                                                   "path, no drive, no .."}
    assert events == []
    assert not (tmp_path / "out").exists()


@pytest.mark.skipif(sys.platform == "win32", reason="a symbolic link needs a privilege on Windows")
def test_the_precheck_refuses_a_link_that_leads_out_of_the_folder(tmp_path):
    config, programs = local_setup(tmp_path)
    (programs / "link.sh").symlink_to(outside_file(tmp_path))
    reply, _ = precheck_reply(tmp_path, config, "link.sh")
    assert reply.error == {"code": 400, "message": "testConfig: program 'link.sh' leads out of programDir"}
    assert not (tmp_path / "out").exists()


def test_a_path_in_a_folder_of_the_folder_passes(tmp_path):
    config, programs = local_setup(tmp_path)
    (programs / "sub").mkdir()
    (programs / "sub" / "tool.sh").write_text("# a program\n", encoding="utf-8")
    reply, _ = precheck_reply(tmp_path, config, "sub/tool.sh")
    assert reply.data["resultStatus"] == "SUCCESS", reply
