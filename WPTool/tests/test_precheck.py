"""The precheck of a command (#410): the rules of a request that ask nothing of the machine, run by `validate`.

So `run` refuses a file with a wrong step before step 1 (exit code 2), `call` refuses such a request without a
connect, and the engine refuses it with its own 400 before the separation check, also at contact (it answered the 409
of the separation check before). The precheck gets only the parameters, never the context: it cannot reach the
machine (the registry refuses one that would take more).
"""

import inspect
import json

import pytest

from conftest import machine_calls, run_tool, write_config
from machine_steps import BAM, SEG, connected, execute
from wptool.engine import Request, validate
from wptool.modes.run import run_file
from wptool.registry import REGISTRY, Param
from wptool.replies import ToolError

WRONG_ORIENTATION = (
    f"Wafer orientation mismatch: Project '{SEG}' requires wafer in West orientation, but wafer is loaded in East "
    "orientation. Please reload wafer with correct orientation."
)
NO_PROJECT = "A label needs projectName: the die map is the one of the project's wafer type, and the tool remembers no open project"

# (a step that its precheck refuses, the start of the 400 message)
REFUSED = [
    (f"MoveChuckRowColumn label=SEG42 projectName={SEG}", f"Unknown ER2 die 'SEG42' (project '{SEG}')"),
    # A BAM label with the SEG project: a die of the other ASIC of the wafer.
    (f"MoveChuckRowColumn label=BAM05 projectName={SEG}", "ER2 die 'BAM05' is a babyMOSAIX die"),
    ("MoveChuckRowColumn label=SEG3", NO_PROJECT),
    ("MoveChuckRowColumn col=1", "col and row come together: give both, or a label"),
    (f"MoveChuckRowColumn col=1 label=SEG3 projectName={SEG}", "col and row come together: give both, or a label"),
    (f"MoveChuckRowColumn col=1 row=2 label=SEG3 projectName={SEG}", "Cannot provide both coordinates (col, row) and label"),
    ("MoveChuckRowColumn", "Must provide either (col, row) or label parameter"),
    (f"OpenProject projectName={SEG} waferOrientation=East probeCardOrientation=West", WRONG_ORIENTATION),
    ('OpenProject projectName="  "', "The parameter projectName must not be empty"),
    (
        f"InitProbing projectName={SEG} alignmentProject={BAM} waferOrientation=East probeCardOrientation=West",
        WRONG_ORIENTATION,
    ),
    (f'InitProbing projectName={SEG} alignmentProject=" "', "The parameter alignmentProject must not be empty"),
    ("MoveChuckXYPrecise x=0 y=10 position=Zero abs_target_x=1 abs_target_y=2", "abs_target_x and abs_target_y need position Relative, not Zero"),
    ("MoveChuckXYPrecise x=0 y=10 position=Center abs_target_x=1 abs_target_y=2", "abs_target_x and abs_target_y need position Relative, not Center"),
    ("MoveChuckXYPrecise x=0 y=10 abs_target_x=1", "abs_target_x and abs_target_y come together: give both, or neither"),
    ("MoveChuckXYPrecise x=0 y=10 abs_target_y=2", "abs_target_x and abs_target_y come together: give both, or neither"),
    # The contact height is above 0 (#413).
    ("SetContactHeight contactHeight=0", "Invalid value for 'contactHeight': 0 is not above 0 (a contact height in µm)"),
    ("SetContactHeight contactHeight=-10050", "Invalid value for 'contactHeight': -10050 is not above 0 (a contact height in µm)"),
]
REFUSED_IDS = [line.split(" ", 1)[0] + str(n) for n, (line, _) in enumerate(REFUSED)]


def _request(line):
    from wptool.lines import parse_line

    command, params = parse_line(line)
    return Request(command=command, params=params)


@pytest.mark.parametrize("line, text", REFUSED, ids=REFUSED_IDS)
def test_validate_runs_the_precheck(line, text):
    with pytest.raises(ToolError) as refused:
        validate(_request(line))
    assert refused.value.code == 400
    assert refused.value.message.startswith(text)


# run: the whole file is checked before step 1.


