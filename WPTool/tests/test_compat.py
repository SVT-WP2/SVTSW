"""wptool.compat (#411): `send()` gives the replies in the shape of WPAgent's Kafka replies, which the ITS3 script
reads (`status.lower()` in `success`, `ok`; on a failure it logs `resp.get("output", resp)`).

The shapes: `WPAgent/utilities/WPResponseBuilder.py` lines 70-87 (`success`, `error`), `WPMessagesStatus.py`
(`UnexpectedError`), and the timeout reply of `WPAgentClient.send` (`ITS3TestAgent/its3_test_agent.py` lines 205-206).
"""

from __future__ import annotations

import inspect
import json
import logging

import pytest
from client_steps import fake_command, kill_pid, recorded, requests_in_log, wait_gone
from conftest import tool_env

import wptool.client
import wptool.compat
from wptool.client import WpToolStartError
from wptool.compat import WPAgentStyleClient

# The data that the compat client makes itself: the connection, without the address of the machine.
CONNECTED = {"proberConnected": True}
USER = {"user": "user1", "waferAgentName": "WPMIT"}


def its3_reads_success(resp: dict) -> bool:
    """How the ITS3 script reads a reply (its3_test_agent.py, every `send` of the runner)."""
    return resp.get("status", "").lower() in ("success", "ok")


def settled(wp: WPAgentStyleClient) -> None:
    """A reply after the status event of Initialize: the client has read that event."""
    assert wp.send("ShowStatus")["status"] == "Success"


@pytest.mark.parametrize("command", sorted(WPAgentStyleClient.NOT_SENT))
def test_the_user_and_agent_commands_are_not_sent(start_compat, log_file, caplog, command):
    caplog.set_level(logging.INFO, logger="wptool.compat")
    wp = start_compat()
    settled(wp)
    resp = wp.send(command, dict(USER))
    message = f"{command} not sent: the WP tool has no users or agent state"
    assert resp == {"status": "Success", "type": f"{command}Reply", "data": CONNECTED, "error": {"code": 0, "message": message}}
    # The status of the tool has the address (here "mock"); this reply has not.
    assert wp.client.status["machine"] == {"address": "mock", "port": 0} and "mock" not in json.dumps(resp)
    assert its3_reads_success(resp)
    assert message in [record.getMessage() for record in caplog.records if record.levelno == logging.INFO]
    # The tool's log has no line for it.
    assert [c for c, _, _ in requests_in_log(log_file)] == ["Initialize", "ShowStatus"]


def test_the_list_of_the_commands_that_are_not_sent():
    assert WPAgentStyleClient.NOT_SENT == {"UserLogIn", "UserLogOut", "ResetAgent", "TestingLock", "TestingUnlock"}


def test_a_success_reply(start_compat):
    wp = start_compat()
    resp = wp.send("MoveChuckSeparation", dict(USER))
    assert set(resp) == {"status", "type", "data", "error"}
    assert resp["status"] == "Success" and resp["type"] == "MoveChuckSeparationReply"
    # The data of the tool's reply, with its facts; WPAgent's success text in error, with the code 0.
    assert resp["data"]["message"] == "Probe station is in separation"
    assert resp["data"]["facts"]["cameraMountPoint"] == "OffAxisCamera" and resp["data"]["facts"]["errors"] == []
    assert resp["error"] == {"code": 0, "message": "Probe station is in separation"}
    assert its3_reads_success(resp)


def test_user_and_wafer_agent_name_are_removed_and_nothing_else(start_compat, tmp_path):
    record = tmp_path / "record"
    wp = start_compat(command=fake_command("echo", record), config=None, mock=False)
    params = {"projectName": "P", "x": 1.5, **USER}
    resp = wp.send("OpenProject", params)
    assert resp["data"]["params"] == {"projectName": "P", "x": 1.5}
    # The caller's dict is not changed.
    assert params == {"projectName": "P", "x": 1.5, **USER}
    sent = [json.loads(line) for line in recorded(record)]
    assert [(line["command"], line["params"]) for line in sent] == [("Initialize", {}), ("OpenProject", {"projectName": "P", "x": 1.5})]


@pytest.mark.parametrize("command, params, code, message", [
    ("_Fail", {"code": 409}, 409, "Refused on purpose with 409"),
    ("MoveChuckXY", {"x": "far", "y": 0, "position": "Relative"}, 400, "Invalid type for 'x': expected number"),
    ("MoveChuckAsic", {"asicId": 5}, 404, "MoveChuckAsic is not in the WP tool yet: use WPAgent (step 2 of the WP tool plan)."),
])
def test_an_error_reply(start_compat, command, params, code, message):
    wp = start_compat()
    settled(wp)
    resp = wp.send(command, {**params, **USER})
    assert resp == {"status": "UnexpectedError", "type": f"{command}Reply", "data": CONNECTED, "error": {"code": code, "message": message}}
    assert "mock" not in json.dumps(resp["data"])
    assert not its3_reads_success(resp)


