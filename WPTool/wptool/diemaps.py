"""The die labels, through the die maps of the shared package (#406), for `MoveChuckRowColumn label=...` (#409).

`label_to_die(label, project_name) -> (col, row)` calls `svt_wp_core.utilities.WPDieMaps.label_to_coordinates` as it
is: the map is the one of the project's wafer type (the part of the name before the first `_`), and a label, an alias
or an SVT serial number gives the local (col, row) of the die in that project. Its `ValueError` (an unknown label, a
wafer type without a map, a die of the other ASIC of the wafer, a serial number of another wafer type) becomes
`ToolError` 400. The project comes with the request, never from an earlier OpenProject (D10). The package keeps each
map file once it is read: read-only data of the package, not a fact of the machine.

The module of the package is imported here, at the first label move, so that the tool starts without the shared
package (`describe`, the offline commands, `--mock`). It prints one line per label to stdout (a copy of WPAgent: it
cannot change): `serve` and `call` send stdout to the error output (#407).
"""

from __future__ import annotations

import contextlib
import io
import re

from wptool.connection import INSTALL_TEXT
from wptool.replies import bad_request, failed

# A wafer type is a name of letters and digits (ER2, ER2B): it names the map file `WPMapConversion_<type>.json`, so a
# path in it is refused before the package looks for a file.
_WAFER_TYPE = re.compile(r"[A-Za-z0-9]+")


def label_to_die(label: str, project_name: str, quiet: bool = False) -> tuple[int, int]:
    """(col, row) of the die `label` in the project `project_name`. Raises `ToolError` 400, or 500 without the package.

    `quiet`: the line that the die maps print for the label is dropped (the precheck of a die move, #410: the move
    itself prints it once)."""
    wafer_type = project_name.strip().split("_", 1)[0]
    if not _WAFER_TYPE.fullmatch(wafer_type):
        raise bad_request(
            f"Cannot tell the wafer type of project '{project_name}': it is the part of the name before the first '_', "
            "letters and digits (ER2, ER2B)"
        )
    try:
        from svt_wp_core.utilities.WPDieMaps import label_to_coordinates
    except ImportError as e:
        raise failed(INSTALL_TEXT.format(error=e)) from None
    try:
        if quiet:
            with contextlib.redirect_stdout(io.StringIO()):
                col, row = label_to_coordinates(label, project_name)
        else:
            col, row = label_to_coordinates(label, project_name)
    except ValueError as e:
        raise bad_request(str(e)) from None
    return int(col), int(row)
