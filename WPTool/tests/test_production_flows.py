"""The eight production flows of the plan (#404), as the script files of `examples/flows/` (#410).

Each runs with `run_file` of `modes/run.py` in the test process, with --mock and a copy of `examples/config-mock.yaml`
whose log is in tmp_path (the file as it is would write wptool.log into the working folder), and ends with exit code 0;
after each step the facts of its reply are the expected ones. One of them also runs as a tool process.
"""

import json
import logging
import re
from pathlib import Path

import pytest

from conftest import machine_calls, run_tool
from wptool.config import load_config, parse_config
from wptool.data import load_data_file
from wptool.diemaps import label_to_die
from wptool.engine import Request, validate
from wptool.modes.run import load_steps, run_file
from wptool.simulator import (
    CONTACT_HEIGHT_UM,
    DIE_PITCH_UM,
    FIND_HOME_SHIFT_UM,
    HOME_XY,
    PTPA_SHIFT_UM,
    SEPARATION_GAP_UM,
)

EXAMPLES = Path(__file__).parent.parent / "examples"
FLOWS = EXAMPLES / "flows"

BAM = "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
SEG = "ER2_MOSAIX_Vertical_V0_NotchW_ArrowW"
ER2B_BAM = "ER2B_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
THINNED = "ER2_MOSAIX_Thinned_L2_Vertical_V0_NotchW_ArrowW"

# file stem: (the project, how the wafer is aligned)
EXPECTED = {
    "ER2-BAM-PTPA": (BAM, "InitProbing"),
    "ER2-SEG-PTPA": (SEG, "InitProbing"),
    "ER2B-BAM-PTPA": (ER2B_BAM, "AlignWafer"),
    "ER2-thinned-PTPA": (THINNED, "OffAxis+InitProbing"),
}
# The eight production flows; ITS3-order-WPMIT.yaml is the ITS3 order for the run on WPMIT (tested below).
ITS3_FILE = FLOWS / "ITS3-order-WPMIT.yaml"
FILES = sorted(path for path in FLOWS.glob("*.yaml") if path != ITS3_FILE)
IDS = [path.stem for path in FILES]


def _flow(path):
    stem = path.stem.removesuffix("-TopRight")
    return EXPECTED[stem], path.stem.endswith("-TopRight")


def test_the_eight_files_of_the_plan():
    assert sorted(path.name for path in FILES) == sorted(
        f"{stem}{suffix}.yaml" for stem in EXPECTED for suffix in ("", "-TopRight")
    )
    assert len(FILES) == 8
    assert sorted(path.name for path in FLOWS.iterdir()) == sorted([path.name for path in FILES] + [ITS3_FILE.name])


@pytest.fixture
def config_copy(tmp_path, log_file):
    """examples/config-mock.yaml with its log in tmp_path."""
    text = (EXAMPLES / "config-mock.yaml").read_text(encoding="utf-8")
    assert "\nlog: wptool.log\n" in text
    path = tmp_path / "config-mock.yaml"
    path.write_text(text.replace("\nlog: wptool.log\n", f"\nlog: {json.dumps(str(log_file))}\n"), encoding="utf-8")
    return path


def _die_xy(col, row):
    return HOME_XY[0] + col * DIE_PITCH_UM[0], HOME_XY[1] + row * DIE_PITCH_UM[1]