@pytest.mark.parametrize("line, text", REFUSED, ids=REFUSED_IDS)
def test_run_refuses_the_file_before_step_1(tmp_path, mock_config, capsys, line, text):
    # The refused step is the last of a flow that would otherwise run: no step runs, not even Initialize.
    steps = ["Initialize", "MoveChuckSeparation", f"OpenProject projectName={SEG}", "MoveChuckWide", "MoveChuckContact", line]
    flow = tmp_path / "flow.json"
    flow.write_text(json.dumps(steps), encoding="utf-8")
    replies = []
    code = run_file(flow, mock_config, on_reply=lambda number, request, reply: replies.append(number))
    assert code == 2
    assert replies == []
    err = capsys.readouterr().err
    assert err.startswith(f"run: step {len(steps)} (")
    assert text in err


def test_run_through_the_command_line_refuses_a_wrong_label_before_step_1(tmp_path, log_file):
    config = write_config(tmp_path / "config.json", log_file)
    flow = tmp_path / "flow.yaml"
    flow.write_text(
        "- Initialize\n- MoveChuckSeparation\n"
        + "".join(f"- MoveChuckRowColumn label=SEG{n} projectName={SEG}\n" for n in (1, 2, 3))
        + f"- MoveChuckRowColumn label=SEG42 projectName={SEG}\n",
        encoding="utf-8",
    )
    result = run_tool(["run", str(flow), "--mock", "--config", str(config)], cwd=tmp_path)
    assert result.returncode == 2, result.stdout
    assert f"run: step 6 (MoveChuckRowColumn label=SEG42 projectName={SEG}): Unknown ER2 die 'SEG42'" in result.stderr.decode("utf-8")
    assert b"[1/6]" not in result.stdout
    # Nothing was sent to the machine, nothing connected.
    assert machine_calls(log_file) == []
    # The precheck of the good labels printed nothing (the die maps print a line per label when the move runs).
    assert "📍" not in result.stdout.decode("utf-8", "replace")


# The engine: the precheck comes before the connection check and the separation check.


@pytest.mark.parametrize("line, text", REFUSED, ids=REFUSED_IDS)
def test_at_contact_a_wrong_request_gets_its_own_400_and_sends_nothing(mock_engine, line, text):
    sim = connected(mock_engine)
    sim.project = SEG
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = mock_engine.execute(_request(line))
    # Its own 400, not the 409 of the separation check: nothing was asked, so nothing is given back.
    assert reply.error["code"] == 400, reply
    assert reply.error["message"].startswith(text)
    assert sim.calls == []


def test_without_a_connection_a_wrong_request_is_400_not_503(mock_engine):
    reply = execute(mock_engine, "MoveChuckRowColumn", label="SEG42", projectName=SEG)
    assert reply.error["code"] == 400
    assert mock_engine.connection.simulator.calls == []


def test_a_good_request_at_contact_still_gets_the_409_of_the_separation_check(mock_engine):
    sim = connected(mock_engine)
    sim.project = SEG
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    reply = execute(mock_engine, "MoveChuckRowColumn", label="SEG3", projectName=SEG)
    assert reply.error["code"] == 409
    assert [name for name, _ in sim.calls] == ["get_chuck_position", "is_alive", "local_mode"]


# call: a request that its precheck refuses does not connect.


def test_call_does_not_connect_for_a_request_that_the_precheck_refuses(tmp_path, config_file, log_file):
    result = run_tool(["call", "--mock", "--config", str(config_file), "MoveChuckRowColumn", "label=SEG42", f"projectName={SEG}"], cwd=tmp_path)
    assert result.returncode == 1
    reply = json.loads(result.stdout.decode("utf-8"))
    assert reply["error"]["code"] == 400 and reply["error"]["message"].startswith("Unknown ER2 die 'SEG42'")
    assert machine_calls(log_file) == []
    assert "Connected to" not in log_file.read_text(encoding="utf-8")


# The hook itself


def test_the_commands_with_a_precheck():
    assert sorted(name for name, spec in REGISTRY.items() if spec.precheck is not None) == [
        "InitProbing", "MoveChuckRowColumn", "MoveChuckXYPrecise", "OpenProject", "SetContactHeight",
    ]


@pytest.mark.parametrize("name", sorted(name for name, spec in REGISTRY.items() if spec.precheck is not None))
def test_a_precheck_gets_no_context(name):
    spec = REGISTRY[name]
    params = inspect.signature(spec.precheck).parameters
    assert set(params) == set(spec.params)
    assert "ctx" not in params


