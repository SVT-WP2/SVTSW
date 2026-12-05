"""wptool.client (#411): the client starts `wptool serve` as a real process (with --mock) and talks to it.

The start and `ready`, the replies paired with their requests by `id`, the events, a timeout (the late reply is
dropped, and nothing is queued behind it), a tool that dies, the end of the tool (close, the context manager, a script
that ends without close), a wrong program, and the import of the module (the standard library only).
"""

from __future__ import annotations

import io
import json
import logging
import subprocess
import sys
import threading
import time

import pytest
from client_steps import FAKE_TOOL, fake_command, kill_pid, pid_alive, recorded, requests_in_log, wait_for_log, wait_gone
from conftest import calls_by_request, tool_env

import wptool.client
from wptool.client import WpToolClient, WpToolEnded, WpToolNotSent, WpToolStartError, _request_line

MOCK = {"address": "mock", "port": 0}


def real_pid(tool: WpToolClient) -> int:
    """The process id of the tool itself (on Windows the `python.exe` of a venv is a launcher, #408)."""
    return tool.call("_Pid")["data"]["pid"]


# The start


def test_start_ready_and_show_status(start_client):
    events = []
    tool = start_client(on_event=events.append)
    assert tool.alive
    assert events[0] == {"event": "ready", "tool": "wp-tool", "version": "0.1.0", "contract": "0.1"}
    reply = tool.call("ShowStatus")
    assert set(reply) == {"id", "status", "data"}
    assert len(reply["id"]) == 32 and reply["status"] == "Success"
    assert reply["data"] == {"message": "Tool: wp-tool 0.1.0 | Machine: none, not connected", "machine": None, "proberConnected": False}
    # The status event after ready came before the reply.
    assert tool.status == {"machine": None, "proberConnected": False}


def test_the_options_of_the_command_line(start_client, config_file):
    tool = start_client(log_level="DEBUG")
    assert tool.args == [sys.executable, "-m", "wptool", "serve", "--config", str(config_file), "--mock", "--log-level", "DEBUG"]


def test_initialize_then_a_move(start_client):
    tool = start_client()
    reply = tool.call("Initialize")
    assert reply["status"] == "Success" and reply["data"]["machine"] == MOCK
    start = reply["data"]["facts"]
    moved = tool.call("MoveChuckXY", {"x": 100, "y": -50, "position": "Relative"})
    assert moved["status"] == "Success", moved
    assert (moved["data"]["facts"]["x"], moved["data"]["facts"]["y"]) == (start["x"] + 100, start["y"] - 50)
    # The status event that followed the reply of Initialize was read before the reply of the move.
    assert tool.status == {"machine": MOCK, "proberConnected": True}


def test_an_error_reply_is_returned_not_raised(start_client):
    tool = start_client()
    reply = tool.call("MoveChuckXY", {"x": "far", "y": 0, "position": "Relative"})
    assert reply == {"id": reply["id"], "status": "Error", "error": {"code": 400, "message": "Invalid type for 'x': expected number"}}
    assert tool.call("_Fail", {"code": 409})["error"] == {"code": 409, "message": "Refused on purpose with 409"}
    assert tool.call("MoveChuckAsic")["error"]["code"] == 404
    # Without a connection: 503, and the tool stays usable (D15).
    assert tool.call("MoveChuckSeparation")["error"]["code"] == 503
    assert tool.call("ShowStatus")["status"] == "Success"


def test_the_reply_is_as_the_tool_wrote_it_also_with_text_that_is_not_ascii(start_client):
    tool = start_client()
    text = "Zürich ✅   \"quoted\" back\\slash"
    reply = tool.call("_Echo", {"text": text, "count": 3})
    assert reply == {"id": reply["id"], "status": "Success", "data": {"message": "Echo", "params": {"text": text, "count": 3, "mode": "normal"}}}


