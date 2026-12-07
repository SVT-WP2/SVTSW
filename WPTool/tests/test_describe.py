"""describe: the command list of the tool contract, with the fields of the WP tool."""

import json
import tomllib
from pathlib import Path

from conftest import run_tool

from wptool import __version__
from wptool.modes.describe import describe_tool
from wptool.registry import REGISTRY

# needsConnection: #426.
COMMAND_FIELDS = ["name", "summary", "level", "changesMachine", "context", "params", "kind", "movesChuck", "long", "needsConnection"]


def test_describe_without_the_test_commands(tmp_path):
    result = run_tool(["describe"], cwd=tmp_path, testing=False)
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout.decode("utf-8"))
    assert out["tool"] == "wp-tool"
    assert out["version"] == __version__ == "0.1.0"
    assert out["contract"] == "0.1"
    commands = {command["name"]: command for command in out["commands"]}
    # name: (level, kind, changesMachine, movesChuck, long). The levels of WPAgent/utilities/WPCommandConstants.py.
    assert {name: (c["level"], c["kind"], c["changesMachine"], c["movesChuck"], c["long"]) for name, c in commands.items()} == {
        "AlignWafer": ("Developer", "MACHINE", True, True, True),
        "AutoFocus": ("Expert", "MACHINE", True, True, False),
        # A guard, as SetChuckOvertravel: it does not move the chuck (the review of #423).
        "DisableOvertravel": ("Expert", "MACHINE", True, True, False),
        "Disconnect": ("User", "MACHINE", True, False, False),
        "FindHome": ("Developer", "MACHINE", True, True, True),
        "GetChuckPosition": ("Developer", "MACHINE", False, False, False),
        "GetChuckXY": ("Developer", "MACHINE", False, False, False),
        # Its first call is go_to_separation(): no separation check.
        "InitProbing": ("User", "MACHINE", True, False, True),
        "Initialize": ("User", "MACHINE", True, False, False),
        "LocalMode": ("Developer", "MACHINE", True, False, False),
        "MoveChuckBottomLeft": ("Developer", "MACHINE", True, True, False),
        "MoveChuckBottomRight": ("Developer", "MACHINE", True, True, False),
        "MoveChuckCenter": ("Developer", "MACHINE", True, True, False),
        # It moves in Z on purpose: the contact check, not the separation check.
        "MoveChuckContact": ("User", "MACHINE", True, False, False),
        "MoveChuckHome": ("Developer", "MACHINE", True, True, False),
        "MoveChuckOffAxis": ("User", "MACHINE", True, True, False),
        "MoveChuckRowColumn": ("Expert", "MACHINE", True, True, False),
        "MoveChuckSafePosition": ("User", "MACHINE", True, True, False),
        "MoveChuckSeparation": ("User", "MACHINE", True, False, False),
        "MoveChuckTopLeft": ("Developer", "MACHINE", True, True, False),
        "MoveChuckTopRight": ("Developer", "MACHINE", True, True, False),
        "MoveChuckWide": ("Expert", "MACHINE", True, True, False),
        "MoveChuckXY": ("Developer", "MACHINE", True, True, False),
        "MoveChuckXYPrecise": ("Developer", "MACHINE", True, True, False),
        # A Z move is a move (#413).
        "MoveChuckZ": ("Developer", "MACHINE", True, True, False),
        # A guard: it does not move the chuck, SENTIO loads the project's settings (the review of #423).
        "OpenProject": ("User", "MACHINE", True, True, False),
        "RunPTPA": ("Expert", "MACHINE", True, True, True),
        # A guard: it does not move the chuck; the gap counts at the next MoveChuckContact (the review of #423).
        "SetChuckOvertravel": ("Expert", "MACHINE", True, True, False),
        # SENTIO's set_chuck_site_heights does not move the chuck (#413).
        "SetContactHeight": ("Expert", "MACHINE", True, False, False),
        "SetPTPA": ("Expert", "MACHINE", True, True, False),
        # A machine command without a connection of its own (the review of #423): when connected, it asks SENTIO.
        "ShowStatus": ("User", "MACHINE", False, False, False),
        "Shutdown": ("User", "OFFLINE", False, False, False),
    }
    # The 32 commands of the plan ("Commands": 30 of WPAgent, Shutdown and Disconnect).
    assert len(commands) == 32
    for command in out["commands"]:
        assert list(command) == COMMAND_FIELDS
        assert command["context"] == []
    assert commands["Initialize"]["params"] == {
        "address": {"type": "string", "required": False, "description": "where SENTIO listens; default: machine.address of the config"},
        "port": {"type": "integer", "required": False, "minimum": 1, "maximum": 65535, "description": "default: machine.port of the config"},
        "force": {"type": "boolean", "required": False, "default": False, "description": "connect again also when connected (a restarted machine)"},
    }
    orientation = {"type": "string", "required": False, "choices": ["North", "East", "South", "West"], "ignoreCase": True}
    for name in ("OpenProject", "InitProbing"):
        for key in ("waferOrientation", "probeCardOrientation"):
            param = dict(commands[name]["params"][key])
            assert param.pop("description")
            assert param == orientation
    assert {key: param["required"] for key, param in commands["OpenProject"]["params"].items()} == {
        "projectName": True, "waferOrientation": False, "probeCardOrientation": False,
    }
    init = commands["InitProbing"]["params"]
    assert {key: (param["type"], param["required"], param.get("default")) for key, param in init.items()} == {
        "projectName": ("string", True, None),
        "alignmentProject": ("string", True, None),
        "align_die_col": ("integer", False, -1),
        "align_die_row": ("integer", False, 1),
        "waferOrientation": ("string", False, None),
        "probeCardOrientation": ("string", False, None),
    }
    align = commands["AlignWafer"]["params"]
    assert {key: (param["type"], param["required"], param.get("default")) for key, param in align.items()} == {
        "align_die_col": ("integer", True, None),
        "align_die_row": ("integer", True, None),
        "subsite": ("integer", False, 0),
    }
    die = commands["MoveChuckRowColumn"]["params"]
    assert {key: (param["type"], param["required"], param.get("default")) for key, param in die.items()} == {
        "col": ("integer", False, None),
        "row": ("integer", False, None),
        "label": ("string", False, None),
        "projectName": ("string", False, None),
        "subsite": ("integer", False, 0),
    }
    # The precise mode is step 2, and describe says so.
    assert "precise" not in die and "not in the tool yet" in commands["MoveChuckRowColumn"]["summary"]
    assert commands["SetPTPA"]["params"] == {"enable": {"type": "boolean", "required": True, "description": "true: on, false: off"}}
    references = ["Zero", "Relative", "Center"]
    xy = commands["MoveChuckXY"]["params"]
    # The schema of WPAgent (WPValidator.py lines 353-357), applied (behaviour change 2): all three required.
    assert {key: (param["type"], param["required"], param.get("choices")) for key, param in xy.items()} == {
        "x": ("number", True, None),
        "y": ("number", True, None),
        "position": ("string", True, references),
    }
    assert "ignoreCase" not in xy["position"]
    precise = commands["MoveChuckXYPrecise"]["params"]
    assert {
        key: (param["type"], param["required"], param.get("default"), param.get("choices"), param.get("minimum"))
        for key, param in precise.items()
    } == {
        "x": ("number", True, None, None, None),
        "y": ("number", True, None, None, None),
        "position": ("string", False, "Relative", ["Relative", "Zero", "Center"], None),
        "abs_target_x": ("number", False, None, None, None),
        "abs_target_y": ("number", False, None, None, None),
        "precision_um": ("number", False, 1.0, None, None),
        "max_iterations": ("integer", False, 3, None, 0),
        "correction_settle_s": ("number", False, 0.2, None, 0),
    }
    # At most 100 corrections (the review of #420) and a wait of at most 10 s after each (the review of #423); no other
    # parameter of the precise move has a maximum.
    assert {key: param["maximum"] for key, param in precise.items() if "maximum" in param} == {
        "max_iterations": 100,
        "correction_settle_s": 10.0,
    }
    # The settings and heights (#413): one required number each, no default, no limit in the schema (the rule of the
    # contact height, above 0, is its precheck and its description).
    for name, key in (("MoveChuckZ", "z"), ("SetContactHeight", "contactHeight"), ("SetChuckOvertravel", "overtravelGap")):
        param = dict(commands[name]["params"][key])
        assert param.pop("description"), name
        assert param == {"type": "number", "required": True}, name
        assert list(commands[name]["params"]) == [key], name
    assert "above 0" in commands["SetContactHeight"]["params"]["contactHeight"]["description"]
    assert "Zero reference" in commands["MoveChuckZ"]["params"]["z"]["description"]
    # The odd behaviour of WPAgent is said where a host reads it.
    assert "stays switched ON" in commands["DisableOvertravel"]["summary"]
    # #426: ShowStatus can check the connection without reading the machine.
    assert commands["ShowStatus"]["params"] == {
        "facts": {
            "type": "boolean",
            "required": False,
            "default": True,
            "description": (
                "false: only check that the connection is alive, which sends nothing to SENTIO (no facts, SENTIO stays "
                "in local mode)"
            ),
        },
    }
    for name in (
        "Disconnect", "LocalMode", "Shutdown", "FindHome", "AutoFocus", "RunPTPA", "MoveChuckCenter",
        "MoveChuckOffAxis", "MoveChuckWide", "MoveChuckContact", "MoveChuckSeparation", "MoveChuckHome", "GetChuckPosition",
        "GetChuckXY", "MoveChuckTopLeft", "MoveChuckTopRight", "MoveChuckBottomLeft", "MoveChuckBottomRight",
        # WPAgent's fixed position, and no overtravelGap (#413).
        "MoveChuckSafePosition", "DisableOvertravel",
    ):
        assert commands[name]["params"] == {}, name
    # No config, no log file.
    assert list(tmp_path.iterdir()) == []


