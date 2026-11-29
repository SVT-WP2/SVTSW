"""`wptool.moves.precise_move` (#410) on the simulator, through the driver layer: the algorithm of WPAgent's
`move_chuck_xy_precise` (`WPImagingActions.py` lines 136-234), on `machine.get_chuck_xy()` and
`machine.move_chuck_xy(x, y, reference)` only."""

import ast
import inspect
import math

import pytest

import wptool.moves
from wptool.driver import Machine, MachineError
from wptool.moves import (
    ENCODER_FLOOR_UM,
    MAX_CORRECTION_UM,
    MAX_ITERATIONS,
    CorrectionTooLarge,
    PreciseMoveResult,
    not_reached_text,
    precise_move,
    reached_text,
)
from wptool.simulator import HOME_XY, SimulatedProber

X0, Y0 = HOME_XY


@pytest.fixture
def sim():
    return SimulatedProber()


@pytest.fixture
def machine(sim):
    return Machine(sim.link(), "mock:0")


class Sleeps(list):
    def __call__(self, seconds):
        self.append(seconds)


def drifts(sim, *errors):
    """Each XY move of the simulator gets the next error of `errors` (the last one for every later move)."""
    queue = list(errors)
    original = sim.move_chuck_xy

    def move(x, y, position):
        sim.move_error_um = queue.pop(0) if len(queue) > 1 else queue[0]
        return original(x, y, position)

    sim.move_chuck_xy = move


def xy_calls(sim):
    return [call for call in sim.calls if call[0] in ("get_chuck_xy", "move_chuck_xy")]


def test_without_an_error_it_is_one_move_and_two_reads(sim, machine):
    sleeps = Sleeps()
    result = precise_move(machine, 0, 23474.965, sleep=sleeps)
    assert sim.calls == [
        ("get_chuck_xy", ()),
        ("move_chuck_xy", (0.0, 23474.965, "Relative")),
        ("get_chuck_xy", ()),
    ]
    assert result == PreciseMoveResult(
        x=X0, y=Y0 + 23474.965, error=(0.0, 0.0), iterations=0, reached=True, target=(X0, Y0 + 23474.965), start=(X0, Y0),
        precision_um=1.0,
    )
    assert sleeps == []


def test_a_constant_error_is_corrected_by_the_first_correction(sim, machine):
    # The first correction is twice the error (WPImagingActions.py lines 221-224): with a constant error of every move
    # (the coupling of the axes, move_error_um) it lands on the target.
    sim.move_error_um = (1.5, -2.0)
    sleeps = Sleeps()
    result = precise_move(machine, 10, 20, correction_settle_s=0.3, sleep=sleeps)
    assert xy_calls(sim) == [
        ("get_chuck_xy", ()),
        ("move_chuck_xy", (10.0, 20.0, "Relative")),
        ("get_chuck_xy", ()),
        # The error is target - actual = (-1.5, +2.0): the command is twice that, relative.
        ("move_chuck_xy", (-3.0, 4.0, "Relative")),
        ("get_chuck_xy", ()),
    ]
    assert result.reached is True and result.iterations == 1
    assert (result.x, result.y) == pytest.approx((X0 + 10, Y0 + 20))
    assert result.error == pytest.approx((0.0, 0.0))
    assert sleeps == [0.3]
    assert (sim.x, sim.y) == pytest.approx((X0 + 10, Y0 + 20))


def test_the_learned_coupling_after_the_first_correction(sim, machine):
    # The first move drifts by (3, -4), every correction by (0.5, 0.5): the 2x probe misses, then the coupling is
    # learned (err_before - cmd - err_after, lines 211-215) and the next command is err - coupling (lines 217-220).
    drifts(sim, (3.0, -4.0), (0.5, 0.5))
    result = precise_move(machine, 100, 0, sleep=Sleeps())
    moves = [args for name, args in sim.calls if name == "move_chuck_xy"]
    assert moves[0] == (100.0, 0.0, "Relative")
    # Error after the first move: (-3, +4); the probe: (-6, +8).
    assert moves[1] == pytest.approx((-6.0, 8.0, "Relative"))
    # After the probe the chuck is at target + (3 - 6 + 0.5, -4 + 8 + 0.5) = target + (-2.5, 4.5): the error is
    # (2.5, -4.5), the coupling (-3) - (-6) - 2.5 = 0.5 and 4 - 8 + 4.5 = 0.5, the command (2.0, -5.0).
    assert moves[2] == pytest.approx((2.0, -5.0, "Relative"))
    assert len(moves) == 3
    assert result.reached is True and result.iterations == 2
    assert result.error == pytest.approx((0.0, 0.0), abs=1e-9)


