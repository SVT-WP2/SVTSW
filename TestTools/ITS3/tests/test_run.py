"""One run of Sequence (the kit's `run_test`, in this process) against the copy of the stand-in: the command that
reached the stand-in word for word, the environment of the programs, the content forms, the progress, RunSequence.log,
each row of the table of the outcome, the summary, result.json, the time limit, a child that the program leaves, and
the version of the tree."""

from __future__ import annotations

import dataclasses
import json
import os
import shutil
import subprocess

import pytest

from svt_tool_kit import ProgramResult
from svt_tool_kit.testtool import TestResult

from conftest import CHIP, SEQUENCES, TEST_SYSTEM, log_lines, result_json, run_sequence, sequence_document, setup_document, wait_gone

from its3tool import environment, steps
from its3tool.outcome import Outcome, OutputReader, program_outcome, word_after

GIT = shutil.which("git")


def calls_of(bench, program="RunSequence"):
    return bench.program_calls(program)


# The command.


def test_the_command_word_for_word(bench, out):
    reply, _ = run_sequence(bench, out, sequence_document("wafer_tile_seq_min", options=["reset-tile-status"]))
    assert reply.data["resultStatus"] == "SUCCESS"
    [call] = calls_of(bench)
    assert call["args"] == [
        f"{SEQUENCES}/wafer_tile_seq_min.json5", TEST_SYSTEM, "-c", CHIP, "-p", "smu", "-o", "staging", "--reset-tile-status",
    ]
    assert call["cwd"] == str(bench.root)


def test_without_a_profile_there_is_no_p(bench, out):
    run_sequence(bench, out, setup=setup_document(power={"profile": None, "daqProfile": "ps"}))
    assert calls_of(bench)[0]["args"] == [f"{SEQUENCES}/quick.json5", TEST_SYSTEM, "-c", CHIP, "-o", "staging"]


@pytest.mark.parametrize("options", [
    ["reset-tile-status"], ["reset-hs-status"], ["reset-hs-status", "reset-tile-status"], ["reset-tile-status", "reset-hs-status"],
])
def test_each_option(bench, out, options):
    run_sequence(bench, out, sequence_document(options=options))
    assert calls_of(bench)[0]["args"][-len(options):] == [f"--{option}" for option in options]


def test_another_test_system_and_output(bench, out):
    setup = setup_document(testSystem="Configs/SetupConfigs/Probe/ts_mit_vertical_DME.json5", output="local",
                           power={"profile": "rs_ps", "daqProfile": "ps"})
    run_sequence(bench, out, setup=setup)
    assert calls_of(bench)[0]["args"][1:] == ["Configs/SetupConfigs/Probe/ts_mit_vertical_DME.json5", "-c", CHIP, "-p", "rs_ps",
                                              "-o", "local"]


# The environment of the programs.


def test_the_environment_was_loaded(bench, out):
    run_sequence(bench, out)
    setup, program = bench.calls()
    # setup.sh ran first, in the tree, with the word load, and was not loaded yet.
    assert setup == {"program": "setup.sh", "args": ["load"], "cwd": str(bench.root), "loaded": False}
    assert program["loaded"] is True
    # The PATH of setup.sh, and its value with a line break, reached the program: the capture survives the change of the
    # arguments of the shell by setup.sh (shift, set --).
    assert program["pathFirst"] == str(bench.root / "bin")
    assert program["multiline"] == "first line\nsecond line"
    assert log_lines(out, "environment.log") == ["setup.sh (stand-in): the environment of the test programs is loaded"]


def test_a_value_with_a_line_break_and_an_equals_sign_of_the_tool_reaches_the_program(bench, out, monkeypatch):
    monkeypatch.setenv("ITS3_STANDIN_MULTILINE_IN", "a=b\nc")
    bench.setup_script((bench.root / "setup.sh").read_text(encoding="utf-8").replace(
        'export ITS3_STANDIN_MULTILINE="first line\nsecond line"', 'export ITS3_STANDIN_MULTILINE="$ITS3_STANDIN_MULTILINE_IN"'))
    run_sequence(bench, out)
    assert calls_of(bench)[0]["multiline"] == "a=b\nc"


