"""InitProbing (#409): independent of earlier requests (D10). It opens its project itself, aligns on the alignment
project (opened only when it differs), opens its project again, and finds home; on a failure, the rest as WPAgent."""

import json

import pytest

from conftest import write_config
from machine_steps import BAM, FACT_CALLS, SEG, connected, execute, expected_facts, names, only_the_connection
from wptool.driver import MachineTimeout
from wptool.events import MemorySink

SWITCHED = [
    ("go_to_separation", ()),
    ("open_project", (SEG,)),
    ("move_chuck_offaxis_area", ()),
    ("move_chuck_center", ()),
    ("auto_focus", ()),
    ("open_project", (BAM,)),
    ("align_wafer", (-1, 1, 0)),
    ("open_project", (SEG,)),
    ("find_home", ()),
]
SAME = [
    ("go_to_separation", ()),
    ("open_project", (BAM,)),
    ("move_chuck_offaxis_area", ()),
    ("move_chuck_center", ()),
    ("auto_focus", ()),
    ("align_wafer", (-1, 1, 0)),
    ("find_home", ()),
]

# The end of a failed InitProbing: the alive check after a failed request (#426: it sends nothing), then local_mode().
FAILED_GIVE_BACK = [("is_alive", ()), ("local_mode", ())]


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def init(engine, **params):
    return execute(engine, "InitProbing", **params)


def test_a_project_that_aligns_on_another_one_right_after_initialize(engine):
    # No OpenProject before: it opens its project first, then aligns on the alignment project, then opens it again.
    sim = connected(engine)
    reply = init(engine, projectName=SEG, alignmentProject=BAM)
    assert reply.ok, reply
    assert sim.calls == SWITCHED + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    assert reply.data == {
        "message": (
            f"Initialization complete. Alignment was done with project '{BAM}'; project '{SEG}' is open again. "
            "(orientation not checked)"
        ),
        "projectName": SEG,
        "alignmentProject": BAM,
        "alignDie": {"col": -1, "row": 1},
        "orientationChecked": False,
        "facts": expected_facts(sim),
    }
    # SENTIO has the project of the measurement open at the end, and the facts say so.
    assert sim.project == SEG == reply.data["facts"]["projectName"]
    assert sim.aligned
    only_the_connection(engine)


def test_a_project_that_aligns_on_itself_opens_it_once(engine):
    sim = connected(engine)
    reply = init(engine, projectName=BAM, alignmentProject=BAM, waferOrientation="West", probeCardOrientation="West")
    assert reply.ok, reply
    assert sim.calls == SAME + [(name, ()) for name in FACT_CALLS] + [("local_mode", ())]
    assert reply.data["message"] == "Initialization complete"
    assert reply.data["orientationChecked"] is True


def test_the_same_name_in_another_case_is_the_same_project(engine):
    # As WPAgent (line 762): the names are compared without their case.
    sim = connected(engine)
    assert init(engine, projectName=BAM, alignmentProject=BAM.lower()).ok
    assert [call for call in sim.calls if call[0] == "open_project"] == [("open_project", (BAM,))]


@pytest.mark.parametrize(
    "params, die",
    [({}, (-1, 1)), ({"align_die_col": 0, "align_die_row": 2}, (0, 2)), ({"align_die_col": "-3", "align_die_row": "4"}, (-3, 4))],
)
def test_the_die_from_the_parameters_or_the_default_of_wpagent(engine, params, die):
    sim = connected(engine)
    reply = init(engine, projectName=SEG, alignmentProject=BAM, **params)
    assert reply.ok, reply
    assert ("align_wafer", (*die, 0)) in sim.calls
    assert reply.data["alignDie"] == {"col": die[0], "row": die[1]}
    assert (sim.col, sim.row) == die


@pytest.mark.parametrize(
    "params, text",
    [
        ({"alignmentProject": BAM}, "Missing required parameter 'projectName' for InitProbing"),
        ({"projectName": SEG}, "Missing required parameter 'alignmentProject' for InitProbing"),
        ({"projectName": " ", "alignmentProject": BAM}, "The parameter projectName must not be empty"),
        ({"projectName": SEG, "alignmentProject": ""}, "The parameter alignmentProject must not be empty"),
        ({"projectName": SEG, "alignmentProject": BAM, "align_die_col": "a"}, "Invalid type for 'align_die_col': expected integer"),
        ({"projectName": SEG, "alignmentProject": BAM, "subsite": 1}, "Unknown parameter 'subsite' for InitProbing"),
    ],
)
def test_a_refusal_sends_nothing_to_the_machine(engine, params, text):
    sim = connected(engine)
    assert init(engine, **params).error == {"code": 400, "message": text}
    assert sim.calls == []