def test_not_reached_with_no_correction_left_does_not_raise(sim, machine):
    # A constant error alone is corrected by the loop, so "not reached" needs max_iterations=0 (or an error that
    # changes): the first move, one read, and the result with the remaining error.
    sim.move_error_um = (0.0, 1.5)
    result = precise_move(machine, 0, 10, max_iterations=0, sleep=Sleeps())
    assert [name for name, _ in xy_calls(sim)] == ["get_chuck_xy", "move_chuck_xy", "get_chuck_xy"]
    assert result.reached is False and result.iterations == 0
    assert result.error == pytest.approx((0.0, -1.5))
    # The chuck has moved (the ITS3 script relies on it).
    assert (sim.x, sim.y) == pytest.approx((X0, Y0 + 11.5))
    assert not_reached_text(result) == "Precision not reached after 0 corrections: residual=(+0.00, -1.50) µm  (tolerance=1.00 µm)"


def test_not_reached_after_every_correction(sim, machine):
    # The chuck does not follow the corrections (a limit of the stage): the loop sends max_iterations corrections,
    # reads after each, and ends with the error it has.
    sim.move_error_um = (0.0, 5.0)
    original = sim.move_chuck_xy
    sent = []

    def move(x, y, position):
        sent.append((x, y, position))
        if len(sent) == 1:
            return original(x, y, position)
        sim.calls.append(("move_chuck_xy", (x, y, position)))
        return sim.x, sim.y

    sim.move_chuck_xy = move
    sleeps = Sleeps()
    result = precise_move(machine, 0, 0, max_iterations=3, sleep=sleeps)
    assert [name for name, _ in xy_calls(sim)] == ["get_chuck_xy"] + ["move_chuck_xy", "get_chuck_xy"] * 4
    assert result.reached is False and result.iterations == 3
    assert result.error == pytest.approx((0.0, -5.0))
    assert sleeps == [0.2, 0.2, 0.2]
    # The probe is twice the error; then the coupling learned from a stage that did not move (-cmd) makes it grow.
    assert [move[1] for move in sent[1:]] == pytest.approx([-10.0, -15.0, -15.0])
    assert not_reached_text(result) == "Precision not reached after 3 corrections: residual=(+0.00, -5.00) µm  (tolerance=1.00 µm)"


def test_the_absolute_target(sim, machine):
    # Lines 142-151: the target is the absolute position, and the first move goes there from the start read.
    sim.move_error_um = (0.4, -0.3)
    result = precise_move(machine, 999, 999, abs_target_x=1500.0, abs_target_y=-1700.0, sleep=Sleeps())
    moves = [args for name, args in sim.calls if name == "move_chuck_xy"]
    assert moves[0] == pytest.approx((1500.0 - X0, -1700.0 - Y0, "Relative"))
    assert result.target == (1500.0, -1700.0)
    assert result.reached is True and result.iterations == 0  # the error is within 1 µm
    assert (sim.x, sim.y) == pytest.approx((1500.4, -1700.3))


def test_zero_targets_the_position(sim, machine):
    sim.move_error_um = (2.0, 0.0)
    result = precise_move(machine, 500, -500, position="Zero", sleep=Sleeps())
    moves = [args for name, args in sim.calls if name == "move_chuck_xy"]
    # The first move with Zero, every correction Relative (line 232).
    assert moves == [(500.0, -500.0, "Zero"), (-4.0, 0.0, "Relative")]
    assert result.target == (500.0, -500.0) and result.reached is True
    assert (sim.x, sim.y) == pytest.approx((500.0, -500.0))


def test_center_is_one_plain_move_without_the_loop(sim, machine):
    sim.move_error_um = (5.0, 5.0)
    sleeps = Sleeps()
    result = precise_move(machine, 1, 2, position="Center", sleep=sleeps)
    # Lines 163-166: the start read, one move, no read after it, no correction even with an error.
    assert sim.calls == [("get_chuck_xy", ()), ("move_chuck_xy", (1.0, 2.0, "Center"))]
    assert result.looped is False and result.reached is None and result.iterations == 0
    assert result.x is None and result.error is None and result.target is None
    assert reached_text(result) == "Moved (unsupported reference 'Center', no loop)"
    assert sleeps == []


