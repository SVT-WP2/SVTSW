"""E2E-C: the connection and the status, through `wptool serve`. The chuck does not move.

The test cases: WPTool/docs/e2e-tests.md.
"""

import json

import pytest

from e2e_support import area, facts_of, hint, message

# A documentation address (RFC 5737): never routed, so nothing answers there.
UNREACHABLE = "192.0.2.1"


def test_status_before_initialize(tool):
    """E2E-C01: ShowStatus before Initialize: not connected, no machine, no facts."""
    data = tool.step("ShowStatus")["data"]
    assert data["proberConnected"] is False
    assert data["machine"] is None
    assert "facts" not in data


def test_machine_command_without_connection(tool):
    """E2E-C02: a machine command before Initialize: 503, and nothing is sent."""
    reply = tool.step("GetChuckXY", expect=503)
    assert "run Initialize first" in message(reply)


def test_initialize(tool):
    """E2E-C03: Initialize connects to the machine of the config, and the reply has the facts. The record keeps the
    state that the last run left (step 2 of the checklist)."""
    reply = tool.step("Initialize")
    assert reply["data"]["message"].startswith("Initialized ")
    facts = facts_of(reply)
    assert facts is not None, "the reply of Initialize has no facts"
    tool.answer(f"The state at the start (what the last run left): Z hint {hint(facts)!r}, area {area(facts)!r}")


def test_status_with_facts(tool):
    """E2E-C04: ShowStatus when connected: the facts, and the Z hint and the area in the message."""
    reply = tool.step("ShowStatus")
    data = reply["data"]
    assert data["proberConnected"] is True
    facts = facts_of(reply)
    assert facts is not None
    assert f"| Chuck: {hint(facts)} | Area: {area(facts)}" in data["message"]


def test_status_without_facts(tool):
    """E2E-C05: ShowStatus {facts: false}: the connection only, nothing sent to SENTIO (#426)."""
    data = tool.step("ShowStatus", {"facts": False})["data"]
    assert data["proberConnected"] is True
    assert "facts" not in data


def test_local_mode(tool):
    """E2E-C06: LocalMode reads the facts; SENTIO is given back after it (its screen is free again)."""
    reply = tool.step("LocalMode")
    assert facts_of(reply) is not None


def test_chuck_position(tool):
    """E2E-C07: GetChuckPosition gives the Z hint of the facts, and no facts of its own."""
    facts = tool.status()
    data = tool.step("GetChuckPosition")["data"]
    assert "facts" not in data
    assert data["chuckPosition"] == hint(facts)


def test_chuck_xy(tool):
    """E2E-C08: GetChuckXY gives the x and y of the facts (step 6 of the checklist)."""
    facts = tool.status()
    x, y = tool.xy()
    tool.check(abs(x - facts["x"]) <= 1.0 and abs(y - facts["y"]) <= 1.0,
               f"GetChuckXY gives x={x}, y={y}; ShowStatus gave x={facts['x']}, y={facts['y']}")


def test_initialize_when_connected(tool):
    """E2E-C09: Initialize when connected: nothing changes."""
    reply = tool.step("Initialize")
    assert reply["data"]["message"].startswith("Already connected to ")


def test_initialize_force(tool):
    """E2E-C10: Initialize force=true connects again (WPAgent's ReconnectProber); the new connection works."""
    reply = tool.step("Initialize", {"force": True})
    assert reply["data"]["message"].startswith("Initialized ")
    assert tool.connected()
    tool.step("GetChuckPosition")


@pytest.mark.machine_only
def test_initialize_unreachable_keeps_the_connection(tool, settings):
    """E2E-C11: Initialize of a machine that does not answer: 503, and the live connection is kept."""
    reply = tool.step("Initialize", {"address": UNREACHABLE, "port": settings.port}, expect=503)
    assert "is not reachable" in message(reply)
    data = tool.step("ShowStatus", {"facts": False})["data"]
    assert data["proberConnected"] is True
    assert data["machine"]["address"] != UNREACHABLE
    tool.step("GetChuckPosition")


@pytest.mark.machine_only
def test_second_tool_is_refused(tool, modes):
    """E2E-C12: a second wptool on this computer gets 409 from the lock (D20), and sends nothing to the machine."""
    done = modes.run("a second wptool while connected", ["call", *modes.options(), "LocalMode"])
    assert done.exit_code == 1, f"exit code {done.exit_code}: {done.stdout}"
    reply = json.loads(done.stdout.strip().splitlines()[-1])
    assert reply["error"]["code"] == 409
    assert "is used by another wptool" in reply["error"]["message"]
    assert tool.connected()


def test_disconnect(tool):
    """E2E-C13: Disconnect gives the machine back and closes the connection; the tool keeps running."""
    reply = tool.step("Disconnect")
    assert reply["data"]["message"].startswith("Disconnected from ")
    assert not tool.connected()


def test_command_after_disconnect(tool):
    """E2E-C14: a machine command after Disconnect: 503."""
    tool.step("GetChuckPosition", expect=503)


def test_disconnect_when_not_connected(tool):
    """E2E-C15: Disconnect without a connection: `Not connected`."""
    assert tool.step("Disconnect")["data"]["message"] == "Not connected"


def test_initialize_after_disconnect(tool):
    """E2E-C16: Initialize after Disconnect connects again."""
    tool.step("Initialize")
    assert tool.connected()


def test_shutdown(tool, modes):
    """E2E-C17: Shutdown while connected: its reply, the tool ends with 0, and the machine is free (a new tool connects)."""
    reply = tool.step("Shutdown")
    assert reply["data"]["message"] == "Shutting down"
    assert tool.client.close() == 0
    done = modes.run("a new wptool after Shutdown", ["call", *modes.options(), "LocalMode"])
    assert done.exit_code == 0, f"exit code {done.exit_code}: {done.stdout}"
