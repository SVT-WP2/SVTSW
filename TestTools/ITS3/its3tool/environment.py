"""The environment of the test programs: what `source setup.sh load` of the tree leaves, as today's script takes it
(its `_source_setup`), and the version of the tree.

The environment of the programs may hold secrets of the computer (a token, a password of an instrument). So:

- it is captured into a temporary file that the tool makes for its user only (`tempfile.mkstemp`, mode 0600, in the
  temporary folder of the system, never in the output folder), read, and deleted on every way out of the step: the
  end, a failure, an abort, Ctrl+C and a signal (a `finally`). Only a kill of the tool (`SIGKILL`) leaves it;
- it is never logged, never written into the output folder or the summary, and never put into a message. The output
  of `setup.sh` (not the environment: `env -0` writes into the file) goes into `environment.log`.

`bash` runs with the environment of the tool, in the tree as its working folder, through `run_program` (a time limit
of 60 s, and the stop times of the local file).
"""

from __future__ import annotations

import os
import re
import tempfile

from svt_tool_kit import ProgramError, run_program
from svt_tool_kit.testtool import TestContext

from its3tool.local import Settings
from its3tool.outcome import StepFailed, how_it_ended
from its3tool.programs import environment_command, git_commands

ENVIRONMENT_LOG = "environment.log"
ENVIRONMENT_TIMEOUT_S = 60
ENVIRONMENT_FILE_PREFIX = "its3tool-environment-"
# git: a short time limit, and a short stop (it is a program of the tool, not of the team).
GIT_TIMEOUT_S = 10
GIT_STOP_S = 2
COMMIT = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")


class SetupFailed(StepFailed):
    """`setup.sh load` did not give an environment: the test is an ERROR, and nothing else runs."""


def load_environment(ctx: TestContext, settings: Settings) -> dict[str, str]:
    """The environment of the programs: what `source <mosaixRoot>/setup.sh load` leaves. Raises `SetupFailed` (with the
    message of the test), `Aborted` (an abort), or lets Ctrl+C and a signal go on; the temporary file is gone after each."""
    path = None
    try:
        handle, path = tempfile.mkstemp(prefix=ENVIRONMENT_FILE_PREFIX)
        os.close(handle)
        try:
            result = run_program(
                ctx,
                environment_command(settings, path),
                cwd=settings.mosaix_root,
                output_file=ENVIRONMENT_LOG,
                timeout_seconds=ENVIRONMENT_TIMEOUT_S,
                interrupt_seconds=settings.interrupt_seconds,
                terminate_seconds=settings.terminate_seconds,
                name="setup.sh load",
            )
        except ProgramError as e:
            raise SetupFailed(str(e)) from None
        with open(path, "rb") as file:
            data = file.read()
    finally:
        if path is not None:
            _remove(ctx, path)
    if result.ended_by == "timeout":
        raise SetupFailed(f"setup.sh load failed (it ran longer than {ENVIRONMENT_TIMEOUT_S} s and was ended): "
                          f"see {ENVIRONMENT_LOG}")
    if result.exit_code != 0:
        raise SetupFailed(f"setup.sh load failed ({how_it_ended(result)}): see {ENVIRONMENT_LOG}")
    environment = parse_environment(data)
    problem = "it gave no environment" if not environment else "it gave an environment without PATH" if "PATH" not in environment else None
    if problem is not None:
        # The fact, never a value: environment.log is a file of the output folder.
        _note(ctx, f"its3tool: setup.sh load ended with exit code 0, but {problem}")
        raise SetupFailed(f"setup.sh load failed (exit code 0): see {ENVIRONMENT_LOG}")
    ctx.log.info("The environment of the programs: %d variables", len(environment))
    return environment


def parse_environment(data: bytes) -> dict[str, str]:
    """The output of `env -0`: `NAME=value` items, each ended by a NUL. A value may hold a line break. The bytes are
    decoded as the system decodes its environment (`os.fsdecode`), so that the program gets them as they were."""
    environment: dict[str, str] = {}
    for item in data.split(b"\0"):
        name, equals, value = item.partition(b"=")
        if equals and name:
            environment[os.fsdecode(name)] = os.fsdecode(value)
    return environment


def mosaix_version(ctx: TestContext, settings: Settings) -> dict | None:
    """The version of the tree, for the summary: `{"commit": <the commit>, "dirty": <it has changes>}`, or None when
    there is no git on the computer, the tree is no checkout, or git fails. Raises `Aborted` on an abort.

    Under `--mock` it is None, and git does not run: the stand-in has no version. (From a checkout of this repository
    git would find the commit of SVTSW, around the stand-in, and look at the whole repository.)"""
    if settings.mock:
        ctx.log.info("The version of the tree: none under --mock (the stand-in)")
        return None
    revision, status = git_commands(settings)
    try:
        commit_lines = _git(ctx, revision, "git rev-parse")
        if commit_lines is None or len(commit_lines) != 1 or not COMMIT.fullmatch(commit_lines[0]):
            return None
        change_lines = _git(ctx, status, "git status")
        if change_lines is None:
            return None
    except ProgramError as e:
        ctx.log.info("The version of the tree is not known: %s", e)
        return None
    return {"commit": commit_lines[0], "dirty": bool(change_lines)}


def _git(ctx: TestContext, words: list[str], name: str) -> list[str] | None:
    """The lines that are not empty of a git command (at most 2 are kept), or None when it failed."""
    lines: list[str] = []

    def keep(line: str) -> None:
        if line.strip() and len(lines) < 2:
            lines.append(line.strip())

    result = run_program(ctx, words, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"}, on_line=keep, timeout_seconds=GIT_TIMEOUT_S,
                         interrupt_seconds=GIT_STOP_S, terminate_seconds=GIT_STOP_S, name=name)
    if result.ended_by != "itself" or result.exit_code != 0:
        ctx.log.info("The version of the tree is not known: %s ended with %s", name, how_it_ended(result))
        return None
    return lines


def _remove(ctx: TestContext, path: str) -> None:
    """Delete the file of the environment. A failure is logged with the path (never the content), and not raised: it
    must not hide the exception that may be on its way out."""
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    except OSError as e:
        ctx.log.error("The file of the environment of the programs %s cannot be deleted: %s", path, e.strerror or e)


def _note(ctx: TestContext, text: str) -> None:
    with open(ctx.output_dir / ENVIRONMENT_LOG, "a", encoding="utf-8", newline="") as log:
        log.write(text + "\n")