@pytest.mark.parametrize("script, message", [
    ("echo 'cannot find the hardware'\nexit 3\n", "setup.sh load failed (exit code 3): see environment.log"),
    # A setup.sh that ends the shell with 0: no environment.
    ("echo 'done'\nexit 0\n", "setup.sh load failed (exit code 0): see environment.log"),
    # An environment without PATH.
    ("export -n PATH\n", "setup.sh load failed (exit code 0): see environment.log"),
    ("kill -KILL $$\n", "setup.sh load failed (signal 9): see environment.log"),
])
def test_setup_sh_that_fails_ends_the_test_and_nothing_else_runs(bench, out, script, message):
    bench.setup_script(script)
    reply, _ = run_sequence(bench, out)
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("ERROR", f"Sequence ERROR: {message}")
    assert calls_of(bench) == []
    assert data["files"] == ["environment.log", "result.json"]
    assert data["summary"]["exitCode"] is None and data["summary"]["versions"] == {"mosaixTest": None}


def test_the_note_of_an_environment_without_path(bench, out):
    bench.setup_script("echo 'loaded'\nexport -n PATH\n")
    run_sequence(bench, out)
    assert log_lines(out, "environment.log") == [
        "loaded", "its3tool: setup.sh load ended with exit code 0, but it gave an environment without PATH",
    ]


def test_setup_sh_that_hangs_meets_its_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(environment, "ENVIRONMENT_TIMEOUT_S", 1)
    bench.setup_script("echo 'waiting'\nsleep 30\n")
    reply, _ = run_sequence(bench, out)
    assert reply.data["message"] == "Sequence ERROR: setup.sh load failed (it ran longer than 1 s and was ended): see environment.log"
    assert calls_of(bench) == []


def test_without_bash_the_test_is_an_error(bench, out, monkeypatch):
    monkeypatch.setattr(environment, "environment_command", lambda settings, path: ["bash-that-is-not-there", path])
    reply, _ = run_sequence(bench, out)
    assert reply.data["message"] == (
        "Sequence ERROR: setup.sh load: bash-that-is-not-there is not a program on the PATH of its environment"
    )


# The content forms (D9).


def test_both_documents_as_content(bench, out):
    settings = bench.with_local(allowContent=True)
    sequence_content = {"standin": {"name": "ContentSequence", "steps": 1, "stepSeconds": 0, "result": "PARTIAL_SUCCESS"}}
    test_system_content = {"about": "a test system given as content", "chips": 1}
    test = {**sequence_document(), "sequence": None, "sequenceContent": sequence_content}
    setup = setup_document(testSystem=None, testSystemContent=test_system_content)
    reply, _ = run_sequence(bench, out, test, setup, settings=settings)
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("PARTIAL_SUCCESS", f"Sequence PARTIAL_SUCCESS: sequence on {CHIP}")
    assert data["files"] == ["RunSequence.log", "environment.log", "result.json", "sequence.json5", "test-system.json5"]
    # The files are the content as JSON, and the program got their absolute paths.
    assert json.loads((out / "sequence.json5").read_text(encoding="utf-8")) == sequence_content
    assert json.loads((out / "test-system.json5").read_text(encoding="utf-8")) == test_system_content
    assert calls_of(bench)[0]["args"][:2] == [str(out / "sequence.json5"), str(out / "test-system.json5")]
    assert data["summary"]["description"] == "content"


# The output.


def test_the_progress_messages(bench, out):
    reply, events = run_sequence(bench, out, sequence_document("wafer_tile_seq_min"))
    messages = [event["data"]["message"] for event in events]
    assert all(set(event["data"]) == {"message"} for event in events)  # no step, no percent
    assert messages[0] == "setup.sh load: the environment of the test programs"
    assert messages[1] == f"RunSequence wafer_tile_seq_min on {CHIP}"
    # Every line, the LIVE lines too, without the spaces at its ends and without its colours.
    assert "LIVE step 1 of 3: 0%" in messages and "LIVE step 1 of 3: 25%" in messages and "LIVE step 1 of 3: 50%" in messages
    assert messages[-1].endswith(f"[SUMMARY] TestSequence: Output directory (chip 0): {reply.data['summary']['resultFolder']}")
    assert not any("\x1b" in message for message in messages)


