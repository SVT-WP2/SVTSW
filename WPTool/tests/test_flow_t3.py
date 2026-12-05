"""The flow of #409 on the simulator, from Initialize to Disconnect: through the engine with the facts after each step,
typed in `wptool shell --mock`, and as a file of `wptool run --mock`. And the same requests through call, run and
serve give the same replies (D10)."""

import json

import pytest

from conftest import run_tool, write_config
from machine_steps import BAM, SEG, execute, only_the_connection
from wptool.engine import Engine
from wptool.simulator import CONTACT_HEIGHT_UM, DIE_PITCH_UM, FIND_HOME_SHIFT_UM, HOME_XY, PTPA_SHIFT_UM, SEPARATION_GAP_UM

# A SEG label of the ER2 map: SEG3 is the die (0, -1) of the MOSAIX project.
LABEL, LABEL_DIE = "SEG3", (0, -1)

FLOW = [
    ("Initialize", {}),
    ("OpenProject", {"projectName": SEG, "waferOrientation": "West", "probeCardOrientation": "West"}),
    ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}),
    ("MoveChuckRowColumn", {"label": LABEL, "projectName": SEG}),
    ("SetPTPA", {"enable": True}),
    ("RunPTPA", {}),
    ("MoveChuckWide", {}),
    ("MoveChuckContact", {}),
    ("MoveChuckSeparation", {}),
    ("MoveChuckOffAxis", {}),
    ("MoveChuckHome", {}),
    ("Disconnect", {}),
]

FLOW_LINES = [
    "Initialize",
    f"OpenProject projectName={SEG} waferOrientation=West probeCardOrientation=West",
    f"InitProbing projectName={SEG} alignmentProject={BAM}",
    f"MoveChuckRowColumn label={LABEL} projectName={SEG}",
    "SetPTPA enable=true",
    "RunPTPA",
    "MoveChuckWide",
    "MoveChuckContact",
    "MoveChuckSeparation",
    "MoveChuckOffAxis",
    "MoveChuckHome",
    "Disconnect",
]


def _die_xy(col, row):
    return HOME_XY[0] + col * DIE_PITCH_UM[0], HOME_XY[1] + row * DIE_PITCH_UM[1]


def test_the_flow_through_the_engine_with_the_facts_after_each_step(mock_config):
    engine = Engine(mock_config)
    sim = engine.connection.simulator
    try:
        replies = {}
        for command, params in FLOW:
            reply = execute(engine, command, **params)
            assert reply.ok, (command, reply)
            replies.setdefault(command, []).append(reply.data)
            # Every machine reply but Disconnect has the facts; local_mode() is the last call of each request.
            if command != "Disconnect":
                assert sim.calls[-1] == ("local_mode", ()), command
            only_the_connection(engine)

        def facts(command, n=0):
            return replies[command][n]["facts"]

        def place(command):
            f = facts(command)
            return f["chuckZPositionState"], f["cameraMountPoint"], (f["waferMapDiePosition"]["colIndex"], f["waferMapDiePosition"]["rowIndex"])

        # Initialize: separated in the off-axis area, no project yet.
        assert place("Initialize") == ("In Default", "OffAxisCamera", (0, 0))
        assert facts("Initialize")["projectName"] == ""
        # OpenProject: checked, and SENTIO reports the project.
        assert replies["OpenProject"][0]["orientationChecked"] is True
        assert facts("OpenProject")["projectName"] == SEG
        # InitProbing: aligned on die (-1, 1) of the BAM project, then home found with the SEG project open again.
        assert place("InitProbing") == ("In Separation", "Probing", (-1, 1))
        aligned_xy = _die_xy(-1, 1)
        assert (facts("InitProbing")["x"], facts("InitProbing")["y"]) == pytest.approx(
            (aligned_xy[0] + FIND_HOME_SHIFT_UM[0], aligned_xy[1] + FIND_HOME_SHIFT_UM[1])
        )
        assert facts("InitProbing")["projectName"] == SEG
        # The label move: the off-axis area first, then the die of the SEG map.
        assert place("MoveChuckRowColumn") == ("In Default", "OffAxisCamera", LABEL_DIE)
        assert (facts("MoveChuckRowColumn")["x"], facts("MoveChuckRowColumn")["y"]) == pytest.approx(_die_xy(*LABEL_DIE))
        assert replies["MoveChuckRowColumn"][0]["die"] == {"col": LABEL_DIE[0], "row": LABEL_DIE[1], "subsite": 0}
        # PTPA at separation in the off-axis area; RunPTPA corrects X, Y and the contact height.
        assert place("SetPTPA") == ("In Default", "OffAxisCamera", LABEL_DIE)
        assert sim.ptpa_enabled
        ptpa = replies["RunPTPA"][0]
        assert ptpa["correction"] == pytest.approx({"dx": PTPA_SHIFT_UM[0], "dy": PTPA_SHIFT_UM[1], "dz": PTPA_SHIFT_UM[2]})
        assert place("RunPTPA") == ("In Default", "OffAxisCamera", LABEL_DIE)
        # Wide: the probing area, at separation; then contact there, at the contact height.
        assert place("MoveChuckWide") == ("In Separation", "Probing", LABEL_DIE)
        assert place("MoveChuckContact") == ("In Contact", "Probing", LABEL_DIE)
        contact_height = CONTACT_HEIGHT_UM + FIND_HOME_SHIFT_UM[2] + PTPA_SHIFT_UM[2]
        assert facts("MoveChuckContact")["z"] == pytest.approx(contact_height)
        assert place("MoveChuckSeparation") == ("In Separation", "Probing", LABEL_DIE)
        assert facts("MoveChuckSeparation")["z"] == pytest.approx(contact_height - SEPARATION_GAP_UM)
        assert place("MoveChuckOffAxis") == ("In Default", "OffAxisCamera", LABEL_DIE)
        assert place("MoveChuckHome")[:2] == ("In Separation", "Probing")
        assert (facts("MoveChuckHome")["x"], facts("MoveChuckHome")["y"]) == HOME_XY
        assert replies["Disconnect"][0] == {"message": "Disconnected from mock:0"}
        assert sim.calls[-2:] == [("local_mode", ()), ("disconnect", ())]
    finally:
        engine.connection.close()