@pytest.mark.parametrize("precision", [0.0, 0.05, -1.0])
def test_the_precision_is_never_below_0_10(sim, machine, precision):
    # Lines 185-186: an error of 0.08 µm is within the floor of 0.10 µm, whatever smaller precision is asked.
    sim.move_error_um = (0.08, -0.08)
    result = precise_move(machine, 10, 10, precision_um=precision, sleep=Sleeps())
    assert ENCODER_FLOOR_UM == 0.10
    assert result.reached is True and result.iterations == 0
    assert result.precision_um == precision


def test_the_text_of_not_reached_names_the_precision_asked(sim, machine):
    # WPAgent's text shows the precision that was asked (lines 244-246), not the floor that the loop used.
    sim.move_error_um = (0.0, 0.5)
    result = precise_move(machine, 0, 10, precision_um=0.05, max_iterations=0, sleep=Sleeps())
    assert result.reached is False
    assert not_reached_text(result) == "Precision not reached after 0 corrections: residual=(+0.00, -0.50) µm  (tolerance=0.05 µm)"


def test_above_the_floor_the_precision_asked_is_used(sim, machine):
    sim.move_error_um = (0.3, 0.0)
    assert precise_move(machine, 10, 10, precision_um=0.2, max_iterations=0, sleep=Sleeps()).reached is False
    assert precise_move(machine, 10, 10, precision_um=0.5, max_iterations=0, sleep=Sleeps()).reached is True


def test_an_error_equal_to_the_precision_is_reached(sim, machine):
    # err_max <= accept_err (line 204): exactly 1.0 with the precision 1.0 is within it.
    sim.move_error_um = (1.0, 0.0)
    result = precise_move(machine, 10, 10, max_iterations=0, sleep=Sleeps())
    assert result.error == (-1.0, 0.0)
    assert result.reached is True


def test_the_limit_is_on_each_axis(sim, machine):
    # max(|ex|, |ey|) <= precision (lines 198, 204): 0.9 on each axis is within 1.0, though the distance is 1.27.
    sim.move_error_um = (0.9, -0.9)
    assert precise_move(machine, 10, 10, max_iterations=0, sleep=Sleeps()).reached is True


def test_a_relative_move_stays_relative_after_any_history(sim, machine):
    sim.x, sim.y = 12345.0, -678.0
    result = precise_move(machine, 15, 0, sleep=Sleeps())
    assert ("move_chuck_xy", (15.0, 0.0, "Relative")) in sim.calls
    assert (sim.x, sim.y) == (12360.0, -678.0)
    assert result.target == (12360.0, -678.0)


def test_no_settle_wait_with_0(sim, machine):
    sim.move_error_um = (3.0, 0.0)
    sleeps = Sleeps()
    precise_move(machine, 10, 10, correction_settle_s=0, sleep=sleeps)
    assert sleeps == []


@pytest.mark.parametrize(
    "kwargs, text",
    [
        ({"position": "relative"}, "Unknown reference 'relative'"),
        ({"abs_target_x": 1.0}, "abs_target_x and abs_target_y come together"),
        ({"abs_target_y": 1.0}, "abs_target_x and abs_target_y come together"),
        ({"position": "Zero", "abs_target_x": 1.0, "abs_target_y": 2.0}, "An absolute target needs position Relative, not Zero"),
        ({"position": "Center", "abs_target_x": 1.0, "abs_target_y": 2.0}, "An absolute target needs position Relative, not Center"),
        ({"max_iterations": -1}, "max_iterations must not be negative"),
        ({"correction_settle_s": -0.1}, "correction_settle_s must not be negative"),
        ({"correction_settle_s": 10.5}, "correction_settle_s must not be above 10"),
    ],
)
def test_a_request_that_would_move_wrongly_is_refused_before_any_call(sim, machine, kwargs, text):
    with pytest.raises(ValueError, match=text):
        precise_move(machine, 1, 2, sleep=Sleeps(), **kwargs)
    assert sim.calls == []


@pytest.mark.parametrize("bad", [math.nan, math.inf])
def test_a_position_that_is_not_a_number_stops_before_the_next_move(sim, machine, bad):
    original = sim.get_chuck_xy
    reads = []

    def get_chuck_xy():
        reads.append(1)
        x, y = original()
        return (x, bad) if len(reads) == 2 else (x, y)

    sim.get_chuck_xy = get_chuck_xy
    with pytest.raises(MachineError, match="not a finite number"):
        precise_move(machine, 10, 10, sleep=Sleeps())
    # The first move, then the bad read: no correction is sent with it.
    assert [name for name, _ in sim.calls if name == "move_chuck_xy"] == ["move_chuck_xy"]


