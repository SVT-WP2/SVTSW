# Test tools: progress notes

What each ticket of [#465](https://github.com/SVT-WP2/SVTSW/issues/465) did, what it found, and what the next ones
must know. Every ticket updates this page in its own commit. Add to it; do not rewrite what an earlier ticket wrote,
except to mark a point as done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Branch | Note |
|---|---|---|---|
| #466 T1 | done: commit 426f032 on `465-dummy-test-tool` | `466-tool-kit-frame` | `Shared/svt-tool-kit/` 0.1.0: the frame of a tool (tool contract 0.1), the test helpers, the CI workflow, these pages |
| #467 T2 | done: commit c1a9fe9 on `465-dummy-test-tool` | `467-tool-kit-test-profile` | The abort (control line, `interruptible`, `AbortFlag`), the test profile `test/0.1` (`TestTool`, `RunTest`, `result.json`), tool contract draft 0.2 |
| #468 T3 | done, in review | `468-dummy-test-tool` | `TestTools/Dummy/` 0.1.0: the tool `dummytool` of the family Dummy (`VoltageSweep`, `SelfCheck`, the switches), `TestTools/README.md`, the CI workflow `test-tools-dummy.yml` |
| #481 A0 of #469 | done, in review | `481-kit-abort-option` | `serve --abort-at-end-of-input`: the end of the input aborts the running command, and the requests that wait are not run. Tool contract draft 0.2 names it |

## #466: what was built

- `Shared/svt-tool-kit/`, import name `svt_tool_kit`, version 0.1.0, tool contract 0.1. The files of the ticket's
  layout, and `tests/example_tool.py`, `tests/interrupt_steps.py` and 14 test files.
- `.github/workflows/shared-tool-kit.yml`.
- The pages: [README.md](README.md) (start here), this page, the decision record
  [2026-12-test-tools-poc](../../decisions/2026-12-test-tools-poc.md), a row in `Shared/README.md`, in
  `Documentation/Tools/README.md` and in `Documentation/decisions/README.md`.
- Nothing changed under `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/`, `ITS3TestAgent/`.

How it was checked: the four checks of the start page, on Linux, as a normal user, in two containers: `python:3.12-slim`
(Debian 13) and Red Hat UBI 9 (RHEL 9.9) with its system Python 3.12 in a venv. In each, 517 tests pass and 1 is skipped: `tests/test_signals.py::test_on_windows_the_signal_ends_the_tool_after_the_command`
(Windows only). The Linux-only tests ran (SIGINT, SIGTERM and SIGHUP to a child process, a folder that cannot be
written). **Windows did not run**: there is no Windows computer here. CI of the feature pull request runs it.

## #467: what was built

- `svt_tool_kit/abort.py`: `Aborted`, `AbortFlag` (waits in slices of 0.25 s with `Lock.acquire(timeout=...)`),
  `AbortGate` (the one door between the reader thread of `serve` and the engine).
- `svt_tool_kit/testtool.py`: `TestTool`, `TestContext`, `TestResult`, `RunTest`, `result.json`, the progress limit.
- The changes of the frame: `serve` hands control lines to the gate; the engine gives each request a flag (409 for
  `Aborted`); `interruptible` in the registry and in `describe`; `profiles` in `ready` and `describe`; the parameter
  type `document`; `params.check_document`; the harness (`run_test`, `ServeSession.abort`, `start_request`,
  `send_lines`); `CONTRACT_VERSION = "0.2"`; the extra `json5` (`json5==0.17.3`, also in `dev`).
- Tests: `tests/example_test_tool.py` and four new files, `test_abort.py`, `test_testtool.py`, `test_serve_abort.py`,
  `test_testtool_modes.py`. The tests of T1 changed only where they named contract 0.1, the list of the types, the
  list of the fields of `describe`, the public names and the module files of the wheel.
- `Documentation/Tools/tool-contract.md`: draft 0.2 (12 Dec 2026), rule 8, the section "Test tools: the profile
  test/0.1". The kit's README: "Abort a long command" and "A test tool".
- Also: the CI workflow and the start page run `python tests/example_test_tool.py describe` too; the rows of the kit
  in `Shared/README.md` and of the contract in `Documentation/Tools/README.md` name the abort and the test profile.
- Nothing changed under `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/`, `ITS3TestAgent/`, `UI/`, `DbAgentNext/`,
  `Shared/svt-ts-types/`.

How it was checked: the four checks of the start page (the fourth is now `python tests/example_test_tool.py describe`),
on Linux, as a normal user, in the two containers: `python:3.12-slim` (Debian 13) and Red Hat UBI 9 (RHEL 9.9) with its
system Python 3.12 in a venv. In each, 705 tests pass and 1 is skipped: `tests/test_signals.py::test_on_windows_the_signal_ends_the_tool_after_the_command`
(Windows only). After the review: 720 pass; after the second review: 723; after the third review: 729. The same 1
is skipped each time. The Linux-only tests ran (SIGINT during `ctx.sleep(60)`, SIGTERM and SIGHUP during a test, a folder
that cannot be written). **Windows did not run**: there is no Windows computer here. Not tried there in particular:
`_thread.interrupt_main()` in a process of a new process group (the Ctrl+C test of `ctx.sleep(60)` on every system),
`CTRL_BREAK_EVENT` during `ctx.sleep` (exit code 149 within 5 s), `tempfile.TemporaryFile` and `os.replace` in the
output folder (a real scanner that holds `result.json.part`: the tests only patch `os.replace` and `Path.unlink`), and the paths of
`outputDir`.

## #468: what was built

- `TestTools/Dummy/`, the package `svt-dummy-test-tool` 0.1.0, import name `dummytool`, command `dummytool`, family
  `Dummy`: the files of the ticket's layout. `dummytool/instruments.py` holds the setup configuration of both test types
  (`SETUP_CONFIG`, `check_setup`), the pretend instruments (`PowerSupply`, `Voltmeter` on a base `Instrument`),
  `instruments.log` and the device (`device_current`). `voltage_sweep.py`: `VoltageSweep`, its precheck `check_sweep`
  and its switches (`read_switches` checks them in the precheck and reads them in the test). `self_check.py`:
  `SelfCheck`.
- `examples/`: the eleven files of the ticket. `tests/`: `conftest.py`, nine test files and
  `expected-sweep-CHIP-0001.csv` (the `sweep.csv` of the sweep of the plan). 105 tests.
- `TestTools/README.md` (how to write a test tool), `TestTools/Dummy/README.md`.
- `.github/workflows/test-tools-dummy.yml`.
- The rows and sentences: `Documentation/Tools/README.md` (a row for the Dummy tool), the start page (a link to
  `TestTools/README.md`, the checks of the Dummy tool), `Documentation/system-overview.md` (`TestTools/` among what is
  not a service).
- No change of the kit. Nothing changed under `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/`, `ITS3TestAgent/`,
  `UI/`, `DbAgentNext/`, `Shared/`.

**`TestTools/README.md` tried with a third test type** (Done when of #468). In a scratch copy (not in the repository),
a fresh session that had read only `TestTools/README.md` and `TestTools/Dummy/` added a test type `HoldVoltage` (hold a
voltage, read the current a number of times, `hold.csv`, a current limit, a precheck against `maxVoltage`), an example
file and six tests: flake8 clean, 111 tests passed, `describe` lists it. It opened nothing of the kit. What it had to
take from the Dummy code, and what the page now says:

- how to add a test type to a tool that exists (the page covered only a new tool): a section "Add a test type to a tool
  you have";
- the lists that name every test type or example file (`tests/test_describe.py`, `tests/test_examples.py`, the README
  tables): found only when a test failed. Now in that section;
- where the shared parts go (the setup configuration, its check, the instruments): a paragraph in step 3;
- what a clean-up function does (it undoes a change), and that a failure returned from inside a loop should come after
  the row and the summary of that reading: steps 5 and 7;
- the rounding of a reading in one place, so that the file, the log and the summary agree: step 6;
- the fixtures and helpers of `tests/conftest.py`: step 9.

A copy of the tool under a new name (step 1, tried in another scratch copy: the renames of the table, flake8, a test,
`describe`) worked, but left `dummy` in the docstrings, in the `description` (the text of `--help`) and in the names
of the helpers of `conftest.py`. Step 1 now says to search the folder for `dummy`, and that `conftest.py` reads the
example setup configuration. Nothing on the page was wrong: the names, the imports, `Param`, `ctx` and the commands
worked as written.

How it was checked: the checks of the start page for the kit and for the Dummy tool, on Linux, as a normal user, in the
two containers `python:3.12-slim` (Debian 13) and Red Hat UBI 9 (RHEL 9.9) with its system Python 3.12 in a venv; the
last check (`dummytool run examples/run-voltage-sweep.yaml`) in a new working directory outside the repository. In
each: the kit 729 passed, 1 skipped (`tests/test_signals.py::test_on_windows_the_signal_ends_the_tool_after_the_command`,
Windows only); the Dummy tool 105 passed, none skipped. The same in a venv of Python 3.12 (this computer has no Python
3.12: the venv was made in `python:3.12-slim`, with the worktree at its own path). **Windows did not run**: there is no
Windows computer here. CI of the feature pull request is the first run there. Designed for Windows, and not tried
there:

- `sweep.csv` and `instruments.log` opened with `newline=""` and `encoding="utf-8"`: no `\r` (the tests check the
  bytes); `tests/expected-sweep-CHIP-0001.csv` is compared line by line, so a checkout with `\r\n` does not matter.
- `hangAtStep`: `time.sleep(1)` slices; `CTRL_BREAK_EVENT` during the hang ends the tool with 149 and runs the
  clean-up (`test_a_signal_still_ends_a_hang`: only on Windows does it prove the slices, because on Linux SIGTERM also
  cuts one long `time.sleep`); the kill of the hang by the harness (`taskkill /T /F`).
- `crashAtStep`: `os._exit(3)` gives exit code 3 to the host, also behind the launcher `python.exe` of a venv (CI has no
  venv); the rows of `sweep.csv` flushed before it.
- The console script `dummytool.exe`, found in `sysconfig.get_path("scripts")` (the `Scripts` folder of the Python of
  `setup-python`, not the folder of `python.exe`) with `shutil.which` and `PATHEXT`.
- `outputDir: out/voltage-sweep` with `/` in the script files; absolute output folders under `tmp_path`.
- The timing of a slow runner: two tools at once (`startedAt` of each before `finishedAt` of the other, 19 points of
  0.05 s), the 1 s without a reply after the abort of a hang, `test_the_wait_at_each_point` (at least 0.25 s for three
  waits of 0.1 s: the clock of Windows has steps of about 16 ms). Every wait for a child process is bounded by 60 s.
- The PowerShell lines of the READMEs (the venv, the checks), and the note that PowerShell before 7.3 loses the `"`
  inside a word of `call`.

## #481: what was built

The first ticket of [#469](https://github.com/SVT-WP2/SVTSW/issues/469) (the agent of a setup), decision D14: a test
does not outlive its agent. The agent starts every tool with the new option (#475).

- `svt_tool_kit/cli.py`: the option `--abort-at-end-of-input` of the parser of `serve` only, passed to `serve()`. The
  other modes do not know it: argparse ends them with exit code 2 (`call <Command> --abort-at-end-of-input` too: there
  it is a word of the command, `Expected key=value`).
- `svt_tool_kit/abort.py`: `AbortGate.abort_all()` and `AbortGate.all_aborted`. `abort_all()` asks the running
  request to stop, as a control line without an id, and marks the gate, under its lock: from then on `start()` sets
  the flag of every interruptible request at its start. Once; a second call changes nothing. With nothing running it
  logs at DEBUG only. Its log lines start with `The end of the input:`.
- `svt_tool_kit/modes/serve.py`: `serve(..., abort_at_end_of_input=False)`. The reader thread (`read_lines(...,
  abort_at_end=True)`) calls `gate.abort_all()` after the last line and before the end marker. The main thread runs no
  line that it takes from the box once the gate is told: one WARNING each (`The end of the input: request 8
  (RunTest) waited; it is not run, and gets no reply`), no reply. The docstrings of the module and of `serve()` say
  why both parts are needed. Without the option nothing changed: the same code path, and no test of before changed.
- `tests/test_serve_abort_at_end.py`, 30 tests (29, and one after the review): the gate (before a start, during a run, a command that is not
  interruptible, after a control line, twice, a kept id, two threads in 200 rounds); the reader thread (the order: the
  lines, the gate, the end marker, also after a fault with the last line); `serve()` in this process for the two orders of the two threads; the example test
  tool as a child process, with and without the option (an interruptible command, `RunTest`, the requests that wait, a
  command that is not interruptible, nothing running at `INFO` and `DEBUG`, a signal, the host that has gone); the other
  modes refuse the option; the help of `serve` names it.
- `TestTools/Dummy/tests/test_serve.py`: `test_with_abort_at_end_of_input_the_end_of_the_input_cancels_the_sweep`.
- Docs: `Documentation/Tools/tool-contract.md` (what 0.2 adds, the table of the ways to run a tool, rule 7, rule 8 with
  the table of the option, "How a host aborts a test"), `Shared/svt-tool-kit/README.md` (the modes, "Abort a long
  command", the abort points of a test), `TestTools/Dummy/README.md` (a row of "The outcome, for a host"; the command
  under a host has the option), the docstrings at the top of `modes/serve.py`, `abort.py` and `cli.py`.
- Nothing changed under `WPTool/`, `WPAgent/`, `WPAgentNext/`, `TestAgent/`, `ITS3TestAgent/`, `UI/`, `DbAgentNext/`.

How it was checked: **on Linux only.** The checks of the start page for the kit and for the Dummy tool (flake8, pytest,
the two `describe` of the kit, `dummytool describe`, `dummytool run examples/run-voltage-sweep.yaml` in a new working
directory), with Python 3.12: in a venv on this computer (Ubuntu), and as a normal user in the two containers
`python:3.12-slim` (Debian 13) and Red Hat UBI 9 (RHEL 9.9) with its system Python 3.12 in a venv. In each: the kit 764
passed, 1 skipped (`tests/test_signals.py::test_on_windows_the_signal_ends_the_tool_after_the_command`, Windows only),
that is 735 of before and the 29 new ones; the Dummy tool 117 passed (116 of before and the new one), none skipped.
After the review, in the venv: the kit 765 passed (30 new), 1 skipped; the Dummy tool 117 passed. By
hand: `dummytool serve --no-log-file --abort-at-end-of-input`, a sweep of the example files, the input closed after
1 s: the reply `VoltageSweep CANCELLED: after step 5 of 19`, `instruments.log` ends with `OUTPUT OFF`, `result.json`
says `CANCELLED`, exit code 0.

**Windows did not run**: there is no Windows computer here. CI of the feature pull request is the first run there.
What a Windows run must look at: every test of `tests/test_serve_abort_at_end.py` (above all the child processes:
`close_input()` gives the reader thread the end of the input when `ReadFile` reports a broken pipe; the host that has
gone, where a write to a pipe whose reading end is closed fails with `OSError` (EINVAL) and not `BrokenPipeError`, and
must still give exit code 1; the signal with the option, `CTRL_BREAK_EVENT`, exit code 149), and the new test of
`TestTools/Dummy/tests/test_serve.py`.

## Changes to the tickets

What a ticket did differently from its text, and why. Later tickets build on what was done, not on the text.

### #466

- **The process.** No pull request per ticket: one commit per ticket on `465-dummy-test-tool`, then one pull request
  of the whole feature (the start page says how). "CI is green" was the local checks. The notes are here.
- **`tool.command_name` is the name on the command line.** The ticket uses `tool.command` both for the decorator
  (`@tool.command(...)`) and for the text (`prog`, the prompt, the log file). One attribute cannot be both, so the
  text is `tool.command_name`. What a tool author writes does not change: `Tool(command="mytool")` and
  `@tool.command(...)`.
- **`tool.state()` reads the snapshot**; `@tool.snapshot` registers the hook. The snapshot is copied through JSON
  (a tuple becomes a list, and the tool cannot change the copy later). A snapshot that is not a JSON object, or that
  has the key `message`, `tool` or `version`, is an error of `tool.state()`: ShowStatus answers 500; the start of
  `serve` ends the tool with 1 (a bug of the tool, seen at once). During any other request a failed snapshot is
  logged, and that request gets no `status` event; its reply does not change.
- **The shutdown hooks run in the order of their registration**, each in its own `try`. An `Exception` of one is
  logged with its traceback, and the next one still runs. Ctrl+C or a signal during a hook does not stop the others:
  the first one is raised again after the last hook, so the tool still ends with 130 or 128 + the signal.
- **`object` and `array` read a text as strict JSON** (`data.loads_json`), as every other JSON of the tool: NaN is
  refused (the WP tool's `json.loads` let it through), and a key given twice is 400,
  `Invalid value for 'options': the key 'a' is given twice`. `array` also takes a tuple from Python code (the
  harness), as a list.
- **A default is copied for each request**, so that a command that changes a default list or dict changes it only for
  itself.
- **The data of a `progress` event is checked** (a JSON object, no NaN) and copied, in every mode. A wrong one fails
  the command with 500, the same in `shell` and `run` (which write no JSON) as in `serve`.
- **Names.** A command name starts with a letter, or with `_` and a letter, and has only letters, digits and `_`: it
  is the first word of a line of the shell. A parameter name has no space and no `=`. The command of a tool has only
  letters, digits, `-` and `_` (it is a file name and a logger name). `name`, `version` and `description` are texts
  that are not empty, without spaces at their ends. `summary` is not empty; `changes_hardware` and `long` are `True`
  or `False`. `extra` is JSON, with text keys.
- **`call` does not run `validate` before the engine.** The WP tool did that to decide whether to connect; the kit
  connects to nothing, and the engine runs the same checks. `call Shutdown` ends with 2 and
  `Shutdown: call ends by itself`.
- **`cli.main` returns the exit code of argparse** (2 for a wrong command line, 0 for `--help` and `--version`)
  instead of letting `SystemExit` out, so that `tool.main(argv) -> int` holds for a test too.
- **The harness has more than the ticket lists.** `ServeSession.send_raw(bytes)` and `read_raw()` (the tests of the
  BOM, of a blank line, of a line that is not JSON, of the raw bytes). `request()` makes an id when none is given
  (`"1"`, `"2"`, ...); the events it returns are those before the reply, so the `status` event of the request before
  comes with the next request (a `status` event follows its own reply; read it with `read()`). `wait_ready()` raises
  `EOFError` when the tool ends first (with its error output in the message) and `ValueError` when the first line is
  not `ready`. `run_request` runs the Shutdown path after the request, as `call` does; without `settings` it passes
  the settings of an empty config. `send_signal` uses `Popen.send_signal` (on Linux that is `os.kill`).
- **`_Wait` sends one `progress` event before it waits.** A test reads it to know that the command runs, instead of a
  line in the log file.
- **The example tool registers its test-only commands always** (the WP tool needs `WPTOOL_TESTING=1`): it exists only
  for the tests. Its "hardware" is a lamp: `SwitchLamp` changes the snapshot, the shutdown hook switches it off and
  logs `Shutdown hook: the lamp is off`, which the process tests look for. `Measure` needs `--mock` (else 503), has a
  precheck and `extra={"unit": "V"}`. The config hook reads the key `greeting`.
- **The `.gitignore` of the kit also has `build/`, `dist/` and `.venv/`.** CI also runs the fourth check,
  `python tests/example_tool.py describe`.
- The Linux signal test that cuts off a command runs for SIGHUP too (the WP tool: SIGTERM only).

### #466, after the review

- **`ServeSession.close()` is bounded** by `harness.END_WAIT_S` (30 s) in all: the kill, the wait for the tool, the
  reader threads. A process that escaped the kill (its own session on Linux; on Windows a process whose parent ended
  first, which `taskkill /T` no longer reaches) can hold the output pipes; then the reader thread holds the lock of its
  stream inside `readline()`, and closing that stream would wait for the process. `close()` closes a stream only when
  its reader thread has ended, and leaves the others to their daemon threads. `kill()` has the same bound.
  `tests/test_harness.py::test_the_end_of_the_session_is_bounded_when_a_process_escaped_the_kill` proves it with
  `END_WAIT_S = 1`. The launcher in the harness tests passes its standard streams to the tool explicitly.
- **A fault of the config hook** (any exception but `ConfigError`) is a `ConfigError`:
  `config: the config hook of <tool> failed: <type>: <text>`, with the exception as its cause. The tool writes that one
  line, then the traceback, on the error output, and ends with exit code 2 (before, a raw traceback and exit code 1).
  Ctrl+C behind such an error is still Ctrl+C.
- The test of `LineBox` checks that a waiter wakes at the `put`, within 1 s, not at the end of its timeout.
- The docs give the virtual environment for Linux (RHEL 9: the AppStream package `python3.12`) and Windows
  (PowerShell), the checks on Windows, the log file under a host or a service (`--no-log-file`), and the install
  without internet access (a folder of wheel files; tried in a container without a network).
- The local checks now run in two containers: `python:3.12-slim` (Debian) and Red Hat UBI 9 with its system Python
  3.12 in a venv, as on the RHEL 9 server.

### #466, a fault found and fixed in #481

- **The test helper `pid_alive` (`tests/conftest.py`) could fail a test by chance.** On Linux it reads
  `/proc/<pid>/stat` and caught only `FileNotFoundError`. When the process ends between the `open` and the `read`, the
  read raises `ProcessLookupError` (ESRCH), and a test of `tests/test_harness.py` (the only user of the helper) failed
  with it. It happened once in five runs of the whole suite during #481, before any change of #481. Now it catches
  both: the process has ended. Test: `tests/test_harness.py::test_pid_alive_of_a_process_that_ends_while_its_file_is_read`
  (the `open` of the helper replaced by one whose `read` raises; it fails with the helper of before). A commit of its
  own; with it the kit has 766 tests that pass, 1 skipped on Linux (the new test is skipped on Windows, where the
  helper asks the process handle).

### #467

- **The process.** As for #466: no pull request, nothing pushed; the notes are here; "CI is green" was the local checks.
- **`gate.start(request_id, command, interruptible)`**: one more argument than the ticket, the command name, for the
  log lines. The engine calls it when the request starts, before the checks, not right before the command: so a kept
  abort is used up also by a request that the checks refuse (else a later request with the same id would be aborted).
  `gate.finish()` takes no lock: one assignment is atomic, and Ctrl+C in the middle of `start()` cannot block the
  `finally` of the request.
- **The clean-up mutes the flag** (`AbortFlag.mute()`): `check()` returns, `wait()` and `sleep()` wait their whole time,
  also through `ctx.abort`. `requested` and `ctx.aborted` still tell the truth.
- **`Aborted` out of a command that is not interruptible is 500** (`<Name> failed: ...`): such a command never gets an
  abort, so it is a fault. Out of an interruptible one it is 409 `<Name> was aborted`, then `: <text>` when the
  `Aborted` has a text.
- **The control line.** `"id": null` is "an id that is not a text": the line is dropped with a warning (a request with
  `"id": null` is a request without an id, as in T1). A line with the key `control` that is not strict JSON (a key given
  twice, NaN) is a control line too: dropped with a warning, never answered with 400. Every wrong control line is a
  WARNING of the logger `svt_tool_kit.modes`; the gate logs at INFO (`svt_tool_kit.abort`).
- **The texts of step 1** (the ticket gives only some): `<X> is not a test type of <tool> (its test types: A, B)`;
  `testConfig: the key 'a' is given twice`; `testConfig is not JSON or JSON5: <reason>`, or without the package
  `testConfig is not JSON: <reason> (JSON5 needs the extra json5 of svt-tool-kit)`; `testConfig must be a JSON object,
  not a list`; `dut: missing required key 'name'`, `dut: invalid type for 'name': expected string`,
  `dut: the name is empty` (a name of spaces is empty); `The precheck of <Type> failed: <text>` (500).
- **More checks at step 1**, so that nothing that cannot go into `result.json` reaches the test: an empty `outputDir`
  is 400 (else it would be the working directory); `dut`, `meta` and the documents must be JSON without NaN or
  Infinity (`1e400` is read as Infinity): 400 `<label> is not JSON: ...`.
- **An output folder that is a file** is 409 `The output folder <path> is not a folder: every run needs its own
  folder` (the ticket gives the text "is not empty" for both cases). The check that it can be written makes a file
  without a name (`tempfile.TemporaryFile`), so the folder stays empty.
- **A document**: a key whose value is null counts as not given (as a parameter of a command). An optional key without
  a default is `None` in the converted document, so it is `null` in `result.json`.
- **A failure of the kit after the start of the test** that turns a `SUCCESS` or `PARTIAL_SUCCESS` into `ERROR` also
  gives the message: the text of the failure (`RemoveOutput ERROR: cannot list the files: the output folder ... is
  gone`). The texts: `the summary is not JSON: ...`, `the summary is list, not a dict`, `cannot list the files: ...`,
  `cannot write result.json into <folder>: ...`. When `result.json` cannot be written, `files` of the reply does not
  name it.
- **`CANCELLED` after Ctrl+C or a signal** also when it came during the clean-up or the steps of the kit: the test ended
  in some way, but the tool ends without a reply, so `result.json` says `the tool was stopped`.
- **The message of a cancelled test**: `after step 2 of 19`, then `; <text of the Aborted>` when it has one.
- **The last waiting progress event is sent right after the test function**, before the clean-up (which may be long),
  not after it. Nothing is sent after Ctrl+C or a signal.
- **`result.json`** is written to `result.json.part` first, then renamed: a reader never sees half of it.
- **A test type name** is a text that is not empty, without spaces at its ends (the ticket says only "unique"). The
  test function must take one argument, the precheck three: checked at import time.
- **A test tool without a test type**: `Tool.check_registration()`, called by `cli.main` (one line on the error output,
  exit code 1, every mode, `describe` too), by `Engine()` and by `describe_tool()` (both `ValueError`).
- **What a `Tool` got for `TestTool`**: `PROFILES` / `profiles`, `describe_fields()`, `check_registration()`.
  `ready_event(name, version, profiles=())` and `EventSink.ready(name, version, profiles=())`. `make_spec` lost its loop
  over the parameters to `registry.check_schema`, which the test types use too. `check_document` is in `params.py`.
- **`run_test` has two more keywords**, `settings` and `request_id`. It sets the limit of the progress events on the tool
  for the run and puts the tool's own value back after it.
- **`svt_tool_kit.AbortFlag`** is public too; `svt_tool_kit.testtool` has `Aborted` as well, for a family that imports
  only from there. The kit stays at version 0.1.0: the feature is its first release.
- The help of the shell says `the host can abort it (serve)` for an interruptible command.
- **The tests "on Windows too".** The Ctrl+C test of `ctx.sleep(60)` that runs on every system uses
  `_thread.interrupt_main()` from a timer inside the test type `CtrlC`: Ctrl+C as the main thread sees it, without a
  real signal (the model: T1's `_Interrupt`). It reaches Python only between two slices of the wait, on Linux too, so
  it proves the slices: with one wait of 30 s it fails (tried). The real SIGINT test runs on Linux only. The test of a
  signal during a test runs on Windows too, with `CTRL_BREAK_EVENT` (exit code 149): `ctx.sleep` lets the signal
  through within a slice, unlike the `time.sleep` of T1's `_Wait`.
- The example test tool has two plain commands for the tests of the abort: `_Wait` (not interruptible) and `_Count`
  (interruptible; lets `Aborted` out, or replies with its count with `quiet=true`).

### #467, after the review

- **Ctrl+C or a signal between two steps after the test.** CPython runs a signal handler between two steps of Python
  code, also at the jump back of a `for` loop, which the `try` of a step does not cover. Before, an interrupt there
  skipped the rest of the clean-up and `result.json`. Now every step after the test (the test call, the flush of the
  progress, the clean-up, the end time, the summary, the list of files, `result.json`) runs through
  `engine.run_steps(steps, on_error)` inside a `while True: try:` loop on the same iterator: an interrupt between two
  steps is kept, and the next round goes on with the next step. The clean-up functions run the same way, after the
  mute of the abort. A step that is safe to repeat (all of them but the test call and a clean-up function) runs once
  more when an interrupt cut it off. This holds because nothing in `run_steps` between the step taken from the
  iterator and its `try` is a check point of CPython (fixed after the second review, below). What is left: an
  interrupt while an `except` block handles an error or an earlier interrupt. In `run_steps` it loses the second run
  or the error of one step, and the next steps still run; in the `except` block of the loop of the caller it is a
  second interrupt, and it ends the steps (the docstring of `run_steps` says so).
  - Ctrl+C that is kept before the test starts: the test does not start (it has nothing to clean up).
  - Ctrl+C after `result.json` was written: `result.json` keeps the result of the test (the test had ended); the tool
    ends without a reply.
  - Tests: `tests/test_testtool.py::test_ctrl_c_at_the_start_of_the_clean_up` (`AbortFlag.mute` patched to call
    `_thread.interrupt_main()`), `test_ctrl_c_between_two_clean_up_functions` and
    `test_ctrl_c_at_each_turn_of_the_steps_after_the_test` (KeyboardInterrupt at the line of the loop of `run_steps`,
    with `sys.settrace`, at each of its 14 turns). With the loops unprotected, they fail (tried).
- **A small change of T1's kit: `Engine.shutdown()`** runs the shutdown hooks the same way (`run_steps`), so an
  interrupt between two hooks lets the others run, and comes out after the last one. The log line of a failed hook is
  `The shutdown hook <name> failed`, as before. Test: `tests/test_engine.py::test_ctrl_c_between_two_hooks_lets_the_others_run`.
- **Only `KeyboardInterrupt` and `SystemExit` stop the tool** (through `engine.interruption()`). Any other
  `BaseException` (an `asyncio.CancelledError` of a library) of a test is `ERROR` with its text; of a clean-up function
  it goes into `cleanupErrors`; of the precheck of a test type it is 500; of a shutdown hook it is logged and the next
  hook runs. **A small change of T1's kit:** the engine replies 500 to such an exception of a plain command, and the
  tool goes on (before, it ended the tool with exit code 1). Tests in `tests/test_engine.py` and `tests/test_testtool.py`.
- **`result.json` on Windows.** A virus scanner, the indexer or a sync client may hold `result.json.part` for a moment,
  and `os.replace` fails with `PermissionError` (WinError 5 or 32). The kit tries again for `REPLACE_WAIT_S` (1 s), in
  waits of 0.05 s, then writes `result.json` directly. `result.json.part` is removed also when the write fails; since
  the second review its removal is tried again in the same way, and it stays only when it still cannot be removed
  (a warning in the log). Any other error of the rename goes to the direct write at once.
- **The last progress event** is sent before the clean-up and again after it: a `ctx.progress` call of a clean-up
  function is not dropped.
- The docs: the kit's README says what a summary that is not JSON does; the contract page says that `result.json`
  holds the documents as the test got them, that `files` names `result.json` when it could be written, and (rule 8)
  that a host that sends control lines never uses an id twice while the tool runs.

### #467, after the second review

- **`run_steps` could lose the step it had just taken.** The step was taken from the iterator (FOR_ITER), then
  `range(...)` was called before the `try` of the step. A call is a check point of CPython, outside every `try`: one
  interrupt there came out of `run_steps` with the step taken, and the next round of the caller went on with the next
  step. The step never ran, and nothing said so (the reviewer: 12 of 154 real interrupts lost a step; an interrupt
  right after "the clean-up" was taken skipped every clean-up function). Now the loop of a step is `while True:` with a
  `retry` flag: between FOR_ITER and the `try` there is no call and no jump back. The tests with `sys.settrace` did
  not see it: they raise at lines, and CPython checks only at calls and jumps back. Test:
  `tests/test_engine.py::test_no_check_point_between_the_step_taken_and_its_try` reads the bytecode of `run_steps`
  (`dis`) from the first FOR_ITER to the first instruction that the exception table covers: no `CALL...`, no
  `JUMP_BACKWARD`. It fails with the engine of d84f241 (tried with Python 3.12 and 3.14).
- **The removal of `result.json.part`** is tried again for `REPLACE_WAIT_S` (1 s) in waits of 0.05 s after a
  `PermissionError`, as the rename. It still can stay: a scanner that holds it for longer, a folder that lost its write
  permission. Then a warning names it, and the reply's `files` does not. Tests:
  `test_the_removal_of_the_side_file_is_tried_again`, `test_a_side_file_that_cannot_be_removed_stays_and_is_logged`.
- The docstring of the engine says that any exception but `KeyboardInterrupt` and `SystemExit` is 500, also one that
  is not an `Exception`.

### #467, after the third review

- **A small fix of the #466 frame: an interrupt at the start of `Engine.shutdown()`** ran no shutdown hook. The start
  of a function is a check point of CPython, outside every `try` of it, and `stopped` was still False; the modes
  called `shutdown()` once, in their `finally`. Now the `finally` of each mode (`call`, `run`, `serve`, `shell`) calls
  it in a loop inside a `try` until `stopped` is True, and raises the first interrupt after the hooks. The exit codes
  stay as they were. The loop is written out in each of the four modes, not in a helper: the start of a helper would be
  a new check point outside a `try`. Test: `tests/test_engine.py::test_ctrl_c_at_the_start_of_shutdown_still_runs_the_hooks`
  (the four modes; `Engine.shutdown` patched to raise once before the real one). It fails on 0b7f06e.
- **An error is kept before it is logged**: `_cleanup_failed`, `_kit_failed`, `_interrupted` and the `on_error` of
  `Engine.shutdown`. Ctrl+C while the log writes a traceback no longer loses the error from `cleanupErrors`. Test:
  `test_ctrl_c_while_the_error_of_a_clean_up_function_is_logged_keeps_the_error`.
- **Tests:** `test_a_step_with_retry_runs_at_most_twice` (it fails when `retry = False` is removed from `run_steps`);
  `test_no_check_point_between_the_step_taken_and_its_try` is now an allow-list: only FOR_ITER, UNPACK_SEQUENCE,
  STORE_FAST, NOP (and EXTENDED_ARG, CACHE) may stand between the step taken and its `try`.

### #468

- **The process.** As for #466 and #467: no pull request, nothing pushed; the notes are here; "CI is green" was the
  local checks (Windows did not run).
- **`.gitignore` of the tool also has `.venv/`**: the README makes the virtual environment in `TestTools/Dummy/.venv`
  (the kit's `.gitignore` has it too). The ticket's list has no `.venv/`.
- **The console script test does not run `examples/run-voltage-sweep.yaml` as it is**: it runs a copy with
  `settleSeconds: 0.01`, at the same relative path (`examples/run-voltage-sweep.yaml` in a temporary working
  directory), because "no test waits longer than a few seconds" and the file keeps 0.2 s (19 points: about 4 s). The
  file itself runs in the local checks (`dummytool run` in a new working directory) and in the README. The console
  script is found with `shutil.which("dummytool", path=sysconfig.get_path("scripts"))`, then on `PATH`: in a venv and
  in the Python of CI (on Windows the scripts folder of `setup-python` is not the folder of `python.exe`).
- **The messages of the precheck** (the ticket gives only the form): `setupConfig: <instrument>.address must be a text
  that is not empty`, `setupConfig: <instrument>.model must be a text`, `setupConfig: powerSupply.maxVoltage must be a
  number above 0`; `testConfig: stopVoltage (5 V) is below startVoltage (10 V)`, `testConfig: the sweep has more than
  10000 points: make stepVoltage larger`, `testConfig: stopVoltage (500 V) is above the limit of the power supply,
  setupConfig: powerSupply.maxVoltage (120 V)`; `testConfig: unknown key 'simulate.<key>' (the switches: ...)`, as the
  kit says `testConfig: unknown key '<key>'`; `testConfig: simulate.<key> must be ...`. The setup configuration is
  checked first. A key whose value is null counts as not given, inside `powerSupply`, `voltmeter` and `simulate` too, as
  in the kit. An empty address (or one of spaces) is refused.
- **The switches, where the ticket is silent.** `skipSteps` takes whole numbers of 1 or above (the ticket: "integers"),
  like the other step switches; `true`/`false` and `3.0` are not whole numbers there. When two switches name the same
  step, the one higher in the table of the ticket acts first (`skipSteps`, `failAtStep`, `errorAtStep`, `hangAtStep`,
  `crashAtStep`): a skipped step skips the others. A skipped step still sends its progress event (`"20 V skipped"`), so
  that `after step <s> of <n>` and the percent count every step. `failAtStep` also adds `failedAtStep` to the summary,
  as `currentLimit` does. After the hour of `hangAtStep` the step goes on.
- **The resistance.** `resistance_Ohm` is the mean of voltage / current over the points with a current above 0: at 0 V
  (`startVoltage: 0`) the current is 0. A sweep of only such points has no `resistance_Ohm`. The current is rounded to 6
  decimals where it is read, so `sweep.csv`, `instruments.log` and the summary give the same numbers.
- **The voltage in texts** (the progress message, the messages of the precheck and of `currentLimit`) has at most 6
  decimals without trailing zeros (`10 V`, `12.5 V`), not `:g` (which turns 1000.001 into 1000).
- **The point limit** is checked as `(stop - start) / step + 1e-9 >= 10000`, the same rule as the ticket's formula,
  so that a huge range (the division gives infinity) is refused with 400 instead of an `OverflowError` (500).
- **The instruments of SelfCheck** write `IDENTIFY ok` or `IDENTIFY no answer` into `instruments.log`. Its messages name
  the instrument for people: `The power supply at 192.0.2.21 does not answer`; the summary uses the keys
  (`powerSupply`, `voltmeter`).
- **More tests than the ticket lists**: a signal ends a hang (SIGTERM on Linux, `CTRL_BREAK_EVENT` on Windows: exit code
  143 or 149, `result.json` `CANCELLED`, the output off), which proves the slices of 1 s on Windows (on Linux SIGTERM
  also cuts one long `time.sleep`); `describe` through
  `python -m dummytool`; the script files hold the documents of the example files; every file of `examples/` has a test
  (`test_every_example_file_has_a_test`); the noise is at most 0.5 %; another device has other noise.
- **Not in the tests in this process:** the abort (the harness's `run_test` has no control line; the child process test
  of the session of #465 does it) and the hang and the crash (they would stop pytest).

**What of the kit did not quite fit** (no change of the kit; notes for a later version):

- **Keys inside an object.** `Param` describes only the top keys of a document. The keys inside `powerSupply`,
  `voltmeter` and `simulate` are checked by hand in the precheck (`check_setup`, `read_switches`), and `describe` shows
  them only in a `description`. `params.check_document` could check a nested dict, but it is not public, its messages
  would read `testConfig: simulate: invalid type for 'failAtStep': ...`, and its `minimum` is inclusive (the ticket asks
  for "above 0"). A later kit could take a schema for the keys of an `object`, and the items of an `array` (`skipSteps`).
- **`Reply` has no `code` or `message`**: a test reads `reply.error["code"]` and `reply.error["message"]`.
  `TestTools/README.md` says so.
- **`run_test` has no abort**: `CANCELLED` is tested only in a child process. **The harness cannot wait for a log
  line**: the hang test polls `ServeSession.stderr_text()` for `Simulated: the test hangs at step 3`, because no
  progress event is sure to come before the hang (the limit of 0.5 s).

### #468, after the review

- **The clean-up of `VoltageSweep` is registered before the output goes on** (`ctx.on_cleanup(switch_off)`, then
  `supply.output_on()`). The ticket says "right after it". Before, a failure inside the switch-on (a real instrument can
  switch on and then raise, for example when its acknowledgement does not come in time), or Ctrl+C between
  `output_on()` and `ctx.on_cleanup()`, left the output on: against D9 ("a tool leaves its setup safe on every way out
  of a test"). Its clean-up (0 V, output off) is harmless on a supply that is still off. The Dummy tool is the code
  that every team copies, so `TestTools/README.md` (step 5 and the rules) now says: register the clean-up before you
  switch something on, when it is harmless on an instrument that is still off; else right after the change. Test:
  `tests/test_switches.py::test_the_clean_up_runs_when_the_switch_on_fails` (`PowerSupply.output_on` writes
  `OUTPUT ON` and raises: `instruments.log` still ends with `OUTPUT OFF`). It fails with `voltage_sweep.py` of e3946fd.
- **No voltage above `stopVoltage`.** The 1e-9 of the point count and the rounding to 6 decimals could make the last
  voltage a hair above `stopVoltage`, so above `maxVoltage` (0 to 9.9999999995 V in steps of 1 V: 11 points, the last
  10 V). The voltage of a point is now `min(round(...), stopVoltage)`.
- **The numbers in messages keep every digit**: `number_text` (the shortest text that gives the same float, without
  `.0`) in place of `volts_text` (6 decimals) and `{limit:g}` (6 digits: 0.01234567 was 0.0123457).
- **An address with a line break, a tab or another control character is refused** (400, `setupConfig: <instrument>.address
  must not have a line break, a tab or another control character`): it goes into each line of `instruments.log`.
- **Tests that pin what passed by chance before**, each checked against the change it pins (the test fails with it):
  the exact tail of `instruments.log` for `errorAtStep` (the READ of step 4, then the clean-up), `hangAtStep` and
  `crashAtStep` (the READ of step 2 is the last line: the switch acts before the voltage of its step is set); the
  1e-9 of the point count (0 to 0.3 V in steps of 0.1 V: 4 points); `>` of `currentLimit` (a reading equal to the limit
  passes); the digits of the limit in the message; the voltage capped at `stopVoltage`; SelfCheck returns its error
  and does not raise it (no ERROR record in the log); the control characters of an address.
- **In this process `hang` and `crash` fail the test** (an autouse fixture of `tests/conftest.py`): a broken step check
  would otherwise hold pytest for an hour or end it with exit code 3. The child process tests run the real ones.
- **The docs**: step 1 of `TestTools/README.md` removes from the copy what git ignores (`git clean -fdX
  TestTools/Example`: a copied `.venv` is still the environment of the Dummy tool), with the PowerShell lines too, and
  names the rows of a new family; `Param` takes its arguments after the type by name (`ignore_case` added); the example
  precheck checks the type of `maxVoltage` before it compares; the Dummy README says that `ShowStatus` gives the name and
  the version, and that a sweep with every step skipped is `PARTIAL_SUCCESS`, `0 of <n> points`; the READMEs say what
  to do when PowerShell refuses `Activate.ps1`.
- Checked as before (the venv and the two containers): the kit 729 passed, 1 skipped (the same Windows-only test); the
  Dummy tool 114 passed, none skipped. Windows did not run.

### #481

- **The process.** As for the tickets of #465: no pull request, nothing pushed; the notes are here; "CI is green" was
  the local checks on Linux. The branch is cut from `469-test-processing-agent`.
- **The interruptible command of "the example tool"** is `_Count` of the example test tool
  (`tests/example_test_tool.py`): the example tool has no interruptible command, and one more command there would
  change the tests of its `describe`, which must stay as they are.
- **"The host has gone" does not run through `ServeSession`**: its thread that reads the output of the tool holds that
  pipe inside `readline()`, so a test cannot close it. The test starts the tool with `subprocess.Popen`, reads its
  output itself (no reader thread), and closes the output first, then the input, as `tests/test_serve.py` does for a
  plain command since #466: so the reply can never reach the pipe before it is closed, and the exit code is always 1.
  The harness did not change.
- **The new tests are in a new file**, `tests/test_serve_abort_at_end.py` (the gate, the reader thread, `serve()`, the
  child processes, the other modes). No test file of before changed, so "every test of before passes unchanged" can be
  read from the diff.
- **More tests than the ticket lists**: the two orders of the two threads in this process (`serve()` with a gate that
  is told right after the check of the main thread, and with a gate that was told before), the order of the reader
  thread, a read error of the input (it counts as the end, and the gate is told), `abort_all` after a control line and
  with a kept id, two threads in 200 rounds, a signal with the option, and, without the option, an interruptible
  command, the requests behind a test, and the host that has gone during a test (each as before). Each part of the
  design was broken once on purpose, and tests failed: without the check of the main thread 4, without the flag at the
  start 5, with the end marker put before the gate is told the test of the order, when `abort_all` does not ask the
  running command 6, and when `cli.py` does not pass the option to `serve()` the 6 tests of the child processes with
  the option.
- **The lines that waited, the details.** A blank line is skipped as before (no log line). A line that is not a
  request gets no 400 reply: `The end of the input: a line that waited is dropped without its reply (<reason>)`. A
  request without an id: `a request without an id (<Command>)`. A `Shutdown` that waited is not run either; the
  Shutdown path runs at the end anyway.
- **A request that the main thread took just before the end** (it checked the gate before the reader thread told it)
  still starts, with its flag set: an interruptible command stops at its first abort point (a `RunTest` makes its
  folder, runs its checks and stops with `CANCELLED`; its reply is written if the output is open); a command that is
  not interruptible runs to its end, as the running one does. The ticket allows this ("every command that starts after
  it gets its flag set at its start").
- **Also when nothing ran**, a request still in the box at the end of the input is not run: with
  `printf '<request>\n' | dummytool serve --abort-at-end-of-input` the request may run or not, by the order of the
  threads. The contract and the READMEs say: a host keeps the input open until it has its replies, and a person who
  pipes a file into `serve` does not use the option.
- **The log levels.** The gate logs at INFO when the end of the input finds a request (`The end of the input: RunTest
  is asked to stop`, `... _Wait is not interruptible; it runs to its end`, `... was asked to stop already`), and at
  DEBUG when it finds nothing (`The end of the input: no request runs`). A line that waited is a WARNING of
  `svt_tool_kit.modes`. The line `The end of the input: the tool ends` (INFO) is as before.
- **The Dummy README**: besides the row of "The outcome, for a host", the commands under a host now carry the option,
  since the contract says that a host starts its tools with it.

### #481, after the review

- **The contract, rules 2 and 5**: every request gets one reply, and a line that cannot be read gets a 400, except a
  line that still waits when the input ends under `serve --abort-at-end-of-input` (rule 8). Rule 3 only says that the
  host waits for the reply, and did not change. The kit's README makes no such claim.
- **The decision record** [2026-12-test-tools-poc](../../decisions/2026-12-test-tools-poc.md): D8 still says that a
  test survives the end of its host. The decision is not rewritten; a note under the table says that #469 D14 and
  #481 changed it for a host, and that without the option D8 holds.
- **The reader thread**: each step at the end of the input has its own `try`/`finally`: the last line, then
  `abort_all()`, then the end marker. A fault with the last line no longer skips `abort_all()`. Test:
  `test_a_fault_with_the_last_line_still_tells_the_gate_and_puts_the_end_marker` (it fails with the code before).
- **Words**: the docstrings of `AbortGate.all_aborted`, `AbortGate.start`, `AbortGate.abort_all` and `serve()` say
  that only an interruptible request is asked to stop; the docstring of `engine.py` names `abort_all()` among the calls
  of the reader thread.
- **Tests**: the test of a command that is not interruptible waits 3 s (was 1 s), and checks at least 1 s after the
  end of the input (was 0.5 s), so that a slow computer still sees the end of the input during the command. The test
  of the host that has gone starts the tool in a process group of its own, as `ServeSession` does, and ends it with the
  kill of the harness (`harness._kill_tree`: on Windows `taskkill /T`, which also reaches the tool behind the launcher
  of a venv). The older test `tests/test_serve.py::test_a_host_that_dies_during_a_command_...` of #466 kills only the
  direct child too; it is a test of before and stays as it is.

## The tests of the WP tool that were not ported, and why

The ticket asks to go through each file case by case. Every case not named here was ported (with the commands of the
example tool in place of those of the prober). The common reason: the case needs the machine, the connection, the
lock, the facts, the lists of WPAgent commands, or the ignored keys, which the kit does not have.

| WP file | Not ported | Why |
|---|---|---|
| `test_params.py` | `test_the_ignored_keys` | A kit tool ignores no key. `test_an_unknown_key_is_400` checks that `user` and `waferAgentName` are 400 now |
| `test_engine.py` | `test_dropped_command_has_its_text`, `test_every_dropped_command`, `test_every_step_2_command`, `test_the_lists_of_the_plan`, `test_no_name_is_both_registered_and_in_a_list` | The lists of WPAgent commands that the WP tool refuses (`wptool.notintool`). A kit tool says `<Name> is not a command of <tool>` |
| `test_engine.py` | `test_user_and_wafer_agent_name_are_ignored` | The ignored keys; the opposite is tested (400) |
| `test_engine.py` | `test_the_checks_run_in_order_before_the_command`, `test_a_check_that_refuses_stops_the_request`, `test_on_finish_runs_after_every_request`, `test_a_failing_finish_makes_a_success_500` | The connection check, the machine checks and `on_finish` (the alive check, `local_mode()`) belong to the machine. The kit has no such hooks |
| `test_engine.py` | `test_an_offline_command_does_not_change_the_machine`, `test_machine_commands_change_the_machine_and_need_a_connection_by_default`, `test_a_command_that_moves_the_chuck_needs_a_connection` | `Kind`, `moves_chuck` and `needs_connection` are not in the kit |
| `test_describe.py` | `test_describe_without_the_test_commands` (the 32 commands of the WP tool), `test_needs_connection_for_every_command` | The commands and the fields of the WP tool. `test_the_exact_object_of_the_example_tool` checks the whole object of the example tool instead |
| `test_describe.py` | `_Move` and `movesChuck` in `test_the_test_commands_and_every_field_of_a_parameter` | The machine; the rest of the case was ported |
| `test_shell.py` | The groups "Commands without the machine" and "Commands of the machine" in `test_help`; `kind` in `test_help_of_a_command`; the lines of `UserLogIn` and of a step-2 command in `test_error_lines`; the line about the ignored keys | The ticket changes the help to one group sorted by name, with `level` and the two flags, and no line about ignored keys; the WP lists are gone |
| `test_shell.py` | `test_status_lines_after_a_connect_and_a_disconnect` | Ported as `test_status_lines_after_a_change_of_the_state`: the snapshot of the lamp in place of the connection, and the status line is `status: <JSON>` |
| `test_run.py` | The keys `user` and `waferAgentName` in the steps; the bad last steps `MoveChuckAsic` and `UserLogIn` | The ignored keys and the WP lists. `user` is a bad last step now (400) |
| `test_call.py` | `test_show_status_does_not_connect_although_it_is_a_machine_command` | The connection of `call` and a TCP listener |
| `test_call.py` | The cases `Initialize`, `Disconnect`, `MoveChuckAsic`, `UserLogIn` of `test_nothing_runs_and_the_exit_code_is_2` | `call` connects to nothing; the WP lists. `Shutdown` stays, with the new text |
| `test_same_reply.py` | The case with `user` and `waferAgentName` | The ignored keys |
| `test_signals.py` | `the_end_gave_the_machine_back` (`local_mode()`, `disconnect()`, `Connection to mock:0 closed` in the log) and `Initialize` at the start | The machine. The kit's tests check that the shutdown hook ran, after the signal |
| `test_config.py` | The key `machine` and its 11 errors (`machine.address`, `machine.port`, ...); the example of the WP plan | A key of the WP tool. The kit's tests use the key `greeting` of the example tool, through its config hook |
| `test_precheck.py` | `test_validate_runs_the_precheck` with the 17 rules of the prober (die labels, orientations, the precise move, the contact height) | The rules of the machine. The precheck of `Measure` takes their place in `validate`, `run` and the engine |
| `test_precheck.py` | `test_run_through_the_command_line_refuses_a_wrong_label_before_step_1`, `test_at_contact_a_wrong_request_gets_its_own_400_and_sends_nothing`, `test_without_a_connection_a_wrong_request_is_400_not_503`, `test_a_good_request_at_contact_still_gets_the_409_of_the_separation_check`, `test_call_does_not_connect_for_a_request_that_the_precheck_refuses`, `test_the_commands_with_a_precheck`, `test_a_precheck_gets_no_context` (the WP list), `test_the_not_checked_line_is_logged_once` | The die maps, the contact, the connection, the separation check, the orientation check, the WP commands |
| `test_host_support.py` | Parts 1 (a lost connection), 2 (`TCP_USER_TIMEOUT`), 3 (`ShowStatus { facts: false }`), 5 (`needsConnection`), 6 (`_Sim` and the simulator's hooks) | The machine. Part 4, `--no-log-file` and a working directory that cannot take the log, is the part about the output and the end of the tool: all four cases were ported to `tests/test_config.py` |
| `test_serve.py`, `test_lines.py` | none | All cases ported. `test_a_host_that_dies_during_a_command...` checks the shutdown hook in place of the machine calls |

New in the kit's tests: the registry (names, `extra`, the hooks, two tools in one process), the type `array`, the
snapshot and its errors, the shutdown hooks and their errors, `--version` and `--help`, the config hook, the harness,
and the install from a wheel (`tests/test_installed.py`: it runs the kit from the unpacked wheel, with PyYAML from the
installed packages, and checks that no module of the WP tool, svt-wp-core, Kafka or a database driver was imported).

## Notes for later tickets

### For #467 (abort and the test profile): done in #467

- `CONTRACT_VERSION` is in `svt_tool_kit/__init__.py`, set before the imports (the modules read it from there).
  "0.1" is checked in `tests/conftest.py` (`READY`), `tests/test_registry.py::test_the_public_names`,
  `tests/test_describe.py`, `tests/test_installed.py`, `tests/test_serve.py::test_the_end_of_the_input_in_process`
  and `tests/test_config.py::test_the_version`: change them with it.
- `registry.DESCRIBE_FIELDS` lists the fields that `describe` writes itself, and `extra` cannot set them. Add
  `interruptible` there when `describe` writes it.
- The `ready` event: `events.ready_event(name, version)` and `EventSink.ready(name, version)`; serve calls
  `engine.events.ready(tool.name, tool.version)`. `profiles` goes there. `describe_tool(tool)` in `modes/describe.py`
  builds the object of `describe`.
- `Engine._run` builds the `CommandContext` (a dataclass that is not frozen: add `abort` with a default). The
  precheck runs in `engine.validate(tool, request)` after `check_params`; a bound method works as a precheck
  (`tests/test_registry.py::test_a_precheck_may_be_a_bound_method`).
- The reader thread is `modes/serve.read_lines(read_chunk, lines)`: it knows only the `LineBox`. The abort gate must
  be passed to it.
- The parameter types are `params._CONVERTERS` and `params.TYPES`; `Param.__post_init__` allows `minimum` and
  `maximum` only for `number` and `integer`. `document` goes there.
- Models for the Ctrl+C test of `ctx.sleep`: `tests/test_serve.py::test_ctrl_c_while_a_command_runs_ends_with_130`
  (SIGINT, Linux), `test_ctrl_c_of_a_command_ends_serve_with_130` (every system) and `tests/interrupt_steps.py`.
- `_Wait` sends a `progress` event before it waits: `session.read()` tells a test that the command runs.
- `harness.run_request` builds an `Engine` with a `MemorySink`, runs one request, then the Shutdown path: `run_test`
  can follow it.
- In `serve`, the end of the input already lets the running command finish and write its reply before the tool ends
  (the reader thread puts the end marker after the lines; the main thread reads it only after the command).

### For #468 (the Dummy tool): done in #468

From #467:

- The family writes `TestTool(name=..., version=..., command="dummytool", family="Dummy", description=...)` and
  `@tool.test_type(...)` functions: README of the kit, "A test tool". `from svt_tool_kit.testtool import TestContext,
  TestResult, TestTool`; `Aborted` and `Param` come from `svt_tool_kit`.
- D6 says that a tool reads JSON5: install the kit with its extra, `-e ../../Shared/svt-tool-kit[json5]`. Without it a
  JSON5 text is 400 `... (JSON5 needs the extra json5 of svt-tool-kit)`.
- Wait with `ctx.sleep`, never `time.sleep`, and call `ctx.check_abort()` at each step; register the clean-up right
  after the change it undoes (`ctx.on_cleanup`).
- Tests: `harness.run_test(tool, "VoltageSweep", test_config=..., setup_config=..., output_dir=tmp_path / "out")`
  (the progress limit is off there); `ServeSession.start_request`, `abort`, `send_lines`. Models:
  `tests/test_serve_abort.py` (abort, end of the input, the signals during a test, Ctrl+C on every system with
  `_thread.interrupt_main`), `tests/test_testtool.py` (each row of the outcome table, in this process).
- In a child process the limit of the progress events is on (0.5 s): a test reads the first event (sent at once) to
  know that the test runs, and must not count the others.
- The precheck of a test type gets the checked documents and the `dut`, and must not touch the disk: it also runs for
  every step of a `run` file before step 1. The "switches" of the Dummy configuration that make a test fail, break,
  hang or crash belong in the test function, not in the precheck.
- `examples/run-voltage-sweep.yaml`: the documents may be maps in YAML; `outputDir` must be new or empty, so a second
  run needs another folder.

- Install the kit with `-e ../../Shared/svt-tool-kit` in `TestTools/Dummy/requirements.txt`. The kit has no
  `__main__.py` and no console script: the tool gives its own (`dummytool = "dummytool.tool:main"`, and a
  `__main__.py` for `python -m dummytool`).
- `ServeSession([sys.executable, "-m", "dummytool", "serve", "--no-log-file"], cwd=..., env=...)`. At the end of its
  `with` block a tool that still runs is killed with what it started (Linux: its process group; Windows:
  `taskkill /T /F`). On Windows send `signal.CTRL_BREAK_EVENT` for a signal test.
- The logs: the kit's loggers are `svt_tool_kit.*`; a command's logger is `<command>.commands.<Name>`. The engine
  writes one INFO line per request: `id=... command=... params=... status=... code=... duration_ms=...`.

### For the agent of a setup (the next phase)

From #467 (the contract page, "Test tools: the profile test/0.1", is the authority):

- The agent reads `profiles`, `family` and `testTypes` (with `abortGraceSeconds`) from `describe`, and passes the two
  `configBody` texts as they are.
- Abort: write `{"control": "abort", "id": "<request id>"}` only for an `interruptible` command; wait
  `abortGraceSeconds` of the test type for the reply (`CANCELLED`); if it does not come, kill the tool and record
  `ERROR`. The control line gets no reply.
- No reply at all (the tool ended or was killed): record `ERROR`; `result.json` in `outputDir` may say what the tool
  knew. Closing the input of the tool does not stop a test: the tool ends after it. **Since #481: unless the tool runs
  `serve --abort-at-end-of-input`**, and the agent starts every tool with it (#469, D14): then closing the input, or
  the death of the agent, stops the running test through its clean-up (`result.json` `CANCELLED`), and the requests
  that wait are not run. See "For #475" below.
- `outputDir` must be new or empty for each run (409 otherwise), on the computer of the tool.
- Each request id once while the tool runs: an abort kept for an id of a request that ended would stop a later request
  with the same id.
- Under systemd, `TimeoutStopSec` of the host's unit must be longer than the host's own stop sequence, plus the largest
  `abortGraceSeconds` of the test types, plus the time of the shutdown hooks of the tool. Otherwise systemd's SIGKILL
  (by default after 90 s) cuts the clean-up of a running test, and `result.json` may be missing.

- The server is **RHEL 9**. Python 3.12 is the AppStream package `python3.12` (`/usr/bin/python3.12`); the tool runs
  in a virtual environment of it. The system `python3` is 3.9 and too old for the kit.
- A host runs the tool with **`--no-log-file`**: the log goes to the error output, so to the host's log or the journal.
  Without it the tool writes `<command>.log` into its working directory, which is `/` under systemd unless the unit
  sets one: a normal user cannot write there, and the tool ends at start with exit code 2.
- The install needs PyPI (PyYAML 6.0.2 is not a package of RHEL 9; pip fetches setuptools for the editable install),
  or a folder of wheel files made on a computer with access (`Shared/svt-tool-kit/README.md`, "Install it").
- The stop timeout of a systemd unit (`TimeoutStopSec`, 90 s by default) must be longer than the host's own stop
  sequence, so that systemd does not kill the host while it still stops its tool. WPAgentNext waits 20 s for its tool
  (`stopWaitMs`), then sends SIGTERM and waits 10 s more (`termWaitMs`).

From #468 (the Dummy tool):

- **The `status` event of the Dummy tool is `{}`, and it never changes.** `ShowStatus` gives no state either. A host
  shows the state of a test from the `progress` events and the reply, not from `status`.
- **The reader of `describe` in WPAgentNext**
  (`WPAgentNext/src/modules/commands/svt-wp-agent-next-tool-describe.models.ts`) expects the WP tool's own fields
  (`kind`, `movesChuck`, `needsConnection`) and knows no parameter type `array` or `document`. The agent of a setup
  copies the frame of WPAgentNext, but needs its own reader of `describe` (`profiles`, `family`, `testTypes`,
  `abortGraceSeconds`, the types `document`, `object` and `array`).
- **Each outcome can be tried with an example file** (`TestTools/Dummy/README.md`, "The outcome, for a host"): the
  agent's tests can run the Dummy tool as a child process, with these files as the test configurations.
- **A hang** (`hangAtStep`): no reply after the abort. Kill the tool after `abortGraceSeconds` (10 s for
  `VoltageSweep`), record `ERROR`, and say that the setup may not be safe: the clean-up did not run, and
  `instruments.log` does not end with `OUTPUT OFF`. On Windows kill the tree of the process (`taskkill /T /F`): the
  `python.exe` of a venv is a launcher, and the tool runs in its child.
- **A crash** (`crashAtStep`): the output ends, exit code 3, no `result.json`; `sweep.csv` and `instruments.log` have
  what was done. Record `ERROR`, and start the tool again before the next test (contract rule 7).
- **`cleanupErrors` in a `Success` reply** (`cleanupFails`): the outcome of the test stands, but a part of the clean-up
  failed. Show the errors to a person: the setup may not be safe.
- **`simulate` is an `object` in `describe`**: its keys are only in the description text. A form in the UI for a Dummy
  test configuration shows `simulate` as JSON. A family that wants a form for keys inside an object needs more from
  `describe` than draft 0.2 has.
- **`outputDir`**: absolute, and new for each test (for example a folder per test run). A relative one is relative to
  the working directory of the tool, which is `/` under systemd.
- In the child process the progress events come at most one per 0.5 s: the first at once, the last before the reply.

### For #475 (the agent runs the tool), from #481

- The command line: `<tool> serve --no-log-file --abort-at-end-of-input` (for the Dummy tool `python -m dummytool serve
  --no-log-file --abort-at-end-of-input` with the Python of its venv). The option comes after `serve`: before it, or
  with another mode, the tool ends with exit code 2 (`unrecognized arguments`). The WP tool (contract 0.1) does not
  know it: WPAgentNext must not pass it.
- With the option, closing the input of the tool during a `RunTest` gives the reply `Success` with `resultStatus`
  `CANCELLED` (`<Type> CANCELLED: after step <s> of <n>`), then the tool ends with exit code 0. To abort a test and
  keep the tool, the agent writes the control line (D15); it closes the input only when it wants the tool to end. A
  request still in the pipe when the input closes is never run and never answered (one WARNING in the log of the
  tool), also when no test runs.
- When the agent dies, both pipes close: the tool stops the test, runs the clean-up, writes `result.json`
  (`CANCELLED`), cannot write the reply, and ends with exit code 1. The agent that starts again finds the test in its
  results folder (D14) and reads `result.json` there.
- A command that is not interruptible is not stopped by the end of the input: it runs to its end. `RunTest` is
  interruptible.
- The end of the input acts within one wait of the test (`ctx.sleep`) or one step; a hang (`hangAtStep`) does not stop:
  the agent still needs its kill after `abortGraceSeconds`, as for an abort.
- The log lines of the tool to look for: `The end of the input: RunTest is asked to stop` (INFO, `svt_tool_kit.abort`),
  `The end of the input: request <id> (<Command>) waited; it is not run, and gets no reply` (WARNING,
  `svt_tool_kit.modes`), `The output of the tool cannot be written (...): the host has gone; the tool ends` (WARNING).

### For CI

- No other workflow has a path filter on all of `Shared/**`: the UI and the DB agent filter `Shared/svt-ts-types/**`,
  the WP tool and WPAgentNext `Shared/svt-wp-core/**`. A change of the kit starts only `shared-tool-kit.yml` (since
  #468 also `test-tools-dummy.yml`, below).
- The suite takes about 25 s on Linux. The slow tests are the child processes (`serve`, `call`, the signals) and the
  wheel build of `tests/test_installed.py`.
- `test-tools-dummy.yml` runs on a change of `TestTools/Dummy/**`, of the kit (`Shared/svt-tool-kit/**`) and of
  itself: a change of the kit runs both `shared-tool-kit.yml` and `test-tools-dummy.yml`. The Dummy suite takes about
  10 s on Linux; the slow tests are the child processes (`tests/test_serve.py`, the script files, the console script).
