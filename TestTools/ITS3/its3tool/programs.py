"""The command of each program that the tool runs, as a list of words (D7 of #472).

No command line comes from a document, and no word goes through a shell: `run_program` of the kit starts the first
word with the others as its arguments. The words of a document are values that `documents.py` checked; the paths come
from the local file of the computer (`local.py`) or from the tool itself.

The one shell is the capture of the environment of the programs (`environment_command`): `bash` with a fixed script
text, and the two paths as its arguments, never put into the text.
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

from its3tool.local import Settings

if TYPE_CHECKING:
    from its3tool.documents import FpgaPlan, Plan

# The script of the capture: the file of the environment is opened first, on the file descriptor 9, because a sourced
# script can change the arguments of the shell (shift, set --); then `source setup.sh load`, then `env -0` into it.
ENVIRONMENT_SCRIPT = 'exec 9>"$2"; source "$1" load && env -0 >&9'
# $0 of that script: the name in a message of bash.
ENVIRONMENT_SCRIPT_NAME = "its3tool"
# The FPGA programmer, in fpgaProgramDir of the local file, and the script of the DAQ, in the tree.
PROGRAM_MTS = "program_mts.py"
SET_DAQ = "utility_scripts/set_daq.py"


def environment_command(settings: Settings, environment_file: str) -> list[str]:
    """`source <mosaixRoot>/setup.sh load`, as today's script does it, and the environment it leaves into
    `environment_file` (NUL-separated, `env -0`)."""
    return ["bash", "-c", ENVIRONMENT_SCRIPT, ENVIRONMENT_SCRIPT_NAME, str(settings.mosaix_root / "setup.sh"), environment_file]


def git_commands(settings: Settings) -> tuple[list[str], list[str]]:
    """The commit of the tree, and whether it has changes (files that git knows). Run with `GIT_OPTIONAL_LOCKS=0`: the
    tool must not touch the index of a tree that a person works in."""
    root = str(settings.mosaix_root)
    return (
        ["git", "-C", root, "rev-parse", "HEAD"],
        ["git", "-C", root, "status", "--porcelain", "--untracked-files=no"],
    )


def program_command(settings: Settings, plan: Plan, description: str, test_system: str) -> list[str]:
    """`./<buildDir>/<RunSequence or RunTest> <description> <testSystem> -c <chip> [-p <profile>] -o <output>
    [--option ...]`, the command of today's script, with the working folder `mosaixRoot`. `description` and
    `test_system`: the path of a file of the tree (relative to it), or the absolute path of a content file in the output
    folder."""
    words = [program_word(settings.build_dir, plan.program), description, test_system, "-c", plan.chip]
    if plan.profile is not None:
        words += ["-p", plan.profile]
    words += ["-o", plan.output]
    words += [f"--{option}" for option in plan.options]
    return words


def program_mts_command(settings: Settings, fpga: FpgaPlan, file: str) -> list[str]:
    """`./program_mts.py <programSetup> <firmwareDir>/<file> [--no-spi]`, the command of today's script, with the
    working folder `fpgaProgramDir`. `file`: a checked file name of the firmware folder."""
    words = [f"./{PROGRAM_MTS}", fpga.program_setup, str(settings.firmware_dir / file)]
    if fpga.no_spi:
        words.append("--no-spi")
    return words


def set_daq_command(settings: Settings, test_system: str, profile: str) -> list[str]:
    """`<python> utility_scripts/set_daq.py <testSystem> -s <daqProfile>`, the command of today's script, with the
    working folder `mosaixRoot`. `python`: the key of the local file, a program name looked for on the PATH of the
    environment of the programs, or an absolute path."""
    return [settings.python, SET_DAQ, test_system, "-s", profile]


def safe_state_command(settings: Settings) -> list[str]:
    """The command of `safeState` of the local file, as it is, with the working folder `mosaixRoot`."""
    return list(settings.safe_state.command)


def program_word(build_dir: str, name: str) -> str:
    """`./<buildDir>/<name>`: a path relative to the working folder, as in today's command lines."""
    return f"./{Path(build_dir).as_posix()}/{name}"
