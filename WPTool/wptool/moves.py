"""The closed-loop XY move of the chuck (#410): `precise_move`, for the command MoveChuckXYPrecise.

The algorithm of WPAgent's `move_chuck_xy_precise` (`WPAgent/actions/WPImagingActions.py` lines 88-259, commit
a862772f), written new on the driver layer (D19): it calls only `machine.get_chuck_xy()` and
`machine.move_chuck_xy(x, y, reference)`. WPAgent reads the position and sends the corrections through the SENTIO
library object of its driver (`.prober`, lines 136-137 and 232), which fails on any mock; the machine calls are the same
(the library sends `get_chuck_xy Wafer, Z` and `move_chuck_xy R, <x>, <y>`), so the loop also runs on the simulator.

It stays in `WPTool/` (D2): WPAgent keeps its own loop. It keeps nothing between calls (D10): what it learns (the
coupling of the axes) lives only for one call.

What it does differently from WPAgent, on purpose:
- It refuses before any machine call (`ValueError`) what WPAgent would move wrongly: an unknown reference, an absolute
  target with another reference than `Relative` (WPAgent sends the relative correction with that reference, lines
  142-151 and 169, which moves to the wrong place), and one absolute target without the other (WPAgent ignores it).
- A position read that is not a finite number stops the loop with `MachineError` before the next move: a NaN must
  never become the command of a move.
- Two limits that WPAgent does not have (the review of #420): at most `MAX_ITERATIONS` corrections, and no correction
  larger than `MAX_CORRECTION_UM` on an axis. A larger one means that the stage did not follow (it did not make the
  first move, it moves the wrong way, or it is at a limit): the loop stops with `CorrectionTooLarge` before it sends it.
  WPAgent's loop would send 2e, then larger and larger corrections (the first correction after a first move that did
  not happen is the whole move again, twice). A third (the review of #423): the wait after a correction is at most
  `MAX_SETTLE_S`.
- Every coordinate that it sends is rounded to 1 nm (`SENT_DECIMALS`), and -0.0 is sent as 0.0: the library writes the
  numbers with `str.format`, so a float rest of the arithmetic (3.6e-12 on an axis that is on its target) would reach
  SENTIO in the exponent form (`move_chuck_xy R, -3.637978807091713e-12, ...`).
- It logs where WPAgent prints, and it does not raise for "not reached": the caller decides (the command replies
  500 with WPAgent's text, after the chuck has moved).
"""

from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Callable

from wptool.driver import MachineError
from wptool.replies import FAILED, ToolError

if TYPE_CHECKING:
    from wptool.driver import Machine

log = logging.getLogger("wptool.moves")

REFERENCES = ("Relative", "Zero", "Center")

# Hard physical floor (WPImagingActions.py lines 182-186): the encoder step is 0.10 µm, and the coupling varies by
# about 0.10 µm per move, so a precision below it is not used.
ENCODER_FLOOR_UM = 0.10

# The most corrections after the first move: the most that WPAgent's own sequences ask for
# (WPAgent/sequencer/DebugWaferGrid.yaml line 97). The command refuses more with 400.
MAX_ITERATIONS = 100

# The largest correction on an axis, in µm. WPAgent's comment gives the stage's own drift as about X -5.6 µm, Y -10.4 µm
# per move (WPImagingActions.py lines 103-106): the first correction (twice the error) is then about 11 and 21 µm. To be
# confirmed on WPMIT (the checklist in progress.md).
MAX_CORRECTION_UM = 50.0

# The longest wait after a correction, in s (the review of #423). WPAgent's own values are 0.1 and 0.2 s
# (WPImagingActions.py line 91, WPContactingActions.py lines 98 and 127, WPDieGridActions.py line 63); a larger one is
# a value in another unit (200 for 200 ms), and with up to MAX_ITERATIONS corrections the tool would wait for hours,
# with every other request behind it. The command refuses more with 400.
MAX_SETTLE_S = 10.0

# Every coordinate that the loop sends is rounded to this many decimals of a µm: 1 nm, as the corrections of FindHome
# and RunPTPA (#409).
SENT_DECIMALS = 3


class CorrectionTooLarge(ToolError):
    """A correction larger than `MAX_CORRECTION_UM` on an axis: the stage did not follow. 500, and it was not sent."""

    def __init__(self, message: str):
        super().__init__(FAILED, message)


def sent(value: float) -> float:
    """A coordinate as the loop sends it: rounded to 1 nm, never -0.0 (no exponent form in the command line)."""
    return round(value, SENT_DECIMALS) + 0.0