class Expected:
    """What the simulator reports after each step of a flow: a small model of the machine, kept by the test."""

    def __init__(self):
        self.hint, self.area, self.die = "In Default", "OffAxisCamera", (0, 0)
        self.x, self.y = HOME_XY
        self.contact_height = CONTACT_HEIGHT_UM
        self.z = CONTACT_HEIGHT_UM - SEPARATION_GAP_UM
        self.project = ""

    def separated(self):
        # go_to_separation: the height of the separation below the contact height of now.
        self.hint = "In Separation" if self.area == "Probing" else "In Default"
        self.z = self.contact_height - SEPARATION_GAP_UM

    def area_to(self, area):
        # A move between the areas keeps the height; the hint of a separated chuck depends on the area.
        self.area = area
        if self.hint != "In Contact":
            self.hint = "In Separation" if self.area == "Probing" else "In Default"

    def shift(self, shift):
        self.x += shift[0]
        self.y += shift[1]
        self.contact_height += shift[2]

    def step(self, command, params):
        if command == "MoveChuckSeparation":
            self.separated()
        elif command == "OpenProject":
            self.project = params["projectName"]
        elif command == "InitProbing":
            # Separation, the project, off-axis, center, focus, (the alignment project,) align on (-1, 1), the project
            # again, find home.
            self.area_to("Probing")
            self.die = (-1, 1)
            self.x, self.y = _die_xy(-1, 1)
            self.shift(FIND_HOME_SHIFT_UM)
            self.project = params["projectName"]
        elif command == "AlignWafer":
            self.die = (int(params["align_die_col"]), int(params["align_die_row"]))
            self.x, self.y = _die_xy(*self.die)
        elif command == "FindHome":
            self.shift(FIND_HOME_SHIFT_UM)
        elif command == "MoveChuckOffAxis":
            self.area_to("OffAxisCamera")
        elif command == "MoveChuckRowColumn":
            self.area_to("OffAxisCamera")
            self.die = label_to_die(params["label"], params["projectName"])
            self.x, self.y = _die_xy(*self.die)
        elif command == "RunPTPA":
            self.shift(PTPA_SHIFT_UM)
        elif command == "MoveChuckWide":
            self.area_to("Probing")
        elif command == "MoveChuckTopRight":
            self.x, self.y = self.x - 15.0, self.y - 10.0
        elif command == "MoveChuckContact":
            self.hint = "In Contact"
            self.z = self.contact_height
        elif command == "MoveChuckHome":
            self.x, self.y = HOME_XY
            self.area_to("Probing")

    def facts(self):
        return {
            "waferMapDiePosition": {"colIndex": self.die[0], "rowIndex": self.die[1]},
            "chuckZPositionState": self.hint,
            "currentWorkingArea": self.area.removesuffix("Camera"),
            "cameraMountPoint": self.area,
            "x": pytest.approx(self.x),
            "y": pytest.approx(self.y),
            "z": pytest.approx(self.z),
            "projectName": self.project,
            "errors": [],
        }


@pytest.mark.parametrize("path", FILES, ids=IDS)
def test_each_flow_runs_on_the_simulator_with_the_facts_of_each_step(path, config_copy):
    config = load_config(config_copy, mock=True)
    assert config.mock and config.machine is None
    replies = []
    code = run_file(path, config, on_reply=lambda number, request, reply: replies.append((number, request, reply)))
    assert code == 0, [(r.command, reply.error) for _, r, reply in replies if not reply.ok]
    assert [number for number, _, _ in replies] == list(range(1, len(load_steps(path)) + 1))
    expected = Expected()
    for number, request, reply in replies:
        assert reply.ok, (number, request.command, reply.error)
        if request.command == "Disconnect":
            assert reply.data == {"message": "Disconnected from mock:0"}
            continue
        expected.step(request.command, request.params)
        facts = {key: value for key, value in reply.data["facts"].items() if key not in ("dieIndex", "totalDiesNumber")}
        assert facts == expected.facts(), (number, request.command)
        if request.command in ("OpenProject", "InitProbing"):
            # The orientations of the file fit the project: checked, not "not checked".
            assert reply.data["orientationChecked"] is True, request.command
        if request.command == "MoveChuckContact":
            assert reply.data["facts"]["chuckZPositionState"] == "In Contact"
    assert replies[-1][1].command == "Disconnect"


