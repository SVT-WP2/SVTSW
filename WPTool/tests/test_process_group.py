"""The tool runs in its own process group (#411): Ctrl+C reaches only the script, whose cleanup still runs through
the tool. In the same group the tool would end at the same moment, and the chuck could stay at contact.

Linux: SIGINT to the process group of the script, as a terminal sends it. Windows: a real Ctrl+C of a console
(GenerateConsoleCtrlEvent), in a hidden console of the script's own, with a control in which the tool is in the group
of the script. On both systems: the options of the start (a fake Popen), and Ctrl+C in the middle of a call
(`_thread.interrupt_main`, as Ctrl+C).
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys

import pytest
from client_steps import WINDOWS, requests_in_log, wait_for_log, wait_gone
from conftest import tool_env

import wptool.client
from wptool.client import WpToolClient, WpToolStartError
from wptool.modes import CTRL_C_TEXT


class FakePopen:
    seen: dict = {}

    def __init__(self, args, **kwargs):
        FakePopen.seen = {"args": args, **kwargs}
        raise OSError("not started: a test")


@pytest.mark.parametrize("platform", ["win32", "linux"])
def test_the_tool_is_started_in_its_own_process_group(monkeypatch, platform):
    monkeypatch.setattr(wptool.client.subprocess, "Popen", FakePopen)
    monkeypatch.setattr(sys, "platform", platform)
    with pytest.raises(WpToolStartError, match="not started: a test"):
        WpToolClient("wptool.yaml", mock=True)
    seen = FakePopen.seen
    if platform == "win32":
        assert seen["creationflags"] == 0x200  # CREATE_NEW_PROCESS_GROUP
        assert "start_new_session" not in seen
    else:
        assert seen["start_new_session"] is True
        assert "creationflags" not in seen
    assert seen["args"] == [sys.executable, "-m", "wptool", "serve", "--config", "wptool.yaml", "--mock", "--log-level", "INFO"]
    assert seen["stdin"] == seen["stdout"] == subprocess.PIPE and seen["stderr"] is None and seen["bufsize"] == 0


def test_the_flag_is_that_of_subprocess():
    if WINDOWS:
        assert wptool.client.CREATE_NEW_PROCESS_GROUP == subprocess.CREATE_NEW_PROCESS_GROUP


SCRIPT = """
import json, logging, sys, time
from wptool.client import WpToolClient
logging.basicConfig(level=logging.INFO)
tool = WpToolClient(sys.argv[1], mock=True, stderr=open(sys.argv[2], "ab"))
print(json.dumps({"pid": tool.call("_Pid")["data"]["pid"]}), flush=True)
assert tool.call("Initialize")["status"] == "Success"
try:
    print("ready", flush=True)
    if sys.argv[3] == "idle":
        time.sleep(60)
    elif sys.argv[3] == "call":
        tool.call("_Wait", {"seconds": 2})
    else:
        import _thread, threading
        threading.Timer(1.0, _thread.interrupt_main).start()
        started = time.monotonic()
        try:
            tool.call("_Wait", {"seconds": 3})
        finally:
            print(json.dumps({"interrupted_after": time.monotonic() - started}), flush=True)
    print("not interrupted", flush=True)
except KeyboardInterrupt:
    print("interrupted", flush=True)
finally:
    # The cleanup of the ITS3 script (its3_test_agent.py lines 1101-1121) runs through the tool.
    reply = tool.call("MoveChuckSeparation", timeout=30)
    print(json.dumps(reply), flush=True)
    print(json.dumps({"closed": tool.close()}), flush=True)
