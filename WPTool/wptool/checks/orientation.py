"""The orientation check (D11): the project name against the wafer and probe card orientations of the request.

Written new after WPAgent's check (`WPAgent/utilities/WPValidator.py` lines 471-665, commit a862772f). It checks only
the values that the request carries: it knows nothing about the wafer and the probe card that are mounted. That the
mounted ones fit the project is the agent's rule, with the DB values of that moment (the plan, D11).

The commands that open a project (OpenProject, InitProbing) run `check` in their precheck (#410), so a mismatch is
refused before any machine call, also before the separation check of the engine, and `run` refuses a file with such a
step before step 1. They call it again before their first machine call, for the value of `orientationChecked`.

WPAgent also compares the words `vertical` and `cantilever` of the project name with the text of the probe card
orientation (lines 589-612). In the tool an orientation is one of the four directions, which never contain those
words, so that comparison could never fail: it is left out.
"""

from __future__ import annotations

import logging
import re

from wptool.replies import bad_request

log = logging.getLogger("wptool.checks.orientation")

# The values of the parameters waferOrientation and probeCardOrientation (accepted in any case).
ORIENTATIONS = ("North", "East", "South", "West")

# The new form of a project name: ..._Notch<E|W|N|S>_Arrow<E|W|N|S>, in any case (lines 509-521).
_NEW_FORM = re.compile(r"notch([ewns])_arrow([ewns])")
_LETTERS = {"e": "East", "w": "West", "n": "North", "s": "South"}
# The old form: one of these words anywhere in the name gives both orientations, tried in this order (lines 523-528).
_OLD_FORM_WORDS = ("east", "west", "north", "south")

WAFER_MISMATCH = (
    "Wafer orientation mismatch: Project '{project}' requires wafer in {expected} orientation, but wafer is loaded in "
    "{given} orientation. Please reload wafer with correct orientation."
)
PROBE_CARD_MISMATCH = (
    "Probe card orientation mismatch: Project '{project}' requires probe card in {expected} orientation, but probe card "
    "is installed in {given} orientation. Please reinstall probe card with correct orientation."
)


def expected_orientations(project_name: str) -> tuple[str, str] | tuple[None, None]:
    """(wafer, probe card) that the project name asks for, or (None, None) when it names none.

    `ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW` gives (West, West), `..._NotchE_ArrowN` (East, North); the old form
    `ER2_NKF7_Vertical_East` gives (East, East).
    """
    name = project_name.lower()
    match = _NEW_FORM.search(name)
    if match:
        return _LETTERS[match.group(1)], _LETTERS[match.group(2)]
    for word in _OLD_FORM_WORDS:
        if word in name:
            return word.capitalize(), word.capitalize()
    return None, None


def check(project_name: str, wafer_orientation: str | None, probe_card_orientation: str | None, quiet: bool = False) -> bool:
    """True when the two orientations of the request were compared with the project name, and both fit.

    Raises `ToolError` 400 with WPAgent's texts when one does not fit (the wafer first). False, and nothing is
    compared, when the request does not give both, or when the name gives no orientation (a warning in the log).
    `quiet`: no log line for "not checked" (the precheck; the command logs it once when it runs).
    """
    if wafer_orientation is None or probe_card_orientation is None:
        if not quiet:
            log.info("The orientation of project %s is not checked: the request does not give both orientations", project_name)
        return False
    expected_wafer, expected_probe_card = expected_orientations(project_name)
    if expected_wafer is None or expected_probe_card is None:
        if not quiet:
            log.warning("The orientation is not checked: cannot determine orientations from project name: %s", project_name)
        return False
    if wafer_orientation.strip().lower() != expected_wafer.lower():
        raise bad_request(WAFER_MISMATCH.format(project=project_name, expected=expected_wafer, given=wafer_orientation))
    if probe_card_orientation.strip().lower() != expected_probe_card.lower():
        raise bad_request(PROBE_CARD_MISMATCH.format(project=project_name, expected=expected_probe_card, given=probe_card_orientation))
    return True
