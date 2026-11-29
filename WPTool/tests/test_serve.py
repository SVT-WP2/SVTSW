"""serve: the JSON lines of the tool contract, through `python -m wptool serve` in its own process."""

import io
import json
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from conftest import TIMEOUT_S, tool_env

import wptool.modes.serve as serve_module
from wptool.engine import Engine
from wptool.modes.serve import LineBox, parse_request, read_lines, serve

READY = {"event": "ready", "tool": "wp-tool", "version": "0.1.0", "contract": "0.1"}
STATUS = {"event": "status", "data": {"machine": None, "proberConnected": False}}


def start(serve_tool):
    process = serve_tool()
    assert process.read() == READY
    assert process.read() == STATUS
    return process


def test_ready_then_status_then_replies_then_shutdown(serve_tool):
    process = start(serve_tool)
    assert process.request({"id": "1", "command": "ShowStatus"}) == {
        "id": "1",
        "status": "Success",
        "data": {"message": "Tool: wp-tool 0.1.0 | Machine: none, not connected", "machine": None, "proberConnected": False},
    }
    assert process.request({"id": "2", "command": "Shutdown"}) == {"id": "2", "status": "Success", "data": {"message": "Shutting down"}}
    assert process.wait() == 0
    assert process.rest() == []


def test_a_request_without_id_gets_a_reply_without_id(serve_tool):
    process = start(serve_tool)
    assert process.request({"command": "_Echo", "params": {"count": "2"}, "context": {"ignored": True}}) == {
        "status": "Success",
        "data": {"message": "Echo", "params": {"count": 2, "mode": "normal"}},
    }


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
def test_a_line_that_cannot_be_read_gets_400_without_id(serve_tool, line, reason):
    process = start(serve_tool)
    process.send(line)
    reply = process.read()
    assert list(reply) == ["status", "error"]
    assert reply["status"] == "Error"
    assert reply["error"]["code"] == 400
    assert reply["error"]["message"].startswith(reason)
    # The tool goes on.
    assert process.request({"id": "2", "command": "ShowStatus"})["id"] == "2"


def test_errors_of_commands_keep_the_id(serve_tool):
    process = start(serve_tool)
    assert process.request({"id": "a", "command": "Nope"}) == {"id": "a", "status": "Error", "error": {"code": 404, "message": "Unknown command: Nope"}}
    assert process.request({"id": "b", "command": "_Fail"})["error"] == {"code": 500, "message": "_Fail failed: failed on purpose"}
    assert process.request({"id": "c", "command": "_Echo", "params": {"x": 1}})["error"]["code"] == 400


def test_print_goes_to_the_error_output(serve_tool):
    process = start(serve_tool)
    assert process.request({"id": "p", "command": "_Print", "params": {"text": "printed ✅"}}) == {"id": "p", "status": "Success", "data": {"message": "Printed"}}
    process.request({"id": "q", "command": "Shutdown"})
    assert process.wait() == 0
    # Every line of the standard output was JSON (read() parsed each), and the text is on the error output.
    assert process.rest() == []
    assert "printed ✅" in process.stderr.decode("utf-8")


def test_progress_lines_carry_the_id_and_come_before_the_reply(serve_tool):
    process = start(serve_tool)
    process.send({"id": "7", "command": "_Progress"})
    assert process.read() == {"id": "7", "event": "progress", "data": {"step": 1, "of": 2}}
    assert process.read() == {"id": "7", "event": "progress", "data": {"step": 2, "of": 2}}
    assert process.read() == {"id": "7", "status": "Success", "data": {"message": "Sent 2 progress events"}}


def test_closing_the_input_ends_with_0_without_a_reply(serve_tool):
    process = start(serve_tool)
    process.request({"id": "1", "command": "ShowStatus"})
    process.close_input()
    assert process.wait() == 0
    assert process.rest() == []