def test_a_progress_message_is_cut_to_200_characters(bench, out):
    name = "C" * 100
    _, events = run_sequence(bench, out, dut={"name": name})
    messages = [event["data"]["message"] for event in events]
    assert max(len(message) for message in messages) == 200
    start = next(message for message in messages if "[INFO] RunSequence: " in message)
    assert len(start) == 200 and start.endswith("C" * 20)


def test_the_log_has_no_live_line_and_no_colour(bench, out):
    reply, _ = run_sequence(bench, out, sequence_document("wafer_tile_seq_min"))
    text = (out / "RunSequence.log").read_text(encoding="utf-8")
    lines = text.splitlines()
    assert not any(line.lstrip().startswith("LIVE") for line in lines)
    assert "\x1b" not in text and "\r" not in text
    assert any(line.endswith("TestSequence: step 1 of 3: done") for line in lines)
    assert lines[-2].endswith("[SUMMARY] TestSequence: Overall result: SUCCESS")
    assert len(lines) == 2 + 3 * 2 + 2


def test_the_reader_keeps_the_last_result_line(bench, out, tmp_path):
    class Context:
        summary: dict = {}

        def progress(self, message):
            self.message = message

    ctx = Context()
    reader = OutputReader(ctx, tmp_path / "x.log")
    for line in [
        "[SUMMARY] TestSequence: Overall result: FAILURE",
        "LIVE [SUMMARY] TestSequence: Overall result: ERROR",
        "  [SUMMARY] TestSequence: Overall result: SUCCESS  ",
        "[INFO] TestSequence: Overall result: ERROR",
        "[SUMMARY] TestSequence: Output directory (chip 0): first",
        "[SUMMARY] TestSequence: Output directory (chip 0): second extra",
    ]:
        reader.on_line(line)
    reader.close()
    assert (reader.reported, reader.folder) == ("SUCCESS", "second")
    assert ctx.summary == {"reportedResult": "SUCCESS", "resultFolder": "second"}
    assert ctx.message == "[SUMMARY] TestSequence: Output directory (chip 0): second extra"
    assert len((tmp_path / "x.log").read_text(encoding="utf-8").splitlines()) == 5


@pytest.mark.parametrize("line, word", [
    ("2026-12-20 10:00:03 [SUMMARY] TestSequence: Overall result: SUCCESS", "SUCCESS"),
    ("[SUMMARY] x TestSequence: Overall result: PARTIAL_SUCCESS (12 of 14)", "PARTIAL_SUCCESS"),
    ("[SUMMARY] TestSequence: Overall result: ", None),
    ("[SUMMARY] TestSequence: Overall result:  SUCCESS", None),
    ("TestSequence: Overall result: SUCCESS [SUMMARY]", None),
    ("[INFO] TestSequence: Overall result: SUCCESS", None),
    ("SUMMARY" * 10000 + "TestSequence: Overall result: X" * 1000, "X"),
])
def test_the_word_after_the_mark(line, word):
    assert word_after(line, "TestSequence: Overall result: ") == word


# The outcome: each row of the table (D13).

OUTCOMES = [
    ("quick", "SUCCESS", f"quick on {CHIP}", 0, None),
    ("standin_partial", "PARTIAL_SUCCESS", f"standin_partial on {CHIP}", 0, None),
    ("standin_fails", "FAILURE", f"standin_fails on {CHIP}", 0, None),
    ("standin_error", "ERROR", f"standin_error on {CHIP}", 0, None),
    ("standin_exit_code", "FAILURE", f"standin_exit_code on {CHIP} (exit code 1)", 1, None),
    ("standin_unknown_result", "ERROR", 'RunSequence reported the result "MAYBE", which the tool does not know', 0, None),
    ("standin_no_result_line", "ERROR", "RunSequence ended with exit code 1 and without a result line: see RunSequence.log", 1, None),
    ("standin_crashes", "ERROR", "RunSequence was ended by signal 11 and without a result line: see RunSequence.log", None, 11),
]