def test_no_separation_check_its_first_call_is_go_to_separation(engine):
    sim = connected(engine)
    sim.move_chuck_wide()
    sim.go_to_contact()
    sim.calls.clear()
    assert init(engine, projectName=SEG, alignmentProject=BAM).ok
    assert sim.calls[0] == ("go_to_separation", ())


# Failures: the remaining steps as WPAgent's lines 785-812, then 500; local_mode(); the next command runs.


def _fail_and_run(engine, method, params, nth=1):
    sim = connected(engine)
    if nth == 1:
        sim.fail_next(method, RuntimeError(f"{method} failed"))
    else:
        # The second call of the method fails (the reopen of the project).
        original = getattr(sim, method)
        seen = []

        def failing(*args):
            seen.append(args)
            if len(seen) == nth:
                sim.calls.append((method, args))
                raise RuntimeError(f"{method} failed")
            return original(*args)

        setattr(sim, method, failing)
    reply = init(engine, **params)
    return sim, reply


def test_a_failed_alignment_opens_the_project_again_and_does_not_find_home(engine):
    sim, reply = _fail_and_run(engine, "align_wafer", {"projectName": SEG, "alignmentProject": BAM})
    assert reply.error == {
        "code": 500,
        "message": "InitProbing failed at step 7 of 9 (Align the wafer on die col=-1, row=1): align_wafer failed",
    }
    assert sim.calls == SWITCHED[:7] + [("open_project", (SEG,)), *FAILED_GIVE_BACK]
    assert sim.project == SEG
    # The tool stays usable: the next command runs.
    assert execute(engine, "MoveChuckSeparation").ok
    only_the_connection(engine)


def test_a_failed_alignment_on_the_project_itself_does_not_open_it_again(engine):
    sim, reply = _fail_and_run(engine, "align_wafer", {"projectName": BAM, "alignmentProject": BAM})
    assert reply.error["code"] == 500
    assert reply.error["message"] == "InitProbing failed at step 6 of 7 (Align the wafer on die col=-1, row=1): align_wafer failed"
    assert sim.calls == SAME[:6] + FAILED_GIVE_BACK


@pytest.mark.parametrize(
    "method, step, what",
    [
        ("go_to_separation", 1, "Go to separation"),
        ("move_chuck_offaxis_area", 3, "Move to the off-axis area"),
        ("move_chuck_center", 4, "Move to the center"),
        ("auto_focus", 5, "Auto focus"),
    ],
)
def test_a_failure_before_the_switch_opens_nothing_more(engine, method, step, what):
    sim, reply = _fail_and_run(engine, method, {"projectName": SEG, "alignmentProject": BAM})
    assert reply.error == {"code": 500, "message": f"InitProbing failed at step {step} of 9 ({what}): {method} failed"}
    # The alignment project was never opened: no reopen, no find_home.
    assert sim.calls == SWITCHED[:step] + FAILED_GIVE_BACK


def test_a_failed_first_open_of_the_project(engine):
    sim, reply = _fail_and_run(engine, "open_project", {"projectName": SEG, "alignmentProject": BAM})
    assert reply.error["message"] == f"InitProbing failed at step 2 of 9 (Open project {SEG}): open_project failed"
    assert sim.calls == SWITCHED[:2] + FAILED_GIVE_BACK


def test_a_failed_open_of_the_alignment_project_opens_the_project_again(engine):
    # WPAgent sets "switch attempted" before the open (line 775): the user's project is opened again.
    sim, reply = _fail_and_run(engine, "open_project", {"projectName": SEG, "alignmentProject": BAM}, nth=2)
    assert reply.error["message"] == f"InitProbing failed at step 6 of 9 (Open the alignment project {BAM}): open_project failed"
    assert sim.calls == SWITCHED[:6] + [("open_project", (SEG,)), *FAILED_GIVE_BACK]


def test_a_failed_reopen_says_which_project_may_be_open(engine):
    sim, reply = _fail_and_run(engine, "open_project", {"projectName": SEG, "alignmentProject": BAM}, nth=3)
    assert reply.error == {
        "code": 500,
        "message": (
            f"InitProbing failed at step 8 of 9 (Open project {SEG} again): open_project failed. The prober may still have "
            f"'{BAM}' open."
        ),
    }
    # No find_home after a failed reopen.
    assert sim.calls == SWITCHED[:8] + FAILED_GIVE_BACK


def test_a_failed_find_home(engine):
    sim, reply = _fail_and_run(engine, "find_home", {"projectName": SEG, "alignmentProject": BAM})
    assert reply.error == {"code": 500, "message": "InitProbing failed at step 9 of 9 (Find home): find_home failed"}
    assert sim.calls == SWITCHED + FAILED_GIVE_BACK


