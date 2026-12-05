"""The command order of the ITS3 script (`ITS3TestAgent/its3_test_agent.py`, inventory B3, C.3), without the users, as
steps for the engine: the tests of #410 (`test_its3_order.py`, `test_its3_thinned.py`), and #411 for the same order
through `wptool.compat`.

Not a test file: the test files import it, as `machine_steps`.
"""

from machine_steps import execute

BAM = "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
SEG = "ER2_MOSAIX_Vertical_V0_NotchW_ArrowW"
THINNED = "ER2_MOSAIX_Thinned_L2_Vertical_V0_NotchW_ArrowW"

# The precise offset of the ITS3 config ER2B_Pad (die_overrides, precise_offset_um [0, 23474.965]).
OFFSET_Y = 23474.965
# The error of every XY move of the simulator while the offset is applied: the loop must correct it.
MOVE_ERROR_UM = (1.5, -2.0)

# The keys that the ITS3 script sends with every request (D13): accepted and ignored.
USER = {"user": "user1", "waferAgentName": "WPMIT"}

# BAM00 and SEG1 of ITS3TestAgent/run_list.csv (the column WP[col,row]).
BAM_DIE = {"col": -3, "row": 0}
SEG_DIE = {"col": 0, "row": 1}

INIT = [
    # Lines 497-587: the BAM project, off-axis, center, focus, align on (-1, 1), home.
    ("OpenProject", {"projectName": BAM}),
    ("MoveChuckOffAxis", {}),
    ("MoveChuckCenter", {}),
    ("AutoFocus", {}),
    ("AlignWafer", {"align_die_col": -1, "align_die_row": 1}),
    ("FindHome", {}),
]


def chip(project, die, precise_offset=None):
    """`_wp_move_to_die` (lines 808-912), with re_enable_ptpa and PTPA selected."""
    steps = [
        ("MoveChuckSeparation", {}),
        ("MoveChuckOffAxis", {}),
        ("OpenProject", {"projectName": project}),
        ("FindHome", {}),
        ("MoveChuckRowColumn", dict(die)),
        ("SetPTPA", {"enable": False}),
        ("SetPTPA", {"enable": True}),
        ("RunPTPA", {}),
        ("MoveChuckWide", {}),
        # Lines 884-890: the manual offset, a constant of the script for both chip types.
        ("MoveChuckXY", {"x": 15.0, "y": 0.0, "position": "Relative"}),
    ]
    if precise_offset is not None:
        # Lines 899-905, 292-299.
        steps.append(("MoveChuckXYPrecise", {"x": precise_offset[0], "y": precise_offset[1], "position": "Relative"}))
    steps.append(("MoveChuckContact", {}))
    return steps


SWITCH_TO_SEG = [
    # _change_wp_project (lines 914-943, 1040-1055); its MoveChuckOffAxis first undoes the pending offset (lines 255-261,
    # 301-317).
    ("MoveChuckSeparation", {}),  # the switch
    ("MoveChuckSeparation", {}),  # the undo
    ("MoveChuckXYPrecise", {"x": -0.0, "y": -OFFSET_Y, "position": "Relative"}),  # the undo
    ("MoveChuckOffAxis", {}),
    ("OpenProject", {"projectName": SEG}),
    ("MoveChuckCenter", {}),
    ("AutoFocus", {}),
    ("FindHome", {}),
]

CLEANUP = [
    # Lines 1101-1129.
    ("MoveChuckSeparation", {}),
    ("MoveChuckOffAxis", {}),
    ("MoveChuckHome", {}),
    ("Shutdown", {}),
]

ORDER = (
    [("Initialize", {})]
    + INIT
    + chip(BAM, BAM_DIE, precise_offset=(0.0, OFFSET_Y))
    + SWITCH_TO_SEG
    + chip(SEG, SEG_DIE)
    + CLEANUP
)


def run_order(engine, order, before=None):
    """Run the steps; `before(index, command)` may change the simulator first. Returns the replies."""
    replies = []
    for index, (command, params) in enumerate(order):
        if before is not None:
            before(index, command)
        reply = execute(engine, command, **params, **USER)
        assert reply.ok, (index, command, params, reply.error)
        replies.append((command, params, reply))
    return replies