def test_a_last_line_without_its_end_of_line_is_still_a_request(serve_tool):
    process = start(serve_tool)
    process.send(b'{"id": "1", "command": "ShowStatus"}')
    process.close_input()
    assert process.read()["id"] == "1"
    assert process.wait() == 0


def test_every_line_ends_with_newline_and_not_crlf(serve_tool):
    process = serve_tool()
    process.send({"id": "1", "command": "_Progress"})
    process.send(b"not json\n")
    process.send({"id": "2", "command": "_Echo", "params": {"text": "Ωµ✅"}})
    process.send({"id": "3", "command": "Shutdown"})
    assert process.wait() == 0
    lines = process.rest()
    assert len(lines) == 2 + 3 + 1 + 1 + 1
    for raw in lines:
        assert raw.endswith(b"\n") and not raw.endswith(b"\r\n"), raw
        json.loads(raw.decode("utf-8"))
    # UTF-8, not escaped.
    assert "Ωµ✅".encode("utf-8") in lines[-2]


def test_a_request_line_may_end_with_crlf(serve_tool):
    process = start(serve_tool)
    process.send(b'{"id": "1", "command": "ShowStatus"}\r\n')
    assert process.read()["id"] == "1"


def test_a_blank_line_gets_no_reply(serve_tool):
    # A host that pairs the replies by their order must not get a reply that belongs to no request.
    process = start(serve_tool)
    process.send(b"\n")
    process.send(b"   \n")
    process.send(b"\t\r\n")
    assert process.request({"id": "1", "command": "ShowStatus"})["id"] == "1"
    process.send({"id": "2", "command": "Shutdown"})
    assert process.read()["id"] == "2"
    assert process.wait() == 0
    assert process.rest() == []


def test_a_bom_at_the_start_of_the_input_is_dropped(serve_tool):
    process = start(serve_tool)
    process.send(b'\xef\xbb\xbf{"id": "1", "command": "ShowStatus"}\n')
    assert process.read()["id"] == "1"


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
    waiter = threading.Thread(target=lambda: got.append(box.get(5)))
    waiter.start()
    time.sleep(0.05)
    box.put(b"c")
    waiter.join(5)
    assert got == [b"c"]


def test_a_command_name_is_taken_as_given(serve_tool):
    process = start(serve_tool)
    assert process.request({"id": "1", "command": " ShowStatus"})["error"] == {"code": 404, "message": "Unknown command:  ShowStatus"}


def test_a_lone_surrogate_does_not_end_serve(serve_tool, log_file):
    # A JSON escape of half a UTF-16 pair: the reply carries it as the same escape, the log file too.
    process = start(serve_tool)
    process.send(b'{"id": "5", "command": "_Echo", "params": {"text": "\\udc80"}}\n')
    raw = process.read_raw()
    assert b'"text": "\\udc80"' in raw
    assert json.loads(raw.decode("utf-8"))["data"]["params"]["text"] == "\udc80"
    assert process.request({"id": "6", "command": "Shutdown"})["id"] == "6"
    assert process.wait() == 0
    stderr = process.stderr.decode("utf-8")
    assert "Logging error" not in stderr
    log = log_file.read_text(encoding="utf-8")
    assert 'id=5 command=_Echo params={"text": "\\udc80"}' in log


def test_ctrl_c_at_every_step_after_ready_ends_with_130(tmp_path):
    # The rare failure seen under load (exit code 1 instead of 130): Ctrl+C that landed inside queue.get, between the
    # release and the take-back of its lock, came out as "RuntimeError: release unlocked lock". Here Ctrl+C comes at
    # every step of a few rounds of the wait, one try each, on every system (tests/interrupt_steps.py, in its own
    # process: a broken lock hangs only that process, which then ends with its stacks).
    script = Path(__file__).parent / "interrupt_steps.py"
    env = {**tool_env(), "WPTOOL_STEPS_TIMEOUT_S": "90"}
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
def test_ctrl_c_while_serve_waits_for_a_line_ends_with_130(serve_tool, after_s):
    # Any moment after ready: at once after the status event, and while the main thread waits for a line.
    process = start(serve_tool)
    time.sleep(after_s)
    os.kill(process.proc.pid, signal.SIGINT)
    code = process.wait()
    assert code == 130, process.stderr.decode("utf-8", "replace")
    assert process.rest() == []