def test_each_reply_has_the_id_of_its_request(start_client, log_file):
    tool = start_client()
    replies = [tool.call("_Echo", {"count": n}) for n in range(20)]
    assert [reply["data"]["params"]["count"] for reply in replies] == list(range(20))
    assert len({reply["id"] for reply in replies}) == 20
    # The tool got them in that order.
    assert [params["count"] for command, params, _ in requests_in_log(log_file) if command == "_Echo"] == list(range(20))


# The events


def test_on_event_gets_the_status_and_progress_events(start_client):
    events = []
    tool = start_client(on_event=events.append)
    tool.call("Initialize")
    reply = tool.call("_Progress")
    assert reply["status"] == "Success"
    assert [event["event"] for event in events] == ["ready", "status", "status", "progress", "progress"]
    assert events[1]["data"] == {"machine": None, "proberConnected": False}
    assert events[2]["data"] == {"machine": MOCK, "proberConnected": True}
    # The progress events carry the id of their request.
    assert events[3:] == [
        {"id": reply["id"], "event": "progress", "data": {"step": 1, "of": 2}},
        {"id": reply["id"], "event": "progress", "data": {"step": 2, "of": 2}},
    ]


def test_an_error_of_on_event_is_logged_and_the_replies_still_come(start_client, caplog):
    def broken(event):
        raise RuntimeError("broken on purpose")

    tool = start_client(on_event=broken)
    assert tool.call("_Progress")["status"] == "Success"
    assert tool.call("ShowStatus")["status"] == "Success"
    assert "on_event failed for the progress event" in caplog.text


def test_a_call_from_on_event_is_refused(start_client):
    errors = []
    holder = {}

    def on_event(event):
        if event["event"] == "progress":
            try:
                # With a timeout, so that a client that allows it fails here instead of waiting for itself.
                holder["tool"].call("ShowStatus", timeout=1)
            except RuntimeError as e:
                errors.append(str(e))

    holder["tool"] = tool = start_client(on_event=on_event)
    assert tool.call("_Progress")["status"] == "Success"
    assert len(errors) == 2 and "on_event runs in the thread that reads the replies" in errors[0]


# A timeout


def test_a_timeout_raises_and_the_next_call_gets_its_own_reply(start_client, log_file, caplog):
    tool = start_client()
    started = time.monotonic()
    with pytest.raises(TimeoutError, match="No reply to _Wait within 0.5 s: the WP tool still runs it"):
        tool.call("_Wait", {"seconds": 2}, timeout=0.5)
    assert time.monotonic() - started < 1.5
    reply = tool.call("ShowStatus")
    # Its own reply, not the late one of _Wait; it came after the wait had ended.
    assert reply["data"]["message"].startswith("Tool: wp-tool")
    assert time.monotonic() - started >= 1.9
    assert "The late reply to _Wait" in caplog.text and "Waited 2.0 s" in caplog.text
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait", "ShowStatus"]


def test_a_call_is_not_sent_while_the_tool_runs_a_request_whose_caller_gave_up(start_client, log_file):
    tool = start_client()
    with pytest.raises(TimeoutError) as sent:
        tool.call("_Wait", {"seconds": 2}, timeout=0.3)
    # Sent, and still running: a plain TimeoutError.
    assert type(sent.value) is TimeoutError
    started = time.monotonic()
    with pytest.raises(WpToolNotSent, match=r"_Echo was not sent: the WP tool still runs _Wait \(an earlier request"):
        tool.call("_Echo", {"text": "never sent"}, timeout=0.3)
    # The wait behind the earlier request is at most the timeout.
    assert time.monotonic() - started < 1.0
    assert issubclass(WpToolNotSent, TimeoutError)
    assert tool.call("ShowStatus")["status"] == "Success"
    # The tool never got the _Echo: a request whose timeout ended before it was sent never runs.
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait", "ShowStatus"]


