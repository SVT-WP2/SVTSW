# svt-tool-kit: the frame of a tool

A tool is a command-line program that runs the commands of one kind of hardware or test. A host (an agent) runs it
as a child process and talks to it in JSON lines; a person runs it at the bench. What the two agree on is the
[tool contract](../../Documentation/Tools/tool-contract.md).

This Python package gives a tool everything that the contract asks for: the five ways to run it, one path that every
command goes through, the JSON lines, the events, the config file, the logs, Ctrl+C, the signals and the abort of a
long command. You write only your commands, as plain Python functions. A tool that runs tests writes only its test
functions: the kit gives it the command `RunTest` of the test profile ([A test tool](#a-test-tool)).

The kit is a copy of the frame of the WP tool (`WPTool/wptool/`), without the wafer prober. The WP tool does not use
it. The test tools of `TestTools/` do. The plan: [2026-12-test-tools-poc](../../Documentation/decisions/2026-12-test-tools-poc.md).

The kit implements the tool contract draft 0.2 (`svt_tool_kit.CONTRACT_VERSION`) and its test profile `test/0.1`. It
needs Python 3.12 or newer and PyYAML; the extra `json5` adds the package `json5`, for the documents of a test tool in
JSON5. It runs on Linux and Windows.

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
def read_settings(raw: dict):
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
  (`config: the config hook of <tool> failed: ...`, with its traceback after the line).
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
  limit of the power supply"). It gets the checked documents, and raises `bad_request(...)` or another `ToolError`
  to refuse. It must not touch the hardware or the disk: it runs before anything else, also for every step of a `run`
  file before the first step runs.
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
  the settings of an empty config.
- `run_test(tool, test_type, *, test_config, setup_config, dut=None, output_dir, meta=None, mock=False,
  progress_interval_seconds=0, settings=None, request_id=None)`: one `RunTest` of a test tool the same way. `dut`
  defaults to `{"name": "TEST-DUT"}`. The limit of the progress events is off by default, so that a test sees every
  event.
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
and `tests/example_test_tool.py` a test tool with test types made for the tests of the profile.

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
