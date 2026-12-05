"""A text that goes to SENTIO as one argument of a command (the review of #419): the SENTIO library sends each command
as one line ("open_project <name>, True\\n"), so a line break in a project name would send the rest of the name as
more commands (a contact, a die move, with no check), and every later answer would be read for the wrong command. A
comma is SENTIO's separator of arguments.

Two guards: the parameter check refuses a line break, any other control character, DEL and a comma in a project name
before any machine call (`sentio_text=True`); the driver layer refuses any text with a line break before it sends it.
"""

import json

import pytest

from conftest import run_tool, write_config
from machine_steps import BAM, SEG, connected, execute
from wptool.driver import Machine
from wptool.params import check_sentio_text
from wptool.registry import Param
from wptool.replies import ToolError
from wptool.simulator import SimulatedProber

BAD = [
    ("A\nB", "a line break"),
    ("A\rB", "a line break"),
    ("A\r\nB", "a line break"),
    ("A\tB", "the control character U+0009"),
    ("A\x00B", "the control character U+0000"),
    ("A\x1bB", "the control character U+001B"),
    ("A\x7fB", "the control character U+007F"),
    ("A,B", "a comma (SENTIO's separator of arguments)"),
    ("ER2_X\nmove_chuck_contact\nmap:step_die 5", "a line break"),
]


@pytest.fixture
def engine(mock_engine):
    return mock_engine


@pytest.mark.parametrize("value, what", BAD, ids=[repr(value) for value, _ in BAD])
def test_the_rule(value, what):
    with pytest.raises(ToolError) as caught:
        check_sentio_text("projectName", value)
    assert caught.value.code == 400
    assert caught.value.message == f"Invalid value for 'projectName': {what} cannot be sent to SENTIO"


@pytest.mark.parametrize("value", [BAM, "ER2B_Pad_babyMOSAIX_Vertical_V0_NotchW_ArrowW", " ER2 test ", "Ωµ-1.2;x", ""])
def test_a_name_without_them_passes(value):
    check_sentio_text("projectName", value)


@pytest.mark.parametrize("value, what", BAD, ids=[repr(value) for value, _ in BAD])
def test_open_project_refuses_it_and_sends_nothing(engine, value, what):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=value)
    assert reply.error == {"code": 400, "message": f"Invalid value for 'projectName': {what} cannot be sent to SENTIO"}
    # The parameter check comes before the separation check: not even the position query.
    assert sim.calls == []


@pytest.mark.parametrize("value, what", BAD, ids=[repr(value) for value, _ in BAD])
@pytest.mark.parametrize("key", ["projectName", "alignmentProject"])
def test_init_probing_refuses_it_in_both_names_and_sends_nothing(engine, key, value, what):
    sim = connected(engine)
    params = {"projectName": SEG, "alignmentProject": BAM, key: value}
    reply = execute(engine, "InitProbing", **params)
    assert reply.error == {"code": 400, "message": f"Invalid value for '{key}': {what} cannot be sent to SENTIO"}
    assert sim.calls == []


@pytest.mark.parametrize("value", ["A\nB", "A,B"])
def test_a_die_move_refuses_it_in_its_project_and_sends_nothing(engine, value):
    sim = connected(engine)
    assert execute(engine, "MoveChuckRowColumn", label="SEG3", projectName=value).error["code"] == 400
    assert execute(engine, "MoveChuckRowColumn", col=0, row=0, projectName=value).error["code"] == 400
    assert sim.calls == []


def test_run_refuses_the_file_before_its_first_step(tmp_path, log_file):
    config = write_config(tmp_path / "run.json", log_file)
    steps = tmp_path / "steps.json"
    steps.write_text(json.dumps(["Initialize", "MoveChuckSeparation", {"command": "OpenProject", "params": {"projectName": "A\nmove_chuck_contact"}}]))
    result = run_tool(["run", str(steps), "--mock", "--config", str(config)], cwd=tmp_path)
    assert result.returncode == 2
    assert b"Invalid value for 'projectName': a line break cannot be sent to SENTIO" in result.stderr + result.stdout
    # Nothing ran: no connect, no machine call.
    log = log_file.read_text(encoding="utf-8", errors="replace") if log_file.exists() else ""
    assert "machine: " not in log