def test_the_reply_has_its_whole_timeout_from_the_write_on(start_client, log_file):
    """Two waits, each at most the timeout: behind the earlier request, then for the reply from the write on. A call
    can so take more than its timeout, never a reply cut short by the wait before it."""
    tool = start_client()
    with pytest.raises(TimeoutError):
        tool.call("_Wait", {"seconds": 1.0}, timeout=0.1)
    started = time.monotonic()
    reply = tool.call("_Wait", {"seconds": 0.3}, timeout=1.0)
    took = time.monotonic() - started
    assert reply["data"]["message"] == "Waited 0.3 s"
    # About 0.9 s behind the first _Wait, then 0.3 s for its own: more than its timeout of 1 s, within twice it.
    assert 1.0 < took < 2.0
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait", "_Wait"]


def test_ctrl_c_before_the_line_is_written_leaves_nothing_in_flight(start_client, log_file, monkeypatch):
    """Ctrl+C between the claim of the request and its write (here: at the start of `_write_all`, before it marks the
    write as started): no later call may wait for a reply that never comes."""
    tool = start_client()
    real_write = wptool.client._write_all

    def interrupted(stream, data, request):
        monkeypatch.setattr(wptool.client, "_write_all", real_write)
        raise KeyboardInterrupt

    monkeypatch.setattr(wptool.client, "_write_all", interrupted)
    with pytest.raises(KeyboardInterrupt):
        tool.call("_Echo", {"text": "never written"})
    assert tool.call("ShowStatus", timeout=5)["status"] == "Success"
    assert [command for command, _, _ in requests_in_log(log_file)] == ["ShowStatus"]


class CutInput:
    """The standard input of the tool, whose next write is cut off by Ctrl+C after `send` of its bytes went out (all
    of them: `send=None`). As a Ctrl+C that comes while the line is written, or just after it."""

    def __init__(self, real, send=None):
        self.real = real
        self.send = send
        self.armed = True

    def write(self, data):
        if not self.armed:
            return self.real.write(data)
        self.armed = False
        data = bytes(data)
        self.real.write(data if self.send is None else data[:self.send])
        raise KeyboardInterrupt

    def __getattr__(self, name):
        return getattr(self.real, name)


def test_ctrl_c_just_after_the_line_went_out_keeps_the_request_in_flight(start_client, log_file):
    """The tool has the command: the next call is written only after its reply, and `WpToolNotSent` covers the time
    behind it (as after a timeout, finding 1 of the review of #421)."""
    tool = start_client()
    tool._proc.stdin = CutInput(tool._proc.stdin)
    with pytest.raises(KeyboardInterrupt):
        tool.call("_Wait", {"seconds": 1})
    with pytest.raises(WpToolNotSent, match="ShowStatus was not sent: the WP tool still runs _Wait"):
        tool.call("ShowStatus", timeout=0.2)
    assert tool.call("ShowStatus", timeout=10)["data"]["message"].startswith("Tool: wp-tool")
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait", "ShowStatus"]


def test_ctrl_c_halfway_through_a_line_ends_it_and_the_next_call_gets_its_own_reply(start_client, log_file, caplog):
    """Half a line in the pipe: the client ends it, the tool answers it with a 400 without id, which goes to the cut
    request and is dropped; the next call's line stays whole and gets its own reply."""
    tool = start_client()
    tool._proc.stdin = CutInput(tool._proc.stdin, send=12)
    with pytest.raises(KeyboardInterrupt):
        tool.call("_Echo", {"text": "cut off"})
    reply = tool.call("ShowStatus", timeout=10)
    assert reply["status"] == "Success" and reply["data"]["message"].startswith("Tool: wp-tool")
    assert "The WP tool could not read the request" in caplog.text
    assert "The late reply to _Echo" in caplog.text
    assert [command for command, _, _ in requests_in_log(log_file)] == ["ShowStatus"]


def test_a_timeout_of_zero_still_sends_and_then_waits_for_nothing(start_client, log_file):
    tool = start_client()
    with pytest.raises(TimeoutError):
        tool.call("_Wait", {"seconds": 0.5}, timeout=0)
    assert tool.call("ShowStatus")["status"] == "Success"
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait", "ShowStatus"]


# A tool that ends


