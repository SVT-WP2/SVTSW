"""serve: the JSON lines of the tool contract, through the example tool in its own process (`ServeSession`), and the
parts of serve that a test can only reach in this process."""

import io
import json
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from conftest import LAMP_OFF, READY, STATUS_OFF, STATUS_ON, TIMEOUT_S, config_of, new_tool, tool_argv, tool_env

import svt_tool_kit.modes.serve as serve_module
from svt_tool_kit.modes.serve import LineBox, parse_request, read_lines, serve


def test_ready_then_status_then_replies_then_shutdown(serve_session):
    session = serve_session()
    assert session.request("ShowStatus", request_id="1") == (
        {"id": "1", "status": "Success", "data": {"message": "Tool: example-tool 0.1.0", "tool": "example-tool", "version": "0.1.0", "lamp": "off"}},
        [],
    )
    assert session.request("Shutdown", request_id="2") == ({"id": "2", "status": "Success", "data": {"message": "Shutting down"}}, [])
    assert session.wait_exit() == 0
    # Nothing after the reply of Shutdown: no status event, the end of the tool is the news.
    with pytest.raises(EOFError):
        session.read()
    assert LAMP_OFF in session.stderr_text()


def test_a_reply_for_each_request_and_a_status_event_on_a_change(serve_session):
    session = serve_session()
    session.send({"id": "a", "command": "SwitchLamp", "params": {"on": True}})
    assert session.read() == {"id": "a", "status": "Success", "data": {"message": "The lamp is on"}}
    assert session.read() == STATUS_ON
    session.send({"id": "b", "command": "SwitchLamp", "params": {"on": True}})
    assert session.read()["id"] == "b"
    # No change, no status event: the next line is the reply of the next request.
    session.send({"id": "c", "command": "SwitchLamp", "params": {"on": False}})
    assert session.read()["id"] == "c"
    assert session.read() == STATUS_OFF
    # The shutdown hook switches the lamp off; no status event after the reply of Shutdown.
    session.request("SwitchLamp", {"on": True}, request_id="d")
    assert session.read() == STATUS_ON
    assert session.request("Shutdown", request_id="e")[0]["status"] == "Success"
    assert session.wait_exit() == 0
    with pytest.raises(EOFError):
        session.read()


def test_a_request_without_id_gets_a_reply_without_id(serve_session):
    session = serve_session()
    session.send({"command": "_Echo", "params": {"count": "2"}, "context": {"ignored": True}})
    assert session.read() == {"status": "Success", "data": {"message": "Echo", "params": {"count": 2, "mode": "normal"}}}


@pytest.mark.parametrize(
    "line, reason",
    [
        (b"not json\n", "The line is not JSON"),
        (b'{"id": "1", "command": "_Echo", "params": {"count": 1, "count": 2}}\n', "The key 'count' is given twice"),
        (b'{"id": "1", "id": "2", "command": "ShowStatus"}\n', "The key 'id' is given twice"),
        (b'["ShowStatus"]\n', "A request is one JSON object"),
        (b'{"id": "1"}\n', "The request has no command"),
        (b'{"id": 1, "command": "ShowStatus"}\n', "The id of a request must be a text"),
        (b'{"id": "1", "command": "ShowStatus", "params": [1]}\n', "The params of a request must be a JSON object"),
        (b'{"id": "1", "command": "ShowStatus", "context": "x"}\n', "The context of a request must be a JSON object"),
        (b'{"id": "1", "command": "ShowStatus", "user": "someone"}\n', "Unknown field 'user' in the request"),
        (b'{"id": "1", "command": "_Echo", "params": {"number": NaN}}\n', "The line is not JSON"),
        (b'{"id": "1", "command": "\xff"}\n', "The line is not UTF-8"),
    ],
)
def test_a_line_that_cannot_be_read_gets_400_without_id(serve_session, line, reason):
    session = serve_session()
    session.send_raw(line)
    reply = session.read()
    assert list(reply) == ["status", "error"]
    assert reply["status"] == "Error"
    assert reply["error"]["code"] == 400
    assert reply["error"]["message"].startswith(reason)
    # The tool goes on.
    assert session.request("ShowStatus", request_id="2")[0]["id"] == "2"


def test_errors_of_commands_keep_the_id(serve_session):
    session = serve_session()
    assert session.request("Nope", request_id="a")[0] == {"id": "a", "status": "Error", "error": {"code": 404, "message": "Nope is not a command of example-tool"}}
    assert session.request("_Fail", request_id="b")[0]["error"] == {"code": 500, "message": "_Fail failed: failed on purpose"}
    # An unknown parameter is 400: a kit tool ignores no key.
    assert session.request("_Echo", {"user": "someone"}, request_id="c")[0]["error"] == {"code": 400, "message": "Unknown parameter 'user' for _Echo"}