def test_a_bad_start_read_moves_nothing(sim, machine):
    sim.get_chuck_xy = lambda: (math.nan, 0.0)
    with pytest.raises(MachineError):
        precise_move(machine, 10, 10, sleep=Sleeps())
    assert sim.calls == []


def test_only_the_driver_layer_is_called():
    """D19: the loop calls machine.get_chuck_xy() and machine.move_chuck_xy() only, never the SENTIO library object
    (WPAgent calls prober.prober, which fails on any mock)."""
    tree = ast.parse(inspect.getsource(wptool.moves))
    attributes = {node.attr for node in ast.walk(tree) if isinstance(node, ast.Attribute)}
    assert "prober" not in attributes
    modules = {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}
    modules |= {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
    assert not any("sentio" in str(name).lower() for name in modules)
    on_machine = {
        node.attr
        for node in ast.walk(tree)
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "machine"
    }
    assert on_machine == {"get_chuck_xy", "move_chuck_xy"}


def test_the_loop_names_the_lines_of_wpagent():
    source = inspect.getsource(wptool.moves).lower()
    for lines in ("lines 142-166", "lines 185-186", "lines 211-215", "lines 221-224", "lines 163-166", "line 232"):
        assert lines in source, lines
    assert "wpagent/actions/wpimagingactions.py` lines 88-259, commit\na862772f" in source


def test_the_default_sleep_is_time_sleep():
    import time

    assert inspect.signature(precise_move).parameters["sleep"].default is time.sleep


# The order of a correction: the move, then the settle wait, then the read (the review of #420). A wait before the
# move would let the next read come while the stage still moves.


def test_the_wait_comes_after_the_correction_and_before_the_read(sim, machine):
    sim.move_error_um = (2.0, 0.0)
    precise_move(machine, 10, 10, correction_settle_s=0.4, sleep=lambda seconds: sim.calls.append(("sleep", (seconds,))))
    assert [name for name, _ in sim.calls] == [
        "get_chuck_xy", "move_chuck_xy", "get_chuck_xy", "move_chuck_xy", "sleep", "get_chuck_xy",
    ]
    assert sim.calls[4] == ("sleep", (0.4,))


# The limits that WPAgent does not have (the review of #420): the number of corrections and the size of a correction.


def test_a_first_move_that_did_not_happen_is_not_corrected_by_the_whole_move_twice(sim, machine):
    # The stage does not make the first move: the error is the whole move, and WPAgent's probe would be twice it
    # (46.9 mm for the ITS3 offset). The loop stops before it sends it.
    original = sim.move_chuck_xy

    def first_move_lost(x, y, position):
        if not [call for call in sim.calls if call[0] == "move_chuck_xy"]:
            sim.calls.append(("move_chuck_xy", (x, y, position)))
            return sim.x, sim.y
        return original(x, y, position)

    sim.move_chuck_xy = first_move_lost
    with pytest.raises(CorrectionTooLarge) as stopped:
        precise_move(machine, 0, 23474.965, sleep=Sleeps())
    assert stopped.value.code == 500
    assert stopped.value.message == (
        "Precise move stopped before correction #1: (+0.000, +46949.930) µm is larger than the limit of 50 µm on an axis, "
        "so the stage did not follow. The chuck is at x=1000.000, y=-2000.000 (target x=1000.000, y=21474.965); the "
        "correction was not sent."
    )
    assert [call for call in sim.calls if call[0] == "move_chuck_xy"] == [("move_chuck_xy", (0.0, 23474.965, "Relative"))]
    assert (sim.x, sim.y) == HOME_XY


def test_a_stage_that_moves_the_wrong_way_stops_at_the_limit(sim, machine):
    # Every correction moves the other way: the error grows (5, 15, 50) and the corrections with it (10, 35, 70).
    sim.move_error_um = (0.0, -5.0)
    original = sim.move_chuck_xy
    sent_moves = []

    def wrong_way(x, y, position):
        sent_moves.append((x, y))
        if len(sent_moves) == 1:
            return original(x, y, position)
        sim.move_error_um = (0.0, 0.0)
        return original(-x, -y, position)

    sim.move_chuck_xy = wrong_way
    with pytest.raises(CorrectionTooLarge, match=r"before correction #3: \(\+0\.000, \+70\.000\) µm is larger than the limit"):
        precise_move(machine, 0, 10, max_iterations=3, sleep=Sleeps())
    assert sent_moves == [(0.0, 10.0), (0.0, 10.0), (0.0, 35.0)]


def test_a_correction_of_the_limit_is_sent_and_one_above_it_is_not(sim, machine):
    assert MAX_CORRECTION_UM == 50.0
    # An error of 25 µm: the probe is 50 µm, on the limit.
    sim.move_error_um = (0.0, -25.0)
    assert precise_move(machine, 0, 10, sleep=Sleeps()).reached is True
    assert ("move_chuck_xy", (0.0, 50.0, "Relative")) in sim.calls
    sim.calls.clear()
    sim.move_error_um = (0.0, -25.0005)
    with pytest.raises(CorrectionTooLarge):
        precise_move(machine, 0, 10, sleep=Sleeps())
    assert [args for name, args in sim.calls if name == "move_chuck_xy"] == [(0.0, 10.0, "Relative")]


def test_the_limit_is_on_either_axis(sim, machine):
    sim.move_error_um = (-30.0, 0.5)
    with pytest.raises(CorrectionTooLarge, match=r"\(\+60\.000, -1\.000\) µm"):
        precise_move(machine, 10, 10, sleep=Sleeps())


def test_at_most_100_corrections(sim, machine):
    assert MAX_ITERATIONS == 100
    with pytest.raises(ValueError, match="max_iterations must not be above 100"):
        precise_move(machine, 1, 2, max_iterations=101, sleep=Sleeps())
    assert sim.calls == []
    # 100 is allowed.
    sim.move_error_um = (0.0, 0.0)
    assert precise_move(machine, 1, 2, max_iterations=100, sleep=Sleeps()).reached is True


# What is sent: rounded to 1 nm, never in the exponent form (the review of #420).


def test_an_axis_on_its_target_sends_0_not_the_float_rest(sim, machine):
    # x lands 3.6e-12 µm off its target, y 2 µm off: the probe of x would be -7.3e-12, written by the library as
    # "-7.275957614183426e-12".
    sim.move_error_um = (3.637978807091713e-12, -2.0)
    result = precise_move(machine, 0, 10, sleep=Sleeps())
    assert result.reached is True
    moves = [args for name, args in sim.calls if name == "move_chuck_xy"]
    assert moves == [(0.0, 10.0, "Relative"), (0.0, 4.0, "Relative")]
    for x, y, _ in moves:
        for value in (x, y):
            # What the library writes into the command line (str.format): no exponent, no -0.0.
            assert "e" not in "{0}".format(value) and "{0}".format(value) != "-0.0"
            assert value == round(value, 3)


@pytest.mark.parametrize("position", ["Relative", "Zero", "Center"])
def test_every_coordinate_sent_is_rounded_to_1_nm(sim, machine, position):
    sim.move_error_um = (0.4, -0.3) if position != "Center" else (0.0, 0.0)
    result = precise_move(machine, 12.3456789, -0.0004, position=position, sleep=Sleeps())
    first = next(args for name, args in sim.calls if name == "move_chuck_xy")
    assert first == (12.346, 0.0, position)
    assert "{0}".format(first[1]) == "0.0"
    if position == "Relative":
        # The target is the one of the request, not of the rounded move (as WPAgent).
        assert result.target == (X0 + 12.3456789, Y0 - 0.0004)


def test_the_absolute_target_move_is_rounded(sim, machine):
    precise_move(machine, 0, 0, abs_target_x=1500.1234567, abs_target_y=-1700.0000001, sleep=Sleeps())
    first = next(args for name, args in sim.calls if name == "move_chuck_xy")
    assert first == (500.123, 300.0, "Relative")


# The end position is the last read, not the target (the review of #420).


def test_the_result_is_where_the_chuck_is_not_the_target(sim, machine):
    # Within the precision with an error left: the result reports the read position and the error that is left.
    sim.move_error_um = (0.4, -0.3)
    result = precise_move(machine, 0, 10, sleep=Sleeps())
    assert result.reached is True and result.iterations == 0
    assert (result.x, result.y) == pytest.approx((X0 + 0.4, Y0 + 9.7))
    assert result.target == (X0, Y0 + 10)
    assert result.error == pytest.approx((-0.4, 0.3))