@dataclass(frozen=True)
class PreciseMoveResult:
    """What a precise move did.

    - `x`, `y`: the last position read (`Zero` reference), None after a `Center` move (one plain move, no read).
    - `error`: (target - end) in x and y, None after a `Center` move.
    - `iterations`: the number of corrections sent after the first move.
    - `reached`: True when the error is within the precision on both axes; None after a `Center` move (no loop).
    - `target`: the absolute target, None after a `Center` move. `start`: the position read before the move.
    - `precision_um`: the precision that was asked; the loop used at least `ENCODER_FLOOR_UM`.
    """

    x: float | None
    y: float | None
    error: tuple[float, float] | None
    iterations: int
    reached: bool | None
    target: tuple[float, float] | None
    start: tuple[float, float]
    precision_um: float

    @property
    def looped(self) -> bool:
        return self.reached is not None


def precise_move(
    machine: Machine,
    x: float,
    y: float,
    position: str = "Relative",
    abs_target_x: float | None = None,
    abs_target_y: float | None = None,
    precision_um: float = 1.0,
    max_iterations: int = 3,
    correction_settle_s: float = 0.2,
    sleep: Callable[[float], None] = time.sleep,
) -> PreciseMoveResult:
    """Move the chuck to (x, y), read where it is, and correct until it is within `precision_um` on both axes, at most
    `max_iterations` corrections. `x`, `y` are a move (`Relative`) or a position (`Zero`); `Center` is one plain move.

    With `abs_target_x` and `abs_target_y` (only with `Relative`), the target is that absolute position, and the first
    move goes there from the position read at the start. Raises `ValueError` before any machine call for a request
    that would move to the wrong place, and `CorrectionTooLarge` (500) instead of sending a correction larger than
    `MAX_CORRECTION_UM`; never raises for "not reached" (see `reached`).
    """
    if position not in REFERENCES:
        raise ValueError(f"Unknown reference '{position}' for a precise move (the references are {', '.join(REFERENCES)})")
    if (abs_target_x is None) != (abs_target_y is None):
        raise ValueError("abs_target_x and abs_target_y come together: give both, or neither")
    if abs_target_x is not None and position != "Relative":
        raise ValueError(f"An absolute target needs position Relative, not {position}: the first move is relative to the start")
    if max_iterations < 0:
        raise ValueError("max_iterations must not be negative")
    if max_iterations > MAX_ITERATIONS:
        raise ValueError(f"max_iterations must not be above {MAX_ITERATIONS}")
    if correction_settle_s < 0:
        raise ValueError("correction_settle_s must not be negative")
    if correction_settle_s > MAX_SETTLE_S:
        raise ValueError(f"correction_settle_s must not be above {MAX_SETTLE_S:g}")

    # Lines 130-134.
    x = float(x)
    y = float(y)
    precision = float(precision_um)
    max_iter = int(max_iterations)
    corr_settle = float(correction_settle_s)

    def read_xy() -> tuple[float, float]:
        # Lines 136-137: get_chuck_xy(ChuckSite.Wafer, ChuckXYReference.Zero), here through the driver layer.
        ax, ay = machine.get_chuck_xy()
        if not (math.isfinite(ax) and math.isfinite(ay)):
            raise MachineError(f"SENTIO gave a chuck position that is not a finite number: x={ax}, y={ay}")
        return ax, ay

    # Line 140: the start read, the reference of the target.
    x0, y0 = read_xy()

    # Lines 142-166: the absolute target.
    if abs_target_x is not None and abs_target_y is not None:
        # Grid-anchored mode: the target is the absolute position; the first move is computed from the start read.
        target_x = float(abs_target_x)
        target_y = float(abs_target_y)
        x = target_x - x0
        y = target_y - y0
        log.info("Precise move [grid]: pre=(%.2f,%.2f) target=(%.2f,%.2f) cmd=(%+.3f,%+.3f) µm", x0, y0, target_x, target_y, x, y)
    elif position == "Relative":
        target_x, target_y = x0 + x, y0 + y
        log.info("Precise move: commanded=(%+.3f, %+.3f) µm pre=(%.2f,%.2f) target=(%.2f,%.2f)", x, y, x0, y0, target_x, target_y)
    elif position == "Zero":
        target_x, target_y = x, y
        log.info("Precise move [abs]: commanded=(%+.3f, %+.3f) µm pre=(%.2f,%.2f) target=(%.2f,%.2f)", x, y, x0, y0, target_x, target_y)
    else:
        # Lines 163-166: Center is one plain move, without the loop.
        machine.move_chuck_xy(sent(x), sent(y), position)
        log.info("Precise move: one plain move with the reference %s, no loop", position)
        return PreciseMoveResult(
            x=None, y=None, error=None, iterations=0, reached=None, target=None, start=(x0, y0), precision_um=precision
        )

    # Line 169: the primary move. The target stays the one computed from the values of the request (as WPAgent); only
    # what is sent is rounded to 1 nm.
    machine.move_chuck_xy(sent(x), sent(y), position)

    # Lines 171-234: read, check, correct. max_iter + 1 reads, so the result of every correction is read.
    # Correction #1: the coupling is not known, so the command is twice the error (a probe). After its result the
    # coupling of one correction move is known: coupling = err_before - cmd_applied - err_after, and every later
    # command is err - coupling, whose net displacement is the error.
    accept_err = max(precision, ENCODER_FLOOR_UM)  # lines 185-186

    converged = False
    iterations = 0
    ax = ay = ex = ey = 0.0
    coup_x = coup_y = None  # the learned coupling of one correction move
    prev_ex = prev_ey = 0.0  # the error before the last correction
    prev_cx = prev_cy = 0.0  # the command of the last correction

    for i in range(max_iter + 1):
        ax, ay = read_xy()
        ex, ey = target_x - ax, target_y - ay
        err_max = max(abs(ex), abs(ey))
        label = "primary" if i == 0 else f"after correction #{i}"
        log.info("Precise move, read (%s): actual=(%.2f,%.2f) err=(%+.2f,%+.2f) µm max_err=%.2f", label, ax, ay, ex, ey, err_max)

        if err_max <= accept_err:
            converged = True
            break

        if i < max_iter:
            iterations += 1

            # Lines 211-215: learn the coupling from the result of the first correction.
            if i > 0 and coup_x is None:
                coup_x = prev_ex - prev_cx - ex
                coup_y = prev_ey - prev_cy - ey
                log.info("Precise move, learned coupling: (%+.2f, %+.2f) µm/move", coup_x, coup_y)

            if coup_x is not None:
                # Lines 217-220: the exact correction, net displacement = the error.
                cx, cy = ex - coup_x, ey - coup_y
                mode = "exact"
            else:
                # Lines 221-224: the first correction, the coupling not known: twice the error, as a probe.
                cx, cy = 2.0 * ex, 2.0 * ey
                mode = "2x probe"
            # What is sent, and so what the coupling is learned from: rounded to 1 nm.
            cx, cy = sent(cx), sent(cy)
            if max(abs(cx), abs(cy)) > MAX_CORRECTION_UM:
                raise CorrectionTooLarge(
                    f"Precise move stopped before correction #{iterations}: ({cx:+.3f}, {cy:+.3f}) µm is larger than the "
                    f"limit of {MAX_CORRECTION_UM:g} µm on an axis, so the stage did not follow. The chuck is at "
                    f"x={ax:.3f}, y={ay:.3f} (target x={target_x:.3f}, y={target_y:.3f}); the correction was not sent."
                )

            log.info(
                "Precise move, correction #%d [%s]: err=(%+.2f,%+.2f) cmd=(%+.2f,%+.2f) µm settle=%ss",
                iterations, mode, ex, ey, cx, cy, corr_settle,
            )
            prev_ex, prev_ey = ex, ey
            prev_cx, prev_cy = cx, cy
            # Line 232: move_chuck_xy(ChuckXYReference.Relative, cx, cy) of the library, here through the driver layer.
            machine.move_chuck_xy(cx, cy, "Relative")
            if corr_settle > 0:
                sleep(corr_settle)
        # i == max_iter: the last read is done above, and the loop ends.

    log.info(
        "Precise move %s: target=(%.2f,%.2f) actual=(%.2f,%.2f) err=(%+.2f,%+.2f) µm iterations=%d",
        "done" if converged else "not reached", target_x, target_y, ax, ay, ex, ey, iterations,
    )
    return PreciseMoveResult(
        x=ax,
        y=ay,
        error=(ex, ey),
        iterations=iterations,
        reached=converged,
        target=(target_x, target_y),
        start=(x0, y0),
        precision_um=precision,
    )


def not_reached_text(result: PreciseMoveResult) -> str:
    """WPAgent's text of a precise move that did not reach its precision (WPImagingActions.py lines 243-248)."""
    ex, ey = result.error
    return (
        f"Precision not reached after {result.iterations} corrections: "
        f"residual=({ex:+.2f}, {ey:+.2f}) µm  "
        f"(tolerance={result.precision_um:.2f} µm)"
    )


def reached_text(result: PreciseMoveResult) -> str:
    """WPAgent's text of a precise move that reached its precision (WPImagingActions.py lines 250-253), or of a
    `Center` move (lines 164-166)."""
    if not result.looped:
        return "Moved (unsupported reference 'Center', no loop)"
    ex, ey = result.error
    return f"x={result.x:.2f}, y={result.y:.2f}, err=({ex:+.2f},{ey:+.2f}) µm, iter={result.iterations}"