def test_print_goes_to_the_error_output(serve_session):
    session = serve_session()
    assert session.request("_Print", {"text": "printed ✅"}, request_id="p")[0] == {"id": "p", "status": "Success", "data": {"message": "Printed"}}
    session.request("Shutdown", request_id="q")
    assert session.wait_exit() == 0
    # Every line of the standard output was JSON (read() parsed each), and the text is on the error output.
    with pytest.raises(EOFError):
        session.read()
    assert "printed ✅" in session.stderr_text()


def test_progress_lines_carry_the_id_and_come_before_the_reply(serve_session):
    session = serve_session()
    session.send({"id": "7", "command": "_Progress"})
    assert session.read() == {"id": "7", "event": "progress", "data": {"step": 1, "of": 2}}
    assert session.read() == {"id": "7", "event": "progress", "data": {"step": 2, "of": 2}}
    assert session.read() == {"id": "7", "status": "Success", "data": {"message": "Sent 2 progress events"}}
    reply, events = session.request("Greet", {"who": "world"}, request_id="8")
    assert events == [{"id": "8", "event": "progress", "data": {"message": "greeting"}}]
    assert reply == {"id": "8", "status": "Success", "data": {"message": "Hello world."}}


def test_closing_the_input_ends_with_0_without_a_reply(serve_session):
    session = serve_session()
    session.request("SwitchLamp", {"on": True}, request_id="1")
    assert session.read() == STATUS_ON
    session.close_input()
    assert session.wait_exit() == 0
    with pytest.raises(EOFError):
        session.read()
    # The Shutdown path ran.
    assert LAMP_OFF in session.stderr_text()


def test_a_last_line_without_its_end_of_line_is_still_a_request(serve_session):
    session = serve_session()
    session.send_raw(b'{"id": "1", "command": "ShowStatus"}')
    session.close_input()
    assert session.read()["id"] == "1"
    assert session.wait_exit() == 0


def test_every_line_ends_with_newline_and_not_crlf(serve_session):
    session = serve_session(ready=False)
    session.send({"id": "1", "command": "_Progress"})
    session.send_raw(b"not json\n")
    session.send({"id": "2", "command": "_Echo", "params": {"text": "Ωµ✅"}})
    session.send({"id": "3", "command": "Shutdown"})
    assert session.wait_exit() == 0
    lines = []
    while True:
        try:
            lines.append(session.read_raw())
        except EOFError:
            break
    assert len(lines) == 2 + 3 + 1 + 1 + 1
    for raw in lines:
        assert raw.endswith(b"\n") and not raw.endswith(b"\r\n"), raw
        json.loads(raw.decode("utf-8"))
    # UTF-8, not escaped.
    assert "Ωµ✅".encode("utf-8") in lines[-2]


def test_a_request_line_may_end_with_crlf(serve_session):
    session = serve_session()
    session.send_raw(b'{"id": "1", "command": "ShowStatus"}\r\n')
    assert session.read()["id"] == "1"


def test_a_blank_line_gets_no_reply(serve_session):
    # A host that pairs the replies by their order must not get a reply that belongs to no request.
    session = serve_session()
    session.send_raw(b"\n")
    session.send_raw(b"   \n")
    session.send_raw(b"\t\r\n")
    assert session.request("ShowStatus", request_id="1")[0]["id"] == "1"
    session.send({"id": "2", "command": "Shutdown"})
    assert session.read()["id"] == "2"
    assert session.wait_exit() == 0
    with pytest.raises(EOFError):
        session.read()


def test_a_bom_at_the_start_of_the_input_is_dropped(serve_session):
    session = serve_session()
    session.send_raw(b'\xef\xbb\xbf{"id": "1", "command": "ShowStatus"}\n')
    assert session.read()["id"] == "1"


def test_a_bom_in_pieces():
    lines = LineBox()
    chunks = iter([b"\xef", b"\xbb", b'\xbf{"id": "1", "command": "ShowStatus"}\n\xef\xbb\xbf\n', b""])
    read_lines(lambda: next(chunks), lines)
    assert lines.get(0) == b'{"id": "1", "command": "ShowStatus"}'
    # Only at the start of the input.
    assert lines.get(0) == b"\xef\xbb\xbf"
    assert len(lines) == 1  # the end marker