def test_the_flow_typed_in_wptool_shell_mock(tmp_path, log_file):
    config = write_config(tmp_path / "shell.json", log_file)
    stdin = ("\n".join(FLOW_LINES + ["exit"]) + "\n").encode("utf-8")
    result = run_tool(["shell", "--mock", "--config", str(config)], cwd=tmp_path, stdin=stdin)
    assert result.returncode == 0, result.stderr
    out = result.stdout.decode("utf-8", "replace")
    replies = [line.split("wptool> ")[-1] for line in out.splitlines() if "OK " in line or "ERROR " in line]
    replies = [line for line in replies if line.startswith(("OK ", "ERROR "))]
    assert [line.split(" ", 1)[0] for line in replies] == ["OK"] * (len(FLOW_LINES) + 1), out
    assert any(line.startswith(f"OK Moved to die '{LABEL}' (col=0, row=-1)") for line in replies)
    assert "OK Probe station is in contact" in replies


def test_the_flow_as_a_file_of_wptool_run_mock(tmp_path, log_file):
    config = write_config(tmp_path / "run.json", log_file)
    flow = tmp_path / "flow.yaml"
    flow.write_text("\n".join(f"- {line}" for line in FLOW_LINES) + "\n", encoding="utf-8")
    result = run_tool(["run", str(flow), "--mock", "--config", str(config)], cwd=tmp_path)
    assert result.returncode == 0, result.stdout.decode("utf-8", "replace") + result.stderr.decode("utf-8", "replace")
    out = result.stdout.decode("utf-8", "replace")
    assert f"[{len(FLOW_LINES)}/{len(FLOW_LINES)}] Disconnect" in out