def test_a_failed_alignment_and_a_failed_reopen_are_both_in_the_message(engine):
    sim = connected(engine)
    sim.fail_next("align_wafer", RuntimeError("no target"))
    original = sim.open_project
    count = []

    def open_project(path):
        count.append(path)
        if len(count) == 3:
            sim.calls.append(("open_project", (path,)))
            raise RuntimeError("busy")
        return original(path)

    sim.open_project = open_project
    reply = init(engine, projectName=SEG, alignmentProject=BAM)
    assert reply.error["message"] == (
        "InitProbing failed at step 7 of 9 (Align the wafer on die col=-1, row=1): no target. "
        f"InitProbing failed at step 8 of 9 (Open project {SEG} again): busy. The prober may still have '{BAM}' open."
    )


def test_sentio_that_does_not_answer_ends_it_at_once_with_503(engine):
    sim = connected(engine)
    sim.fail_next("auto_focus", MachineTimeout(900))
    reply = init(engine, projectName=SEG, alignmentProject=BAM)
    assert reply.error["code"] == 503
    # Nothing more is tried after a timeout.
    assert sim.calls == SWITCHED[:5] + FAILED_GIVE_BACK


def test_ctrl_c_in_a_step_is_not_a_failed_step(engine):
    sim = connected(engine)
    sim.fail_next("auto_focus", KeyboardInterrupt())
    with pytest.raises(KeyboardInterrupt):
        init(engine, projectName=SEG, alignmentProject=BAM)
    assert "open_project" not in names(sim)[3:]


def test_ctrl_c_behind_another_error_is_ctrl_c(engine):
    sim = connected(engine)
    error = RuntimeError("release unlocked lock")
    error.__context__ = KeyboardInterrupt()
    sim.fail_next("align_wafer", error)
    with pytest.raises(KeyboardInterrupt):
        init(engine, projectName=SEG, alignmentProject=BAM)
    # No reopen after Ctrl+C.
    assert [call for call in sim.calls if call[0] == "open_project"] == [("open_project", (SEG,)), ("open_project", (BAM,))]


# The progress events


def test_one_progress_event_per_step(mock_config):
    from wptool.engine import Engine, Request

    sink = MemorySink()
    engine = Engine(mock_config, events=sink)
    try:
        connected(engine)
        sink.events.clear()
        assert engine.execute(Request(id="7", command="InitProbing", params={"projectName": SEG, "alignmentProject": BAM})).ok
        steps = [event for event in sink.events if event["event"] == "progress"]
        assert steps == [
            {"id": "7", "event": "progress", "data": {"step": n, "of": 9, "what": what}}
            for n, what in enumerate(
                [
                    "Go to separation",
                    f"Open project {SEG}",
                    "Move to the off-axis area",
                    "Move to the center",
                    "Auto focus",
                    f"Open the alignment project {BAM}",
                    "Align the wafer on die col=-1, row=1",
                    f"Open project {SEG} again",
                    "Find home",
                ],
                start=1,
            )
        ]
    finally:
        engine.connection.close()


def test_the_progress_of_a_failed_alignment_skips_find_home(mock_config):
    from wptool.engine import Engine, Request

    sink = MemorySink()
    engine = Engine(mock_config, events=sink)
    try:
        sim = connected(engine)
        sink.events.clear()
        sim.fail_next("align_wafer", RuntimeError("no target"))
        engine.execute(Request(command="InitProbing", params={"projectName": SEG, "alignmentProject": BAM}))
        assert [event["data"]["step"] for event in sink.events if event["event"] == "progress"] == [1, 2, 3, 4, 5, 6, 7, 8]
    finally:
        engine.connection.close()


def test_the_progress_events_in_serve(serve_tool, tmp_path, log_file):
    config = write_config(tmp_path / "serve.json", log_file)
    serve = serve_tool("--mock", config=config)
    assert serve.read()["event"] == "ready"
    assert serve.read()["event"] == "status"
    assert serve.request({"id": "1", "command": "Initialize"})["status"] == "Success"
    assert serve.read()["event"] == "status"
    serve.send({"id": "2", "command": "InitProbing", "params": {"projectName": BAM, "alignmentProject": BAM}})
    lines = [serve.read() for _ in range(8)]
    assert [line.get("event") for line in lines[:7]] == ["progress"] * 7
    assert [line["data"]["step"] for line in lines[:7]] == list(range(1, 8))
    assert all(line["id"] == "2" and line["data"]["of"] == 7 for line in lines[:7])
    assert lines[7]["id"] == "2" and lines[7]["status"] == "Success", json.dumps(lines[7])
    assert lines[7]["data"]["message"] == "Initialization complete (orientation not checked)"
    serve.close_input()
    assert serve.wait() == 0