def test_the_line_box():
    box = LineBox()
    started = time.monotonic()
    assert box.get(0.05) is serve_module._NOTHING
    assert time.monotonic() - started >= 0.04
    box.put(b"a")
    box.put(b"b")
    assert (box.get(1), box.get(1)) == (b"a", b"b")
    # Only a spurious wake-up after two lines, never a lost one.
    assert box.get(0.01) is serve_module._NOTHING
    got = []
    waiter = threading.Thread(target=lambda: got.append((box.get(5), time.monotonic())))
    waiter.start()
    time.sleep(0.05)
    put_at = time.monotonic()
    box.put(b"c")
    waiter.join(5)
    assert [line for line, _ in got] == [b"c"]
    # The waiter wakes at the put, not at the end of its timeout of 5 s.
    assert got[0][1] - put_at < 1.0


def test_a_command_name_is_taken_as_given(serve_session):
    session = serve_session()
    assert session.request(" ShowStatus", request_id="1")[0]["error"] == {"code": 404, "message": " ShowStatus is not a command of example-tool"}


def test_a_lone_surrogate_does_not_end_serve(serve_session, log_file):
    # A JSON escape of half a UTF-16 pair: the reply carries it as the same escape, the log file too.
    session = serve_session()
    session.send_raw(b'{"id": "5", "command": "_Echo", "params": {"text": "\\udc80"}}\n')
    raw = session.read_raw()
    assert b'"text": "\\udc80"' in raw
    assert json.loads(raw.decode("utf-8"))["data"]["params"]["text"] == "\udc80"
    assert session.request("Shutdown", request_id="6")[0]["id"] == "6"
    assert session.wait_exit() == 0
    assert "Logging error" not in session.stderr_text()
    assert 'id=5 command=_Echo params={"text": "\\udc80"}' in log_file.read_text(encoding="utf-8")


def test_ctrl_c_at_every_step_after_ready_ends_with_130(tmp_path):
    # The rare failure that the WP tool saw under load (exit code 1 instead of 130): Ctrl+C that landed inside
    # queue.get, between the release and the take-back of its lock, came out as "RuntimeError: release unlocked lock".
    # Here Ctrl+C comes at every step of a few rounds of the wait, one try each, on every system
    # (tests/interrupt_steps.py, in its own process: a broken lock hangs only that process, which then ends with its
    # stacks).
    script = Path(__file__).parent / "interrupt_steps.py"
    env = tool_env({"KIT_STEPS_TIMEOUT_S": "90"})
    result = subprocess.run([sys.executable, str(script), "159"], cwd=tmp_path, capture_output=True, env=env, timeout=TIMEOUT_S * 4)
    err = result.stderr.decode("utf-8", "replace")
    assert result.stdout, f"no report (exit code {result.returncode}): {err[-3000:]}"
    report = json.loads(result.stdout.decode("utf-8").splitlines()[-1])
    assert report["bad"] == [], report["bad"][:5]
    # Every try ran the Shutdown path once.
    assert report == {"steps": 159, "bad": [], "shutdowns": 159}
    assert result.returncode == 0, err[-3000:]


@pytest.mark.skipif(sys.platform == "win32", reason="SIGINT cannot be sent to one process on Windows")
@pytest.mark.parametrize("after_s", [0, 0.3, 1])
def test_ctrl_c_while_serve_waits_for_a_line_ends_with_130(serve_session, after_s):
    # Any moment after ready: at once after the status event, and while the main thread waits for a line.
    session = serve_session()
    time.sleep(after_s)
    session.send_signal(signal.SIGINT)
    assert session.wait_exit() == 130, session.stderr_text()
    with pytest.raises(EOFError):
        session.read()
    assert LAMP_OFF in session.stderr_text()


@pytest.mark.skipif(sys.platform == "win32", reason="SIGINT cannot be sent to one process on Windows")
def test_ctrl_c_while_a_command_runs_ends_with_130(serve_session):
    session = serve_session()
    session.send({"id": "w", "command": "_Wait", "params": {"seconds": 20}})
    assert session.read() == {"id": "w", "event": "progress", "data": {"message": "waiting", "seconds": 20.0}}
    started = time.monotonic()
    session.send_signal(signal.SIGINT)
    assert session.wait_exit() == 130
    assert time.monotonic() - started < 10
    # No reply: the Shutdown path without a reply.
    with pytest.raises(EOFError):
        session.read()
    assert LAMP_OFF in session.stderr_text()


def test_ctrl_c_of_a_command_ends_serve_with_130(serve_session):
    # The test command raises KeyboardInterrupt, as Ctrl+C does: no real signal, so this runs on Windows too.
    session = serve_session()
    session.send({"id": "1", "command": "_Interrupt"})
    session.send({"id": "2", "command": "ShowStatus"})
    assert session.wait_exit() == 130
    with pytest.raises(EOFError):
        session.read()
    assert LAMP_OFF in session.stderr_text()


