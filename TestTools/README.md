# Test tools

A **test tool** is a command-line program that runs the tests of one test family (Dummy, ITS3, ...) on one test
setup. This page is for a team that writes one: it says what a test tool is, and how to write one by copying the Dummy
tool. You need to know your measurement and a little Python; you do not need to know the rest of the system.

## What a test tool is, and what it is not

- It runs **one test on one device** at a time, and writes the files of the test into an output folder.
- **The agent of the test setup starts it** and sends it the tests to run. The agent gets the tests from the database,
  and the two configurations of each test with them. The tool gets everything with the request: it never fetches
  anything.
- **No Kafka, no database, no users.** A tool does not know who started a test, and it knows no database id.
- **A person can run it at the bench too**, with the same tests and the same files: from a script file, in an
  interactive shell, or one command at a time.
- It is made with the tool kit, `Shared/svt-tool-kit/` (the Python package `svt_tool_kit`). The kit does the command
  line, the JSON lines that the agent sends, the checks of a request, the output folder, the abort, the clean-up,
  `result.json`, Ctrl+C and the signals. **You write only your test functions.**

How the agent and a tool talk is the [tool contract](../Documentation/Tools/tool-contract.md), section "Test tools: the
profile test/0.1". You do not need it to write a tool; the agent needs it.

## The families in this folder

| Family | Folder | Command | Test types | What it is |
|---|---|---|---|---|
| Dummy | [Dummy/](Dummy/README.md) | `dummytool` | `VoltageSweep`, `SelfCheck` | Simulated measurements: nothing is connected. For trying the test chain without hardware, and **the example to copy** |

## Words

| Word | Meaning |
|---|---|
| test family | A group of tests that one tool runs, for example ITS3. The database names it; your tool says it in `family` |
| test type | One kind of test of a family, for example `VoltageSweep`. One Python function in your tool |
| test configuration (`testConfig`) | What to measure: the settings of one test type, for example the voltages of a sweep. A JSON object |
| setup configuration (`setupConfig`) | The instruments of the test setup and their settings, for example their addresses. One JSON object serves every test type of the setup |
| device, `dut` | The device under test. `dut["name"]` is the name that people use for it, for example `CHIP-0001` |
| output folder | The folder for the files of one test. The agent (or you, at the bench) names a new folder for each test |

The two configurations come from the database as texts, in JSON or in JSON5 (JSON with comments, and keys without
quotes). The kit reads both. At the bench they can also be YAML maps in a script file.

## How to write a test tool

The steps below make a tool for the family `Example` with the command `exampletool`. Use your own names.

### 1. Copy the Dummy tool and rename it

From the root of the repository. Linux:

```sh
cp -r TestTools/Dummy TestTools/Example
git clean -fdX TestTools/Example        # removes from the copy what git ignores: .venv, out, *.log, caches
cd TestTools/Example
mv dummytool exampletool
rm tests/test_*.py tests/expected-*.csv examples/*      # keep tests/conftest.py as a start
```

Windows (PowerShell):

```powershell
Copy-Item -Recurse TestTools\Dummy TestTools\Example
git clean -fdX TestTools\Example       # removes from the copy what git ignores: .venv, out, *.log, caches
cd TestTools\Example
Rename-Item dummytool exampletool
Remove-Item tests\test_*.py, tests\expected-*.csv, examples\*
```

The `git clean` line matters: a copied `.venv` would still be the environment of the Dummy tool, and git hides the
mistake (it ignores these files). Give it the path of the new folder, never less.

Then change the names in these files:

| File | Change |
|---|---|
| `pyproject.toml` | `name = "svt-example-test-tool"`, `description`, `[project.scripts] exampletool = "exampletool.tool:main"`, `include = ["exampletool*"]` |
| `exampletool/tool.py` | `name="example-tool"`, `command="exampletool"`, `family="Example"`, `description`; the import line of the test types (step 3) |
| every `.py` file | `from dummytool...` becomes `from exampletool...` |
| `tests/conftest.py` | `"-m", "dummytool"` becomes `"-m", "exampletool"`; keep the helpers you use |
| `README.md` | your tool, its test types and their keys |
| `TestTools/README.md`, `Documentation/Tools/README.md` | a row for your family: in "The families in this folder" here, and in the table of `Documentation/Tools/README.md` |
| `.github/workflows/test-tools-dummy.yml` | copy it to `test-tools-example.yml`, and change every `Dummy` and `dummy` in it: the `name`, the folder `TestTools/Dummy`, its own file name under `paths`, the `concurrency` group, and the last step (`exampletool describe`) |