@pytest.mark.parametrize("name, status, message, exit_code, signal", OUTCOMES)
def test_each_row_of_the_outcome(bench, out, name, status, message, exit_code, signal):
    reply, _ = run_sequence(bench, out, sequence_document(name))
    data = reply.data
    assert (data["resultStatus"], data["message"]) == (status, f"Sequence {status}: {message}")
    assert (data["summary"]["exitCode"], data["summary"]["signal"]) == (exit_code, signal)
    assert result_json(out)["resultStatus"] == status


def test_a_crash_leaves_no_core_file(bench, out):
    run_sequence(bench, out, sequence_document("standin_crashes"))
    assert not list(bench.root.rglob("core*")) and not list(out.rglob("core*"))


def test_the_time_limit(bench, out, monkeypatch):
    monkeypatch.setattr(steps, "SECONDS_PER_MINUTE", 0.5)  # timeoutMinutes 1 is 0.5 s
    reply, _ = run_sequence(bench, out, sequence_document("standin_hangs", timeoutMinutes=1))
    data = reply.data
    assert (data["resultStatus"], data["message"]) == ("ERROR", "Sequence ERROR: RunSequence ran longer than 1 minutes and was ended")
    summary = data["summary"]
    assert (summary["stoppedWith"], summary["exitCode"], summary["signal"]) == ("interrupt", 130, None)
    assert summary["stopSeconds"] < 1
    assert log_lines(out)[-1] == "Interrupted"
    assert wait_gone(calls_of(bench)[0]["pid"])


def test_the_time_limit_wins_over_a_result_line():
    # A program that printed its result and then hung until its time limit: the time limit is the outcome.
    ended = ProgramResult(exit_code=130, signal=None, seconds=60.2, lines=12, ended_by="timeout", stopped_with="interrupt",
                          stop_seconds=0.2)
    assert program_outcome("RunSequence", ended, "SUCCESS", "wafer_tile_seq", CHIP, 1.5) == Outcome(TestResult.error(
        "RunSequence ran longer than 1.5 minutes and was ended"), False)
    # The result line wins over the exit code: a signal at the end is named. The program ended by itself and the table
    # had its result line: a normal end.
    ended = ProgramResult(exit_code=None, signal=9, seconds=3, lines=12, ended_by="itself", stopped_with=None, stop_seconds=None)
    assert program_outcome("RunSequence", ended, "FAILURE", "wafer_tile_seq", CHIP, 60) == Outcome(
        TestResult.failure(f"wafer_tile_seq on {CHIP} (signal 9)"), True)


def test_a_program_that_cannot_be_started(bench, out):
    # An executable file without its #! line: the kit cannot start it, and nothing runs.
    (bench.root / "build" / "RunSequence").write_text("echo nothing\n", encoding="utf-8")
    reply, _ = run_sequence(bench, out)
    data = reply.data
    assert data["resultStatus"] == "ERROR"
    assert data["message"] == f"Sequence ERROR: RunSequence: cannot start {bench.root}/./build/RunSequence: Exec format error"
    assert data["summary"]["exitCode"] is None


@pytest.mark.parametrize("child", ["withOutput", "withoutOutput"])
def test_a_child_that_the_program_leaves_is_gone_at_the_end(bench, out, child):
    path = bench.sequence_file("child", child=child)
    reply, _ = run_sequence(bench, out, {**sequence_document(), "sequence": path})
    assert reply.data["resultStatus"] == "SUCCESS"
    line = next(line for line in log_lines(out) if "started a helper process" in line)
    pid = int(line.rsplit(" ", 1)[1])
    assert wait_gone(pid), f"the child {pid} of RunSequence still runs"
    assert wait_gone(calls_of(bench)[0]["pid"])


def test_the_child_case_of_the_stand_in(bench, out):
    reply, _ = run_sequence(bench, out, sequence_document("standin_leaves_child"))
    assert reply.data["resultStatus"] == "SUCCESS"
    line = next(line for line in log_lines(out) if "started a helper process" in line)
    assert wait_gone(int(line.rsplit(" ", 1)[1]))


# The summary and result.json.