def test_ctrl_c_in_process(log_file):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    tool.command(name="Interrupt", summary="A test", level="Developer")(_interrupt)
    out = io.BytesIO()
    stdin = io.BytesIO(b'{"id": "1", "command": "Interrupt"}\n{"id": "2", "command": "ShowStatus"}\n')
    assert serve(tool, config_of(log_file, tool), stdin, out) == 130
    assert calls == ["shutdown"]
    assert [json.loads(line)["event"] for line in out.getvalue().splitlines()] == ["ready", "status"]


def _interrupt(ctx):
    raise KeyboardInterrupt


def test_the_end_of_the_input_in_process(log_file):
    calls = []
    tool = new_tool()
    tool.on_shutdown(lambda: calls.append("shutdown"))
    out = io.BytesIO()
    assert serve(tool, config_of(log_file, tool), io.BytesIO(b'{"id": "1", "command": "ShowStatus"}\n'), out) == 0
    assert calls == ["shutdown"]
    lines = [json.loads(line) for line in out.getvalue().splitlines()]
    assert lines[:2] == [
        {"event": "ready", "tool": "test-tool", "version": "1.2.3", "contract": "0.2"},
        {"event": "status", "data": {}},
    ]
    assert lines[2]["id"] == "1" and len(lines) == 3


def test_a_snapshot_that_fails_at_the_start_does_not_end_serve(log_file, caplog):
    """The first status event goes through the engine, as after a request: a broken snapshot hook is logged, there is
    no status event, and serve still takes requests (not exit code 1 right after ready)."""
    tool = new_tool()

    @tool.snapshot
    def broken():
        raise RuntimeError("the snapshot is broken")

    out = io.BytesIO()
    stdin = io.BytesIO(b'{"id": "1", "command": "ShowStatus"}\n{"id": "2", "command": "Shutdown"}\n')
    assert serve(tool, config_of(log_file, tool), stdin, out) == 0
    lines = [json.loads(line) for line in out.getvalue().splitlines()]
    assert lines[0]["event"] == "ready"
    assert [line.get("id") for line in lines[1:]] == ["1", "2"]
    assert lines[1]["error"] == {"code": 500, "message": "ShowStatus failed: the snapshot is broken"}
    assert lines[2]["status"] == "Success"
    assert "The snapshot of test-tool failed" in caplog.text


def test_parse_request():
    request, error = parse_request(b'{"id": "1", "command": "_Echo", "params": null, "context": {"a": 1}}')
    assert error is None
    assert (request.id, request.command, request.params, request.context) == ("1", "_Echo", {}, {"a": 1})


# The host dies during a command: the reply cannot be written.


def test_a_host_that_dies_during_a_command_ends_serve_with_1_after_the_shutdown_path(tmp_path, config_file):
    """As the end of the input: the shutdown hooks run; one log line, no traceback, exit code 1 (not "<tool> failed",
    and not 120 for a failed flush of the output at the exit of Python)."""
    with open(tmp_path / "stderr.log", "wb") as stderr:
        proc = subprocess.Popen(
            tool_argv("serve", "--config", str(config_file)),
            cwd=tmp_path, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, env=tool_env(),
        )
        try:
            assert json.loads(proc.stdout.readline()) == READY
            proc.stdout.readline()
            proc.stdin.write(b'{"id": "1", "command": "SwitchLamp", "params": {"on": true}}\n{"id": "2", "command": "_Wait", "params": {"seconds": 1}}\n')
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline())["status"] == "Success"
            assert json.loads(proc.stdout.readline()) == STATUS_ON
            # The progress event of _Wait: the command runs.
            assert json.loads(proc.stdout.readline())["event"] == "progress"
            # The host has gone: its end of the pipe is closed while the command runs.
            proc.stdout.close()
            assert proc.wait(timeout=TIMEOUT_S) == 1
        finally:
            if proc.poll() is None:
                proc.kill()
    err = (tmp_path / "stderr.log").read_text(encoding="utf-8", errors="replace")
    assert "Traceback" not in err and "example-tool failed" not in err and "Exception ignored" not in err, err
    assert err.count("The output of the tool cannot be written") == 1, err
    assert LAMP_OFF in err


def test_a_progress_event_that_cannot_be_written_lets_the_command_end():
    """After a broken write, a progress event is dropped (the command runs to its end); the reply is OutputClosed."""
    class Broken(io.BytesIO):
        def write(self, data):
            raise BrokenPipeError("the host has gone")

    writer = serve_module.ServeWriter(Broken())
    writer.write({"id": "1", "event": "progress", "data": {}})
    assert writer.broken == "the host has gone"
    writer.write({"id": "1", "event": "progress", "data": {}})
    with pytest.raises(serve_module.OutputClosed):
        writer.write({"id": "1", "status": "Success", "data": {}})