@pytest.mark.parametrize("path", FILES, ids=IDS)
def test_each_flow_has_the_commands_of_the_plan(path):
    (project, aligned), top_right = _flow(path)
    steps = [(request.command, request.params) for request in load_steps(path)]
    commands = [command for command, _ in steps]
    assert commands[:3] == ["Initialize", "MoveChuckSeparation", "OpenProject"]
    assert commands[-3:] == ["MoveChuckOffAxis", "MoveChuckHome", "Disconnect"]
    # Every command carries its values (D10): the project in each command that needs it, the orientations.
    orientation = {"waferOrientation": "West", "probeCardOrientation": "West"}
    for command, params in steps:
        if command == "OpenProject":
            assert params == {"projectName": project, **orientation}
        if command == "InitProbing":
            assert params == {"projectName": project, "alignmentProject": BAM, **orientation}
        if command == "MoveChuckRowColumn":
            assert set(params) == {"label", "projectName"} and params["projectName"] == project
            # BAM labels for the babyMOSAIX projects, SEG labels for the MOSAIX ones.
            assert params["label"].startswith("BAM" if "babyMOSAIX" in project else "SEG"), params
        if command == "SetPTPA":
            assert params == {"enable": "true"}
    start = {
        "InitProbing": ["OpenProject", "InitProbing"],
        "AlignWafer": ["OpenProject", "AlignWafer", "FindHome"],
        "OffAxis+InitProbing": ["OpenProject", "MoveChuckOffAxis", "InitProbing"],
    }[aligned]
    assert commands[2:2 + len(start)] == start
    if aligned == "AlignWafer":
        assert ("AlignWafer", {"align_die_col": "-1", "align_die_row": "1"}) in steps
        assert "InitProbing" not in commands
    # Two dies, written out (no loops, D6).
    die = ["MoveChuckRowColumn", "SetPTPA", "RunPTPA", "MoveChuckWide"]
    die += ["MoveChuckTopRight"] if top_right else []
    die += ["MoveChuckContact", "MoveChuckSeparation"]
    dies = commands[2 + len(start):-3]
    assert dies == die * 2
    labels = [params["label"] for command, params in steps if command == "MoveChuckRowColumn"]
    assert len(set(labels)) == 2


@pytest.mark.parametrize("path", FILES, ids=IDS)
def test_each_flow_file_starts_with_its_comment(path):
    text = path.read_text(encoding="utf-8")
    head = text.split("\n- ", 1)[0]
    assert head.startswith("# Flow ")
    assert "#404" in head and "WPAgent/docs/WPAgentCommandsAndFlows.md on the branch 404-wp-documantation" in head
    assert f"wptool run flows/{path.name} --config " in head
    assert "repeat from step 5" in head and "loop from MoveChuckRowColumn" in head and "to be confirmed" in head
    assert "# set the orientations that are mounted; West/West fits these projects\n- OpenProject " in text
    assert text.count("# the tests of the die run here\n- MoveChuckSeparation") == 2
    # The repository is public: no address in a flow file.
    assert not re.search(r"\b\d{1,3}(\.\d{1,3}){3}\b", text)


def test_the_example_configs():
    mock = load_data_file(EXAMPLES / "config-mock.yaml")
    assert mock == {"log": "wptool.log"}
    wpmit = load_data_file(EXAMPLES / "config-WPMIT.example.yaml")
    # The example address of the plan, never a real one; nothing but the machine and the log (D10).
    assert wpmit == {"machine": {"address": "192.0.2.10", "port": 35555}, "log": "wptool.log"}
    config = parse_config(wpmit)
    assert (config.machine.address, config.machine.port) == ("192.0.2.10", 35555)
    text = (EXAMPLES / "config-WPMIT.example.yaml").read_text(encoding="utf-8")
    assert "not committed" in text


# The configs that git ignores (the review of #420): every config-*.yaml (.yml, .json) of WPTool/, in any folder, written
# config- or Config-, but the two committed examples. Tested with git itself, case-sensitive as on Linux.
IGNORED = [
    "examples/config-WPMIT.yaml",
    "examples/Config-WPMIT.yaml",
    "config-lab.yaml",
    "examples/flows/config-WPMIT.yml",
    "tests/Config-a.json",
    "examples/flows/config-mock.yaml",
    "wptool.log",
    "examples/wptool-WPMIT.log",
]
NOT_IGNORED = [
    "examples/config-mock.yaml",
    "examples/config-WPMIT.example.yaml",
    "examples/flows/ER2-BAM-PTPA.yaml",
    "wptool/config.py",
    "tests/test_config.py",
]