def test_the_summary_and_result_json(bench, out):
    reply, _ = run_sequence(bench, out, sequence_document("wafer_tile_seq_min"))
    data = reply.data
    summary = data["summary"]
    folder = summary["resultFolder"]
    assert folder.endswith(f"_{CHIP}_WaferTileTestingSequenceMinimal")
    assert summary == {
        "program": "RunSequence",
        "description": f"{SEQUENCES}/wafer_tile_seq_min.json5",
        "chip": CHIP,
        "exitCode": 0,
        "signal": None,
        "reportedResult": "SUCCESS",
        "resultFolder": folder,
        "seconds": summary["seconds"],
        "stoppedWith": None,
        "stopSeconds": None,
        "versions": {"mosaixTest": None},
        "fpga": {"loaded": [], "now": None},
        "safeState": "not needed",
        "scope": None,  # no scope capture (#497)
    }
    assert 1 < summary["seconds"] < 10
    assert data["files"] == ["RunSequence.log", "environment.log", "result.json"]
    result = result_json(out)
    assert result["summary"] == summary and result["resultStatus"] == "SUCCESS"
    assert result["tool"] == {"name": "its3-tool", "version": "0.1.0", "family": "ITS3"}
    assert result["testConfig"]["sequence"] == f"{SEQUENCES}/wafer_tile_seq_min.json5"
    # The result folder of the stand-in, with its summary.
    assert (bench.results / folder / "sequence_summary.txt").read_text(encoding="utf-8") == "Sequence Outcome: SUCCESS\n"


# The version of the tree.


def git_checkout(root) -> str:
    """Make the tree a git checkout with one commit of every file. Returns the commit."""
    def git(*args):
        return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True, timeout=30).stdout

    git("init", "-q")
    git("add", "-A")
    git("-c", "user.name=its3tool tests", "-c", "user.email=tests@example.invalid", "commit", "-q", "-m", "the stand-in")
    return git("rev-parse", "HEAD").strip()


@pytest.mark.skipif(GIT is None, reason="needs git")
def test_the_version_of_a_tree_that_is_a_checkout(bench, out):
    commit = git_checkout(bench.root)
    # A file that git does not know is no change (--untracked-files=no).
    (bench.root / "Configs" / "untracked.json5").write_text("{}\n", encoding="utf-8")
    reply, _ = run_sequence(bench, out)
    assert reply.data["summary"]["versions"] == {"mosaixTest": {"commit": commit, "dirty": False}}
    # A change of a file that git knows.
    with open(bench.root / "setup.sh", "a", encoding="utf-8") as setup:
        setup.write("# changed\n")
    reply, _ = run_sequence(bench, out.parent / "other")
    assert reply.data["summary"]["versions"] == {"mosaixTest": {"commit": commit, "dirty": True}}


@pytest.mark.skipif(GIT is None, reason="needs git")
def test_the_tool_does_not_touch_the_index_of_the_tree(bench, out):
    # A file that git knows, touched (its time, not its content): git status would refresh the index and write it
    # anew; with GIT_OPTIONAL_LOCKS=0 it does not. A person may be working in the tree.
    commit = git_checkout(bench.root)
    index = bench.root / ".git" / "index"
    before = index.stat().st_mtime_ns
    tracked = bench.root / "setup.sh"
    later = tracked.stat().st_mtime_ns + 5_000_000_000
    os.utime(tracked, ns=(later, later))
    reply, _ = run_sequence(bench, out)
    assert reply.data["summary"]["versions"] == {"mosaixTest": {"commit": commit, "dirty": False}}
    assert index.stat().st_mtime_ns == before, "the tool wrote the index of the tree"


def test_no_version_and_no_git_under_mock(bench, out, monkeypatch):
    # The stand-in has no version. From a checkout of this repository git would find the commit of SVTSW around it.
    def no_git(settings):
        raise AssertionError("git ran under --mock")

    monkeypatch.setattr(environment, "git_commands", no_git)
    reply, _ = run_sequence(bench, out, settings=dataclasses.replace(bench.settings, mock=True))
    assert reply.data["resultStatus"] == "SUCCESS", reply.data["message"]
    assert reply.data["summary"]["versions"] == {"mosaixTest": None}


def test_no_git_gives_no_version(bench, out, monkeypatch):
    monkeypatch.setattr(environment, "git_commands", lambda settings: (["git-that-is-not-there"], ["git-that-is-not-there"]))
    reply, _ = run_sequence(bench, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert reply.data["summary"]["versions"] == {"mosaixTest": None}