Then search the folder for `dummy`, in any case (`grep -rin dummy .`), and change what is left: the comments, the
`description` (it is the text of `--help`), the names of the helpers in `tests/conftest.py`.

`requirements.txt`, `.flake8` and `.gitignore` stay as they are. `requirements.txt` installs the kit by its path,
`-e ../../Shared/svt-tool-kit[json5]`: never install it by its name (the repository is public, and anybody can put a
package of that name on PyPI).

Delete `instruments.py`, `voltage_sweep.py` and `self_check.py` when you have read them: they are the model for
your own modules. `tests/conftest.py` reads `examples/setup-config.json5`: write the example setup configuration of
your setup first, or change that fixture.

### 2. Name the keys that a test type reads

Each test type says which keys it reads from each configuration, as a dict of `Param`s:

```python
from svt_tool_kit import Param

TEST_CONFIG = {
    "voltage": Param("number", required=True, minimum=0, maximum=50, description="the bias voltage, in V"),
    "samples": Param("integer", default=10, minimum=1, description="the number of readings"),
    "mode": Param("string", default="fast", choices=["fast", "precise"]),
    "channels": Param("array", description="the channels to read, for example [1, 2]"),
}
SETUP_CONFIG = {
    "sourceMeter": Param("object", required=True, description="address (a text, required), maxVoltage (a number above 0, required)"),
}
```

`Param(type, required=False, default=None, choices=None, ignore_case=False, minimum=None, maximum=None,
description="")`. Give the type first, and every other argument by its name, as above. `ignore_case=True` with
`choices` accepts any case (`FAST` becomes `fast`, the form of the list).

| `type` | What your function gets |
|---|---|
| `"number"` | a `float`, always: `10` becomes `10.0` |
| `"integer"` | an `int` (`3.0` is accepted as `3`) |
| `"boolean"` | `True` or `False` |
| `"string"` | a `str` |
| `"object"` | a `dict`, as it was given: the kit does not look inside |
| `"array"` | a `list`, as it was given: the kit does not look at the items |

What the kit checks for you, before the test starts:

- the type of each key, `required`, `choices` and the limits `minimum` and `maximum` (both inclusive: `minimum=0`
  allows 0);
- a key of the **test configuration** that you did not name is refused (a typo must not be ignored);
- a key of the **setup configuration** that you did not name is accepted and passed on as it is: one setup
  configuration serves every test type of the setup;
- a key whose value is `null` counts as not given. A key that is not given gets its `default`; without a default it is
  `None`.

The messages name the configuration and the key, for example `testConfig: invalid value for 'voltage': 60 is above
the maximum 50`. The `description` goes into the command list that the agent and the UI read: write one for each key,
with its unit.

The keys **inside** an object (`sourceMeter.address` above) and the items of an array are yours to check: in the
precheck (step 4).

### 3. Write one function per test type

One module per test type, for example `exampletool/leakage.py`:

```python
from svt_tool_kit import Param, bad_request
from svt_tool_kit.testtool import TestContext, TestResult

from exampletool.tool import tool


@tool.test_type(
    name="Leakage",                         # the name in the database; unique in the tool
    summary="Hold a voltage and read the leakage current",
    test_config=TEST_CONFIG,                # step 2
    setup_config=SETUP_CONFIG,
    precheck=check_leakage,                 # step 4; optional
    abort_grace_seconds=10,                 # how long the test may take to end after an abort, its clean-up included
)
def leakage(ctx: TestContext) -> TestResult:
    ...
    return TestResult.success("10 readings")
```

The function gets one argument, `ctx`, and returns a `TestResult` (step 7). Then add the module to the import line at
the end of `exampletool/tool.py`:

```python
from exampletool import leakage, self_check  # noqa: E402, F401
```

The import is at the end of `tool.py` because each module uses `tool`: the module registers its function on it when
it is imported. A module that is not imported there is not part of the tool.

What several test types share goes into a module of its own: in the Dummy tool `instruments.py` has the setup
configuration (`SETUP_CONFIG`), its check (`check_setup`, called by the precheck of each test type) and the classes of
the instruments. A test type imports them from there.

