"""The environment of the programs stays private: a variable with a marker value, set by the test, reaches the program,
and is found in no file of the output folder and in no line of the log; the temporary file is made for the user only,
and is gone after a run, after a failure and after an abort. And how the output of `env -0` is read."""

from __future__ import annotations

import logging
import os
import stat
import uuid

import pytest

from svt_tool_kit.harness import ServeSession

from conftest import TIMEOUT_S, run_params, run_sequence, sequence_document, serve_argv, setup_document, wait_for

from its3tool import environment
from its3tool.environment import parse_environment


@pytest.fixture
def marker(monkeypatch) -> str:
    """A variable of the environment of the tool with a marker value; setup.sh of the stand-in passes it on, and a test
    makes it pass it on into the one value that the stand-in records."""
    value = f"secret-{uuid.uuid4().hex}"
    monkeypatch.setenv("ITS3_TEST_SECRET", value)
    return value


def pass_the_marker_on(bench) -> None:
    """setup.sh puts the marker into ITS3_STANDIN_MULTILINE, which RunSequence records into the file of the calls (not a
    file of the output folder): so a test sees that the marker reached the program."""
    text = (bench.root / "setup.sh").read_text(encoding="utf-8")
    bench.setup_script(text.replace('export ITS3_STANDIN_MULTILINE="first line\nsecond line"',
                                    'export ITS3_STANDIN_MULTILINE="$ITS3_TEST_SECRET"'))


def files_with(folder, value: str) -> list[str]:
    """The files under `folder` whose bytes hold `value`."""
    found = []
    for path in folder.rglob("*"):
        if path.is_file() and value.encode() in path.read_bytes():
            found.append(str(path.relative_to(folder)))
    return found


@pytest.fixture
def made(monkeypatch) -> list[tuple[str, int]]:
    """Each file of the environment that the tool makes: its path, and its mode right after it was made."""
    files: list[tuple[str, int]] = []
    make = environment.tempfile.mkstemp

    def mkstemp(*args, **kwargs):
        handle, path = make(*args, **kwargs)
        files.append((path, stat.S_IMODE(os.stat(path).st_mode)))
        return handle, path

    monkeypatch.setattr(environment.tempfile, "mkstemp", mkstemp)
    return files


def test_the_environment_is_in_no_file_and_in_no_log_after_a_run(bench, out, marker, made, caplog):
    pass_the_marker_on(bench)
    caplog.set_level(logging.DEBUG)
    reply, events = run_sequence(bench, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    # The marker reached the program.
    assert bench.program_calls()[0]["multiline"] == marker
    assert files_with(out, marker) == []
    assert marker not in caplog.text
    assert marker not in str(events) and marker not in str(reply.data)
    # The file of the environment: made for the user only, in the temporary folder, never in the output folder, and gone.
    [(path, mode)] = made
    assert mode == 0o600
    assert os.path.dirname(path) == str(bench.temp)
    assert not os.path.exists(path)


def test_after_a_failure_of_setup_sh(bench, out, marker, made, caplog):
    bench.setup_script('echo "loading"\nexit 4\n')
    caplog.set_level(logging.DEBUG)
    reply, _ = run_sequence(bench, out)
    assert reply.data["message"] == "Sequence ERROR: setup.sh load failed (exit code 4): see environment.log"
    assert files_with(out, marker) == []
    assert marker not in caplog.text
    [(path, _)] = made
    assert not os.path.exists(path)


def test_after_an_environment_without_path(bench, out, marker, made):
    bench.setup_script("export -n PATH\n")
    reply, _ = run_sequence(bench, out)
    assert reply.data["resultStatus"] == "ERROR"
    assert files_with(out, marker) == []
    assert not os.path.exists(made[0][0])


def test_after_an_abort_of_the_program_and_with_the_log_at_debug(bench, out, marker):
    pass_the_marker_on(bench)
    with ServeSession(serve_argv(bench.local_file, "--log-level", "DEBUG"), cwd=bench.folder, env=bench.env()) as session:
        session.wait_ready(timeout=TIMEOUT_S)
        session.start_request("RunTest", run_params(sequence_document("standin_hangs"), setup_document(), out), request_id="1")
        wait_for(lambda: bench.program_calls(), what="the start of RunSequence")
        wait_for(lambda: bench.environment_files() == [], what="the removal of the file of the environment")
        session.abort("1")
        while "event" in (line := session.read(timeout=TIMEOUT_S)):
            pass
        assert line["data"]["resultStatus"] == "CANCELLED"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
        log = session.stderr_text()
    assert bench.program_calls()[0]["multiline"] == marker
    assert "RunSequence: start ./build/RunSequence" in log  # the log is at DEBUG, with the lines of the programs
    assert marker not in log
    assert files_with(out, marker) == []


def test_after_an_abort_during_setup_sh(bench, out, marker):
    bench.setup_script('echo "waiting"\nsleep 30\n')
    with ServeSession(serve_argv(bench.local_file, "--log-level", "DEBUG"), cwd=bench.folder, env=bench.env()) as session:
        session.wait_ready(timeout=TIMEOUT_S)
        session.start_request("RunTest", run_params(sequence_document(), setup_document(), out), request_id="1")
        wait_for(lambda: (out / "environment.log").exists() and "waiting" in (out / "environment.log").read_text(encoding="utf-8"),
                 what="setup.sh")
        # The file of the environment exists while setup.sh runs.
        assert len(bench.environment_files()) == 1
        assert stat.S_IMODE(bench.environment_files()[0].stat().st_mode) == 0o600
        session.abort("1")
        while "event" in (line := session.read(timeout=TIMEOUT_S)):
            pass
        assert line["data"]["resultStatus"] == "CANCELLED"
        session.close_input()
        assert session.wait_exit(timeout=TIMEOUT_S) == 0
        assert marker not in session.stderr_text()
    assert bench.environment_files() == []
    assert files_with(out, marker) == []


# The output of env -0.


def test_parse_environment():
    data = b"PATH=/opt/its3/bin:/usr/bin\0EMPTY=\0EQUALS=a=b\0LINES=one\ntwo\n\0\0NO_EQUALS\0=no name\0BASH_FUNC_f%%=() { true\n}\0"
    assert parse_environment(data) == {
        "PATH": "/opt/its3/bin:/usr/bin",
        "EMPTY": "",
        "EQUALS": "a=b",
        "LINES": "one\ntwo\n",
        "BASH_FUNC_f%%": "() { true\n}",
    }
    assert parse_environment(b"") == {}


def test_bytes_that_are_not_utf_8_come_back_as_they_were():
    environment_ = parse_environment(b"RAW=\xff\xfe\0")
    assert os.fsencode(environment_["RAW"]) == b"\xff\xfe"
