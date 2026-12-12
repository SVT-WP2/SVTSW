"""The Dummy test tool: the TestTool, its test types, and main().

Each test type is a module of its own. It registers its test function on `tool` with `@tool.test_type`, so it is
imported at the end of this file, after `tool` exists. A new test type: a new module, and its name in that import.

The tool has no config key of its own (`--config` knows only `log`) and no state (its `status` event is `{}`).
`--mock` changes nothing: the tool is always a simulation.
"""

from svt_tool_kit.testtool import TestTool

from dummytool import __version__

tool = TestTool(
    name="dummy-tool",
    version=__version__,
    command="dummytool",
    family="Dummy",
    description="The Dummy test family: simulated measurements, for trying the test chain without hardware.",
)

# The test types. Imported here, after `tool`: each module registers its test function on it.
from dummytool import self_check, voltage_sweep  # noqa: E402, F401


def main(argv: list[str] | None = None) -> int:
    return tool.main(argv)