@pytest.mark.parametrize("path, ignored", [(path, True) for path in IGNORED] + [(path, False) for path in NOT_IGNORED])
def test_git_ignores_every_config_but_the_two_examples(path, ignored):
    import shutil
    import subprocess

    git = shutil.which("git")
    if git is None:
        pytest.skip("git is not installed")
    result = subprocess.run(
        [git, "-c", "core.ignorecase=false", "check-ignore", "-q", "--no-index", path],
        cwd=EXAMPLES.parent,
        capture_output=True,
        timeout=30,
    )
    if result.returncode not in (0, 1):
        pytest.skip(f"not a git work tree: {result.stderr.decode('utf-8', 'replace').strip()}")
    assert (result.returncode == 0) is ignored, path


def test_a_flow_through_the_command_line(tmp_path, config_copy, log_file):
    path = FLOWS / "ER2-SEG-PTPA-TopRight.yaml"
    total = len(load_steps(path))
    result = run_tool(["run", str(path), "--mock", "--config", str(config_copy)], cwd=tmp_path)
    out = result.stdout.decode("utf-8", "replace")
    assert result.returncode == 0, out + result.stderr.decode("utf-8", "replace")
    assert f"[{total}/{total}] Disconnect" in out
    assert out.count("OK Probe station is in contact") == 2
    assert "ERROR" not in out
    calls = machine_calls(log_file)
    # Two contacts, each after the move to the top right corner; the machine given back last, then the close.
    assert calls.count("go_to_contact()") == 2
    assert calls.count("move_chuck_xy(-15.0, -10.0, 'Relative')") == 2
    assert calls[-2:] == ["local_mode()", "disconnect()"]
    # Nothing written into the working folder but the copy of the config and the log folder.
    assert sorted(item.name for item in tmp_path.iterdir() if item.name != "locks") == ["config-mock.yaml", "log"]


# A flow stops at the first step that fails: no step after it runs, and the machine is given back.


def _run_until_failure(path, config_copy):
    config = load_config(config_copy, mock=True)
    replies = []
    code = run_file(path, config, on_reply=lambda number, request, reply: replies.append((number, request.command, reply)))
    return code, replies


def _calls(caplog):
    """The machine calls of the run in this process, from the DEBUG lines of the driver layer."""
    mark = "machine: "
    return [
        record.getMessage()[len(mark):]
        for record in caplog.records
        if record.name == "wptool.machine" and record.getMessage().startswith(mark) and " failed: " not in record.getMessage()
    ]


def test_a_flow_stops_at_a_failed_step_of_the_machine(config_copy, caplog, monkeypatch):
    from wptool.simulator import SimulatedProber

    caplog.set_level(logging.DEBUG, logger="wptool.machine")
    original = SimulatedProber.run_ptpa
    count = []

    def run_ptpa(self):
        count.append(1)
        if len(count) == 1:
            self._call("run_ptpa")
            raise RuntimeError("PTPA failed on purpose")
        return original(self)

    monkeypatch.setattr(SimulatedProber, "run_ptpa", run_ptpa)
    code, replies = _run_until_failure(FLOWS / "ER2-BAM-PTPA.yaml", config_copy)
    assert code == 1
    number, command, reply = replies[-1]
    assert command == "RunPTPA" and reply.error == {"code": 500, "message": "RunPTPA failed: PTPA failed on purpose"}
    assert [c for _, c, _ in replies] == [
        "Initialize", "MoveChuckSeparation", "OpenProject", "InitProbing", "MoveChuckRowColumn", "SetPTPA", "RunPTPA",
    ]
    calls = _calls(caplog)
    # Nothing after the failed step but the alive check (#426: it sends nothing), giving the machine back and the close
    # at the end of the run: no wide move, no contact.
    after = calls[calls.index("run_ptpa()") + 1:]
    assert after == ["is_alive()", "local_mode()", "local_mode()", "disconnect()"]
    assert "go_to_contact()" not in calls


