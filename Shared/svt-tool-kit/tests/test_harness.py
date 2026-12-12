"""The test helpers: `run_request` in this process, `ServeSession` with a real child process."""

import json
import os
import signal
import sys
import time

import pytest
from conftest import READY, STATUS_OFF, STATUS_ON, TIMEOUT_S, TOOL, WINDOWS, new_tool, pid_alive, tool_argv, tool_env, wait_gone

import example_tool
from svt_tool_kit import Level, Param, harness
from svt_tool_kit.harness import ServeSession, run_request
from svt_tool_kit.replies import Reply

# run_request


def test_run_request_gives_the_reply_and_the_events():
    reply, events = run_request(TOOL, "Greet", {"who": "world", "times": "2"}, request_id="g")
    assert reply == Reply.success("g", {"message": "Hello world. Hello world."})
    assert events == [{"id": "g", "event": "progress", "data": {"message": "greeting"}}]


def test_run_request_gives_the_status_event_and_runs_the_shutdown_path_as_call():
    reply, events = run_request(TOOL, "SwitchLamp", {"on": True})
    assert reply.ok and reply.id is None
    assert events == [STATUS_ON]
    # The Shutdown path ran after the request: the hook switched the lamp off.
    assert example_tool.LAMP["on"] is False


def test_run_request_with_settings_and_mock():
    # Without settings: those of an empty config (the hook gets {}).
    assert run_request(TOOL, "Greet", {"who": "world"})[0].data == {"message": "Hello world."}
    assert run_request(TOOL, "Greet", {"who": "world"}, settings=example_tool.Settings("Hi"))[0].data == {"message": "Hi world."}
    assert run_request(TOOL, "Measure", {"channel": 1})[0].error["code"] == 503
    assert run_request(TOOL, "Measure", {"channel": 1}, mock=True)[0].data["volts"] == 1.5


def test_run_request_of_an_error():
    reply, events = run_request(TOOL, "_Echo", {"colour": "purple"})
    assert reply.error == {"code": 400, "message": "Invalid value for 'colour': purple (allowed: Red, Green, Blue)"}
    assert events == []


def test_run_request_lets_ctrl_c_out_after_the_shutdown_path():
    example_tool.LAMP["on"] = True
    with pytest.raises(KeyboardInterrupt):
        run_request(TOOL, "_Interrupt")
    assert example_tool.LAMP["on"] is False


def test_run_request_with_a_tool_of_its_own():
    tool = new_tool()
    tool.command(name="Twice", summary="A test", level=Level.USER, params={"n": Param("integer")})(
        lambda ctx, n: {"message": "", "n": 2 * n, "settings": ctx.settings}
    )
    assert run_request(tool, "Twice", {"n": "4"})[0].data == {"message": "", "n": 8, "settings": None}


# ServeSession


def test_a_session_drives_the_tool_as_a_host_does(tmp_path):
    with ServeSession(tool_argv("serve", "--no-log-file"), cwd=tmp_path, env=tool_env()) as session:
        assert session.wait_ready() == READY
        assert session.read() == STATUS_OFF
        reply, events = session.request("Greet", {"who": "world"})
        assert reply == {"id": "1", "status": "Success", "data": {"message": "Hello world."}}
        assert events == [{"id": "1", "event": "progress", "data": {"message": "greeting"}}]
        # The ids of the session go on; a status event follows the reply of its request.
        assert session.request("SwitchLamp", {"on": True})[0]["id"] == "2"
        reply, events = session.request("ShowStatus", request_id="mine")
        assert events == [STATUS_ON]
        assert reply["id"] == "mine" and reply["data"]["lamp"] == "on"
        assert session.pid > 0
        session.request("Shutdown")
        assert session.wait_exit() == 0
        with pytest.raises(EOFError):
            session.read()
        with pytest.raises(EOFError):
            session.read()
        assert "command=Greet" in session.stderr_text()
    # Nothing was written in the working directory (--no-log-file).
    assert list(tmp_path.iterdir()) == []


def test_read_raises_timeout_error_when_no_line_comes(serve_session):
    session = serve_session()
    started = time.monotonic()
    with pytest.raises(TimeoutError, match="no line from the tool in 0.3 s"):
        session.read(timeout=0.3)
    assert time.monotonic() - started >= 0.25
    # A request whose reply does not come in time.
    with pytest.raises(TimeoutError):
        session.request("_Wait", {"seconds": 5}, timeout=0.5)


def test_wait_exit_raises_timeout_error_while_the_tool_runs(serve_session):
    session = serve_session()
    with pytest.raises(TimeoutError, match="the tool still runs after 0.2 s"):
        session.wait_exit(timeout=0.2)


def test_wait_ready_says_when_the_tool_ends_first(tmp_path):
    with ServeSession(tool_argv("serve", "--config", str(tmp_path / "missing.yaml")), cwd=tmp_path, env=tool_env()) as session:
        with pytest.raises(EOFError) as e:
            session.wait_ready(timeout=TIMEOUT_S)
        assert session.wait_exit() == 2
        # The error output of the tool is in the message.
        assert "config: cannot read" in str(e.value)


def test_wait_ready_refuses_a_first_line_that_is_not_ready(tmp_path):
    script = "import sys; sys.stdout.write('{\"event\": \"status\", \"data\": {}}\\n'); sys.stdout.flush(); sys.stdin.read()"
    with ServeSession([sys.executable, "-c", script], cwd=tmp_path) as session:
        with pytest.raises(ValueError, match="is not the ready event"):
            session.wait_ready(timeout=TIMEOUT_S)


