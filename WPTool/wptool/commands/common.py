"""What the commands of #409 share: the orientation parameters, the project names, the before/after readings.

Not a command module: it registers nothing.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from wptool.checks.orientation import ORIENTATIONS
from wptool.params import check_sentio_text
from wptool.registry import Param
from wptool.replies import bad_request

if TYPE_CHECKING:
    from wptool.driver import Machine


def orientation_param(what: str) -> Param:
    return Param(
        "string",
        choices=ORIENTATIONS,
        ignore_case=True,
        description=f"the orientation of the mounted {what}; with the other one, the project name must fit it (the orientation check)",
    )


ORIENTATION_PARAMS = {
    "waferOrientation": orientation_param("wafer"),
    "probeCardOrientation": orientation_param("probe card"),
}


def project_name(value: str, parameter: str = "projectName") -> str:
    """A project name of the request, without spaces around it. An empty one is 400: SENTIO would refuse it.

    The parameter check (`sentio_text=True`) has refused a line break, a control character and a comma before any
    machine call; the same check here guards a caller whose parameter lacks it.
    """
    check_sentio_text(parameter, value)
    name = value.strip()
    if not name:
        raise bad_request(f"The parameter {parameter} must not be empty")
    return name


def given(value: str | None) -> str | None:
    """A text parameter without spaces around it; empty or blank counts as not given (None), as WPAgent treats a label."""
    if value is None or not value.strip():
        return None
    return value.strip()


def reading(machine: Machine) -> dict:
    """The chuck X, Y and the contact height, in this order: `get_chuck_xy()`, then `get_contact_height()`."""
    x, y = machine.get_chuck_xy()
    return {"x": x, "y": y, "contactHeight": machine.get_contact_height()}


def correction(before: dict, after: dict) -> dict:
    """What a command changed (FindHome, RunPTPA): dx, dy and dz (the contact height), in µm, to 1 nm."""
    return {
        "dx": round(after["x"] - before["x"], 3),
        "dy": round(after["y"] - before["y"], 3),
        "dz": round(after["contactHeight"] - before["contactHeight"], 3),
    }


def raise_interruption(error: BaseException) -> None:
    """Raise the Ctrl+C or signal behind `error`, if any (`wptool.engine.interruption`), so that a command that goes on
    after a failed step (InitProbing) does not go on after an interrupt."""
    from wptool.engine import interruption  # here: the engine imports the commands

    cause = interruption(error)
    if cause is not None:
        raise cause