def test_the_registry_refuses_a_precheck_that_takes_the_context(temp_command):
    with pytest.raises(ValueError, match="the precheck takes"):

        @temp_command("_PrecheckWithContext", params={"text": Param("string")}, precheck=lambda ctx, text: None)
        def first(ctx, text):
            return {}

    with pytest.raises(ValueError, match="takes nothing else"):

        @temp_command("_PrecheckWithContext2", params={"text": Param("string")}, precheck=lambda ctx, **params: None)
        def second(ctx, text):
            return {}


def test_a_precheck_with_keyword_arguments_only(temp_command, mock_engine):
    seen = []

    @temp_command("_Prechecked", params={"text": Param("string", default="x")}, precheck=lambda **params: seen.append(params))
    def prechecked(ctx, text):
        return {"message": text}

    assert execute(mock_engine, "_Prechecked").ok
    assert seen == [{"text": "x"}]


def test_a_fault_of_the_precheck_is_500_in_every_mode(temp_command, mock_engine, tmp_path, mock_config, capsys):
    def broken(text):
        raise RuntimeError("a bug of the precheck")

    @temp_command("_BrokenPrecheck", params={"text": Param("string")}, precheck=broken)
    def command(ctx, text):
        return {"message": "ran"}

    assert execute(mock_engine, "_BrokenPrecheck").error == {"code": 500, "message": "_BrokenPrecheck failed: a bug of the precheck"}
    flow = tmp_path / "flow.json"
    flow.write_text(json.dumps(["_BrokenPrecheck"]), encoding="utf-8")
    assert run_file(flow, mock_config) == 2
    assert "_BrokenPrecheck failed: a bug of the precheck" in capsys.readouterr().err


def test_ctrl_c_in_a_precheck_is_ctrl_c(temp_command, mock_engine):
    def interrupted(text):
        raise KeyboardInterrupt

    @temp_command("_InterruptedPrecheck", params={"text": Param("string")}, precheck=interrupted)
    def command(ctx, text):
        return {"message": "ran"}

    with pytest.raises(KeyboardInterrupt):
        execute(mock_engine, "_InterruptedPrecheck")


def test_ctrl_c_behind_another_error_of_a_precheck_is_ctrl_c(temp_command, mock_engine, tmp_path, mock_config):
    """An interrupt that a lock of a library turns into another error (#407) is still Ctrl+C: not the 500 of a fault."""

    def precheck(text):
        try:
            raise KeyboardInterrupt
        except KeyboardInterrupt:
            raise RuntimeError("release unlocked lock")

    @temp_command("_InterruptedBehindPrecheck", params={"text": Param("string")}, precheck=precheck)
    def command(ctx, text):
        return {"message": "ran"}

    with pytest.raises(KeyboardInterrupt):
        execute(mock_engine, "_InterruptedBehindPrecheck")
    with pytest.raises(KeyboardInterrupt):
        validate(Request(command="_InterruptedBehindPrecheck"))


def test_the_registry_refuses_a_precheck_with_positional_parameters(temp_command):
    with pytest.raises(ValueError, match="the precheck takes the parameters as keywords only"):

        @temp_command("_PositionalPrecheck", params={"text": Param("string")}, precheck=lambda text, /: None)
        def first(ctx, text):
            return {}

    with pytest.raises(ValueError, match="the precheck takes the parameters as keywords only"):

        @temp_command("_StarArgsPrecheck", params={"text": Param("string")}, precheck=lambda *args, text: None)
        def second(ctx, text):
            return {}


@pytest.mark.parametrize(
    "command, params, text",
    [
        ("OpenProject", {"projectName": SEG}, "is not checked: the request does not give both orientations"),
        ("OpenProject", {"projectName": "ER2_babyMOSAIX_Vertical_V0", "waferOrientation": "East", "probeCardOrientation": "East"},
         "cannot determine orientations from project name"),
        ("InitProbing", {"projectName": SEG, "alignmentProject": BAM}, "is not checked: the request does not give both orientations"),
    ],
)
def test_the_not_checked_line_is_logged_once(mock_engine, caplog, command, params, text):
    """The precheck runs the orientation check quietly: the command logs "not checked" once, as before #410."""
    import logging

    connected(mock_engine)
    with caplog.at_level(logging.INFO, logger="wptool.checks.orientation"):
        assert execute(mock_engine, command, **params).ok
    assert [r.getMessage() for r in caplog.records if r.name == "wptool.checks.orientation" and text in r.getMessage()] != []
    assert len([r for r in caplog.records if r.name == "wptool.checks.orientation"]) == 1