def test_the_tool_killed_while_a_call_waits_raises_wp_tool_ended(start_client, log_file, monkeypatch):
    # The end of the output ends the wait at once; the watch of the process (after END_WAIT_S) is only a last guard.
    monkeypatch.setattr(wptool.client, "END_WAIT_S", 30.0)
    tool = start_client()
    pid = real_pid(tool)

    def kill():
        wait_for_log(log_file, "_Wait starts")
        kill_pid(pid)

    killer = threading.Thread(target=kill)
    killer.start()
    started = time.monotonic()
    with pytest.raises(WpToolEnded) as e:
        tool.call("_Wait", {"seconds": 30})
    killer.join()
    assert time.monotonic() - started < 15
    assert e.value.exit_code not in (None, 0)
    assert str(e.value) == f"The WP tool has ended (exit code {e.value.exit_code})"
    assert not tool.alive
    with pytest.raises(WpToolEnded):
        tool.call("ShowStatus")
    # close() tolerates a tool that has ended, and gives its exit code, also a second time.
    assert tool.close() == e.value.exit_code
    assert tool.close() == e.value.exit_code


def test_the_tool_ended_before_a_call(start_client):
    tool = start_client()
    pid = real_pid(tool)
    kill_pid(pid)
    assert wait_gone(pid)
    started = time.monotonic()
    with pytest.raises(WpToolEnded):
        tool.call("ShowStatus", timeout=20)
    assert time.monotonic() - started < 10


def test_a_tool_whose_output_ended_counts_as_ended_and_gets_nothing_more(start_client, tmp_path):
    """The output closed, the process runs on: no reply can come, so nothing more is written to it."""
    record = tmp_path / "record"
    # The base Python, not a venv's python.exe: on Windows that launcher keeps its own copy of the output pipe, so the
    # end of the output would come only with the end of the process. The fake needs only the standard library.
    python = getattr(sys, "_base_executable", sys.executable)
    tool = start_client(command=[python, str(FAKE_TOOL), "close-output", str(record)], config=None, mock=False)
    with pytest.raises(WpToolEnded):
        tool.call("ShowStatus", timeout=20)
    assert not tool.alive
    with pytest.raises(WpToolEnded):
        tool.call("ShowStatus", timeout=20)
    assert len(recorded(record)) == 1


def test_a_tool_that_ended_while_a_child_keeps_its_output_open(start_client, tmp_path):
    """The process has ended, but a child of it holds the pipe, so the end of the output never comes: the watch of the
    process ends the wait."""
    record = tmp_path / "record"
    tool = start_client(command=fake_command("exit-keep-pipe", record), config=None, mock=False)
    started = time.monotonic()
    try:
        with pytest.raises(WpToolEnded) as e:
            tool.call("ShowStatus", timeout=20)
        assert e.value.exit_code == 7
        assert time.monotonic() - started < 15
    finally:
        for line in recorded(record):
            if b"grandchild" in line and pid_alive(json.loads(line)["grandchild"]):
                kill_pid(json.loads(line)["grandchild"])


def test_a_tool_that_ends_at_a_request_without_a_reply(start_client, tmp_path):
    tool = start_client(command=fake_command("die-on-request", tmp_path / "record"), config=None, mock=False)
    with pytest.raises(WpToolEnded) as e:
        tool.call("ShowStatus")
    assert e.value.exit_code == 5


# The end


def test_close_returns_0_after_the_tool_gave_the_machine_back(start_client, log_file):
    tool = start_client()
    assert tool.call("Initialize")["status"] == "Success"
    assert tool.close() == 0
    assert not tool.alive
    assert calls_by_request(log_file)[-2] == ("Shutdown", ["local_mode()", "disconnect()"])
    assert "Connection to mock:0 closed" in log_file.read_text(encoding="utf-8")


def test_close_twice(start_client, log_file):
    tool = start_client()
    assert tool.close() == 0
    assert tool.close() == 0
    assert [command for command, _, _ in requests_in_log(log_file)] == ["Shutdown"]
    with pytest.raises(WpToolEnded, match=r"exit code 0"):
        tool.call("ShowStatus")