def test_needs_connection_for_every_command(tmp_path):
    """#426: a host refuses early a command that needs a connection, with a clear reason."""
    result = run_tool(["describe"], cwd=tmp_path, testing=False)
    assert result.returncode == 0, result.stderr
    commands = {command["name"]: command for command in json.loads(result.stdout.decode("utf-8"))["commands"]}
    assert len(commands) == 32
    assert all(isinstance(command["needsConnection"], bool) for command in commands.values())
    for name in ("ShowStatus", "Initialize", "Disconnect", "Shutdown"):
        assert commands[name]["needsConnection"] is False, name
    for name in ("MoveChuckXY", "LocalMode"):
        assert commands[name]["needsConnection"] is True, name
    # Every other command is a machine command that needs the connection: only those four do not.
    assert {name for name, command in commands.items() if not command["needsConnection"]} == {
        "ShowStatus", "Initialize", "Disconnect", "Shutdown",
    }
    # The value of the registry.
    assert all(command["needsConnection"] is REGISTRY[name].needs_connection for name, command in commands.items())


def test_describe_ends_its_lines_with_newline_only(tmp_path):
    result = run_tool(["describe"], cwd=tmp_path, testing=False)
    assert b"\r\n" not in result.stdout
    assert result.stdout.endswith(b"}\n")


