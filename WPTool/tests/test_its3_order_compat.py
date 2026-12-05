"""The command order of the ITS3 script through `wptool.compat` on the simulator (#411; the plan, "Done when").

The order of `tests/its3_steps.py` (#410), with `UserLogIn`, `ResetAgent`, `UserLogIn` at the start and `UserLogOut` at
the end as the script sends them, `user` and `waferAgentName` on every request, and the timeouts of the script's
helpers. Every reply reads as success for the script. The simulator's test hooks cannot be reached in a tool process,
so the precise move converges at once here; #410 tests the loop.

The last test runs the ITS3 script's own code (`ITS3TestAgent/its3_test_agent.py`: its `WPAgentClient` helpers and
the runner's init, die, project switch and cleanup) on the compat client, as #412 will: the tool must get exactly the
reference order. It is skipped in a copy of the repository without `ITS3TestAgent/`.
"""

from __future__ import annotations

import importlib.util
import inspect
import sys
import types
from pathlib import Path

import pytest
from client_steps import requests_in_log
from conftest import calls_by_request, tool_env
from its3_steps import BAM, BAM_DIE, CLEANUP, INIT, OFFSET_Y, ORDER, SEG, SEG_DIE, SWITCH_TO_SEG, USER, chip

from wptool.compat import WPAgentStyleClient

ITS3 = Path(__file__).resolve().parents[2] / "ITS3TestAgent"

# The timeouts that the helpers of the script's WPAgentClient give (its3_test_agent.py lines 212-323); 30 s otherwise.
TIMEOUTS = {"AutoFocus": 90.0, "RunPTPA": 600.0, "FindHome": 90.0, "AlignWafer": 90.0, "MoveChuckCenter": 90.0,
            "MoveChuckXYPrecise": 60.0, "InitProbing": 600.0}

STEPS = (
    # _wp_initialize (lines 497-524): the users first.
    [("UserLogIn", {}), ("ResetAgent", {}), ("UserLogIn", {})]
    + INIT
    + chip(BAM, BAM_DIE, precise_offset=(0.0, OFFSET_Y))
    + SWITCH_TO_SEG
    + chip(SEG, SEG_DIE)
    # The cleanup (lines 1101-1129) without Shutdown: close() sends it; UserLogOut last.
    + CLEANUP[:-1]
    + [("UserLogOut", {})]
)


def its3_reads_success(resp: dict) -> bool:
    return resp.get("status", "").lower() in ("success", "ok")


def check_the_tool_got_the_order(log_file):
    """The tool got exactly the reference order of #410 (Initialize first, Shutdown last), each request a Success,
    and each gave the machine back (D16)."""
    assert [(command, params) for command, params, _ in requests_in_log(log_file)] == ORDER
    assert {status for _, _, status in requests_in_log(log_file)} == {"Success"}
    requests = calls_by_request(log_file)
    assert [command for command, _ in requests] == [command for command, _ in ORDER] + ["<end>"]
    for command, calls in requests[:-2]:
        assert calls[-1] == "local_mode()", (command, calls)
    assert requests[-2] == ("Shutdown", ["local_mode()", "disconnect()"])


def test_the_steps_are_the_reference_order_with_the_users():
    assert CLEANUP[-1] == ("Shutdown", {})
    sent = [step for step in STEPS if step[0] not in WPAgentStyleClient.NOT_SENT]
    assert [("Initialize", {})] + sent + [("Shutdown", {})] == ORDER
    assert [command for command, _ in STEPS if command in WPAgentStyleClient.NOT_SENT] == ["UserLogIn", "ResetAgent", "UserLogIn", "UserLogOut"]