def test_a_reply_of_another_request_is_an_error(serve_session):
    session = serve_session()
    session.send({"id": "other", "command": "ShowStatus"})
    with pytest.raises(ValueError, match="a reply that is not of the request mine"):
        session.request("ShowStatus", request_id="mine")


def test_the_end_of_the_session_kills_a_tool_that_hangs(tmp_path):
    with ServeSession(tool_argv("serve", "--no-log-file"), cwd=tmp_path, env=tool_env()) as session:
        session.wait_ready()
        session.read()
        pid = session.request("_Pid")[0]["data"]["pid"]
        session.send({"id": "w", "command": "_Wait", "params": {"seconds": 600}})
        assert session.read()["event"] == "progress"
        started = time.monotonic()
    assert time.monotonic() - started < TIMEOUT_S
    assert session.wait_exit(timeout=0) != 0
    assert wait_gone(pid), f"the tool {pid} still runs"


def test_the_end_of_the_session_kills_what_the_tool_started(tmp_path):
    # A launcher in front of the tool (as `sh -c`, or the python.exe of a venv on Windows): the session's process is
    # the launcher, and the tool is its child. The end of the session ends both.
    launcher = (
        "import subprocess, sys; "
        f"sys.exit(subprocess.call({json.dumps(tool_argv('serve', '--no-log-file'))}, "
        "stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr))"
    )
    with ServeSession([sys.executable, "-c", launcher], cwd=tmp_path, env=tool_env()) as session:
        session.wait_ready()
        session.read()
        pid = session.request("_Pid")[0]["data"]["pid"]
        assert pid != session.pid
        assert pid_alive(pid)
        session.send({"id": "w", "command": "_Wait", "params": {"seconds": 600}})
        assert session.read()["event"] == "progress"
    assert wait_gone(session.pid)
    assert wait_gone(pid), f"the tool {pid}, started by the launcher, still runs"


# A process that leaves the tree of the session at once: its own session on Linux, its own process group on Windows,
# where its parent ends at once too, so that taskkill does not reach it. It holds the three pipes of the session, says
# its process id, and waits.
SURVIVOR = (
    "import json, os, time; print(json.dumps({'pid': os.getpid()}), flush=True); time.sleep(30)"
)
ESCAPE = (
    "import subprocess, sys; "
    "group = {'creationflags': 0x200} if sys.platform == 'win32' else {'start_new_session': True}; "
    f"subprocess.Popen([sys.executable, '-c', {SURVIVOR!r}], stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr, **group)"
)


def test_the_end_of_the_session_is_bounded_when_a_process_escaped_the_kill(tmp_path, monkeypatch):
    """The reader threads wait in readline() while the survivor holds the pipes; close() leaves them and returns."""
    monkeypatch.setattr(harness, "END_WAIT_S", 1)
    session = ServeSession([sys.executable, "-c", ESCAPE], cwd=tmp_path, env=tool_env())
    survivor = None
    try:
        survivor = session.read(timeout=TIMEOUT_S)["pid"]
        assert pid_alive(survivor)
        started = time.monotonic()
        session.close()
        # The bound of 1 s, with a margin for a slow computer: never the 30 s of the survivor.
        assert time.monotonic() - started < 5
        assert pid_alive(survivor)
    finally:
        session.close()
        if survivor is not None and pid_alive(survivor):
            os.kill(survivor, signal.SIGTERM if WINDOWS else signal.SIGKILL)
    assert wait_gone(survivor)
    # The pipes close with the survivor, and the reader thread that close() left behind sees the end of the output.
    with pytest.raises(EOFError):
        session.read(timeout=TIMEOUT_S)


@pytest.mark.skipif(WINDOWS, reason="the process group of Linux; Windows uses taskkill, only while the child runs")
def test_the_group_kill_only_while_the_tool_was_not_waited_for(serve_session, monkeypatch):
    """After Popen waited for the tool, its process id (the id of its group) may belong to another process: the end of
    the session sends no SIGKILL to that group any more."""
    killed = []
    monkeypatch.setattr(harness.os, "killpg", lambda pgid, sig: killed.append((pgid, sig)))
    running = serve_session()
    running.close()
    assert killed == [(running.pid, signal.SIGKILL)]
    killed.clear()
    ended = serve_session()
    ended.close_input()
    assert ended.wait_exit() == 0
    ended.close()
    assert killed == []


def test_kill_ends_the_tool_at_once(serve_session):
    session = serve_session()
    session.kill()
    assert session.wait_exit(timeout=0) != 0
    with pytest.raises(EOFError):
        session.read(timeout=TIMEOUT_S)
    # The end of the session after a kill does nothing more.
    session.close()
    session.close()


def test_close_input_twice_and_after_the_end(serve_session):
    session = serve_session()
    session.close_input()
    session.close_input()
    assert session.wait_exit() == 0


@pytest.mark.skipif(WINDOWS, reason="pid_alive reads /proc on Linux; on Windows it asks the process handle")
def test_pid_alive_of_a_process_that_ends_while_its_file_is_read(monkeypatch):
    """A test helper (tests/conftest.py): the file /proc/<pid>/stat was opened, then the process ended before the read,
    which then fails with ESRCH (ProcessLookupError). The process has ended: False, not an error of the test."""
    opened = []

    class Gone:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self):
            raise ProcessLookupError(3, "No such process")

    def fake_open(path, *args, **kwargs):
        opened.append(path)
        return Gone()

    assert pid_alive(os.getpid()) is True
    monkeypatch.setitem(pid_alive.__globals__, "open", fake_open)
    assert pid_alive(12345) is False
    assert opened == ["/proc/12345/stat"]
