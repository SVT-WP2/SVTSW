"""What the output of a test program says, and how a test ends (D13, D16 of #472).

**All that is known here of what a real program prints** are two patterns of the helper of today's script
(`extract_run_csv.py` on the bench branch): the result of a run, `SUMMARY.*TestSequence: Overall result: (\\S+)`, and
the name of its result folder, after `TestSequence: Output directory (chip 0): `. Everything else that the stand-in
prints is made up (docs/poc/progress.md, "To confirm at the bench").

`OutputReader` gets every line of `RunSequence` or `RunTest` from `run_program` (the kit has cut it at `\\r` and `\\n`
and removed the ANSI sequences). It is called for every line, also for up to about 10,000 lines that wait after an
abort, so it stays fast: no regular expression that can backtrack, one write of the line, one progress call.

- Every line that does not start with `LIVE` (after spaces) goes into `RunSequence.log` or `RunTest.log` of the output
  folder: today's script drops the `LIVE` lines from its log too.
- The newest line of any kind that is not empty, without the spaces at its ends and cut to 200 characters, is the
  progress message. No step and no percent: the programs are not known to print them (question 6 of #472).
- The last result line counts, and the last result folder line. `RunTest` is read with the same marks: what it prints
  is not known (question 5 of #472).

`program_outcome` says how the test ended, and whether that end was **normal**: the program ended by itself, and the
table gave its status from a result line (or, for `RunTest`, from the exit code 0). Every other end is abnormal, and
the safe state of the local file runs after it (`safe_state.py`).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

from svt_tool_kit import ProgramResult
from svt_tool_kit.testtool import TestContext, TestResult

RESULT_MARK = "TestSequence: Overall result: "
FOLDER_MARK = "TestSequence: Output directory (chip 0): "
SUMMARY = "SUMMARY"
LIVE = "LIVE"
# The results that the program and the database share (D13).
RESULTS = {
    "SUCCESS": TestResult.success,
    "PARTIAL_SUCCESS": TestResult.partial_success,
    "FAILURE": TestResult.failure,
    "ERROR": TestResult.error,
}
PROGRESS_MAX = 200
# The longest word of a result or of a result folder that the tool keeps (a line has up to 64 KiB).
WORD_MAX = 200


class StepFailed(Exception):
    """A step of a test failed (setup.sh load, the FPGA, the DAQ): the test is an ERROR with this message, and the later
    steps do not run."""


@dataclass(frozen=True)
class Outcome:
    """How a test ended, and whether the end was normal (no safe state needed)."""

    result: TestResult
    normal: bool


class OutputReader:
    """The `on_line` of a test program: its log without the `LIVE` lines, the progress message, the result line and the
    result folder line. The summary of the test gets `reportedResult` and `resultFolder` as soon as they come."""

    def __init__(self, ctx: TestContext, log_file: Path):
        self.ctx = ctx
        self.reported: str | None = None
        self.folder: str | None = None
        self.log: TextIO | None = open(log_file, "w", encoding="utf-8", newline="")

    def on_line(self, line: str) -> None:
        if not line.lstrip().startswith(LIVE):
            if self.log is not None:
                self.log.write(line + "\n")
                self.log.flush()
            reported = word_after(line, RESULT_MARK)
            if reported is not None:
                self.reported = reported
                self.ctx.summary["reportedResult"] = reported
            folder = word_after(line, FOLDER_MARK)
            if folder is not None:
                self.folder = folder
                self.ctx.summary["resultFolder"] = folder
        message = line.strip()
        if message:
            self.ctx.progress(message=message[:PROGRESS_MAX])

    def close(self) -> None:
        log, self.log = self.log, None
        if log is not None:
            log.close()


def word_after(line: str, mark: str) -> str | None:
    """The word right after the last `mark` of a line that has `SUMMARY` before it, as the pattern of today's helper
    finds it (`SUMMARY.*<mark>(\\S+)`), cut to `WORD_MAX` characters; None when there is none. Linear in the line."""
    at = line.rfind(mark)
    if at < 0 or SUMMARY not in line[:at]:
        return None
    rest = line[at + len(mark):]
    if not rest or rest[0].isspace():
        return None
    return rest.split(maxsplit=1)[0][:WORD_MAX]


def program_outcome(program: str, result: ProgramResult, reported: str | None, name: str, chip: str, timeout_minutes: float,
                    exit_code_zero_is_success: bool = False) -> Outcome:
    """How a test of `RunSequence` or `RunTest` (`program`) ended (D13): the time limit, else the result line, else the
    exit code. `exit_code_zero_is_success`: the exit code 0 without a result line is a success (`RunTest`, question 5
    of #472).

    `name`: the file name of the sequence or the test without its ending; `chip`: the name of the chip."""
    log = f"{program}.log"
    if result.ended_by == "timeout":
        return Outcome(TestResult.error(f"{program} ran longer than {number(timeout_minutes)} minutes and was ended"), False)
    if reported is not None:
        make = RESULTS.get(reported)
        if make is None:
            return Outcome(TestResult.error(f'{program} reported the result "{reported}", which the tool does not know'), False)
        message = f"{name} on {chip}"
        if result.exit_code != 0:
            message += f" ({how_it_ended(result)})"
        return Outcome(make(message), True)
    if exit_code_zero_is_success and result.exit_code == 0:
        return Outcome(TestResult.success(f"{name} on {chip} ({program} gave no result line: exit code 0)"), True)
    if result.exit_code is None and result.signal is not None:
        return Outcome(TestResult.error(f"{program} was ended by signal {result.signal} and without a result line: see {log}"), False)
    return Outcome(TestResult.error(f"{program} ended with {how_it_ended(result)} and without a result line: see {log}"), False)


def how_it_ended(result: ProgramResult) -> str:
    """`exit code <n>`, `signal <n>`, or that the kit could not learn it (it gave up after the kill)."""
    if result.exit_code is not None:
        return f"exit code {result.exit_code}"
    if result.signal is not None:
        return f"signal {result.signal}"
    return "an end that the tool could not learn"


def record(summary: dict, result: ProgramResult | None) -> None:
    """The fields of the summary that come from the end of the program."""
    if result is None:
        return
    summary.update({
        "exitCode": result.exit_code,
        "signal": result.signal,
        "seconds": result.seconds,
        "stoppedWith": result.stopped_with,
        "stopSeconds": result.stop_seconds,
    })


def number(value: float) -> str:
    """A number for people: 180.0 is `180`, 1.5 stays `1.5`."""
    return str(int(value)) if float(value).is_integer() else repr(float(value))