"""


def start_script(tmp_path, config_file, how):
    script = tmp_path / "script.py"
    script.write_text(SCRIPT, encoding="utf-8")
    # Its own session (Linux): the SIGINT of the test goes to the group of the script, as Ctrl+C in a terminal does.
    options = {} if WINDOWS else {"start_new_session": True}
    proc = subprocess.Popen(
        [sys.executable, str(script), str(config_file), str(tmp_path / "stderr.log"), how],
        cwd=tmp_path, env=tool_env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options,
    )
    first = proc.stdout.readline()
    assert first, proc.communicate(timeout=30)
    pid = json.loads(first)["pid"]
    assert proc.stdout.readline() == b"ready" + os.linesep.encode()
    return proc, pid


def finish_script(proc, pid, log_file, commands, late=False):
    out, err = proc.communicate(timeout=60)
    assert proc.returncode == 0, err
    lines = out.decode().splitlines()
    assert "interrupted" in lines, (lines, err)
    replies = [json.loads(line) for line in lines if line.startswith("{")]
    cleanup = next(reply for reply in replies if "status" in reply)
    assert cleanup["status"] == "Success", cleanup
    assert {"closed": 0} in replies
    assert wait_gone(pid)
    # The tool never saw the Ctrl+C: it ran the cleanup and ended with Shutdown.
    assert CTRL_C_TEXT not in log_file.read_text(encoding="utf-8")
    assert [(command, status) for command, _, status in requests_in_log(log_file)] == [(c, "Success") for c in commands]
    # The command that Ctrl+C cut off in the client ran to its end in the tool; its late reply was dropped.
    assert (b"The late reply to _Wait" in err) is late, err
    return replies


@pytest.mark.skipif(WINDOWS, reason="SIGINT to a process group: Linux (Windows: the console test)")
def test_sigint_reaches_the_script_and_not_the_tool(tmp_path, config_file, log_file):
    proc, pid = start_script(tmp_path, config_file, "idle")
    os.killpg(proc.pid, signal.SIGINT)
    finish_script(proc, pid, log_file, ["_Pid", "Initialize", "MoveChuckSeparation", "Shutdown"])


@pytest.mark.skipif(WINDOWS, reason="SIGINT to a process group: Linux (Windows: the console test)")
def test_sigint_while_a_call_waits_and_the_cleanup_runs_after_the_command(tmp_path, config_file, log_file):
    proc, pid = start_script(tmp_path, config_file, "call")
    wait_for_log(log_file, "_Wait starts")
    os.killpg(proc.pid, signal.SIGINT)
    # The tool ran _Wait to its end, then the cleanup.
    finish_script(proc, pid, log_file, ["_Pid", "Initialize", "_Wait", "MoveChuckSeparation", "Shutdown"], late=True)


def test_ctrl_c_while_a_call_waits_raises_at_once_and_the_tool_keeps_running(tmp_path, config_file, log_file):
    """Both systems: `_thread.interrupt_main` raises KeyboardInterrupt in the main thread as Ctrl+C does. The call
    waits in short steps, so it comes out within a fraction of a second, also on Windows."""
    proc, pid = start_script(tmp_path, config_file, "interrupt_main")
    replies = finish_script(proc, pid, log_file, ["_Pid", "Initialize", "_Wait", "MoveChuckSeparation", "Shutdown"], late=True)
    interrupted_after = next(reply["interrupted_after"] for reply in replies if "interrupted_after" in reply)
    assert 0.9 <= interrupted_after < 2.0


CONSOLE_SCRIPT = """
import ctypes, json, sys, time
import wptool.client
from wptool.client import WpToolClient
if sys.argv[3] == "same-group":
    # The control: the tool in the process group of the script, as without the option of the client.
    wptool.client._own_process_group = lambda: {}
results = open(sys.argv[4], "w", encoding="utf-8")
# A process started by a test runner may inherit "ignore Ctrl+C" (and pass it on to its children); a console of a
# person processes it. A new process group (the client's option) turns it off for the tool again.
ctypes.windll.kernel32.SetConsoleCtrlHandler(None, False)

def say(obj):
    results.write(json.dumps(obj) + "\\n")
    results.flush()

tool = WpToolClient(sys.argv[1], mock=True, stderr=open(sys.argv[2], "ab"))
assert tool.call("Initialize")["status"] == "Success"
try:
    # Ctrl+C in this console: every process attached to it gets it, as when a person presses Ctrl+C.
    ctypes.windll.kernel32.GenerateConsoleCtrlEvent(0, 0)
    time.sleep(30)
    say({"interrupted": False})
except KeyboardInterrupt:
    say({"interrupted": True})
finally:
    try:
        reply = tool.call("MoveChuckSeparation", timeout=30)
    except Exception as e:
        reply = {"exception": type(e).__name__}
    say({"cleanup": reply})
    say({"closed": tool.close()})
"""


@pytest.mark.skipif(not WINDOWS, reason="a Windows console")
@pytest.mark.parametrize("group", ["own-group", "same-group"])
def test_on_windows_ctrl_c_in_the_console_reaches_only_the_script(tmp_path, config_file, log_file, group):
    """A real Ctrl+C of a console (GenerateConsoleCtrlEvent to every process attached to it), in a console of its own
    for the script, hidden. With the group of the client the tool does not see it, and the cleanup runs through it.
    The control (`same-group`, the tool in the group of the script) shows that the test sees the difference: there
    the tool ends at the Ctrl+C, and the cleanup cannot run."""
    script = tmp_path / "console.py"
    script.write_text(CONSOLE_SCRIPT, encoding="utf-8")
    results = tmp_path / "results.jsonl"
    hidden = subprocess.STARTUPINFO()
    hidden.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    hidden.wShowWindow = 0  # SW_HIDE
    proc = subprocess.Popen(
        [sys.executable, str(script), str(config_file), str(tmp_path / "stderr.log"), group, str(results)],
        cwd=tmp_path, env=tool_env(), creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=hidden,
    )
    assert proc.wait(timeout=90) == 0
    lines = [json.loads(line) for line in results.read_text(encoding="utf-8").splitlines()]
    assert {"interrupted": True} in lines, lines
    cleanup = next(line["cleanup"] for line in lines if "cleanup" in line)
    text = log_file.read_text(encoding="utf-8")
    if group == "own-group":
        assert cleanup["status"] == "Success", cleanup
        assert {"closed": 0} in lines
        assert CTRL_C_TEXT not in text
        assert [command for command, _, _ in requests_in_log(log_file)] == ["Initialize", "MoveChuckSeparation", "Shutdown"]
    else:
        assert cleanup == {"exception": "WpToolEnded"}, cleanup
        assert CTRL_C_TEXT in text