def test_the_context_manager_closes_the_tool_also_after_an_error(tmp_path, config_file, log_file):
    with open(tmp_path / "stderr.log", "wb") as stderr:
        with pytest.raises(ValueError):
            with WpToolClient(config_file, mock=True, cwd=tmp_path, env=tool_env(), stderr=stderr) as tool:
                tool.call("Initialize")
                raise ValueError("an error of the script")
    assert not tool.alive
    assert tool.close() == 0
    assert calls_by_request(log_file)[-2] == ("Shutdown", ["local_mode()", "disconnect()"])


SCRIPT = """
import logging, os, sys
from wptool.client import WpToolClient
logging.basicConfig(level=logging.INFO)
tool = WpToolClient(sys.argv[1], mock=True, stderr=open(sys.argv[2], "ab"))
assert tool.call("Initialize")["status"] == "Success"
print(tool.call("_Pid")["data"]["pid"], flush=True)
how = sys.argv[3]
if how == "exception":
    raise RuntimeError("the script fails")
if how == "os._exit":
    os._exit(0)
"""


@pytest.mark.parametrize("how, last", [("end", "Shutdown"), ("exception", "Shutdown"), ("os._exit", "<end>")])
def test_a_script_that_ends_without_close_still_ends_the_tool(tmp_path, config_file, log_file, how, last):
    """The atexit of the client closes the tool (Shutdown); a script that dies at once closes the pipe: the end of the
    input gives the machine back (#407, serve step 4)."""
    script = tmp_path / "script.py"
    script.write_text(SCRIPT, encoding="utf-8")
    done = subprocess.run(
        [sys.executable, str(script), str(config_file), str(tmp_path / "stderr.log"), how],
        cwd=tmp_path, env=tool_env(), capture_output=True, timeout=60,
    )
    assert done.returncode == (1 if how == "exception" else 0), done.stderr
    pid = int(done.stdout.split()[0])
    assert wait_gone(pid)
    requests = calls_by_request(log_file)
    if last == "Shutdown":
        assert requests[-2] == ("Shutdown", ["local_mode()", "disconnect()"])
        assert b"The script ends without close(): the WP tool is closed now" in done.stderr
    else:
        assert requests[-1] == ("<end>", ["local_mode()", "disconnect()"])
        assert "The end of the input: the tool ends" in log_file.read_text(encoding="utf-8")
    assert "Connection to mock:0 closed" in log_file.read_text(encoding="utf-8")


def test_a_wrong_command_raises_wp_tool_start_error(tmp_path):
    with pytest.raises(WpToolStartError, match="Cannot start the WP tool") as e:
        WpToolClient(command=["no-such-wptool-program-411"], cwd=tmp_path)
    assert e.value.exit_code is None
    with pytest.raises(WpToolStartError, match=r"The WP tool ended before it was ready \(exit code 0\)") as e:
        WpToolClient(command=[sys.executable, "-c", "pass"], cwd=tmp_path)
    assert e.value.exit_code == 0
    with pytest.raises(WpToolStartError, match=r"\(exit code 3\)"):
        WpToolClient(command=fake_command("die-before-ready", tmp_path / "record"), cwd=tmp_path)
    # A text would be split into its letters.
    with pytest.raises(TypeError, match="command is a list of words"):
        WpToolClient(command="wptool serve", cwd=tmp_path)


def test_no_ready_in_time_raises_and_ends_the_tool(tmp_path):
    started = time.monotonic()
    with pytest.raises(WpToolStartError, match=r"The WP tool was not ready within 1 s \(exit code") as e:
        WpToolClient(command=fake_command("never-ready", tmp_path / "record"), cwd=tmp_path, start_timeout=1)
    # The process was ended: it has an exit code.
    assert e.value.exit_code is not None
    assert time.monotonic() - started < 15