def test_a_timeout_reply_says_whether_the_command_was_sent(start_compat, log_file):
    """The status of the ITS3 client's timeout reply, with the text of the client and `sent`: a script that stores a
    precise offset before it sends must know whether the move was sent at all."""
    wp = start_compat()
    resp = wp.send("_Wait", {"seconds": 1}, timeout=0.3)
    assert resp == {
        "status": "timeout",
        "output": "No reply to _Wait within 0.3 s: the WP tool still runs it; the next request is sent after its reply",
        "sent": True,
    }
    assert not its3_reads_success(resp)
    resp = wp.send("MoveChuckXYPrecise", {"x": 0, "y": 10, "position": "Relative", **USER}, timeout=0.2)
    assert resp["status"] == "timeout" and resp["sent"] is False and set(resp) == {"status", "output", "sent"}
    assert resp["output"].startswith("MoveChuckXYPrecise was not sent: the WP tool still runs _Wait (an earlier request")
    assert not its3_reads_success(resp)
    # The next command gets its own reply, after the command that still ran; the move never reached the tool.
    assert wp.send("ShowStatus")["data"]["message"].startswith("Tool: wp-tool")
    assert [c for c, _, _ in requests_in_log(log_file)] == ["Initialize", "_Wait", "ShowStatus"]


def test_the_default_timeout_is_that_of_the_its3_client():
    assert inspect.signature(WPAgentStyleClient.send).parameters["timeout"].default == 30.0


def test_a_tool_that_has_ended(start_compat):
    wp = start_compat()
    pid = wp.send("_Pid")["data"]["pid"]
    kill_pid(pid)
    assert wait_gone(pid)
    resp = wp.send("MoveChuckSeparation", dict(USER))
    # close() of a tool that has ended gives its exit code.
    code = wp.client.close()
    assert resp == {
        "status": "UnexpectedError",
        "type": "MoveChuckSeparationReply",
        "data": None,
        "error": {"code": 503, "message": f"The WP tool has ended (exit code {code})"},
    }
    assert not its3_reads_success(resp)
    assert wp.is_listener_alive() == (False, float("inf"))


def test_is_listener_alive_before_and_after_close(start_compat, log_file):
    wp = start_compat()
    assert wp.is_listener_alive() == (True, 0.0)
    assert wp.is_listener_alive(timeout=2.0) == (True, 0.0)
    assert wp.close() == 0
    assert wp.is_listener_alive() == (False, float("inf"))
    assert wp.close() == 0
    assert [c for c, _, _ in requests_in_log(log_file)] == ["Initialize", "Shutdown"]


def test_without_initialize_the_listener_is_alive_only_after_an_initialize(start_compat, log_file):
    wp = start_compat(initialize=False)
    assert wp.is_listener_alive() == (False, float("inf"))
    assert requests_in_log(log_file) == []
    assert wp.send("Initialize")["status"] == "Success"
    assert wp.is_listener_alive() == (True, 0.0)


def test_the_parameters_of_initialize(start_compat, log_file):
    wp = start_compat(initialize_params={"address": "192.0.2.10", "port": 35555})
    assert wp.is_listener_alive() == (True, 0.0)
    assert requests_in_log(log_file)[0] == ("Initialize", {"address": "192.0.2.10", "port": 35555}, "Success")


def test_a_failed_initialize_closes_the_tool_and_raises(tmp_path, config_file, log_file):
    """No address and no --mock: Initialize fails, the tool ends, nothing is left running."""
    with open(tmp_path / "stderr.log", "ab") as stderr:
        with pytest.raises(WpToolStartError, match=r"Initialize of the WP tool failed: 400 ") as e:
            WPAgentStyleClient(config_file, cwd=tmp_path, env=tool_env(), stderr=stderr)
    assert e.value.exit_code == 0
    assert [c for c, _, _ in requests_in_log(log_file)] == ["Initialize", "Shutdown"]


def test_a_tool_that_ends_during_initialize(tmp_path):
    with pytest.raises(WpToolStartError, match=r"The WP tool ended during Initialize \(exit code 5\)") as e:
        WPAgentStyleClient(command=fake_command("die-on-request", tmp_path / "record"), cwd=tmp_path)
    assert e.value.exit_code == 5


def test_an_initialize_without_a_reply_closes_the_tool_and_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(wptool.client, "SIGNAL_WAIT_S", 0.5)
    monkeypatch.setattr(wptool.compat, "CLOSE_TIMEOUT_S", 0.5)
    events = []
    with pytest.raises(WpToolStartError, match=r"Initialize of the WP tool: No reply to Initialize within 0.3 s") as e:
        WPAgentStyleClient(command=fake_command("silent", tmp_path / "record"), cwd=tmp_path, initialize_timeout=0.3,
                           on_event=events.append)
    assert e.value.exit_code not in (None, 0)
    assert wait_gone(events[0]["pid"], timeout=10)


def test_the_context_manager(start_compat, log_file):
    with start_compat() as wp:
        assert wp.send("MoveChuckSeparation")["status"] == "Success"
    assert wp.is_listener_alive() == (False, float("inf"))
    assert [c for c, _, _ in requests_in_log(log_file)] == ["Initialize", "MoveChuckSeparation", "Shutdown"]


def test_the_client_below_gives_the_replies_of_the_tool(start_compat):
    wp = start_compat()
    reply = wp.client.call("ShowStatus")
    assert set(reply) == {"id", "status", "data"}
