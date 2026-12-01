"""E2E-M: the modes `call`, `shell` and `run` as programs, on the machine. The chuck does not move.

The test cases: WPTool/docs/e2e-tests.md.
"""

import json


def reply_of(done) -> dict:
    """The reply line of `wptool call`: the last line of its output."""
    return json.loads(done.stdout.strip().splitlines()[-1])


def test_call_show_status(modes):
    """E2E-M01: `call ShowStatus`: no connection, exit code 0."""
    done = modes.run("call ShowStatus", ["call", *modes.options(), "ShowStatus"])
    assert done.exit_code == 0
    assert reply_of(done)["data"]["proberConnected"] is False


def test_call_local_mode(modes):
    """E2E-M02: `call LocalMode`: call connects, runs it, gives the machine back, disconnects; exit code 0."""
    done = modes.run("call LocalMode", ["call", *modes.options(), "LocalMode"])
    assert done.exit_code == 0, done.stdout
    reply = reply_of(done)
    assert reply["status"] == "Success"
    assert "facts" in reply["data"]


def test_call_queries(modes):
    """E2E-M03: `call GetChuckXY` and `call GetChuckPosition`."""
    for command, key in (("GetChuckXY", "x"), ("GetChuckPosition", "chuckPosition")):
        done = modes.run(f"call {command}", ["call", *modes.options(), command])
        assert done.exit_code == 0, done.stdout
        assert key in reply_of(done)["data"]


def test_call_wrong_word(modes):
    """E2E-M04: `call` with a word that is not key=value: exit code 2, nothing runs (no connection)."""
    done = modes.run("call with a wrong word", ["call", *modes.options(), "GetChuckXY", "oops"])
    assert done.exit_code == 2


def test_run_file_of_queries(modes, run):
    """E2E-M05: `run` of a file of queries: Initialize to Disconnect, exit code 0."""
    file = run.folder / "e2e-queries.yaml"
    file.write_text("- Initialize\n- ShowStatus\n- GetChuckPosition\n- GetChuckXY\n- LocalMode\n- Disconnect\n", encoding="utf-8")
    done = modes.run("run a file of queries", ["run", str(file), *modes.options()], keep="run-queries")
    assert done.exit_code == 0, done.stdout
    assert "[6/6] Disconnect" in done.stdout


def test_run_file_checked_before_step_1(modes, run):
    """E2E-M06: `run` of a file with a wrong step 2: exit code 2, and step 1 (Initialize) never runs."""
    file = run.folder / "e2e-wrong-step.yaml"
    file.write_text("- Initialize\n- MoveChuckXY x=15 y=0\n", encoding="utf-8")
    done = modes.run("run a file with a wrong step 2", ["run", str(file), *modes.options()])
    assert done.exit_code == 2
    assert "[1/" not in done.stdout
    assert "step 2" in done.stderr


def test_shell_session(modes):
    """E2E-M07: `shell`: Initialize, status, two queries, Disconnect, exit."""
    lines = "Initialize\nstatus\nGetChuckXY\nGetChuckPosition\nDisconnect\nexit\n"
    done = modes.run("a shell session", ["shell", *modes.options()], stdin=lines, keep="shell")
    assert done.exit_code == 0, done.stdout
    for text in ("OK Initialized ", "OK Tool: wp-tool", "OK x=", "OK Chuck is ", "OK Disconnected from ", "OK Shutting down"):
        assert text in done.stdout, f"no {text!r} in the output of the shell"