@pytest.mark.skipif(sys.platform == "win32", reason="SIGINT cannot be sent to one process on Windows")
def test_ctrl_c_while_a_command_runs_ends_with_130(serve_tool):
    process = start(serve_tool)
    process.send({"id": "w", "command": "_Wait", "params": {"seconds": 20}})
    time.sleep(1)
    os.kill(process.proc.pid, signal.SIGINT)
    assert process.wait() == 130
    # No reply: the Shutdown path without a reply.
    assert process.rest() == []


def test_ctrl_c_in_process(config, monkeypatch):
    calls = []
    monkeypatch.setattr(Engine, "on_shutdown", lambda self: calls.append("shutdown"))
    out = io.BytesIO()
    stdin = io.BytesIO(b'{"id": "1", "command": "_Interrupt"}\n{"id": "2", "command": "ShowStatus"}\n')
    assert serve(config, stdin, out) == 130
    assert calls == ["shutdown"]
    assert [json.loads(line)["event"] for line in out.getvalue().splitlines()] == ["ready", "status"]


def test_the_end_of_the_input_in_process(config, monkeypatch):
    calls = []
    monkeypatch.setattr(Engine, "on_shutdown", lambda self: calls.append("shutdown"))
    out = io.BytesIO()
    assert serve(config, io.BytesIO(b'{"id": "1", "command": "ShowStatus"}\n'), out) == 0
    assert calls == ["shutdown"]
    assert len(out.getvalue().splitlines()) == 3


def test_parse_request():
    request, error = parse_request(b'{"id": "1", "command": "_Echo", "params": null, "context": {"a": 1}}')
    assert error is None
    assert (request.id, request.command, request.params, request.context) == ("1", "_Echo", {}, {"a": 1})


# The host dies during a command (#411): the reply cannot be written.


def test_a_host_that_dies_during_a_command_ends_serve_with_1_and_the_machine_back(tmp_path, config_file, log_file):
    """As the end of the input: the machine is given back and the connection closed; one log line, no traceback,
    exit code 1 (not "wp-tool failed", and not 120 for a failed flush of the output at the exit of Python)."""
    from client_steps import wait_for_log
    from conftest import calls_by_request

    with open(tmp_path / "stderr.log", "wb") as stderr:
        proc = subprocess.Popen(
            [sys.executable, "-m", "wptool", "serve", "--config", str(config_file), "--mock"],
            cwd=tmp_path, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr, env=tool_env(),
        )
        try:
            assert json.loads(proc.stdout.readline()) == READY
            proc.stdout.readline()
            proc.stdin.write(b'{"id": "1", "command": "Initialize"}\n{"id": "2", "command": "_Wait", "params": {"seconds": 1}}\n')
            proc.stdin.flush()
            assert json.loads(proc.stdout.readline())["status"] == "Success"
            wait_for_log(log_file, "_Wait starts")
            # The host has gone: its end of the pipe is closed while the command runs.
            proc.stdout.close()
            assert proc.wait(timeout=TIMEOUT_S) == 1
        finally:
            if proc.poll() is None:
                proc.kill()
    err = (tmp_path / "stderr.log").read_text(encoding="utf-8", errors="replace")
    assert "Traceback" not in err and "wp-tool failed" not in err and "Exception ignored" not in err, err
    assert err.count("The output of the tool cannot be written") == 1, err
    assert calls_by_request(log_file)[-1] == ("<end>", ["local_mode()", "disconnect()"])
    assert "Connection to mock:0 closed" in log_file.read_text(encoding="utf-8")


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
