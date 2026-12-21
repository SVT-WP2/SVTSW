# svt-tool-kit: the frame of a tool

A tool is a command-line program that runs the commands of one kind of hardware or test. A host (an agent) runs it
as a child process and talks to it in JSON lines; a person runs it at the bench. What the two agree on is the
[tool contract](../../Documentation/Tools/tool-contract.md).

This Python package gives a tool everything that the contract asks for: the five ways to run it, one path that every
command goes through, the JSON lines, the events, the config file, the logs, Ctrl+C, the signals and the abort of a
long command. You write only your commands, as plain Python functions. A tool that runs tests writes only its test
functions: the kit gives it the command `RunTest` of the test profile ([A test tool](#a-test-tool)), and
`run_program` for a test that runs a program ([A test that runs a program](#a-test-that-runs-a-program)).

The kit is a copy of the frame of the WP tool (`WPTool/wptool/`), without the wafer prober. The WP tool does not use
it. The test tools of `TestTools/` do. The plan: [2026-12-test-tools-poc](../../Documentation/decisions/2026-12-test-tools-poc.md).

The kit is version 0.2.0 (`svt_tool_kit.__version__`). It implements the tool contract draft 0.2
(`svt_tool_kit.CONTRACT_VERSION`) and its test profile `test/0.1`. It needs Python 3.12 or newer and PyYAML; the extra
`json5` adds the package `json5`, for the documents of a test tool in JSON5. It runs on Linux and Windows.

## A first tool

```python
# mytool/tool.py
from svt_tool_kit import Level, Param, Tool, bad_request

tool = Tool(
    name="my-tool",            # the name in `ready` and `describe`
    version="0.1.0",
    command="mytool",          # the name on the command line, the prompt of the shell, the default log file
    description="What the tool is for, in one sentence.",
)


@tool.command(
    name="Greet",
    summary="Say hello",
    level=Level.USER,
    params={"who": Param("string", required=True), "times": Param("integer", default=1, minimum=1, maximum=10)},
)
def greet(ctx, who: str, times: int) -> dict:
    if who == "nobody":
        raise bad_request("Nobody is not a name")
    ctx.events.progress({"message": "greeting"})
    return {"message": " ".join([f"Hello {who}."] * times)}


def main(argv=None) -> int:
    return tool.main(argv)
```

```toml
# pyproject.toml of the tool
[project.scripts]
mytool = "mytool.tool:main"
```

That is all. `mytool shell`, `mytool serve` and the other modes work, and every tool also has the commands
`ShowStatus` and `Shutdown`.

A command:

- gets `ctx` (below), then its parameters as keyword arguments, already checked and converted to their type. A
  parameter that was not given and has no default is `None`;
- returns the data of its reply: a dict that is JSON (texts, numbers, true and false, lists, dicts). Put a short text
  for people under `message`;
- refuses with an error (below). Any other exception is a failure, with the code 500 and the traceback in the log.

`ctx` has: `ctx.settings` (your settings from the config file), `ctx.mock` (`--mock` was given), `ctx.events` (send a
`progress` event during a long command: `ctx.events.progress({...})`), `ctx.log` (a logger for this command),
`ctx.tool` (the tool), `ctx.abort` (the abort of the request: [Abort a long command](#abort-a-long-command)).

## Install it: by its path, never by its name

The repository is public, and a package of the same name on PyPI would be a risk. So a tool never installs the kit by
its name. It names the folder, in its `requirements.txt`, with the path from the tool's folder:

```text
# TestTools/MyTool/requirements.txt
-e ../../Shared/svt-tool-kit
-e .[dev]
```

A test tool that reads JSON5 documents names the extra: `-e ../../Shared/svt-tool-kit[json5]`.

Install into a virtual environment of Python 3.12, never into the Python of the system. On RHEL 9 the system has only
`python3` 3.9, no `python` and no `pip` for a normal user: install the package `python3.12` (from AppStream, with
`dnf`), then make the environment with it.

Linux (RHEL 9, Debian, Ubuntu):

```sh
cd TestTools/MyTool
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
```

Windows (PowerShell):

```powershell
cd TestTools\MyTool
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Run `pip` from the tool's folder: the paths in `requirements.txt` are relative to the current folder.

The install needs PyPI: PyYAML 6.0.2 is not a package of RHEL 9, and pip fetches setuptools to build the editable
install. A server without internet access needs a folder of wheel files: fill it on a computer with access, with the
same system and Python 3.12 (`python -m pip download -d wheels -r requirements.txt setuptools`), copy it, and install
from it (`python -m pip install --no-index --find-links wheels -r requirements.txt`).

## The modes

`<command>` is the `command` of your tool, here `mytool`.

| Command line | What it does | Who uses it |
|---|---|---|
| `mytool shell` | Reads a command, prints the reply, waits for the next one. `help` lists the commands | A person at the bench |
| `mytool run steps.yaml` | Runs the commands of a script file in order. It checks every step first, and stops at the first error | A person, or a test |
| `mytool serve` | The JSON mode: one line of JSON in, one line of JSON out | The host, or a script at the bench |
| `mytool call Greet who=world` | Runs one command, prints its reply as one JSON line, ends | A script in any language |
| `mytool describe` | Prints the list of the commands as JSON and ends | The host, and whoever writes the documentation |

The options of every mode but `describe`: `--config FILE`, `--mock`, `--log-level LEVEL` (of the error output;
default `INFO`), `--no-log-file`. `serve` also takes `--abort-at-end-of-input`: a host starts its tools with it
([Abort a long command](#abort-a-long-command)); the other modes refuse it (exit code 2).

`--config FILE` and `--mock` may also stand before the mode, in every mode: `mytool --config FILE --mock serve` is the
same as `mytool serve --config FILE --mock`. This is for a host that appends the mode to the command of a tool: the
agent of a setup runs `<words> describe` and `<words> serve ...`, where `<words>` is the command of the tool in its own
configuration. So the agent gives a tool its config file, or `--mock`, in these words, for example
`["mytool", "--config", "/etc/svt/mytool.yaml"]` or `["mytool", "--mock"]`.

- Given in both places, the `--config` after the mode wins, and `--mock` is on when it stands in either place.
- `describe` takes them only before the mode: it has no options of its own. Without `--config` it reads no config, as
  before, and `--mock` alone changes nothing. With `--config` it reads and checks the file first, as every mode does
  (the config hook runs, and gets `--mock`): a wrong file ends `describe` with its message on the error output and
  exit code 2, and no command list. So a host sees a tool with a wrong config file as a tool that cannot run tests.
  `describe` opens no log file.
- `--log-level`, `--no-log-file` and `--abort-at-end-of-input` stand only after the mode.

A command line of the shell and of a script file is the command, then `key=value` pairs, or the command, then one
JSON object:

```text
Greet who=world times=2
Greet who="the bench"
Greet {"who": "the bench", "times": 2}
```

A script file of `run` is a list of such lines, or of maps:

```yaml
- ShowStatus
- Greet who=world
- command: Greet
  params: {who: the bench, times: 2}
```

The exit codes: 0 a normal end (`call`: a `Success` reply); 1 a failed step of `run`, an `Error` reply of `call`, or
any other failure; 2 a wrong command line, config or script file; 130 Ctrl+C; 143 SIGTERM, 129 SIGHUP (Linux), 149
SIGBREAK (Windows).

In `serve` and `call` the standard output carries only the JSON lines. Everything else that your code or a library
prints goes to the error output, and so do the logs.

## Parameters

`Param(type, required=False, default=None, choices=None, ignore_case=False, minimum=None, maximum=None, description="")`

| Type | In Python | From a text (the shell, `call`) |
|---|---|---|
| `string` | `str` | as it is |
| `number` | `float`, always (100 becomes 100.0) | `2.5`, `-3`, `1e3` |
| `integer` | `int` | `3`, also `3.0` |
| `boolean` | `bool` | `true`/`false`, `yes`/`no`, `1`/`0`, in any case |
| `object` | `dict` | a JSON object: `options='{"a": 1}'` |
| `array` | `list` | a JSON list: `items='[1, 2]'` |
| `document` | `dict`, or `str` as it was given | any text: the command parses it. For the documents of `RunTest` (JSON or JSON5) |

- `choices`: the allowed values. With `ignore_case=True`, `west` is accepted and becomes `West`, the form of the list.
- `minimum` and `maximum`: for `number` and `integer`.
- A default passes its own check, and the command gets it converted, as if it was given.
- A key that is not a parameter of the command is refused (400). A key given twice is refused, in every form.

A command may have a `precheck`: a function that gets the converted parameters (and no `ctx`), and raises an error to
refuse a request that the parameter types cannot catch alone ("channel 3 takes at most 5 V"). It runs before the
command, and `run` runs it for every step of a file before the first step runs.

```python
def check_measure(channel, volts):
    if channel == 3 and volts is not None and volts > 5:
        raise bad_request("Channel 3 takes at most 5 V")

@tool.command(name="Measure", summary="Measure a channel", level=Level.USER, precheck=check_measure,
              params={"channel": Param("integer", required=True, choices=[1, 2, 3]), "volts": Param("number")})
def measure(ctx, channel, volts): ...
```

The other options of `@tool.command`: `changes_hardware=True` (the command changes the hardware: `describe` says so,
and the host asks for a session first), `long=True` (it can take more than 30 s), `interruptible=True` (the host may
abort it: below), `extra={...}` (fields that your tool adds to the entry of the command in `describe`).

A wrong registration (a name used twice, a function whose arguments do not match its parameters, a default that does
not pass its own check) is an error when Python imports your tool, not later.

## Abort a long command

In `serve` the host can stop a running command with the control line `{"control": "abort", "id": "7"}` (rule 8 of the
contract). Only a command registered with `interruptible=True` is asked to stop; `describe` marks it so. It reads
`ctx.abort` at its abort points:

```python
@tool.command(name="Soak", summary="Hold a voltage for a while", level=Level.USER, long=True, interruptible=True,
              params={"seconds": Param("number", required=True, minimum=0)})
def soak(ctx, seconds):
    for minute in range(math.ceil(seconds / 60)):           # 90 s: a minute, then the 30 s that are left
        ctx.abort.check()                                   # raises Aborted when the host asked to stop
        ctx.abort.sleep(min(60, seconds - 60 * minute))     # waits, and raises Aborted at once when the host asks
    return {"message": "Held"}
```

- `ctx.abort.requested`: True once the abort was asked. `ctx.abort.check()`: raises `Aborted`.
  `ctx.abort.wait(seconds)`: returns True at once when the abort is asked, else False after the time.
  `ctx.abort.sleep(seconds)`: as `wait`, but raises `Aborted`.
- A command that lets `Aborted` out gets the reply `Error` 409, `Soak was aborted`. A command that catches it, or that
  sees `wait()` return True, may reply what it has instead. It replies once in every case.
- Wait with `ctx.abort.sleep` or `ctx.abort.wait`, not with `time.sleep`: they wait in slices of 0.25 s, so that
  Ctrl+C and the signals also reach Python on Windows, where a signal waits until the main thread comes back to Python
  code.
- The end of the input does not abort, unless the tool runs `serve --abort-at-end-of-input`. Without the option the
  running command runs to its end and replies first, and the requests that wait run after it. With it, the end of
  the input asks the running command to stop, as a control line without an id does; its one reply is written, and the
  requests that wait are not run (one log line each, no reply). A host starts its tools with the option, so that a
  tool whose host died stops its test: the clean-up runs and `result.json` says `CANCELLED`. A person who pipes a file
  into `serve` does not use it. Rule 8 of the contract has the table.
- In `shell`, `run` and `call` there is no control line and no such option: Ctrl+C stops the tool.

## Errors

| Code | Helper | When |
|---|---|---|
| 400 | `bad_request("...")` | A parameter is missing, has the wrong type or a value that is not allowed |
| 404 | `not_found("...")` | Not a command of the tool (the kit says that itself) |
| 409 | `conflict("...")` | Not allowed now, because of the state of the hardware |
| 500 | `failed("...")` | The command failed in the tool or on the hardware |
| 503 | `unavailable("...")` | The hardware is off or not reachable |

`raise bad_request("...")` refuses the request. Or `raise ToolError(code, "...")`.

## The hooks

```python
@tool.on_config
def read_settings(raw: dict):           # or read_settings(raw: dict, mock: bool): below
    # raw: the config file without the key log; {} without --config.
    ...
    return settings                     # a command reads it as ctx.settings


@tool.on_shutdown
def power_off() -> None:
    ...                                 # leave the hardware safe


@tool.snapshot
def snapshot() -> dict:
    return {"powerSupply": "on"}        # the state of the tool, for people and for the host
```

- **The config file** (`--config FILE`, YAML or JSON). The kit reads one key, `log`: the log file, by default
  `<command>.log` in the working directory (`--no-log-file` wins). Every other key is yours: your `on_config`
  function checks it, and raises `ConfigError("config: <what is wrong>")` to refuse. A tool without the hook accepts
  no other key. A wrong config stops the tool at start, with exit code 2; so does any other error of your hook
  (`config: the config hook of <tool> failed: ...`, with its traceback after the line). What the hook prints goes
  to the error output, in every mode: the standard output of `describe`, `serve` and `call` carries only JSON.
- **A local file of the computer, and `--mock`.** A hook with two arguments, `read_settings(raw, mock)`, also gets
  whether `--mock` is on (what a command reads as `ctx.mock`). A tool whose config file says where its programs or
  instruments are on its computer can then run with `--mock` without that file, or with a file without those keys:

  ```python
  @tool.on_config
  def read_local_file(raw: dict, mock: bool) -> Settings:
      root = raw.get("programRoot")
      if root is None:
          if not mock:
              raise ConfigError("config: programRoot is missing: where the programs are on this computer")
          root = STAND_IN_FOLDER                # the stand-in that comes with the tool
      ...
  ```

  A hook with one argument works as before. A hook that takes neither form is refused when it is registered
  (`ValueError`); one that can take both (a default, `*args`) gets `mock`. So a hook `func(raw, extra=None)` now gets
  `mock` as its second argument: make such an argument keyword-only (`func(raw, *, extra=None)`) to keep it out. The
  agent of a setup gives the tool its file with `--config` before the mode ([The modes](#the-modes)).
- **The log file under a host or a service.** A host (an agent) or a service runs the tool with `--no-log-file`: the
  log then goes only to the error output, which the host or the journal of systemd keeps. WPAgentNext starts the WP
  tool that way. Without it, the tool opens `<command>.log` in its working directory, and under systemd that is `/`
  unless the unit sets `WorkingDirectory=`: a normal user cannot write there, and the tool ends at start with exit code
  2 (`config: log: cannot open mytool.log: Permission denied`). The file also gets every DEBUG line and is never
  rotated. If you want a file anyway, set `log:` in the config to a folder that the user of the service can write,
  and rotate it yourself.
- **The shutdown hooks** run once when the tool ends, on every way out: `Shutdown`, the end of the input of `serve`,
  the end of `run` and `call`, Ctrl+C, a signal. They run in the order of their registration. An exception of one is
  written to the log, and the next one still runs. Leave your hardware safe here.
- **The snapshot** is the state of your tool. `ShowStatus` shows it. In `serve` a `status` event carries it at the
  start, and after each request that changed it. Keep it small, and keep it JSON. Its keys may not be `message`,
  `tool` or `version`. Without the hook the state is `{}`. A hook that fails is logged, and no `status` event is sent
  for it (also at the start of `serve`); only `ShowStatus` replies 500.

## A test tool

A tool that runs tests is a `TestTool`: a `Tool` with the profile `test/0.1` of the contract. It has one command,
`RunTest`, the same for every test family, and the test types of its family, as plain functions. The kit does the
rest: the two configurations, the output folder, the progress, the abort, the clean-up, the outcome and
`result.json`. What a host sees is on the contract page, "Test tools: the profile test/0.1".

```python
# dummytool/tool.py
from svt_tool_kit import Param
from svt_tool_kit.testtool import TestContext, TestResult, TestTool

tool = TestTool(
    name="dummy-tool",
    version="0.1.0",
    command="dummytool",
    family="Dummy",                      # the test family, as the DB will name it
    description="Simulated measurements, for trying the chain without hardware.",
)


@tool.test_type(
    name="VoltageSweep",
    summary="Sweep a voltage and record the current",
    test_config={
        "startVoltage": Param("number", required=True),
        "stopVoltage": Param("number", required=True),
        "stepVoltage": Param("number", required=True, minimum=0.001),
    },
    setup_config={"voltmeter": Param("object", required=True)},
    abort_grace_seconds=10,
)
def voltage_sweep(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: ctx.log.info("output off"))   # runs on every way out
    points = 5
    with open(ctx.output_dir / "sweep.csv", "w", encoding="utf-8", newline="\n") as out:
        for step in range(1, points + 1):
            ctx.check_abort()                             # an abort point
            out.write(f"{step}\n")
            ctx.summary["points"] = step                  # what the result says if the test is cut off here
            ctx.progress(step=step, total_steps=points, message=f"point {step}")
            ctx.sleep(0.2)                                # a wait that an abort ends
    return TestResult.success("All points measured")


def main(argv=None) -> int:
    return tool.main(argv)
```

`TestTool(name, version, command, family, description, progress_interval_seconds=0.5)`. A test tool must have at
least one test type: without one, every mode refuses to start.

`@tool.test_type(*, name, summary, test_config=None, setup_config=None, precheck=None, abort_grace_seconds=30)`:

- `name`: unique in the tool.
- `test_config`, `setup_config`: the keys that the test type reads from each document, as `Param`s. A key of
  `testConfig` that you do not name is refused (400). A key of `setupConfig` that you do not name is kept, and your
  function gets it as it is: one setup configuration serves every test type of the setup.
- `precheck(test_config, setup_config, dut)`: the rules that need both documents ("the stop voltage is not above the
  limit of the power supply"). It gets the checked documents (copies), and raises `bad_request(...)` or another
  `ToolError` to refuse. It runs before anything else, in every mode, also for every step of a `run` file before the
  first step runs.
- `precheck(test_config, setup_config, dut, settings)`: the same, and also the settings of the tool: what the config
  hook returned, the `ctx.settings` of the test that would run (the object itself: read it, do not change it). For a
  rule that needs the config file of the computer: "the sequence that the test configuration names is a file of the
  folder of the programs on this computer". A precheck that takes neither form is refused at the registration; one
  that can take both (a default, `*args`) gets the settings: `precheck(test_config, setup_config, dut, extra=None)`
  gets them as `extra`.
- **The rule of a precheck**: it never touches the hardware and never writes. With `settings` it may look at the files
  of the computer (does a file that a document names exist?). A path that a document names must stay inside the
  folder of the local file: refuse an absolute path, a drive and `..`, and check where the path leads
  ([the example of the guide](../../TestTools/README.md#a-local-file-of-the-computer)).
- `abort_grace_seconds`: how long the test may take to end after an abort, its clean-up included. The host reads it
  from `describe` and kills the tool when the reply does not come in this time. The kit does not enforce it.

### The documents

`testConfig` and `setupConfig` come as the database keeps them, a text with JSON or JSON5, or as an object (a `run`
file at the bench). The kit parses a text as JSON, and as JSON5 when JSON fails and the extra `json5` is installed.
Your function gets `ctx.test_config` and `ctx.setup_config`: checked, converted, with the defaults. If a program of
your test reads a config file, write `ctx.test_config_text` or `ctx.setup_config_text` into the output folder: the
text as it was given (the JSON of an object).

### What the function gets: `ctx`

| Name | What |
|---|---|
| `ctx.test_type`, `ctx.test_config`, `ctx.setup_config`, `ctx.test_config_text`, `ctx.setup_config_text` | The request |
| `ctx.dut` | The device under test; `ctx.dut["name"]` is its name |
| `ctx.meta` | What the host put into the request for `result.json`. Do not depend on it |
| `ctx.output_dir` | The output folder of this run: a `pathlib.Path`, absolute, empty at the start. Write your files here |
| `ctx.summary` | A dict that you fill as the test goes (below) |
| `ctx.progress(step=, total_steps=, percent=, message=)` | A `progress` event. Call it as often as you like: the kit sends at most one per 0.5 s, and the last one before the reply |
| `ctx.check_abort()`, `ctx.sleep(seconds)`, `ctx.aborted`, `ctx.abort` | The abort points (below) |
| `ctx.on_cleanup(func)` | A clean-up function (below) |
| `run_program(ctx, words, ...)` | Run a program as a part of the test ([A test that runs a program](#a-test-that-runs-a-program)) |
| `ctx.mock`, `ctx.settings`, `ctx.log` | `--mock`, the settings of the config file, the logger `<command>.tests.<testType>` |

### How a test ends: the outcome

| Your function | `resultStatus` | The message |
|---|---|---|
| returns `TestResult.success(message, summary=None)` | `SUCCESS` | its message |
| returns `TestResult.partial_success(...)` | `PARTIAL_SUCCESS` | its message |
| returns `TestResult.failure(...)`: the device failed the test | `FAILURE` | its message |
| returns `TestResult.error(...)`: the test could not be done | `ERROR` | its message |
| raises `Aborted` (from `ctx.check_abort()`, `ctx.sleep()`, `ctx.abort.check()`) | `CANCELLED` | `after step <s> of <n>` when your last `ctx.progress` call gave a step and a total, then the text of the `Aborted` |
| returns a `TestResult` after an abort was asked, without raising | its status: a test that could finish has its result | its message |
| raises any other exception | `ERROR` | the text of the exception; the traceback goes to the log |
| returns something that is not a `TestResult` | `ERROR` | `the test function returned <type>, not a TestResult` |
| is cut off by Ctrl+C or a signal | `CANCELLED`, in `result.json` only | `the tool was stopped`. The clean-up runs and `result.json` is written, then the tool ends without a reply |

The reply of every test that started is a `Success`, with `resultStatus`. A request that the checks refuse (an
unknown test type, a wrong document, a device without a name, an output folder that is not empty) is an `Error`, and
nothing runs.

### The abort points

The host aborts a test with the control line, or by the end of the input when the tool runs
`serve --abort-at-end-of-input` (the host closed it, or died). Your test stops at its next abort point:
`ctx.check_abort()`, or a `ctx.sleep(seconds)` (it raises `Aborted` at once). So:

- call `ctx.check_abort()` at the start of each step;
- wait with `ctx.sleep()`, never with `time.sleep()`: it ends at once on an abort, and it lets Ctrl+C and the signals
  through within 0.25 s on Windows too;
- do not catch `Aborted`, unless you want to return a result of your own after it;
- a step that cannot be cut (one long call of an instrument) delays the abort: keep it shorter than
  `abort_grace_seconds`.

### The clean-up

`ctx.on_cleanup(func)` registers a function `func()` that leaves the setup safe. The clean-up functions run on every
way out of the test: success, failure, abort, an exception, Ctrl+C, a signal. The last one registered runs first. An
error of one is logged, goes into `cleanupErrors` of the reply, and the others still run. While the clean-up runs, the
abort is not looked at: `ctx.check_abort()` returns, and `ctx.sleep()` waits its whole time. Register a clean-up right
after you change something on the setup:

```python
supply.output_on()
ctx.on_cleanup(supply.output_off)
```

### The summary

`ctx.summary` is a dict that you fill as the test goes: `ctx.summary["points"] = step`. It is the summary of the result
unless your `TestResult` gives its own. So a test that is aborted or breaks in the middle still reports what it has. It
must be JSON (texts, numbers, true and false, lists, dicts, no NaN). If it is not, the summary is `{}`, the error is in
`cleanupErrors`, and a `SUCCESS` or `PARTIAL_SUCCESS` becomes `ERROR`.

### result.json

The kit writes `result.json` into the output folder of every test that started: the reply data (the outcome, the
times, the files, the summary), the tool, the device, `meta`, and both documents as the test got them. It is there
also after an abort, an exception, Ctrl+C and a signal. Do not write a file of that name yourself.

## A test that runs a program

A test of real hardware often runs a program: a sequence of the test programs of a team, a script that loads a
firmware. It may run for hours and drive the hardware, so what happens to it when the test is aborted, when the tool
is stopped and when the tool dies matters most. **Start it with `run_program`, never with `subprocess` yourself, and
never through a shell.**

```python
from svt_tool_kit import ProgramError, ProgramResult, run_program


def sequence(ctx: TestContext) -> TestResult:
    ctx.on_cleanup(lambda: safe_state(ctx))
    result = run_program(
        ctx,
        ["build/RunSequence", "wafer_tile_seq.json5", "-c", ctx.dut["name"]],   # a list of words: never a shell
        cwd=ctx.settings.program_root,          # default: the output folder of the test
        env=ctx.settings.environment,           # default: the environment of the tool
        output_file="RunSequence.log",          # every line goes there too (relative: to the output folder)
        on_line=lambda line: ctx.progress(message=line),
        timeout_seconds=3 * 3600,               # None: no limit
    )
    if result.ended_by == "timeout":
        return TestResult.error("RunSequence did not end within 3 h")
    if result.exit_code != 0:
        return TestResult.error(f"RunSequence ended with {result.exit_code}")
    return TestResult.success("RunSequence ended with 0")


def safe_state(ctx: TestContext) -> None:
    # In the clean-up the abort is muted: this program runs to its end, also after an abort. Only its limit ends it.
    run_program(ctx, ["python3", "utility_scripts/power_off.py"], cwd=ctx.settings.program_root, timeout_seconds=60)
```

`run_program(ctx, words, *, cwd=None, env=None, output_file=None, on_line=None, timeout_seconds=None,
interrupt_seconds=10.0, terminate_seconds=10.0, name=None) -> ProgramResult`. One program per call, only from the
thread of the test (a `RuntimeError` from another thread). `name` is for the log and the messages; by default the
file name of the program.

**The start.** No shell. The kit finds the program itself: a bare name on the `PATH` of `env`, a relative path
against `cwd`, an absolute path as it is; it must be a file, and on Linux one with the mode `x` (a script needs its
`#!` line). Otherwise `ProgramError` (the message says which program and why), and nothing is started; also when the
working folder or the output file is wrong. The standard input of the program is the null device; its standard output
and its error output go into one pipe that the kit reads, so it never writes into the JSON lines of `serve`. It runs in
a session of its own (Windows: a new process group): it leads its process group, and it has no terminal, so a program
that asks for a password fails at once. An abort that came before the call starts nothing: `Aborted`
(`<name> was not started`).

**The lines.** UTF-8, a wrong byte replaced. A line ends at `\n`; `\r\n` is one line end; a `\r` alone ends a line too
(a progress bar). An empty piece between two `\r`, or between a `\r` and a `\n`, is no line; an empty line between two
`\n` is a line. The ANSI escape sequences (colours, cursor moves) are removed. A line longer than 64 KiB is cut, with a
mark at its end. Each line goes to `output_file` (appended, UTF-8, `\n`, flushed at every line), to `ctx.log` at
`DEBUG` as `<name>: <line>`, and to `on_line(line)`. `on_line` runs in the thread of the test, so it may call
`ctx.progress`; an exception of it ends the program (the stop plan) and goes on to the caller: an `ERROR` of the test.
An `Aborted` from it (`ctx.check_abort()` inside it) is the abort: the stop plan, then `Aborted` with `.result`. After
an `Aborted` from it, Ctrl+C or a signal, `on_line` is not called any more; the lines still go to the file and the log.

The kit reads the output a little ahead of the test, never far: it holds at most **10,000 lines or 4 MiB** (in
characters, each line counted with its end) that it has read and not handled yet. Then it stops reading, the pipe
fills, and the program waits in its write until the test has handled lines. So the memory of the tool stays bounded,
also with a program that prints without a pause, and the kit stays at most that far behind the program. After the
end of the program the kit takes 1 MiB and 128 KiB more: the rest of the pipe (1 MiB at most for a user who is not
root), the chunk that it has read, and a line that it has begun.

**How it ends: the `ProgramResult`.**

| Field | What |
|---|---|
| `exit_code` | the exit code of the program; `None` when a signal ended it |
| `signal` | the number of that signal, else `None` |
| `seconds` | how long it ran |
| `lines` | how many lines it printed |
| `ended_by` | `"itself"`, `"timeout"` or `"abort"` |
| `stopped_with` | the step of the stop plan that ended it: `"interrupt"`, `"terminate"`, `"kill"`; else `None` |
| `stop_seconds` | how long the stop took, else `None` |

- **By itself**: the result. The kit does not judge the exit code and does not read the output: the test does.
  "Ended" is the end of the program itself. On Linux the kit then sends `SIGKILL` to its process group, so that
  nothing it started is left, and gives the pipe at most 2 s to end; it never waits for a process that the program
  left behind. Then the lines that came are handled.
- **The time limit**: the stop plan, then the result with `ended_by: "timeout"`. No exception: the test decides what it
  means.
- **An abort**: the stop plan; the lines that still come are handled; then `Aborted` with the text `<name> was
  ended`, and `.result` is the `ProgramResult` (`ended_by: "abort"`, `stopped_with`, `stop_seconds`). Let it out (the
  test is `CANCELLED`, `<name> was ended`), or catch it to report how the program stopped and raise it again.
- After an abort or a time limit, up to about 10,000 lines that wait still go through `on_line`: keep `on_line` fast.
  (After Ctrl+C or a signal `on_line` is not called any more.)
- **Ctrl+C** (a person at a terminal, in `shell`, `run` or `call`): the terminal's interrupt does not reach the program
  (its own session). The kit runs the whole stop plan, the interrupt first, and then lets the `KeyboardInterrupt` go
  on: an abort at the bench stops a program as an abort from the agent does. A second Ctrl+C during the plan takes the
  short way, a third the kill.
- **A signal to the tool** (`SIGTERM` from the agent, `SIGHUP`, `SIGBREAK`): the short way, then the `SystemExit` goes
  on. The agent gives a tool 10 s after its `SIGTERM`, and the clean-up of the test must still fit.
- After Ctrl+C or a signal the tool must end soon: the lines that wait are handled only until 2 s after the end of the
  program; the rest is dropped, with one `WARNING` that gives their number.

**The stop plan.** Linux: `SIGINT` to the process group of the program; after `interrupt_seconds` `SIGTERM` to the
group; after `terminate_seconds` `SIGKILL` to the group. Windows: `CTRL_BREAK_EVENT` to the group; after
`interrupt_seconds` `taskkill /T /F` on its tree, then `Popen.kill()` (`terminate_seconds` is not used there). A step
is skipped when the program has ended. **The short way**: Linux `SIGTERM` to the group, 2 s, `SIGKILL`; Windows
`taskkill /T /F`. The log says each step at `INFO`. When the program still runs 5 s after the kill (the uninterruptible
sleep of a driver), the kit logs an `ERROR` and leaves it: `exit_code` and `signal` are then `None`.

**What a program must do so that it can be stopped.**

- End on `SIGINT` (Ctrl+C), cleanly, within `interrupt_seconds`: that is the step that lets it leave the hardware in
  order. `SIGTERM` after that, then `SIGKILL`, which no program can refuse.
- Stay in its process group: every signal of the plan goes to the group, so its children get them too. A child that
  makes a session of its own (`setsid`, a daemon) is not reached, and may keep the pipe open: the kit stops waiting for
  the pipe 2 s after the program ended.
- A shell script: let its last command run with `exec`, or pass the signal on to its children (`trap`); do not ignore
  `SIGINT` (a script started with `&` in another script does, unless it sets it back).
- Not change its user (`sudo`): the kit cannot signal it any more, and the kernel clears its parent-death signal.

**The abort and the clean-up.** `run_program` looks at the abort only through `ctx.abort.wait()` and
`ctx.abort.check()`, never through `ctx.abort.requested` or `ctx.aborted`. In a clean-up function the kit has muted
the abort, so a program there runs to its end also after an abort that was asked; only its time limit ends it. Put the
step that makes the setup safe (power off, a safe firmware) into a clean-up function, with a time limit: an abort
must not cut it. Ctrl+C and the signals still end it.

**The launcher (Linux).** When the tool dies without running its code (`SIGKILL`, a crash of the interpreter), the
kernel must end the program: its parent-death signal is `SIGKILL` (`prctl(PR_SET_PDEATHSIG)`). It must be set in the
child, between its start and the program, and `preexec_fn` is not allowed in a tool with threads. So the kit starts
the program through a launcher of its own, `svt_tool_kit/launch.py`: `[sys.executable, "-I", <its path>, ...]`, one
file of the standard library, isolated (`-I`), so that another Python in the environment of the program
(`PYTHONPATH`, `PYTHONHOME`, a virtual environment) does not stop it. It sets `SIGPIPE`, `SIGXFSZ`, `SIGINT`,
`SIGQUIT` and `SIGTERM` back to their defaults, and unblocks them: Python ignores some of them at its start, a tool
started in the background ignores the interrupt, and an ignored signal stays ignored over `exec`. It sets the
parent-death signal, ends at once when its parent is not the tool any more, and then replaces itself with the program
(`os.execve` of the path that the kit found), which keeps its process id and its session, and its environment as given
(Python may add `LC_CTYPE` at its start; the launcher takes it back out). A program that it cannot start (`Exec format
error`: a script without `#!`) is a `ProgramError`: the launcher writes one line with a token that only the kit knows.
A program that ends with 127 by itself gives a result. **What it does not cover**: a child that the program started
(the parent-death signal is not handed down: it ends with the group in every other way out), a program that changes
its user, and Windows, which has no such rule: there a program can outlive a tool that was killed.

**Windows.** No launcher; the kit starts the program by its full path, in a new process group. A batch file (`.bat`,
`.cmd`) is refused: it runs through `cmd.exe`, a shell. `env` needs `SYSTEMROOT`. After the end of the program the kit
only gives the pipe 2 s (`taskkill /T` cannot reach a process whose parent has ended). `CTRL_BREAK_EVENT` reaches the
program only when the tool and the program share a console: a tool without one (under a host) logs a warning at the
interrupt step, and `taskkill` ends the program after `interrupt_seconds`.

The public names: `run_program`, `ProgramResult`, `ProgramError` (from `svt_tool_kit`), and `Aborted` with `.result`.

## Test helpers

`svt_tool_kit.harness` helps the tests of your tool. It needs no pytest.

```python
import sys
from svt_tool_kit.harness import ServeSession, run_request, run_test
from mytool.tool import tool


def test_greet():
    reply, events = run_request(tool, "Greet", {"who": "world"})
    assert reply.data == {"message": "Hello world."}
    assert events == [{"event": "progress", "data": {"message": "greeting"}}]


def test_serve():
    with ServeSession([sys.executable, "-m", "mytool", "serve", "--no-log-file"]) as session:
        session.wait_ready()
        reply, events = session.request("Greet", {"who": "world"})
        assert reply["data"] == {"message": "Hello world."}
        session.request("Shutdown")
        assert session.wait_exit() == 0


def test_a_sweep(tmp_path):                           # a test tool
    reply, events = run_test(tool, "VoltageSweep", test_config={"startVoltage": 0, "stopVoltage": 1, "stepVoltage": 0.5},
                             setup_config={"voltmeter": {"model": "SIM-VM-6"}}, output_dir=tmp_path / "out")
    assert reply.data["resultStatus"] == "SUCCESS"
    assert (tmp_path / "out" / "result.json").is_file()
```

- `run_request(tool, command, params, *, request_id=None, settings=None, mock=False)`: one request in this process,
  then the shutdown hooks, as `call` runs it. It returns the reply and the events. Without `settings`, the command gets
  the settings of an empty config, made with `mock`: a config hook with two arguments gets it, and a hook that refuses
  an empty config raises its `ConfigError` here.
- `run_test(tool, test_type, *, test_config, setup_config, dut=None, output_dir, meta=None, mock=False,
  progress_interval_seconds=0, settings=None, request_id=None)`: one `RunTest` of a test tool the same way; a
  precheck with four arguments gets the same `settings`. `dut` defaults to `{"name": "TEST-DUT"}`. The limit of the
  progress events is off by default, so that a test sees every event.
- `ServeSession(argv, *, cwd=None, env=None)`: your tool in `serve` mode as a child process, driven line by line as a
  host drives it. `wait_ready()`, `send(obj)`, `send_lines(objs)` (several lines in one write: a request and its
  abort), `send_raw(bytes)`, `read()`, `read_raw()`, `request(command, params)` (send, then read until the reply),
  `start_request(command, params)` (send and return the id; `read()` then gives the events and the reply),
  `abort(request_id=None)` (the control line), `close_input()`, `wait_exit()`, `kill()`, `stderr_text()`, `pid`,
  `send_signal(sig)`. A read that waits too long
  raises `TimeoutError`; the end of the output raises `EOFError`. At the end of the `with` block, a tool that still
  runs is killed, with everything it started (Linux: its process group; Windows: the tree of its process, while that
  process runs). The end never waits longer than about 30 s, also when a process escaped the kill and holds the pipes.
- `send_signal`: on Linux any signal. On Windows use `signal.CTRL_BREAK_EVENT`: the tool gets it as SIGBREAK, also
  behind a launcher (the `python.exe` of a venv). `signal.SIGTERM` on Windows ends only the process that the session
  started, at once.

The tests of the kit (`tests/`) show every helper at work. `tests/example_tool.py` is a small tool made with the kit,
`tests/example_test_tool.py` a test tool with test types made for the tests of the profile (`Program` runs a program
with `run_program`, and another one in its clean-up), and
`tests/local_file_tool.py` a test tool with a local file of its computer (a config hook with `mock`, a precheck with
`settings`).

## Run the checks

From this folder, with Python 3.12, in a virtual environment `.venv` (git ignores it).

Linux (on RHEL 9 install the package `python3.12` first):

```sh
cd Shared/svt-tool-kit
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -e ".[dev]"
python -m flake8
python -m pytest -q -rs
python tests/example_tool.py describe
python tests/example_test_tool.py describe
```

Windows (PowerShell):

```powershell
cd Shared\svt-tool-kit
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m flake8
python -m pytest -q -rs
python tests\example_tool.py describe
python tests\example_test_tool.py describe
```

CI runs the same on Linux and Windows (`.github/workflows/shared-tool-kit.yml`).