def test_the_flow_imports_nothing_of_wpagent_and_no_kafka(tmp_path):
    """Done when of #409: no command of the ticket imports anything from WPAgent/, nor a Kafka library. The flow runs in
    its own process (a label move too, so the die maps of the shared package are imported), then the modules are read."""
    import subprocess
    import sys

    from conftest import TIMEOUT_S, tool_env

    code = (
        "import json, sys\n"
        # As cli.main: the die maps print an emoji, and the streams of the test processes are ASCII.
        "from wptool.logs import use_utf8\n"
        "use_utf8()\n"
        "from wptool.config import Config\n"
        "from wptool.engine import Engine, Request\n"
        "engine = Engine(Config(log='x.log', mock=True))\n"
        f"flow = json.loads({json.dumps(json.dumps(FLOW))})\n"
        "statuses = [engine.execute(Request(command=c, params=p)).status for c, p in flow]\n"
        "files = [str(getattr(m, '__file__', None) or '') for m in list(sys.modules.values())]\n"
        "wpagent = sorted(f for f in files if 'WPAgent' in f.replace('\\\\', '/').split('/'))\n"
        "kafka = sorted(name for name in sys.modules if 'kafka' in name.lower())\n"
        "print(json.dumps([statuses, wpagent, kafka, 'svt_wp_core.utilities.WPDieMaps' in sys.modules]))\n"
    )
    result = subprocess.run([sys.executable, "-c", code], cwd=tmp_path, capture_output=True, env=tool_env(), timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    statuses, wpagent, kafka, die_maps = json.loads(result.stdout.decode("utf-8").strip().splitlines()[-1])
    assert statuses == ["Success"] * len(FLOW)
    assert wpagent == [] and kafka == []
    assert die_maps is True


# The same request in every mode (D10): single requests on a fresh simulator (each call --mock has its own).

CASES = [
    ("OpenProject", {"projectName": SEG, "waferOrientation": "west", "probeCardOrientation": "West"}),
    ("OpenProject", {"projectName": SEG, "waferOrientation": "East", "probeCardOrientation": "West"}),
    ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}),
    ("MoveChuckContact", {}),
    ("MoveChuckRowColumn", {"col": -2, "row": 3}),
    ("MoveChuckRowColumn", {"label": LABEL}),
    ("RunPTPA", {}),
    ("GetChuckPosition", {}),
]
# The cases that the precheck of their command refuses (#410), with the text: run stops before step 1 (exit code 2).
PRECHECKED = {
    1: "Wafer orientation mismatch: Project 'ER2_MOSAIX_Vertical_V0_NotchW_ArrowW' requires wafer in West orientation, but "
       "wafer is loaded in East orientation. Please reload wafer with correct orientation.",
    5: "A label needs projectName: the die map is the one of the project's wafer type, and the tool remembers no open "
       "project",
}


def _words(params):
    return [f"{key}={value}" for key, value in params.items()]


@pytest.mark.parametrize("case", range(len(CASES)), ids=[f"{c}{p or ''}" for c, p in CASES])
def test_call_run_and_serve_give_the_same_reply(tmp_path, log_file, serve_tool, case):
    command, params = CASES[case]
    config = write_config(tmp_path / "config.json", log_file)
    called = run_tool(["call", "--mock", "--config", str(config), command, *_words(params)], cwd=tmp_path)
    assert called.returncode in (0, 1), called.stderr
    from_call = json.loads(called.stdout.decode("utf-8"))

    steps = tmp_path / "steps.json"
    steps.write_text(json.dumps(["Initialize", {"command": command, "params": params}]), encoding="utf-8")
    ran = run_tool(["run", str(steps), "--mock", "--config", str(config)], cwd=tmp_path)
    # A request that its precheck refuses (#410) stops run before step 1: exit code 2, no step runs.
    prechecked = PRECHECKED.get(case)
    assert ran.returncode == 2 if prechecked else ran.returncode in (0, 1), ran.stderr

    serve = serve_tool("--mock", config=config)
    serve.read()
    serve.read()
    assert serve.request({"id": "1", "command": "Initialize"})["status"] == "Success"
    serve.read()  # the status event of the connect
    serve.send({"id": "2", "command": command, "params": params})
    while "event" in (line := serve.read()):
        pass
    from_serve = {key: value for key, value in line.items() if key != "id"}
    serve.close_input()
    assert serve.wait() == 0
    assert from_call == from_serve, command
    # run prints the reply for people: its message or error is the same.
    text = ran.stdout.decode("utf-8", "replace")
    if prechecked:
        assert from_serve["error"] == {"code": 400, "message": prechecked}
        assert f"run: step 2 ({json.dumps({'command': command, 'params': params})}): {from_serve['error']['message']}" in (
            ran.stderr.decode("utf-8", "replace")
        )
        assert "[1/2]" not in text
    elif from_serve["status"] == "Success":
        assert f"OK {from_serve['data']['message']}" in text
    else:
        assert f"ERROR {from_serve['error']['code']}: {from_serve['error']['message']}" in text
