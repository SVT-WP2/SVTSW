# Dummy test tool

`dummytool` runs the tests of the test family **Dummy**. It simulates the measurements: nothing is connected and
nothing is contacted. It has two jobs:

1. **A stand-in for a real family.** The agent of a test setup, the UI and the Supervisor are built and shown with it.
   Switches in its test configuration make a test fail, break, hang or crash, so that every outcome can be tried
   without hardware.
2. **The example to copy.** A team that writes the tool of its family copies this folder:
   [TestTools/README.md](../README.md) says how.

It is made with the tool kit, `Shared/svt-tool-kit/` (its [README](../../Shared/svt-tool-kit/README.md)), and speaks
the [tool contract](../../Documentation/Tools/tool-contract.md) draft 0.2 with the test profile `test/0.1`. The plan:
[2026-12-test-tools-poc](../../Documentation/decisions/2026-12-test-tools-poc.md) (#465); this tool is #468.

- It has **no config key of its own**: `--config` knows only `log`, the log file.
- It has **no state**: the `status` event is `{}` and never changes; `ShowStatus` gives only the name and the version
  of the tool.
- **`--mock` changes nothing**: the tool is always a simulation.

## Install

Python 3.12, in a virtual environment in `TestTools/Dummy/.venv` (git ignores it). Run `pip` from this folder: the
paths in `requirements.txt` are relative to the current folder. It installs the kit by its path, with its extra
`json5`, and this tool with the test tools (pytest, flake8).

Linux. On RHEL 9 the system `python3` is 3.9 and there is no `pip` outside a virtual environment: install the package
`python3.12` (AppStream, with `dnf`) first.

```sh
cd TestTools/Dummy
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
dummytool describe
```

Windows (PowerShell):

```powershell
cd TestTools\Dummy
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
dummytool describe
```

If PowerShell refuses to run `Activate.ps1` (the default policy of a Windows client does), allow scripts for this
window only with `Set-ExecutionPolicy -Scope Process Bypass`, or skip the activation and run
`.venv\Scripts\python.exe -m pip ...` and `.venv\Scripts\dummytool.exe ...` directly.

The install needs PyPI (PyYAML, json5, setuptools). A computer without internet access needs a folder of wheel files:
the kit's README, "Install it", says how.

## Try it

All commands from `TestTools/Dummy`. `python -m dummytool` is the same as `dummytool`.

**describe**: the command list, with the family, the profile, and the two test types with their keys.

```sh
dummytool describe
```

**run**: a script file. `examples/run-voltage-sweep.yaml` runs the sweep of the plan on the device `CHIP-0001` and
writes into `out/voltage-sweep` (relative to the working directory; git ignores `out/`):

```text
$ dummytool run examples/run-voltage-sweep.yaml
[1/1] RunTest
progress: {"step": 1, "totalSteps": 19, "percent": 5.3, "message": "10 V"}
progress: {"step": 4, "totalSteps": 19, "percent": 21.1, "message": "25 V"}
...
progress: {"step": 19, "totalSteps": 19, "percent": 100.0, "message": "100 V"}
OK VoltageSweep SUCCESS: 19 of 19 points
{ ... the reply data ... }
```

Every run needs its own folder. A second run of the same file is refused: `ERROR 409: The output folder ... is not
empty: every run needs its own folder`. Remove `out/voltage-sweep`, or change `outputDir` in a copy of the file.
`examples/run-self-check.yaml` is the same for `SelfCheck`, into `out/self-check`. The log lines go to the error
output and to `dummytool.log` in the working directory (`--no-log-file`: only the error output).

**shell**: type the commands. A `RunTest` line is the command, then `key=value` pairs; a configuration is one word,
in quotes:

```text
$ dummytool shell
dummy-tool 0.1.0: type help for the commands, exit to end.
dummytool> RunTest testType=SelfCheck testConfig={} setupConfig='{powerSupply: {address: "192.0.2.21", maxVoltage: 120}, voltmeter: {address: "192.0.2.20"}}' dut='{"name": "CHIP-0001"}' outputDir=out/shell-self-check
progress: {"step": 1, "totalSteps": 2, "percent": 50.0, "message": "power supply: ok"}
progress: {"step": 2, "totalSteps": 2, "percent": 100.0, "message": "voltmeter: ok"}
OK SelfCheck SUCCESS: Both instruments answer
{ ... }
dummytool> exit
```

`help` lists the commands; `help RunTest` shows the parameters. A line can also be the command and one JSON object:
`RunTest {"testType": "SelfCheck", "testConfig": {}, ...}`.

**call**: one command, its reply as one JSON line; the progress events go to the error output. The words are split by
the shell of the system. Linux (sh, bash), with the setup configuration as the JSON5 text of the example file, as the
database would hold it:

```sh
dummytool call --no-log-file RunTest testType=VoltageSweep \
  testConfig='{"startVoltage": 10, "stopVoltage": 20, "stepVoltage": 5}' \
  setupConfig="$(cat examples/setup-config.json5)" \
  dut='{"name": "CHIP-0001"}' outputDir=out/call-sweep
```

```text
{"status": "Success", "data": {"message": "VoltageSweep SUCCESS: 3 of 3 points", "resultStatus": "SUCCESS", "testType": "VoltageSweep", ..., "files": ["instruments.log", "result.json", "sweep.csv"], "summary": {"points": 3, "plannedPoints": 3, "minCurrent_A": 0.009957, "maxCurrent_A": 0.019906, "resistance_Ohm": 1003.9}}}
```

On Windows, PowerShell before 7.3 loses the `"` inside a word: use `shell` or `run` there.

**serve**: the JSON lines of the contract, as the agent of a setup runs the tool. The example session of the contract
page ("An example session of a test tool") is this tool.

## The setup configuration

One setup configuration serves both test types. `examples/setup-config.json5` (JSON5 on purpose: the database may hold
JSON5, and the tool reads it):

```json5
{
  // The instruments of the Dummy setup. The addresses are documentation addresses: nothing is contacted.
  powerSupply: { model: "SIM-PS-100", address: "192.0.2.21", maxVoltage: 120 },
  voltmeter: { model: "SIM-VM-6", address: "192.0.2.20" },
}
```

| Key | Type | Required | Meaning |
|---|---|---|---|
| `powerSupply` | object | yes | `address`: a text, required. `maxVoltage`: a number above 0, required: the tool refuses a test that asks for more. `model`: a text, optional |
| `voltmeter` | object | yes | `address`: a text, required. `model`: a text, optional. The pretend meter reads the current through the device |

A key that the tool does not know is accepted, at both levels. A wrong key is refused with a message that starts with
`setupConfig:`, for example `setupConfig: powerSupply.maxVoltage must be a number above 0`.

## Test type VoltageSweep

Raise a voltage in steps and record the current at each point. `examples/test-config-voltage-sweep.json`, the sweep of
the plan (10 V to 100 V in steps of 5 V: 19 points):

```json
{"startVoltage": 10, "stopVoltage": 100, "stepVoltage": 5, "settleSeconds": 0.2}
```

| Key of `testConfig` | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `startVoltage` | number | yes | | The first point, in V. 0 or above |
| `stopVoltage` | number | yes | | In V. The last point is the highest one that is not above it. Not below `startVoltage`, and not above `powerSupply.maxVoltage` of the setup |
| `stepVoltage` | number | yes | | The distance of two points, in V. At least 0.001. A sweep has at most 10000 points |
| `settleSeconds` | number | no | 0.2 | The wait at each point. 0 to 60 |
| `currentLimit` | number | no | none | In A. A point above it ends the test: the device failed (`FAILURE`) |
| `simulate` | object | no | none | The switches, below |

The run: the clean-up is registered (0 V, output off), then the output of the power supply goes on: the clean-up comes
first, so that it runs also when the switch-on fails half-way. For each point: an abort point; set the voltage; wait `settleSeconds`; read the current; write one row of `sweep.csv`; update the summary;
a progress event (`"10 V"`). The result: `SUCCESS`, `19 of 19 points`. `abortGraceSeconds` is 10.

The device is a resistor of 1000 Ohm: current = voltage / resistance, with a noise of at most 0.5 %. The noise depends
only on the name of the device and the step, so the same request gives the same numbers on every computer.

The summary, also of a test that is cancelled or breaks in the middle:

```json
{"points": 19, "plannedPoints": 19, "minCurrent_A": 0.009957, "maxCurrent_A": 0.099918, "resistance_Ohm": 1000.9}
```

`points` are the points measured. The three numbers are left out while no point was measured; `resistance_Ohm` is the
mean of voltage / current over the points with a current above 0 (not at 0 V). A failed test adds `failedAtStep`.

### The switches: `testConfig.simulate`

Each is optional. A step is counted from 1. **A switch of a step acts at the start of that step, before the voltage is
set**: `sweep.csv` then has the rows of the steps before it, and no row for that step. A step above the number of
points never comes: that is not an error. When two switches name the same step, the one higher in this table acts
first. An unknown key of `simulate` is refused. A sweep whose every step is in `skipSteps` is still `PARTIAL_SUCCESS`,
`0 of <n> points`.

| Key | Type | What happens | The outcome a host sees | Example file |
|---|---|---|---|---|
| `resistanceOhm` | number above 0, default 1000 | The resistance of the pretend device | With `currentLimit`: a real `FAILURE`, `Current <x> A at <v> V is above the limit <limit> A`; the row of that point is in the file | |
| `skipSteps` | list of whole numbers, 1 or above | Those points are not measured | `PARTIAL_SUCCESS`, `<m> of <n> points` | `test-config-voltage-sweep-partial.json` (`[3, 4]`) |
| `failAtStep` | whole number, 1 or above | At that step the device fails | `FAILURE`, `Simulated: the device failed at step <k>` | `test-config-voltage-sweep-fails.json` (7) |
| `errorAtStep` | whole number, 1 or above | At that step the test raises `RuntimeError` | `ERROR`, `Simulated: the voltmeter at <address> does not answer` | `test-config-voltage-sweep-breaks.json` (5) |
| `hangAtStep` | whole number, 1 or above | At that step the test stops looking at the abort and waits an hour (`time.sleep` in slices of 1 s, so that Ctrl+C and a signal still end it) | No reply after an abort: the host must end the tool | `test-config-voltage-sweep-hangs.json` (3) |
| `crashAtStep` | whole number, 1 or above | At that step the tool process ends at once with exit code 3: no clean-up, no reply, no `result.json` | No reply, the tool is gone | `test-config-voltage-sweep-crashes.json` (3) |
| `cleanupFails` | true or false | The clean-up raises after it switched the output off | The outcome of the test, and `cleanupErrors` in the data | |

`test-config-voltage-sweep-refused.json` has no switch: it asks for `stopVoltage: 500`, above the `maxVoltage` of the
example setup (120 V), so the request is refused and nothing runs.

## Test type SelfCheck

Ask each instrument of the setup whether it answers. `examples/test-config-self-check.json` is `{}`.

| Key of `testConfig` | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `delaySeconds` | number | no | 0.2 | The wait for each answer. 0 to 60 |
| `simulate` | object | no | none | `noAnswerFrom`: `powerSupply` or `voltmeter`: that instrument does not answer |

Two steps, the power supply and then the voltmeter, each with an abort point, a wait and a progress event. Both
answer: `SUCCESS`, `Both instruments answer`. One does not: `ERROR`, `The power supply at 192.0.2.21 does not
answer` (or the voltmeter): an error of the setup, returned by the test. The summary: `{"powerSupply": "ok",
"voltmeter": "ok"}`, each `ok`, `no answer` or `not asked`. The setup configuration is the same as for
`VoltageSweep`, checked the same way. `abortGraceSeconds` is 5.

## The files of a run

Each run writes into its output folder (`outputDir`), which must be new or empty:

| File | What |
|---|---|
| `sweep.csv` | `VoltageSweep` only. UTF-8, `\n` line ends on every system. The header `step,voltage_V,current_A`, then one row per point measured: the voltage with at least 3 decimals and up to 6 (`10.000`, `0.0005`), the current with 6 (so a current below 0.5 µA is `0.000000`, also in the summary). Each row is written when it is measured, so a test that is cut off leaves the rows it has |
| `instruments.log` | One line per action of a pretend instrument: `<UTC time> powerSupply 192.0.2.21 OUTPUT ON`, `SET 10.000 V`, `voltmeter 192.0.2.20 READ 0.009957 A`, ..., and at the end of the clean-up `SET 0.000 V` and `OUTPUT OFF`. It shows which setup configuration a run used, and that the clean-up ran |
| `result.json` | Written by the kit for every test that started: the reply data (the outcome, the times, the files, the summary), the tool, the device, `meta`, and both configurations as the test got them |

## The outcome, for a host

Each row of the outcome table of the contract page ("The outcome, for the host"), and each `resultStatus`, can be
shown with an example file of this tool. "The sweep" is `test-config-voltage-sweep.json` with
`setup-config.json5`.

| What the host sees | `resultStatus` | How to get it |
|---|---|---|
| A `Success` reply | `SUCCESS` | The sweep; `test-config-self-check.json` |
| A `Success` reply | `PARTIAL_SUCCESS` | `test-config-voltage-sweep-partial.json` |
| A `Success` reply | `FAILURE` | `test-config-voltage-sweep-fails.json`; or `currentLimit` with a low `resistanceOhm` |
| A `Success` reply | `ERROR` | `test-config-voltage-sweep-breaks.json` (an exception); SelfCheck with `noAnswerFrom` (a returned error) |
| A `Success` reply | `CANCELLED` | The sweep, and the control line `{"control": "abort", "id": "<request id>"}` while it runs |
| A `Success` reply, or none when the host died | `CANCELLED` | The sweep under `dummytool serve --abort-at-end-of-input`, and the end of the input while it runs: the host closed it, or died. `instruments.log` ends with `OUTPUT OFF` |
| A `Success` reply, with `cleanupErrors` | the outcome of the test | `"simulate": {"cleanupFails": true}` |
| An `Error` reply (400): nothing ran | | `test-config-voltage-sweep-refused.json` |
| No reply: the tool does not answer after an abort | | `test-config-voltage-sweep-hangs.json`, and an abort: the host kills the tool after `abortGraceSeconds` (10 s) |
| No reply: the tool ended | | `test-config-voltage-sweep-crashes.json`: exit code 3, no `result.json` |

## Under a host

- A host runs the tool with `--no-log-file`: the log goes to the error output, so to the host's log or the journal.
  Without it the tool writes `dummytool.log` into its working directory, which is `/` under systemd: a normal user
  cannot write there, and the tool ends at start with exit code 2.
- A host gives an **absolute** `outputDir`: a relative one is relative to the working directory of the tool.
- The commands: `dummytool serve --no-log-file --abort-at-end-of-input`, or
  `python -m dummytool serve --no-log-file --abort-at-end-of-input` with the Python of the virtual environment. With
  the option a tool whose host died stops its test (the tool contract, rule 8).

## Development

```sh
python -m flake8 dummytool tests
python -m pytest tests -q -rs
```

The tests need no network and no hardware, and take about 10 s. Most run one test in this process with the kit's
`run_test`; `tests/test_serve.py` runs the tool as a host does, in a child process (the abort, the end of the input,
the hang, the crash, a signal, two tools at once). `tests/expected-sweep-CHIP-0001.csv` is the `sweep.csv` of the sweep
of the plan: the same on every computer. CI: `.github/workflows/test-tools-dummy.yml`, on Linux and Windows.

| File | What |
|---|---|
| `dummytool/tool.py` | The `TestTool`, the import of the test types, `main()` |
| `dummytool/instruments.py` | The setup configuration and its check, the pretend power supply and voltmeter, `instruments.log`, the device |
| `dummytool/voltage_sweep.py` | The test type `VoltageSweep` and its switches |
| `dummytool/self_check.py` | The test type `SelfCheck` |
| `examples/` | The configurations and the script files above |