def test_cwd_is_the_working_directory_of_the_tool(tmp_path):
    """A relative config file and a relative log in it are those of `cwd`."""
    work = tmp_path / "work"
    work.mkdir()
    (work / "relative.yaml").write_text("log: relative.log\n", encoding="utf-8")
    with WpToolClient("relative.yaml", mock=True, cwd=work, env=tool_env(), stderr=subprocess.DEVNULL) as tool:
        assert tool.call("ShowStatus")["status"] == "Success"
    assert "command=ShowStatus" in (work / "relative.log").read_text(encoding="utf-8")


def test_a_wrong_config_of_the_tool_raises_wp_tool_start_error(tmp_path):
    bad = tmp_path / "bad.yaml"
    bad.write_text("machine: 5\n", encoding="utf-8")
    with pytest.raises(WpToolStartError, match=r"\(exit code 2\)"):
        WpToolClient(bad, mock=True, cwd=tmp_path, env=tool_env(), stderr=subprocess.DEVNULL)


# The lines


def test_the_request_line():
    line = _request_line("abc", "MoveChuckXY", {"x": 1.5, "y": -2, "position": "Relative", "text": "Zürich"})
    assert line.endswith(b"\n") and b"\r" not in line and line.count(b"\n") == 1
    line.decode("ascii")
    assert json.loads(line) == {"id": "abc", "command": "MoveChuckXY", "params": {"x": 1.5, "y": -2, "position": "Relative", "text": "Zürich"}}
    assert json.loads(_request_line("abc", "ShowStatus", None))["params"] == {}


@pytest.mark.parametrize("command, params, error", [
    ("MoveChuckXY", {"x": float("nan")}, ValueError),
    ("MoveChuckXY", {"x": float("inf")}, ValueError),
    ("MoveChuckXY", [("x", 1)], TypeError),
    ("MoveChuckXY", {1: 2}, TypeError),
    ("", {}, TypeError),
    (None, {}, TypeError),
    ("_Echo", {"options": {"x": object()}}, TypeError),
])
def test_a_request_that_is_not_json_is_refused_and_not_sent(start_client, tmp_path, command, params, error):
    """The tool would answer such a line without id (contract rule 5): the client refuses it before it sends."""
    record = tmp_path / "record"
    tool = start_client(command=fake_command("echo", record), config=None, mock=False)
    with pytest.raises(error):
        tool.call(command, params)
    assert recorded(record) == []
    assert tool.call("ShowStatus")["status"] == "Success"


def test_the_params_are_sent_as_given(start_client, tmp_path):
    record = tmp_path / "record"
    tool = start_client(command=fake_command("echo", record), config=None, mock=False)
    reply = tool.call("OpenProject", {"projectName": "P", "user": "user1"})
    assert reply["data"] == {"message": "OpenProject", "params": {"projectName": "P", "user": "user1"}}
    tool.call("ShowStatus")
    lines = recorded(record)
    assert [json.loads(line) for line in lines] == [
        {"id": reply["id"], "command": "OpenProject", "params": {"projectName": "P", "user": "user1"}},
        {"id": json.loads(lines[1])["id"], "command": "ShowStatus", "params": {}},
    ]
    assert all(line.endswith(b"}\n") for line in lines)


def test_lines_that_are_no_reply_of_the_request_are_dropped(start_client, tmp_path, caplog):
    events = []
    tool = start_client(command=fake_command("junk", tmp_path / "record"), config=None, mock=False, on_event=events.append)
    for n in range(3):
        reply = tool.call("_Echo", {"count": n})
        assert reply["status"] == "Success" and reply["data"]["params"] == {"count": n}
    errors = [record.getMessage() for record in caplog.records if record.levelno == logging.ERROR]
    assert sum("not JSON, dropped: this is not json" in text for text in errors) == 3
    assert sum("not a JSON object, dropped: [1, 2]" in text for text in errors) == 3
    assert sum("to no request in flight, dropped" in text and "no-such-request" in text for text in errors) == 3
    assert sum("neither an event nor a reply" in text for text in errors) == 3
    # An event of an unknown kind is passed on.
    assert [event["event"] for event in events].count("news") == 3