def test_the_its3_order_runs_through_compat(start_compat, log_file):
    wp = start_compat()
    # The script checks the listener first (line 504).
    assert wp.is_listener_alive(timeout=2.0) == (True, 0.0)
    replies = []
    for command, params in STEPS:
        resp = wp.send(command, {**params, **USER}, timeout=TIMEOUTS.get(command, 30.0))
        assert its3_reads_success(resp), (command, params, resp)
        assert resp["type"] == f"{command}Reply" and resp["error"]["code"] == 0
        replies.append((command, resp))
    assert wp.close() == 0
    check_the_tool_got_the_order(log_file)

    sent = [resp for command, resp in replies if command not in WPAgentStyleClient.NOT_SENT]
    # WPAgent's success text in error, the facts in data.
    for resp in sent:
        assert resp["error"]["message"] == resp["data"]["message"] and "facts" in resp["data"]
    precise = [resp["data"] for command, resp in replies if command == "MoveChuckXYPrecise"]
    assert len(precise) == 2 and all(data["reached"] is True and data["iterations"] == 0 for data in precise)
    contacts = [resp["data"]["facts"] for command, resp in replies if command == "MoveChuckContact"]
    assert [(facts["chuckZPositionState"], facts["cameraMountPoint"]) for facts in contacts] == [("In Contact", "Probing")] * 2
    dies = [resp["data"]["die"] for command, resp in replies if command == "MoveChuckRowColumn"]
    assert dies == [{**BAM_DIE, "subsite": 0}, {**SEG_DIE, "subsite": 0}]


def load_its3_script(monkeypatch) -> types.ModuleType:
    path = ITS3 / "its3_test_agent.py"
    if not path.is_file():
        pytest.skip(f"{path} is not in this copy of the repository")
    # The script imports the Kafka library and tqdm at its top; the code that runs here uses neither.
    kafka = types.ModuleType("confluent_kafka")
    kafka.Producer = kafka.Consumer = kafka.TopicPartition = object
    admin = types.ModuleType("confluent_kafka.admin")
    admin.AdminClient = object
    tqdm = types.ModuleType("tqdm")
    tqdm.tqdm = object
    for name, module in (("confluent_kafka", kafka), ("confluent_kafka.admin", admin), ("tqdm", tqdm)):
        monkeypatch.setitem(sys.modules, name, module)
    spec = importlib.util.spec_from_file_location("its3_test_agent_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def script_client_class(its3: types.ModuleType) -> type:
    """The switch of #412 in a few lines: the helpers of the script's WPAgentClient, as they are, on the compat
    client (its `send` and `is_listener_alive`)."""
    own = {"__init__", "send", "_wait_reply", "is_listener_alive"}
    helpers = {name: value for name, value in vars(its3.WPAgentClient).items() if inspect.isfunction(value) and name not in own}
    assert {"user_login", "reset_agent", "open_project", "apply_precise_offset", "revert_precise_offset", "go_to_die"} <= set(helpers)
    return type("ScriptClient", (WPAgentStyleClient,), {**helpers, "_pending_offset": None})


def test_the_its3_script_runs_its_order_through_compat(monkeypatch, tmp_path, config_file, log_file):
    its3 = load_its3_script(monkeypatch)
    cls = script_client_class(its3)
    config = {"mosaix_root": str(tmp_path), "wp_project_bam": BAM, "wp_project_seg": SEG, "re_enable_ptpa": True}
    runner = its3.ITS3Runner(config, tmp_path, "W00", dry_run=False)
    with open(tmp_path / "stderr.log", "ab") as stderr:
        wp = cls(config_file, mock=True, cwd=tmp_path, env=tool_env(), stderr=stderr)
        try:
            runner._wp = wp

            def sequence():
                # run_sequence (lines 1000-1094) for a BAM chip with the precise offset of ER2B_Pad, then a SEG chip.
                assert runner._wp_move_to_die(f"[{BAM_DIE['col']}, {BAM_DIE['row']}]", "BAM", True, (0.0, OFFSET_Y))
                assert wp.has_pending_offset()
                assert runner._change_wp_project("SEG", SEG)
                assert not wp.has_pending_offset()
                assert runner._wp_move_to_die(f"[{SEG_DIE['col']}, {SEG_DIE['row']}]", "SEG", True, None)

            # run() of the script: the init, the sequence, and its cleanup in a finally (lines 1097-1129). Only the
            # commands of the test system (mosaix) are left out.
            monkeypatch.setattr(runner, "run_initialization", runner._wp_initialize)
            monkeypatch.setattr(runner, "run_sequence", sequence)
            assert runner.run() == 0
        finally:
            assert wp.close() == 0
    check_the_tool_got_the_order(log_file)