What `ctx` has:

| Name | What |
|---|---|
| `ctx.test_config`, `ctx.setup_config` | The two configurations, checked, with the defaults (step 2). Your own copy: a change does not reach `result.json` |
| `ctx.dut` | The device: `ctx.dut["name"]` is its name. Other keys may be there; do not rely on them |
| `ctx.output_dir` | The output folder of this test: a `pathlib.Path`, absolute, empty at the start (step 6) |
| `ctx.summary` | A dict that you fill as the test goes (step 6) |
| `ctx.check_abort()`, `ctx.sleep(seconds)`, `ctx.aborted` | The abort (step 5) |
| `ctx.progress(step=, total_steps=, message=)` | A progress event for the agent and the UI (step 5) |
| `ctx.on_cleanup(func)` | Register a clean-up function (step 5) |
| `ctx.log` | A logger (`ctx.log.info("...")`): the lines go to the error output and the log file, not into the reply |
| `ctx.test_config_text`, `ctx.setup_config_text` | The configurations as the texts that came in. For a program of your test that reads a config file: write the text into the output folder |
| `ctx.test_type`, `ctx.meta`, `ctx.mock`, `ctx.settings` | The name of the test type; what the agent wants in `result.json` (do not read it); `--mock` was given; the settings of the config file (none in the Dummy tool) |

### 4. Check what the types cannot check: the precheck

The precheck gets the two checked configurations and the device, and refuses a test that cannot run, with
`raise bad_request("...")`. Start the message with the name of the configuration and the key:

```python
def check_leakage(test_config: dict, setup_config: dict, dut: dict) -> None:
    meter = setup_config["sourceMeter"]
    if not isinstance(meter.get("address"), str):
        raise bad_request("setupConfig: sourceMeter.address must be a text")
    limit = meter.get("maxVoltage")
    if isinstance(limit, bool) or not isinstance(limit, (int, float)) or limit <= 0:
        raise bad_request("setupConfig: sourceMeter.maxVoltage must be a number above 0")
    if test_config["voltage"] > limit:
        raise bad_request("testConfig: voltage is above sourceMeter.maxVoltage of the setup")
```

Check the type of a key inside an object before you use it: the kit does not look inside, and a text where you expect
a number would end in an error 500 instead of a clear 400. (`True` and `False` count as numbers in Python: refuse them
first, as above.)

- It runs before the test, in every mode; `run` runs it for every step of a script file before the first step. A
  refused test is an `Error` reply: nothing ran and no file was written.
- It must not touch the instruments or the disk.
- Its arguments are copies: what it changes is lost. The test function reads the configurations again from `ctx`.
- Any other exception (a bug) is a fault of the tool: the reply is an error 500, and the test does not start.

### 5. The loop: abort points, waits, progress, clean-up

```python
def leakage(ctx: TestContext) -> TestResult:
    meter = SourceMeter(ctx.setup_config["sourceMeter"])
    samples = ctx.test_config["samples"]

    ctx.on_cleanup(meter.output_off)                 # before you switch on: off is harmless on an output that is off
    meter.output_on(ctx.test_config["voltage"])

    for step in range(1, samples + 1):
        ctx.check_abort()                            # an abort point at the start of each step
        ctx.sleep(1.0)                               # a wait that an abort ends at once
        ...                                          # read, write a row, fill ctx.summary
        ctx.progress(step=step, total_steps=samples, message=f"reading {step}")
    return TestResult.success(f"{samples} readings")
```

- **The abort.** The agent can stop a test: a person pressed Abort, or the test setup must stop. Your test stops at its
  next `ctx.check_abort()` or during a `ctx.sleep()`: they raise the exception `Aborted`, which you let pass (do not
  catch it). Put one at the start of every step of every loop. The result is `CANCELLED`.
- **Wait with `ctx.sleep(seconds)`, never with `time.sleep()`.** It ends at once on an abort, and it lets Ctrl+C and
  the signals through on Windows too.
- **A step that cannot be cut** (one long call of an instrument) delays the abort: keep it shorter than
  `abort_grace_seconds`, else the agent kills the tool, and the clean-up does not run.