def test_the_rule_is_only_for_texts():
    with pytest.raises(ValueError, match="only for the type string"):
        Param("integer", sentio_text=True)


def test_the_project_names_of_the_commands_have_the_rule():
    from wptool.registry import REGISTRY

    marked = sorted(f"{name}.{key}" for name, spec in REGISTRY.items() for key, param in spec.params.items() if param.sentio_text)
    assert marked == [
        "InitProbing.alignmentProject",
        "InitProbing.projectName",
        "MoveChuckRowColumn.projectName",
        "OpenProject.projectName",
    ]


# The last guard of the driver layer: any text with a line break, whatever the method.


class Recorder:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        return lambda *args: self.calls.append((name, args))


@pytest.mark.parametrize("text", ["A\nB", "A\rB", "\n", "A\r\n"])
def test_the_driver_layer_sends_no_text_with_a_line_break(text):
    driver = Recorder()
    machine = Machine(driver, "192.0.2.10:35555")
    with pytest.raises(ToolError) as caught:
        machine.open_project(text)
    assert caught.value.code == 400
    assert caught.value.message == "open_project: a text with a line break cannot be sent to SENTIO (it would be more than one command)"
    # Nothing was sent, so the request was not touched by it.
    assert driver.calls == [] and machine.touched is False


def test_the_guard_names_the_method_and_lets_other_values_through():
    driver = Recorder()
    machine = Machine(driver, "192.0.2.10:35555")
    with pytest.raises(ToolError, match="^set_contact_height: a text with a line break"):
        machine._call("set_contact_height", "10\n")
    # A comma, a tab, numbers, booleans: only the line break is the guard's (the parameter check has the rest).
    machine.open_project("A,B\tC")
    machine.go_to_die(1, 2)
    machine.set_ptpa(True)
    assert driver.calls == [("open_project", ("A,B\tC",)), ("go_to_die", (1, 2)), ("set_ptpa", (True,))]


def test_the_guard_on_the_simulator():
    sim = SimulatedProber()
    machine = Machine(sim.link(), "mock:0")
    with pytest.raises(ToolError):
        machine.open_project("ER2_X\nmove_chuck_contact")
    assert sim.calls == [] and sim.project is None


# With the real SENTIO library, over TCP to the fake SENTIO of test_timeout (what the review saw).


@pytest.fixture
def sentio():
    pytest.importorskip("sentio_prober_control.Sentio.ProberSentio", reason="the real SENTIO library (pip install -r requirements.txt)")
    from test_timeout import FakeSentio

    server = FakeSentio()
    yield server
    server.close()


def test_with_the_real_library_nothing_of_the_name_reaches_sentio(sentio, log_file):
    from wptool.config import Config
    from wptool.engine import Engine, Request

    engine = Engine(Config(log=str(log_file), machine=sentio.machine))
    try:
        assert engine.execute(Request(command="Initialize")).ok
        # The *LOCAL at the end of Initialize gets no answer: wait until SENTIO has read it.
        sentio.wait_for("*LOCAL")
        assert sentio.lines[-1] == "*LOCAL"
        before = list(sentio.lines)
        reply = engine.execute(Request(command="OpenProject", params={"projectName": "ER2_X\nmove_chuck_contact\nmap:step_die 5"}))
        assert reply.error["code"] == 400
        # The last guard alone, through the real driver: nothing is sent either.
        with pytest.raises(ToolError):
            engine.connection.machine.open_project("ER2_X\nmove_chuck_contact")
        # The connection still reads the right answers: the next query gets its own answer.
        reply = engine.execute(Request(command="GetChuckPosition"))
        assert reply.data["chuckPosition"] == "In Separation"
        # SENTIO answered that query, so it had read every line sent before it: nothing came between (not even the
        # *LOCAL of a touched request).
        assert sentio.lines[len(before)] == "status:get_prop Z_Position_Hint, chuck"
    finally:
        engine.connection.close()
    assert not any(line.startswith(("open_project", "move_chuck_contact", "map:step_die")) for line in sentio.lines)