def test_the_test_commands_and_every_field_of_a_parameter():
    commands = {command["name"]: command for command in describe_tool()["commands"]}
    assert {"_Echo", "_Fail", "_Print", "_Progress", "_Wait", "_Interrupt", "_Move", "_Query", "_Sim"} <= set(commands)
    assert commands["_Move"]["movesChuck"] is True
    params = commands["_Echo"]["params"]
    assert params["text"] == {"type": "string", "required": False}
    assert params["number"] == {"type": "number", "required": False, "description": "any number"}
    assert params["orientation"] == {"type": "string", "required": False, "choices": ["West", "East", "North", "South"], "ignoreCase": True}
    assert params["level"] == {"type": "integer", "required": False, "minimum": 0, "maximum": 10}
    assert params["mode"] == {"type": "string", "required": False, "default": "normal", "choices": ["normal", "fast"]}
    assert commands["_Wait"]["params"]["seconds"]["required"] is True
    assert commands["_Wait"]["long"] is True


def test_the_commands_are_sorted_by_name():
    names = [command["name"] for command in describe_tool()["commands"]]
    assert names == sorted(names)


def test_the_version_is_the_one_of_the_package():
    pyproject = tomllib.loads((Path(__file__).parent.parent / "pyproject.toml").read_text(encoding="utf-8"))
    assert pyproject["project"]["version"] == __version__