- **The clean-up.** `ctx.on_cleanup(func)` registers a function `func()` with no arguments that undoes a change: the
  output to 0 V and off, a valve closed, a heater off. It runs on every way out of the test: at the end, after a
  failure, an abort, an exception, Ctrl+C and a signal. **Register the clean-up before you switch something on**, when
  it is harmless on an instrument that is still off (switching off something that is off is harmless). Then it runs
  also when the switch-on itself fails half-way: a real instrument can switch on and then raise, for example when its
  answer does not come in time. When the clean-up is not harmless before the change, register it right after the
  change. The last one registered runs first. An error of one is logged and reported
  in `cleanupErrors`, and the others still run. During the clean-up `ctx.check_abort()` does nothing and `ctx.sleep()`
  waits its whole time.
- **Progress.** Call `ctx.progress(step=..., total_steps=..., message=...)` after each step; the kit adds the percent.
  Call it as often as you like: the kit sends at most two a second to the agent, and always the last one. The message
  of a cancelled test says after which step it stopped, from your last call.

### 6. The files, and the summary

- Write your files into `ctx.output_dir`. The kit lists them in the reply and in `result.json`.
- Open a text file with `encoding="utf-8"` and `newline=""`, and end each line with `"\n"`: then the file is the same
  on Windows and Linux.
- Write each row when you measure it, and `flush()` it: a test that is cut off still leaves the rows it has.
- Round a reading once, where you read it (`round(current, 6)`), and use that value in the file, in the log and in the
  summary: then they agree.
- Do not write a file named `result.json`: the kit writes it, with the outcome, the times, the device, both
  configurations and the list of files.
- `ctx.summary` is a dict that you fill as the test goes, for example `ctx.summary["points"] = 12`. It is the summary of
  the result, also of a test that is aborted or breaks in the middle. Keep it small, and keep it JSON: texts, numbers,
  `True`/`False`, lists and dicts.

### 7. The result: `resultStatus`

Return one of these (the message is for people; the summary is optional: without it, `ctx.summary` is used):

| You return | `resultStatus` | Use it when |
|---|---|---|
| `TestResult.success("19 of 19 points")` | `SUCCESS` | The device passed the test |
| `TestResult.partial_success("17 of 19 points")` | `PARTIAL_SUCCESS` | The device passed a part of the test: some points could not be measured |
| `TestResult.failure("Current 0.6 A at 55 V is above the limit 0.5 A")` | `FAILURE` | The device failed the test: it was measured, and it is bad |
| `TestResult.error("The voltmeter at 192.0.2.20 does not answer")` | `ERROR` | The test could not be done: an instrument, the setup or the tool, not the device |

A test may end early: for example, a reading above a limit returns `TestResult.failure(...)` from inside the loop.
Write the row of that reading and fill the summary first: the file and the summary then show the reading that failed.

The kit gives the other outcomes itself:

| What happens | `resultStatus` |
|---|---|
| Your function raises an exception (a bug, an instrument that raises) | `ERROR`, with the text of the exception; the traceback goes to the log |
| An abort (`ctx.check_abort()` or `ctx.sleep()` raised `Aborted`) | `CANCELLED`, `after step <s> of <n>` |
| Ctrl+C or a signal | `CANCELLED` in `result.json` (`the tool was stopped`); the tool then ends |

In every case the clean-up runs and `result.json` is written. A test that the checks refused (steps 2 and 4) gets no
`resultStatus`: its reply is an error, and nothing ran.

### 8. Try it at the bench

Install it into a virtual environment of Python 3.12 (as in [Dummy/README.md](Dummy/README.md), "Install"), then:

```sh
exampletool describe                      # the command list: your test types and their keys
exampletool run examples/run-leakage.yaml # a script file (below)
exampletool shell                         # type commands; help lists them
```

A script file of `run` is a YAML list of steps. One `RunTest` step runs one test; the configurations can be YAML maps:

```yaml
- command: RunTest
  params:
    testType: Leakage
    testConfig: {voltage: 5, samples: 10}
    setupConfig:
      sourceMeter: {model: SIM-SM-1, address: 192.0.2.30}
    dut: {name: CHIP-0001}
    outputDir: out/leakage
```

Every test needs a new or empty output folder: before a second run, remove `out/leakage` or change `outputDir`.
`outputDir` is relative to the folder where you run the command. Put your example files into `examples/`, with
documentation addresses (`192.0.2.x`) only.

### 9. Write tests

`tests/conftest.py` of the Dummy tool has helpers to copy. A test runs one test in the same Python process with
`run_test` of the kit's harness, and checks the reply and the files:

