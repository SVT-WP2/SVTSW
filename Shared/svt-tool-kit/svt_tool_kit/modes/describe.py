"""describe: the command list of the tool contract as one JSON object. No config needed.

`profiles` follows `contract` when the tool implements a profile (a test tool: `["test/0.1"]`), then the fields that
the tool adds itself (`Tool.describe_fields()`: a test tool adds `family` and `testTypes`), then the commands.

The commands are sorted by name. `changesMachine` is the name of the contract for `changes_hardware`. `context` is
always []: a kit tool takes every input as a parameter. `interruptible` follows `long`, only when it is true;
then the fields of `extra`. A parameter whose choices
are accepted in any case gets `"ignoreCase": true` (a host that checks the requests with the list must know it).
"""

from __future__ import annotations

import json
import sys
from typing import TYPE_CHECKING, BinaryIO

from svt_tool_kit import CONTRACT_VERSION
from svt_tool_kit.modes import to_null
from svt_tool_kit.registry import CommandSpec, Param

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool


def describe_tool(tool: Tool) -> dict:
    """The object of `describe`. Raises `ValueError` for a tool that cannot run (a test tool without a test type)."""
    tool.check_registration()
    out: dict = {"tool": tool.name, "version": tool.version, "contract": CONTRACT_VERSION}
    if tool.profiles:
        out["profiles"] = list(tool.profiles)
    out.update(tool.describe_fields())
    commands = sorted(tool.commands.values(), key=lambda spec: spec.name)
    out["commands"] = [describe_command(spec) for spec in commands]
    return out


def describe_command(spec: CommandSpec) -> dict:
    out = {
        "name": spec.name,
        "summary": spec.summary,
        "level": spec.level.value,
        "changesMachine": spec.changes_hardware,
        "context": [],
        "params": describe_params(spec.params),
        "long": spec.long,
    }
    if spec.interruptible:
        # The host may send the control line abort while the command runs. Left out when false.
        out["interruptible"] = True
    out.update(spec.extra)
    return out


def describe_params(params: dict[str, Param]) -> dict:
    """The schema of the parameters of a command, or of the keys of a document of a test type."""
    return {name: describe_param(param) for name, param in params.items()}


def describe_param(param: Param) -> dict:
    out: dict = {"type": param.type, "required": param.required}
    if param.default is not None:
        out["default"] = param.default
    if param.choices is not None:
        out["choices"] = list(param.choices)
        if param.ignore_case:
            out["ignoreCase"] = True
    if param.minimum is not None:
        out["minimum"] = param.minimum
    if param.maximum is not None:
        out["maximum"] = param.maximum
    if param.description:
        out["description"] = param.description
    return out


def write_describe(tool: Tool, out: BinaryIO) -> int:
    """Write the command list on the binary stream `out` (UTF-8, `\\n`) and return the exit code: 0, or 1 when it cannot
    be written (the reader of the output has gone, a closed pipe: one line on the error output, as in call)."""
    text = json.dumps(describe_tool(tool), ensure_ascii=False, indent=2) + "\n"
    try:
        out.write(text.encode("utf-8"))
        out.flush()
    except OSError as e:
        # The rest of the buffer goes to the null device, so that Python does not end with exit code 120 at its exit.
        to_null(out)
        print(f"{tool.command_name}: describe: the output cannot be written: {e.strerror or e}", file=sys.stderr, flush=True)
        return 1
    return 0