def test_a_flow_stops_at_a_refused_contact(config_copy, caplog, monkeypatch):
    from wptool.simulator import SimulatedProber

    caplog.set_level(logging.DEBUG, logger="wptool.machine")

    # A MoveChuckWide that leaves the chuck in the off-axis area: the contact check refuses MoveChuckContact.
    def move_chuck_wide(self):
        self._call("move_chuck_wide")

    monkeypatch.setattr(SimulatedProber, "move_chuck_wide", move_chuck_wide)
    code, replies = _run_until_failure(FLOWS / "ER2-SEG-PTPA-TopRight.yaml", config_copy)
    assert code == 1
    number, command, reply = replies[-1]
    assert command == "MoveChuckContact"
    assert reply.error == {
        "code": 409,
        "message": "Contact only in the probing area (SENTIO reports 'OffAxisCamera'): run MoveChuckWide first",
    }
    calls = _calls(caplog)
    assert "go_to_contact()" not in calls
    assert calls[-3:] == ["local_mode()", "local_mode()", "disconnect()"]


# The ITS3 order for the run on WPMIT (the review of #420): the order of tests/its3_steps.py, with the values of the
# checklist, from Initialize to Disconnect.


def _converted(path):
    return [(request.command, validate(request)[1]) for request in load_steps(path)]


def test_the_its3_file_is_the_order_of_the_script_with_the_values_of_the_checklist():
    from its3_steps import ORDER

    steps = _converted(ITS3_FILE)
    expected = []
    for command, params in [ORDER[0], ("MoveChuckSeparation", {})] + ORDER[1:-1] + [("Disconnect", {})]:
        params = dict(params)
        if command == "OpenProject":
            params.update(waferOrientation="West", probeCardOrientation="West")
        if command == "MoveChuckXYPrecise":
            # The checklist's offset of 10 um, and its undo.
            params["y"] = 10.0 if params["y"] > 0 else -10.0
        expected.append((command, params))
    assert [command for command, _ in steps] == [command for command, _ in expected]
    for (command, params), (_, wanted) in zip(steps, expected):
        assert params == validate(Request(command=command, params=wanted))[1], command


def test_the_its3_file_numbers_its_steps():
    lines = [line for line in ITS3_FILE.read_text(encoding="utf-8").splitlines() if line.startswith("- ")]
    assert [int(line.rsplit("# ", 1)[1]) for line in lines] == list(range(1, len(lines) + 1))
    total = len(lines)
    assert total == len(load_steps(ITS3_FILE)) == 43
    head = ITS3_FILE.read_text(encoding="utf-8").split("\n- ", 1)[0]
    assert f"[n/{total}]" in head
    precise = next(n for n, line in enumerate(lines, start=1) if "MoveChuckXYPrecise x=0 y=10 " in line)
    contact = next(n for n, line in enumerate(lines, start=1) if n > precise and "MoveChuckContact" in line)
    assert f"Step {precise}, MoveChuckXYPrecise x=0 y=10" in head
    assert f"skip step {contact}" in head and f"step {contact + 1} on" in head


def test_the_its3_file_runs_on_the_simulator(config_copy):
    config = load_config(config_copy, mock=True)
    replies = []
    code = run_file(ITS3_FILE, config, on_reply=lambda number, request, reply: replies.append((request.command, reply)))
    assert code == 0, [(command, reply.error) for command, reply in replies if not reply.ok]
    assert len(replies) == 43 and all(reply.ok for _, reply in replies)
    precise = [reply.data for command, reply in replies if command == "MoveChuckXYPrecise"]
    assert [data["reached"] for data in precise] == [True, True]
    assert precise[1]["y"] == pytest.approx(precise[0]["y"] - 10.0)
