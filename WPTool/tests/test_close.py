"""close() of the client (#411): Shutdown first; a tool that still runs gets SIGTERM (Linux) or CTRL_BREAK_EVENT
(Windows), so that it gives the machine back itself (#408); only a tool that does not end then is killed.

On Windows a signal reaches Python only between two steps of Python code (#408): a command that sleeps ends first, so
the busy tool here waits 5 s there, not 60 s.
"""

from __future__ import annotations

import logging
import sys
import threading
import time
from pathlib import Path

import pytest
from client_steps import WINDOWS, fake_command, pid_alive, requests_in_log, wait_for_log, wait_gone
from conftest import calls_by_request, tool_env

import wptool.client
from wptool.client import WpToolClient

SIGNAL_NAME = "CTRL_BREAK_EVENT" if WINDOWS else "SIGTERM"
SIGNAL_CODE = 149 if WINDOWS else 143
BUSY_S = 5 if WINDOWS else 60
KILLED = "it is killed. SENTIO may be left in remote mode"


def warnings(caplog) -> str:
    return "\n".join(record.getMessage() for record in caplog.records if record.levelno >= logging.WARNING)


def test_a_busy_tool_gets_the_signal_gives_the_machine_back_and_ends(start_client, log_file, caplog):
    tool = start_client()
    assert tool.call("Initialize")["status"] == "Success"
    with pytest.raises(TimeoutError):
        tool.call("_Wait", {"seconds": BUSY_S}, timeout=0.5)
    wait_for_log(log_file, "_Wait starts")
    started = time.monotonic()
    code = tool.close(timeout=1)
    took = time.monotonic() - started
    assert code == SIGNAL_CODE
    assert not tool.alive
    # A second close() gives the same exit code, and sends nothing.
    assert tool.close() == SIGNAL_CODE
    # The tool gave the machine back itself, after the signal: local_mode(), then the close of the connection.
    assert calls_by_request(log_file)[-1] == ("<end>", ["local_mode()", "disconnect()"])
    text = log_file.read_text(encoding="utf-8")
    assert "Connection to mock:0 closed" in text
    assert f"the tool gives the machine back and ends (exit code {SIGNAL_CODE})" in text
    # The signal, and no kill.
    assert f"The WP tool did not end within 1 s: {SIGNAL_NAME} to it" in warnings(caplog)
    assert KILLED not in warnings(caplog)
    # Linux: the signal cuts the wait off; Windows: it ends after the wait of 5 s.
    assert took < (wptool.client.SIGNAL_WAIT_S + 2 if WINDOWS else 5)


