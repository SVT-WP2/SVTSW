"""The ITS3 test tool: the TestTool, its config hook (the local file of the computer), its test types, and main().

- The local file (`--config FILE`) says where things are on this computer: `local.py` reads and checks it, and its
  settings are `ctx.settings` of a test and the fourth argument of a precheck. `--mock` puts the stand-in tree of this
  package in place of the tree of the test programs (D18 of #472).
- The tool runs on Linux only (D19): on another system `describe` (without `--config`) and `--version` work, and every
  other mode ends at its start with `config: its3tool runs on Linux only` and the exit code 2 (the config hook refuses).
- Each test type is a module of its own. It registers its test function on `tool` with `@tool.test_type`, so it is
  imported at the end of this file, after `tool` exists.
"""

from svt_tool_kit.testtool import TestTool

from its3tool import __version__
from its3tool.local import read_local_file

tool = TestTool(
    name="its3-tool",
    version=__version__,
    command="its3tool",
    family="ITS3",
    description="The ITS3 test family: runs a test program of ITS3 (mosaix_test) on one chip that is in contact, and "
    "says how it ended.",
)

tool.on_config(read_local_file)

# The test types. Imported here, after `tool`: each module registers its test function on it.
from its3tool import sequence, single_test  # noqa: E402, F401


def main(argv: list[str] | None = None) -> int:
    return tool.main(argv)