```python
from svt_tool_kit.harness import run_test

from exampletool.tool import tool


def test_leakage(tmp_path):
    reply, events = run_test(
        tool, "Leakage",
        test_config={"voltage": 5, "samples": 3},
        setup_config={"sourceMeter": {"address": "192.0.2.30"}},
        dut={"name": "CHIP-0001"},
        output_dir=tmp_path / "out",
    )
    assert reply.ok
    assert reply.data["resultStatus"] == "SUCCESS"
    assert reply.data["summary"]["readings"] == 3
    assert [event["data"]["step"] for event in events] == [1, 2, 3]
    assert (tmp_path / "out" / "leakage.csv").is_file()


def test_a_wrong_address_is_refused(tmp_path):
    reply, _ = run_test(tool, "Leakage", test_config={"voltage": 5}, setup_config={"sourceMeter": {"address": 30}},
                        output_dir=tmp_path / "out")
    assert reply.error == {"code": 400, "message": "setupConfig: sourceMeter.address must be a text"}
    assert not (tmp_path / "out").exists()
```

- `reply.ok` is True for a test that started; `reply.data` is the reply (`resultStatus`, `message`, `summary`,
  `files`, ...). A refused test has `reply.ok` False and `reply.error` `{"code": ..., "message": ...}`.
- `events` are the progress events, each `{"event": "progress", "data": {"step": ..., "totalSteps": ..., "percent":
  ..., "message": ...}}`. In `run_test` every call of `ctx.progress` is there.
- `dut` is optional: without it the device is `{"name": "TEST-DUT"}`.
- The configurations can also be texts, as the database holds them: `test_config='{"voltage": 5}'`.
- Keep each test short: use a short wait in the configuration of a test.
- To run the tool as the agent runs it, in a child process: `ServeSession` of the harness. The Dummy tool's
  `tests/test_serve.py` shows it, with an abort.
- The Dummy tool's `tests/conftest.py` has fixtures and helpers to copy: `setup_config` (the example setup
  configuration as a dict; change it in a test to try a wrong one), `out` (an output folder that does not exist yet),
  `log_actions`, `csv_lines`, `result_json`, `run_dummytool` (the tool in a child process).

Test each test type, each rule of its precheck, and each way its function can end.

### 10. Run the checks

From the folder of your tool, in its virtual environment:

```sh
python -m pip install -r requirements.txt
python -m flake8 exampletool tests
python -m pytest tests -q -rs
exampletool describe
```

The CI workflow that you copied in step 1 runs the same on Linux and on Windows.

## Add a test type to a tool you have

1. A module for it, with its keys, its precheck and its function (steps 2 to 7).
2. Its name in the import line at the end of `tool.py`.
3. An example test configuration in `examples/`, and a script file of `run` for it if it helps at the bench.
4. Its tests (step 9).
5. The lists that name every test type or every example file. In the Dummy tool: `tests/test_describe.py` (the names
   of the test types), `tests/test_examples.py` (every file of `examples/` has a test), the README of the tool (the
   test types, their keys, the files of a run), and the row of the family in "The families in this folder" above.
6. The checks (step 10).

## The rules

- **A tool keeps nothing between two tests that the next test relies on.** Each test gets all it needs with its
  request. The agent may restart the tool at any time.
- **A tool leaves the setup safe on every way out of a test**: register a clean-up for every change you make to the
  setup, before you make it (or right after it, when the clean-up is not harmless before). When the tool is killed,
  nothing runs: so keep each step that cannot be aborted short.
- **The repository is public.** No real address, host name, password, token or person's name in the code, the tests,
  the examples or the docs. Use the documentation addresses `192.0.2.x`. The real configurations live in the database.
- **Linux and Windows, Python 3.12.** Use `pathlib` for paths, and the file rules of step 6. The tests need no network
  and no hardware.
- **No Kafka, no database, no users** in a tool.

## More

- The kit, every option and every helper: [Shared/svt-tool-kit/README.md](../Shared/svt-tool-kit/README.md), "A test
  tool" and "Test helpers".
- What the agent sees, the outcome for a host, the abort: the
  [tool contract](../Documentation/Tools/tool-contract.md), "Test tools: the profile test/0.1".
- The plan of the test tools: [2026-12-test-tools-poc](../Documentation/decisions/2026-12-test-tools-poc.md).
