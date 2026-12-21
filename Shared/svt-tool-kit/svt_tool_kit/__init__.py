"""The tool kit: the frame of a tool of the tool contract (Documentation/Tools/tool-contract.md).

A tool made with the kit is a `Tool` with a list of command functions. The kit gives it the five modes (shell, run,
serve, call, describe), the engine that every request goes through, the JSON lines, the events, the config file, the
logs, the signals and the abort of a command. A tool that runs tests is a `svt_tool_kit.testtool.TestTool`: the
profile `test/0.1`, with its command `RunTest`; a test runs a program with `run_program` (`svt_tool_kit.programs`).
The helpers for the tests of a tool are `svt_tool_kit.harness`. See README.md.
"""

__version__ = "0.2.0"

# The version of the tool contract that the kit implements (Documentation/Tools/tool-contract.md). Set before the
# imports below: the modules of the kit read it from here.
CONTRACT_VERSION = "0.2"

from svt_tool_kit.abort import AbortFlag, Aborted
from svt_tool_kit.config import ConfigError
from svt_tool_kit.engine import Request
from svt_tool_kit.programs import ProgramError, ProgramResult, run_program
from svt_tool_kit.registry import CommandContext, Level, Param
from svt_tool_kit.replies import Reply, ToolError, bad_request, conflict, failed, not_found, unavailable
from svt_tool_kit.tool import Tool

__all__ = [
    "AbortFlag",
    "Aborted",
    "CONTRACT_VERSION",
    "CommandContext",
    "ConfigError",
    "Level",
    "Param",
    "ProgramError",
    "ProgramResult",
    "Reply",
    "Request",
    "Tool",
    "ToolError",
    "__version__",
    "bad_request",
    "conflict",
    "failed",
    "not_found",
    "run_program",
    "unavailable",
]
