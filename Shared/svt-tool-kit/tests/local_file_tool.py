"""A test tool with a local file of its computer, for the tests of the options before the mode, of the config hook
with `mock`, and of the precheck of a test type with `settings` (tests/test_cli_options.py, tests/test_local_file.py).

Run it as any tool: `python tests/local_file_tool.py [--config FILE] [--mock] <mode> ...`.

- Its config file (the local file) says where the programs are on this computer: `programDir`, a folder, and a
  `name` that the tests read back. Its config hook takes `mock`: with `--mock` the key `programDir` may be left out,
  and the tool uses the folder of this file, as a real tool uses its stand-in. Without `--mock` and without the key
  the config is refused: the tool cannot start without its local file.
- `Show` replies with what the tool got: the settings, `--mock`, and whether the hook got `--mock`, in its message.
- The test type `Program` names a program by its path inside `programDir` (the document says what, the computer says
  where). Its precheck takes the settings, and refuses a path that is absolute, has a drive or a `..` part, or leads
  out of `programDir` (a link), and a program that is not a file there: it looks at the disk, and writes nothing.

What the precheck saw is kept in `PRECHECKS` (for a test in this process; the tests empty it).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path, PurePath

from svt_tool_kit import ConfigError, Level, Param, bad_request
from svt_tool_kit.testtool import TestContext, TestResult, TestTool

# The stand-in of --mock: the folder of this file. Its program is this file.
MOCK_PROGRAMS = os.path.dirname(os.path.abspath(__file__))
MOCK_PROGRAM = os.path.basename(__file__)

tool = TestTool(
    name="local-file-tool",
    version="0.1.0",
    command="localfiletool",
    family="LocalFile",
    description="A test tool with a local file of its computer, for the tests of the kit.",
)

# The arguments of each call of the precheck of Program, in order.
PRECHECKS: list = []


@tool.on_config
def read_local_file(raw: dict, mock: bool) -> dict:
    for key in raw:
        if key not in ("programDir", "name"):
            raise ConfigError(f"config: unknown key '{key}' (the keys of local-file-tool are programDir and name)")
    folder = raw.get("programDir")
    if folder is None:
        if not mock:
            raise ConfigError("config: programDir is missing: the folder of the programs on this computer (or --mock)")
        folder = MOCK_PROGRAMS
    if not isinstance(folder, str) or not os.path.isdir(folder):
        raise ConfigError(f"config: programDir: {folder!r} is not a folder")
    name = raw.get("name", "local")
    if not isinstance(name, str) or not name.strip():
        raise ConfigError("config: name must be a text")
    return {"name": name, "programDir": folder, "mock": mock}


@tool.command(name="Show", summary="Show the settings and --mock", level=Level.USER)
def show(ctx) -> dict:
    settings = ctx.settings
    return {
        "message": f"Show: name={settings['name']}, mock={ctx.mock}, config mock={settings['mock']}",
        "settings": settings,
        "mock": ctx.mock,
    }


def check_program(test_config: dict, setup_config: dict, dut: dict, settings: dict | None) -> None:
    """The precheck: the program is a path inside the folder of the programs of this computer, and a file there."""
    PRECHECKS.append((test_config, setup_config, dut, settings))
    if settings is None:
        raise bad_request("testConfig: program: the tool has no settings")
    name = test_config["program"]
    relative = PurePath(name)
    # A path of a document stays inside the folder: an absolute path or a drive would replace the folder when it is
    # joined to it, and `..` would leave it.
    if relative.anchor or ".." in relative.parts:
        raise bad_request(f"testConfig: program '{name}' must be a path inside programDir: no absolute path, no drive, no ..")
    root = Path(settings["programDir"]).resolve()
    path = (root / relative).resolve()
    if not path.is_relative_to(root):
        # A link inside the folder that leads out of it.
        raise bad_request(f"testConfig: program '{name}' leads out of programDir")
    if not path.is_file():
        raise bad_request(f"testConfig: program '{name}' is not a file of {settings['programDir']}")


@tool.test_type(
    name="Program",
    summary="Run a program of the computer (it only names it)",
    test_config={"program": Param("string", required=True, description="the name of a file of programDir")},
    precheck=check_program,
    abort_grace_seconds=5,
)
def program(ctx: TestContext) -> TestResult:
    ctx.summary["program"] = ctx.test_config["program"]
    ctx.summary["programDir"] = ctx.settings["programDir"]
    return TestResult.success(f"{ctx.test_config['program']} of {ctx.settings['name']}")


def main(argv: list[str] | None = None) -> int:
    return tool.main(argv)


if __name__ == "__main__":
    sys.exit(main())