def test_a_tool_that_ignores_the_signal_is_killed_with_a_warning(tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(wptool.client, "SIGNAL_WAIT_S", 1.0)
    events = []
    tool = WpToolClient(command=fake_command("silent", tmp_path / "record"), cwd=tmp_path, on_event=events.append)
    pid = events[0]["pid"]
    started = time.monotonic()
    code = tool.close(timeout=0.5)
    assert time.monotonic() - started < 10
    assert code not in (None, 0)
    text = warnings(caplog)
    assert "Shutdown of the WP tool: No reply to Shutdown within 0.5 s" in text
    assert f"The WP tool did not end within 0.5 s: {SIGNAL_NAME} to it" in text
    assert f"The WP tool did not end 1.0 s after the signal: {KILLED}" in text
    # The tool itself is gone, also when the python.exe of a venv is a launcher (Windows): the tree is killed.
    assert wait_gone(pid, timeout=10)


def test_a_wrapper_around_a_tool_that_ignores_the_signal_is_killed_with_the_tool(tmp_path, monkeypatch, caplog):
    """A `command` that starts the tool as its child and does not `exec` it (`sh -c` on Linux, `cmd /c` on Windows):
    the wrapper may end at the signal while the tool behind it does not; the kill reaches the tool too."""
    monkeypatch.setattr(wptool.client, "SIGNAL_WAIT_S", 1.0)
    fake = fake_command("silent", Path("record"))  # a relative record: no space in the line of cmd
    if WINDOWS:
        command = ["cmd", "/c", *fake]
    else:
        command = ["sh", "-c", '"$0" "$@"; echo ended >&2', *fake]
    events = []
    tool = WpToolClient(command=command, cwd=tmp_path, on_event=events.append)
    pid = events[0]["pid"]
    tool.close(timeout=0.5)
    assert wait_gone(pid, timeout=10)
    assert KILLED in warnings(caplog)


def test_close_while_a_request_runs_closes_the_input_and_the_tool_ends_after_it(start_client, log_file, caplog):
    """A request whose caller gave up still runs: a Shutdown would be read after it, so close() ends the input (contract
    rule 7), and the tool ends after the command, without a signal."""
    tool = start_client()
    assert tool.call("Initialize")["status"] == "Success"
    with pytest.raises(TimeoutError):
        tool.call("_Wait", {"seconds": 1}, timeout=0.2)
    assert tool.close(timeout=20) == 0
    assert [command for command, _, _ in requests_in_log(log_file)] == ["Initialize", "_Wait"]
    assert "The end of the input: the tool ends" in log_file.read_text(encoding="utf-8")
    assert calls_by_request(log_file)[-1] == ("<end>", ["local_mode()", "disconnect()"])
    assert warnings(caplog).count("The late reply to _Wait") == 1
    assert SIGNAL_NAME not in warnings(caplog)


def test_close_from_another_thread_while_a_call_waits(start_client, log_file):
    tool = start_client()
    replies = []
    caller = threading.Thread(target=lambda: replies.append(tool.call("_Wait", {"seconds": 1.5})))
    caller.start()
    wait_for_log(log_file, "_Wait starts")
    assert tool.close(timeout=20) == 0
    caller.join(timeout=20)
    # The call got its reply; then the tool read the end of its input.
    assert replies and replies[0]["data"]["message"] == "Waited 1.5 s"
    assert [command for command, _, _ in requests_in_log(log_file)] == ["_Wait"]
    assert "The end of the input: the tool ends" in log_file.read_text(encoding="utf-8")


def test_close_of_a_tool_that_ended_sends_nothing(start_client, tmp_path):
    record = tmp_path / "record"
    tool = start_client(command=fake_command("die-on-request", record), config=None, mock=False)
    with pytest.raises(wptool.client.WpToolEnded):
        tool.call("ShowStatus")
    assert tool.close() == 5
    assert len(record.read_bytes().splitlines()) == 1


@pytest.mark.skipif(WINDOWS, reason="a shell between the client and the tool: Linux")
def test_on_linux_the_signal_goes_to_the_whole_process_group(tmp_path, config_file, log_file):
    """A `command` that does not `exec` the tool: the signal reaches the tool too, not only the program started."""
    script = f'"{sys.executable}" -m wptool serve "$@"; echo ended >&2'
    with open(tmp_path / "stderr.log", "ab") as stderr:
        tool = WpToolClient(config_file, mock=True, command=["sh", "-c", script, "sh"], cwd=tmp_path, env=tool_env(), stderr=stderr)
        pid = tool.call("_Pid")["data"]["pid"]
        tool.call("Initialize")
        with pytest.raises(TimeoutError):
            tool.call("_Wait", {"seconds": 60}, timeout=0.5)
        wait_for_log(log_file, "_Wait starts")
        tool.close(timeout=1)
    assert wait_gone(pid, timeout=5)
    assert calls_by_request(log_file)[-1] == ("<end>", ["local_mode()", "disconnect()"])


def test_the_tool_and_its_launcher_are_gone_after_close(start_client):
    tool = start_client()
    pid = tool.call("_Pid")["data"]["pid"]
    launcher = tool._proc.pid
    assert tool.close() == 0
    assert wait_gone(pid) and not pid_alive(launcher)