def test_a_reply_without_id_answers_the_request_in_flight(start_client, tmp_path, caplog):
    """The tool's answer to a line it could not read has no id; only one request is in flight, so it is that one's."""
    tool = start_client(command=fake_command("noid", tmp_path / "record"), config=None, mock=False)
    reply = tool.call("ShowStatus", timeout=10)
    assert reply == {"status": "Error", "error": {"code": 400, "message": "The line is not JSON: fake"}}
    assert "The WP tool could not read the request" in caplog.text
    # The next request is sent and answered: nothing waits for a reply that never comes.
    assert tool.call("ShowStatus", timeout=10)["error"]["code"] == 400
    assert len(recorded(tmp_path / "record")) == 2


# The error output


def test_the_error_output_is_inherited_by_default(tmp_path, config_file, capfd):
    with WpToolClient(config_file, mock=True, cwd=tmp_path, env=tool_env()) as tool:
        tool.call("ShowStatus")
    assert "command=ShowStatus" in capfd.readouterr().err


def test_an_error_output_without_a_file_gets_the_text_and_never_blocks_the_tool(tmp_path, config_file):
    """More text than a pipe holds (64 KiB): the client reads it all, and the tool is never blocked."""
    stream = io.StringIO()
    with WpToolClient(config_file, mock=True, cwd=tmp_path, env=tool_env(), stderr=stream) as tool:
        for _ in range(20):
            assert tool.call("_Print", {"text": "Zürich " + "x" * 20000}, timeout=20)["status"] == "Success"
    text = stream.getvalue()
    assert text.splitlines().count("Zürich " + "x" * 20000) == 20
    assert "command=Shutdown" in text


class BrokenTarget:
    """An error output whose every write fails."""

    def __init__(self):
        self.writes = 0

    def write(self, text):
        self.writes += 1
        raise OSError("the target of the error output is broken")


def test_the_error_output_is_still_read_when_its_target_fails(tmp_path, config_file, caplog):
    """Its text is dropped then, but the pipe is still read: more than 64 KiB of log never block the tool."""
    target = BrokenTarget()
    with WpToolClient(config_file, mock=True, cwd=tmp_path, env=tool_env(), stderr=target) as tool:
        for _ in range(10):
            assert tool.call("_Print", {"text": "x" * 20000}, timeout=20)["status"] == "Success"
    assert target.writes == 1
    assert "Cannot write the error output of the WP tool: the rest of it is dropped" in caplog.text
    assert tool.close() == 0


@pytest.mark.parametrize("stderr, error", [(subprocess.PIPE, ValueError), (subprocess.STDOUT, ValueError), (3.5, TypeError)])
def test_a_wrong_error_output_is_refused_before_the_start(tmp_path, stderr, error):
    with pytest.raises(error):
        WpToolClient(command=[sys.executable, str(FAKE_TOOL), "echo", str(tmp_path / "record")], stderr=stderr)
    assert not (tmp_path / "record").exists()


# The module


IMPORTS = """
import json, sys
before = set(sys.modules)
import {module}
print(json.dumps(sorted(set(sys.modules) - before)))
"""


@pytest.mark.parametrize("module, ours", [
    ("wptool.client", {"wptool", "wptool.client"}),
    ("wptool.compat", {"wptool", "wptool.client", "wptool.compat"}),
])
def test_the_module_imports_only_the_standard_library(tmp_path, module, ours):
    done = subprocess.run(
        [sys.executable, "-c", IMPORTS.format(module=module)], cwd=tmp_path, env=tool_env(), capture_output=True, timeout=60
    )
    assert done.returncode == 0, done.stderr
    loaded = set(json.loads(done.stdout))
    assert "yaml" not in loaded and "sentio_prober_control" not in loaded and "svt_wp_core" not in loaded
    assert {name for name in loaded if name.split(".")[0] == "wptool"} == ours
    outside = {name for name in loaded if name.split(".")[0] not in sys.stdlib_module_names and name.split(".")[0] != "wptool"}
    assert outside == set()
