# ITS3 test tool

`its3tool` runs the tests of the test family **ITS3**. One request runs one test program of ITS3 (the tree
`mosaix_test` of the computer of the setup) on one chip that is already in contact, and says how it ended. It is made
with the tool kit, `Shared/svt-tool-kit/` (its [README](../../Shared/svt-tool-kit/README.md)), after the example of the
[Dummy tool](../Dummy/README.md), and speaks the [tool contract](../../Documentation/Tools/tool-contract.md) draft 0.2
with the test profile `test/0.1`. The plan: [#472](https://github.com/SVT-WP2/SVTSW/issues/472) (the decisions D1 to
D19); the tickets and their notes: [docs/poc/](docs/poc/README.md).

**What it is, and what it is not.** Today one script of the ITS3 team does three things. In the new chain each has
its own owner:

| Part of today's script | New owner |
|---|---|
| Which chips, which tests, in which order | The tests of the database and the Supervisor |
| The moves of the prober, the alignment, the contact | The WP agent (later the Supervisor with it) |
| Preparing the setup and running one test program for one chip | **This tool** |

So the tool **does not choose a test** and has no logic on the name of a die (D4): it runs the test type that the
request names, on the device that the request names. It never moves the prober.

**What it has (#495, #496, #497)**: the local file of the computer, the two documents of the database with all their
keys and checks, a stand-in for the test programs, the two test types `Sequence` (`RunSequence`) and `SingleTest`
(`RunTest`), the steps that prepare the setup as today's script does (the FPGA firmware, the DAQ), the safe state after
a test that did not end in the normal way, and the capture of waveforms with the scope of the setup while the program
drives a pattern ([The scope](#the-scope)), with today's capture code. **Every test that the ITS3 script runs today** is
a document of the new form (#498): [The tests of today](#the-tests-of-today-the-catalogue), with
[examples/catalogue.json](examples/catalogue.json). **For the ITS3 team**:
[docs/from-the-script.md](docs/from-the-script.md) says where each line of a config file of today went, and how to try a
document at the bench.

**Nobody here can run the real test programs** (D3): they exist only on the computer of the setup. The tool is built
and tested against a stand-in ([The stand-in](#the-stand-in)). What the real programs do that today's script does not
show is a guess, in the list "To confirm at the bench" of [docs/poc/progress.md](docs/poc/progress.md).

**Linux only** (D19): the programs, `bash` and the signals are of Linux. On another system `describe` and `--version`
work; every other mode, and `describe` with `--config`, ends at its start with `config: its3tool runs on Linux only`
and the exit code 2.

## Install

Python 3.12, in a virtual environment in `TestTools/ITS3/.venv` (git ignores it). Run `pip` from this folder: the paths
in `requirements.txt` are relative to the current folder. It installs the kit by its path, with its extra `json5`, and
this tool with the test tools (pytest, flake8, setuptools).

```sh
cd TestTools/ITS3
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
its3tool describe
```

**A computer with a scope** also installs the extra `scope` (`pyvisa` and `pyvisa-py`, pinned), for a real capture:
`python -m pip install -e ".[scope]"` from this folder ([The scope](#the-scope)). Without it a real capture is refused
(409); a dry run and `--mock` do not need it.

On RHEL 9 the system `python3` is 3.9: install the package `python3.12` (AppStream, with `dnf`) first. The tool has its
own environment and does not touch the one of the test programs (the programs of the tree keep running with their own
Python). The install needs PyPI; a computer without internet access needs a folder of wheel files: the kit's README,
"Install it", says how.

## The local file

The file of `--config` (YAML or JSON) says **where things are on this computer** (D8: the database says what, the
computer says where), and what only the computer may decide: the file that the tool deletes, the program that makes
the setup safe. It lives only on the computer of the setup, never in the database, never in git with real paths.
[examples/local.example.yaml](examples/local.example.yaml) shows every key, with example paths:

```yaml
mosaixRoot: /opt/its3/mosaix_test
buildDir: build
python: python3
fpgaProgramDir: /opt/its3/fx3_tools
firmwareDir: /opt/its3/firmware
stateDir: /var/lib/svt/its3tool
daqStatusFile: .daq_status.json
stop: {interruptSeconds: 10, terminateSeconds: 10}
allowContent: false
safeState:
  command: [utility_scripts/standin_safe_state.py]   # the stand-in's: replace it with the command of the team
  timeoutSeconds: 30
  after: abnormal
```

| Key | Type | Meaning | Check |
|---|---|---|---|
| `mosaixRoot` | text, required | The tree of the test programs: it holds `setup.sh`, the build folder, `Configs/`, `utility_scripts/` | An absolute path of a folder that exists and holds `setup.sh` |
| `buildDir` | text, default `build` | The folder of `RunSequence` and `RunTest`, inside the tree | A relative path without `..` |
| `python` | text, default `python3` | The Python that runs `set_daq.py`, found on the `PATH` of the environment of the programs | A program name (`python3`, `python3.12`), or an absolute path |
| `fpgaProgramDir` | text, optional | The folder of `program_mts.py`. A setup configuration with an `fpga` needs it (else 503) | An absolute path of a folder that exists |
| `firmwareDir` | text, optional | The folder of the firmware files. A setup configuration with an `fpga` needs it (else 503) | An absolute path of a folder that exists |
| `stateDir` | text, optional | What the tool remembers between two tests: the loaded firmware ([The FPGA](#the-fpga-and-what-the-tool-remembers)). A test makes it when it is missing. Without it the tool loads the firmware in every test | An absolute path |
| `daqStatusFile` | text, default `.daq_status.json` | The status file of the DAQ, which the tool removes before the program when the setup configuration says so ([The DAQ](#the-daq-and-its-status-file)) | A plain file name directly in the tree: letters, digits, `.`, `_`, `-`; it may start with a dot; no `/` |
| `stop` | object, optional | How a program is stopped after an abort or a time limit: `interruptSeconds` (1 to 60, default 10) after the interrupt, `terminateSeconds` (1 to 20, default 10) after the terminate, then the kill. Set them when you know how long the programs need (question 1 of #472) | The two together at most 80 |
| `allowContent` | boolean, default false | Whether a document may give a description as content (D9). Off until the ITS3 team has said how the description files name each other | |
| `safeState` | object, optional | What brings the setup into its safe state after a test that did not end in the normal way ([The safe state](#the-safe-state)): `command` (required), `timeoutSeconds` (1 to 60, default 30), `after` (`abnormal`, the default, or `always`) | `command`: a list of texts without control characters; the program is not empty and does not start with `-` |

- **The time of an end.** `stop.interruptSeconds + stop.terminateSeconds + safeState.timeoutSeconds` is at most 120:
  else `config: stop and safeState: together they take longer than a test may take to end (120 s)`. A test may take
  180 s to end after an abort (`abortGraceSeconds`): the stop of its program, then the safe state; the rest is for the
  kit's waits after the two kills (at most 5 s each for the end of the program and 2 s each for its pipe), the wait of
  the progress interval (0.5 s), the stop of the safe state command itself (5 s, 5 s), the wait for the scope capture
  (at most 30 s after an abort), and room: at most about 174.5 s.
- The kit owns the key `log` (the log file). A key whose value is null counts as not given.
- An unknown key, a wrong type, a path that fails its check: `config: <key>: <what is wrong>`, and the tool does not
  start (exit code 2). The agent of a setup then shows the tool as one that cannot run tests.
- Without `--config` and without `--mock`: `config: mosaixRoot is missing: give the local file of this computer with
  --config`.
- **`--mock`** (D18): `mosaixRoot`, `fpgaProgramDir` and `firmwareDir` are those of the stand-in tree inside the
  package, whatever a file says, and `allowContent` is true. No file is needed. **The tool has no memory and runs the
  safe state of the stand-in** (`utility_scripts/standin_safe_state.py`), whatever `stateDir` and `safeState` a file
  says: a mocked run on the computer of the setup, with its real local file, must not rewrite the memory of the real
  FPGA or run the real safe state command. The keys of a file are still checked, and the others are read. The check
  of the time of an end counts the stand-in's safe state (30 s), not the one of the file: a file that a real run
  refuses for its sum is taken under `--mock`.

## The two documents

A test of the database names one **setup configuration** (how the setup is equipped and set) and one **test type
configuration** (what to measure). Both are JSON or JSON5, as the database keeps them. **No document holds a command
line or a path of this computer** (D7): the tool builds every command itself, as a list of words without a shell,
from values that it checks.

### The setup configuration: the same for every test type

[examples/setup-config.json5](examples/setup-config.json5), the form of #472 (without its comments):

```json5
{
  testSystem: "Configs/SetupConfigs/Probe/ts_mit_vertical.json5",
  output: "staging",
  power: { profile: "smu", daqProfile: "smu" },
  fpga: {
    programSetup: "prober_mit",
    noSpi: true,
    alwaysProgram: true,
    firmware: { testSystem: "mosaix_test_system-v2.15.0.bit", linkTest: "mosaix_link_test-v2.15.0.bit" },
  },
  daq: { prepare: true, removeStatusFile: true },
  scope: null,
}
```

| Key | Type | Meaning and check |
|---|---|---|
| `testSystem` | text | The description of the test system: a file of the tree (a tree path, below). Exactly one of `testSystem` and `testSystemContent` |
| `testSystemContent` | object | The same as content (D9): the tool writes it as JSON into the output folder (`test-system.json5`) and gives that file to the programs (`set_daq.py` too) |
| `output` | text, required | The option `-o` of the programs (`staging`, `local`): a word |
| `power` | object, required | `profile`: a word, or `null` (then the programs get no `-p`); the key must be there. `daqProfile`: a word or `null`, for `set_daq.py -s`; missing or null: the value of `profile` (the two differ in some files of today: `rs_ps` and `ps`) |
| `fpga` | object or `null`, default `null` | `null`: the tool does not program the FPGA of this setup (a person loads its firmware). Else `programSetup` (a word, required: the first argument of `program_mts.py`), `noSpi` (true or false, required: its option `--no-spi`), `alwaysProgram` (true or false, default false: load in every test, whatever the memory of the tool says), `firmware` (`testSystem`: a file name, required; `linkTest`: a file name; each a file of `firmwareDir`) |
| `daq` | object, required | `prepare` (true or false, required): run `set_daq.py` before a test; it needs a `power.daqProfile`. `removeStatusFile` (true or false, required): remove the status file of the DAQ before the program. Which file: the local file says (`daqStatusFile`), never a document |
| `scope` | object or `null`, default `null` | The scope of the setup: `model`, `address` (a network address only), `settings`, and how the capture runs ([The scope](#the-scope)) |

An unknown key is allowed at the top level (one setup configuration serves every test type of the setup) and refused
inside these objects. **A real setup starts with `alwaysProgram: true`**, until the ITS3 team has answered question 4
of #472 ([The FPGA](#the-fpga-and-what-the-tool-remembers): the memory of the tool can be wrong).

### The test type configuration of `Sequence`

[examples/test-config-wafer-primary.json5](examples/test-config-wafer-primary.json5) (without its comments):

```json5
{
  sequence: "Configs/SequenceConfigs/wafer_primary_seq.json5",
  options: [],
  firmware: "testSystem",
  scopeCapture: false,
  timeoutMinutes: 30,
}
```

| Key | Type | Meaning and check |
|---|---|---|
| `sequence` | text | The description of the sequence: a file of the tree. Exactly one of `sequence` and `sequenceContent` |
| `sequenceContent` | object | The same as content: written into the output folder as `sequence.json5` |
| `options` | array, default `[]` | Options of `RunSequence`, each once: `reset-tile-status`, `reset-hs-status`. The tool turns `x` into `--x` |
| `firmware` | text, default `testSystem` | `testSystem` or `linkTest`: the firmware that the test needs. `linkTest` is loaded after `set_daq.py` (D12) |
| `scopeCapture` | boolean, default false | true: the scope of the setup captures while the program drives a pattern ([The scope](#the-scope)). It needs a setup with a `scope` |
| `timeoutMinutes` | number, required | 1 to 2880: the longest run of the program (not of the steps before it). Then the tool ends it, and the test is an `ERROR` |

An unknown key is refused.

### The test type configuration of `SingleTest`

[examples/test-config-impedance-float.json5](examples/test-config-impedance-float.json5) (without its comments):

```json5
{
  test: "Configs/TestConfigs/ImpedanceMeasurement/float.json5",
  options: [],
  firmware: "testSystem",
  scopeCapture: false,
  timeoutMinutes: 240,
}
```

The keys of `Sequence`, with `test` (a file of the tree, today under `Configs/TestConfigs/`) or `testContent` (written
into the output folder as `test.json5`) in place of `sequence` and `sequenceContent`. `options`: the list of the tool
for `RunTest` is empty today, so only `[]` passes (`testConfig: options must be empty: RunTest takes no option from a
document`).

### The rules of a value

| Value | Rule |
|---|---|
| A tree path (`testSystem`, `sequence`, `test`) | A text that is not empty, relative, with `/` only, without an empty part, a `.` or `..` part, a part that starts with `-`, or a control character; it ends with `.json` or `.json5`; the file exists, and its real place (links followed) is inside `mosaixRoot` |
| A word (`output`, the profiles, `fpga.programSetup`) | `[A-Za-z0-9][A-Za-z0-9_-]*`, at most 64 characters |
| A file name (`fpga.firmware.*`) | `[A-Za-z0-9][A-Za-z0-9._-]*`, at most 255 characters, no `/`; a file of `firmwareDir` |
| The name of the chip, `dut.name` | `[A-Za-z0-9][A-Za-z0-9._-]*`, at most 100 characters: it becomes an argument and a folder name of the programs (D15) |

So no value of a document can start with `-` (pass as an option of a program), name a file outside the tree or the
firmware folder, or hold a line break. A document cannot name the file that the tool deletes (`daqStatusFile`) or the
program of the safe state (`safeState`): those are keys of the local file. The other rules:

- **Across the two documents**: `firmware: "linkTest"` with a setup whose `fpga` names no `linkTest` file is refused;
  with `fpga: null` it is allowed (a person loads the firmware of such a setup). `scopeCapture: true` needs a `scope`.
- **A firmware file** that is not a file of `firmwareDir`: 400, `setupConfig: fpga.firmware.testSystem: '<name>' is
  not a file of the firmware folder of this computer (firmwareDir)`.
- **A content form** on a computer whose local file does not allow it: 409, `<key>: this computer does not take a
  description as content (allowContent of the local file)`.
- **A real capture of the scope** (`scopeCapture: true`, `scope.dryRun` false, not `--mock`) on a computer without the
  extra `scope`: 409, `The scope capture needs the extra "scope" of its3tool: pip install "svt-its3-test-tool[scope]"`.
- **The key `scope`** is checked for every test of the setup, as the other keys: [The scope](#the-scope).
- **What this computer must have** (503): for an `fpga`, the keys `fpgaProgramDir` and `firmwareDir` of the local file
  (`setupConfig: fpga is set, but the local file of this computer has no fpgaProgramDir: the folder of
  program_mts.py`) and `<fpgaProgramDir>/program_mts.py`, a file that can be executed; for `daq.prepare`,
  `<mosaixRoot>/utility_scripts/set_daq.py`, a file; the program, `<mosaixRoot>/<buildDir>/RunSequence` or `RunTest`,
  a file that can be executed (`RunSequence is not at <path>: check mosaixRoot and buildDir of the local file`); the
  program of `safeState.command` when it has a `/` in its name (a relative path in the tree, or an absolute path), a
  file that can be executed. A name without a `/` (`python3`) is looked for on the `PATH` that `setup.sh load` gives,
  which the precheck does not have.

All of it is the precheck of the test type: it runs before anything is started and before the output folder is made,
it looks at the files of this computer and writes nothing. Every 400 first (a wrong document), then the 409s, then the
503s. Every refusal names the key, for example `setupConfig: power.profile must be a word: ...`.

## The tests of today: the catalogue

Every command line of today's config files (`its3_test_agent_config*.json` of the branch of the bench) is a test type
configuration, and each kind of setup that they describe is a setup configuration (#498). The files are in
[examples/](examples/); [examples/catalogue.json](examples/catalogue.json) lists them all, and the seed script
`TestProcessingAgent/scripts/seed-its3.mjs` (#499) reads it to put them into a database
([The simulated setup](#the-simulated-setup)):

- `family`: `ITS3`.
- `setup`: `name` (the default name of the setup: `ITS3 simulated setup`), `configurationName` (`{setup}: {name}`: the
  name of a setup configuration is unique in the whole database, so it is built from the name of the setup), and
  `configurations`, each with `name`, `file`, `default` (true for one) and `note`.
- `testTypes`: each with `name` (the test type of the database), `familyTestType` (`Sequence` or `SingleTest`) and
  `configurations`, each with `name`, `file`, `setupConfiguration` (the setup configuration that its tests use: the one
  that its file of today used) and `note` (what the test does, and the line of today that it replaces).
- `standinCases` (#499): `about` and `testTypes` (the same form), the test type "ITS3 stand-in cases" with the cases of
  the stand-in, **for a simulated setup only**; only `seed-its3.mjs --with-standin-cases` reads it
  ([The simulated setup](#the-simulated-setup)).

Five setup configurations of the one setup: "Vertical card, SMU" (the default, `setup-config.json5`), "Vertical card,
power supply", "DME with scope, power supply", "DME with scope, SMU" and "Vertical card, impedance". Eight test types
with sixteen configurations: "ITS3 wafer primary", "ITS3 wafer tile", "ITS3 ADC", "ITS3 HS channels", "ITS3 PRBS" and
"ITS3 SBB crosstalk" of `Sequence`; "ITS3 HS channel pattern" and "ITS3 impedance" of `SingleTest`. Every name has at
most 100 characters (the columns of the database). Each document has comments that name the line of today that it
replaces.

- Every setup configuration has `fpga.alwaysProgram: true`, as a real setup starts
  ([The FPGA](#the-fpga-and-what-the-tool-remembers)), the firmware files of version 2.15.0, and the DAQ. **The address
  of the scope is an example.** The time limits are generous guesses: the ITS3 team sets the real ones.
- **A configuration of the database cannot be changed or deleted.** A real setup is seeded from a copy of the
  catalogue with its real values, after each document was tried at the bench.
- `tests/test_catalogue.py` holds, written down apart from the catalogue, the line of today of each configuration, the
  setup configuration of the file of today that holds it, and what that file gives the command lines (`-p`, `-o`, the
  test system, `set_daq.py -s`, the FPGA setup, the trigger words, the scope). The catalogue must give each test
  configuration that setup configuration. Then the test runs each of the sixteen with `its3tool --mock run`, with the
  setup configuration that the catalogue names, the two documents as the texts that the database keeps, and checks that
  the programs of the stand-in get the command lines of today word for word (with the paths of the stand-in and a chip
  of the tests). It also checks that the stand-in has every file that a document names, and that no file of
  `examples/` and no page holds a value of a laboratory, by its form (the test names the forms it cannot find).

**The page for the ITS3 team**, [docs/from-the-script.md](docs/from-the-script.md), takes a person from a config file of
today to these documents: every key of today's file and where it went, one file rewritten, how to try a document at the
bench (`its3tool --config <local file> run <script file>`), how to add a sequence or a setup configuration, and what is
still open.

## The steps of a test

One request runs one program on one chip: `RunSequence` for `Sequence`, `RunTest` for `SingleTest`. The steps are
the same for both (`its3tool/steps.py`), and keep the order of today's script for one chip. Today, for each chip, the
script runs `set_daq.py` while the test system firmware is loaded; a step that needs the link test firmware loads it
just before its program; after the chip the test system firmware is loaded again. One test of the tool keeps that
order, **without the restore** (D11): the next test asks for what it needs.

1. **The checks** above. A refusal means: nothing ran.
   **The files of a content form** are written into the output folder.
   **The environment of the programs**: what `source setup.sh load` of the tree leaves, as today's script takes it.
   The tool runs `bash` with a fixed script text and the paths as its arguments, in the tree as its working folder,
   with a time limit of 60 s; the output of `setup.sh` goes into `environment.log`. The environment itself is captured
   into a temporary file made for the user of the tool only (mode 0600, in the temporary folder of the system), read,
   and deleted on every way out. **It is never logged and never written into the output folder**: it may hold secrets
   of the computer. A failure, an empty environment, or one without `PATH`: `ERROR`, `setup.sh load failed (exit code
   <n>): see environment.log`, and nothing else runs. Every later program gets this environment.
   **The version of the tree**, for the summary: `git rev-parse HEAD` and `git status --porcelain
   --untracked-files=no` in the tree, with `GIT_OPTIONAL_LOCKS=0` (the tool does not touch the index of a tree that a
   person works in) and a time limit of 10 s. No git, no checkout, or a failure: `null`. Under `--mock` it is `null`
   and git does not run: the stand-in has no version (from a checkout of this repository git would find the commit of
   SVTSW around it).
2. **The clean-up of the tool is registered**, before anything touches the setup. From here on the test "touched the
   setup": an end that is not normal runs [the safe state](#the-safe-state).
3. **The FPGA, test system firmware**: loaded when the memory of the tool says that another firmware is loaded, or
   says nothing ([The FPGA](#the-fpga-and-what-the-tool-remembers)). Skipped when the setup configuration has
   `fpga: null`. Progress: `Programming the FPGA: mosaix_test_system-v2.15.0.bit`.
4. **The DAQ**: `set_daq.py`, while the test system firmware is loaded ([The DAQ](#the-daq-and-its-status-file)).
   Skipped when `daq.prepare` is false. Progress: `Preparing the DAQ`.
5. **The FPGA, link test firmware**: loaded when the test has `firmware: "linkTest"`. Skipped when `fpga` is `null`.
6. **The status file of the DAQ** is removed, when `daq.removeStatusFile` is true.
7. **The program**: `./<buildDir>/RunSequence <sequence> <testSystem> -c <chip> [-p <profile>] -o <output>
   [--option ...]`, or `./<buildDir>/RunTest <test> <testSystem> -c <chip> [-p <profile>] -o <output>`, the commands
   of today's script, in the tree, with the environment of step 1, the time limit of the test and the stop times of the
   local file. A file of the tree is given by its path inside the tree; a content file by its absolute path. For
   example:

   ```text
   ./build/RunSequence Configs/SequenceConfigs/wafer_tile_seq.json5 Configs/SetupConfigs/Probe/ts_mit_vertical.json5 -c CHIP-0001 -p smu -o staging --reset-tile-status
   ./build/RunTest Configs/TestConfigs/ImpedanceMeasurement/float.json5 Configs/SetupConfigs/Probe/ts_mit_vertical.json5 -c CHIP-0001 -o staging
   ```

   **Its output**: every line that does not start with `LIVE` goes into `RunSequence.log` or `RunTest.log` (today's
   script drops the `LIVE` lines from its log too). The newest line of any kind, cut to 200 characters, is the progress
   message: no step and no percent, the programs are not known to print them (question 6 of #472). Then **the
   outcome** (below).
   **The scope capture**, when the test has `scopeCapture: true`, starts right before the program, in a thread of its
   own, and the clean-up ends it ([The scope](#the-scope)).

So a link test costs two FPGA loads, as today: the test system firmware before `set_daq.py`, then the link test
firmware (and the next test system test loads the test system firmware again, where today's script restored it after
the chip). Whether `set_daq.py` could run with the link test firmware is question 4 of #472: the order stays the one of
the script until the ITS3 team says otherwise. A link test with `daq.prepare: false` still loads the test system
firmware first, as the order says.

**A step that fails** ends the test with `ERROR`, with the message of the step; the later steps do not run; the
clean-up runs. **An abort, the time limit or Ctrl+C** ends the program of its step with the stop plan of the kit: the
interrupt to its process group, then after `interruptSeconds` the terminate, then after `terminateSeconds` the kill.
**A signal to the tool** (`SIGTERM` from the agent, `SIGHUP`) takes the kit's short way: the terminate, 2 s, then the
kill. The test is `CANCELLED` (the time limit: `ERROR`). `abortGraceSeconds` of both test types is 180. When a program
of a step ends, the kit ends what it left in its process group: `setup.sh`, `program_mts.py` and `set_daq.py` must not
leave a process running that the next step needs (to confirm at the bench).

## The FPGA, and what the tool remembers

`./program_mts.py <fpga.programSetup> <firmwareDir>/<file> [--no-spi]`, the command of today's script, with the working
folder `fpgaProgramDir`, the environment of the programs, a time limit of 600 s and the stop times of the local file.
Its output goes into `program_mts.log` (both loads of a link test, in order). A load that fails: `ERROR`, `The FPGA
could not be programmed with <file> (exit code <n>): see program_mts.log` (or `program_mts.py ran longer than 600 s and
was ended`).

**The memory.** The tool remembers which firmware it loaded, in `<stateDir>/fpga.json` of the local file: the file name
of the firmware, its size and its change time (ctime: it changes also when the file is replaced, or copied with its
modification time kept), `programSetup`, `noSpi`, when it was loaded, and the boot id of the computer
(`/proc/sys/kernel/random/boot_id`). It loads a firmware when the memory is missing or cannot be read, when any of
these values differs from what the test needs now (another file, a file that was built or copied again, another
`programSetup` or `noSpi`, a restart of the computer), or when `fpga.alwaysProgram` is true. The memory is **deleted
before a load and written after a load that worked**, so a load that failed or was cut (an abort, a signal, Ctrl+C)
leaves "not known", and the next test loads. **It is also deleted before the safe state command runs**: the safe state
may switch the test system or the FPGA board off (with `safeState.after: always` that is after every test, so every
test loads). It is written whole or not at all (a new file beside it, then renamed), and a memory that cannot be
written is a `WARNING`, never the failure of a test whose load worked. It is read only when it is a regular file of at
most 4 KiB (a link is not followed: "it is a link"; a FIFO is not waited for); anything else, and anything that cannot
be parsed, is "not known". A memory that is there and cannot be deleted before a load is an `ERROR` (`The FPGA was not programmed: the
memory of the tool <path> cannot be deleted ...`): it would hide a load that failed. **Without `stateDir` the tool has
no memory**, and loads the firmware in every test (so does `--mock`).

**The memory is a shortcut that is safe to lose, and it can be wrong.** It knows only the loads of this tool. It does
not know of:

- a firmware that another program loaded: today's script, which runs on the same computer, or a person with
  `program_mts.py`;
- a power cycle of the test system (or of the FPGA board) without a restart of the computer: the boot id is the one of
  the computer;
- a safe state that does not come from the tool: a person who switches the setup off by hand (the safe state step of
  the tool deletes the memory before its command, whatever the command does to the FPGA);
- anything that changed the FPGA between two tests.

Then the tool skips a load that was needed, and the program runs with the wrong firmware. **The two ways out**: set
`fpga.alwaysProgram: true` in the setup configuration (the tool loads in every test), or delete `<stateDir>/fpga.json`
after you changed the FPGA by hand (the next test loads). **The documents of a real setup start with
`alwaysProgram: true`**, until the ITS3 team has answered question 4 of #472 (can the loaded firmware be read from the
FPGA, and how long does a load take?).

The summary has `fpga: {"loaded": [<the files loaded in this test, in order>], "now": <the file that is loaded now, or
null when not known>}` (null also after the safe state ran).

## The DAQ, and its status file

`<python> utility_scripts/set_daq.py <testSystem> -s <power.daqProfile>`, the command of today's config files, in the
tree as its working folder, with the environment of the programs, a time limit of 600 s and the stop times of the local
file; its output goes into `set_daq.log`. `<python>` is the key of the local file. A failure: `ERROR`, `The DAQ could
not be prepared (set_daq.py, exit code <n>): see set_daq.log`.

**The status file.** With `daq.removeStatusFile: true` the tool deletes `<mosaixRoot>/<daqStatusFile>` before the
program (step 6), as today's script does before every step. A file that is not there is fine; a removal that fails is
a `WARNING` in the log, as today, and the test goes on. The document says whether; **the local file says which file**:
a document of the database cannot name a file that the tool deletes, and the tree is the one that today's measurements
use.

## Test type SingleTest

As `Sequence`, with `RunTest`. Today's script judges a `RunTest` only by its exit code, and whether `RunTest` prints a
result line is not known (question 5 of #472). So a result line decides, as for `Sequence` (the same line); without
one, the exit code 0 is a `SUCCESS` with the message `<name> on <chip> (RunTest gave no result line: exit code 0)`, and
another exit code is an `ERROR`, `RunTest ended with exit code <n> and without a result line: see RunTest.log`.

## The safe state

**What must happen so that the chip and the setup are safe after a broken test is not known here** (question 1 of
#472: which program switches the power off?). The tool gives it a place, and the ITS3 team fills it in without a change
of the code: `safeState` of the local file, a command of the computer (never of a document, D7).

- **When it runs.** After every end of a test that touched the setup (from step 2) and did not end in the normal way:
  an abort, the time limit, a step that failed, a program that ended without what the table of the outcome needs (no
  result line, a word that the tool does not know; for `SingleTest` an exit code that is not 0), a program that could
  not be started, an exception of the tool, Ctrl+C, a signal to the tool. **A normal end**: the program ended by
  itself, and the table gave its status from a result line (any of the four words, also `FAILURE`), or for
  `SingleTest` from the exit code 0. With `after: always` it runs after every test that touched the setup. A test that
  was refused at its checks, or ended before step 2 (`setup.sh load` failed), runs nothing.
- **How it runs.** `safeState.command` in the tree as its working folder (a name without `/` is looked for on the
  `PATH` of the environment of the programs, a relative path in the tree, an absolute path as it is), with the
  environment of the programs, with its time limit `timeoutSeconds` and a short stop plan (the interrupt, 5 s, the
  terminate, 5 s, the kill). Its output goes into `safe_state.log`, which the tool writes itself: a log that cannot be
  opened or written (a full disk) is one `WARNING`, and the lines go on to the log of the tool at DEBUG; it never stops
  the command. It runs after the program of the test has ended, in the one clean-up function of the tool: after the
  stop of the scope capture, and before the wait for it ([The scope](#the-scope)).
- **An abort does not cut it.** In the clean-up the kit does not look at the abort: the command runs to its end, also
  when the abort was asked; only its time limit ends a command that hangs. The whole end after an abort fits in
  `abortGraceSeconds` (180 s): the stop of the program, then the safe state, at most 120 s together (the check of the
  local file), and at most 24.5 s more: the safe state's own stop (5 s, 5 s), the kit's waits after the two kills (5 s
  each) and for the two pipes (2 s each), and the wait of the progress interval (0.5 s); then the wait for the scope
  capture, at most 30 s after an abort. About 174.5 s at most.
- **Before it**, the tool deletes the memory of the loaded firmware (the next test loads), and waits out its progress
  interval (0.5 s), so that the host sees `Bringing the setup into its safe state (safeState of the local file)` at
  once, while the command runs. Nothing of this can stop the safe state: a failure (a progress line that cannot be
  printed because Ctrl+C also ended a `| tee`, a memory that cannot be deleted, a log that cannot be written) is a
  `WARNING`, and the command runs.
- **Ctrl+C and a signal to the tool do cut it.** A Ctrl+C while it runs ends it with its stop plan; a signal to the
  tool (`SIGTERM` from the agent when it stops, a `SIGHUP`) ends it by the kit's short way (the terminate, 2 s, the
  kill), and the tool then ends. A signal or a Ctrl+C that came during the program does not: the safe state then runs to
  its end, and the tool ends after it. But the agent kills a tool 10 s after its `SIGTERM`: a safe state that needs
  more is cut then too. **For a person at the setup this means: after an end by a signal, or a second Ctrl+C, look at
  `safeState` in `result.json` and at `safe_state.log`. When it is not `done`, the setup is as the programs left it:
  bring it into its safe state by hand** (the command of the local file, or what the team does today), before the next
  test.
- **What the summary says**: `safeState` is `"not needed"` (a normal end with `after: abnormal`, or an end before the
  setup was touched), `"done"`, `"failed"` (the command ended with another exit code, ran into its time limit, could
  not be started, or was cut), or `"not set"`. A failure also goes into `cleanupErrors` of the reply, for example `The
  safe state step failed (exit code 3): see safe_state.log`; the result status of the test stays the one of the test.
- **Without the key** (and not under `--mock`), after an end that was not normal: one `WARNING` in the log, `No safe
  state step is set (safeState of the local file): the setup is as the programs left it`, and `"not set"` in the
  summary. **For a person at the setup, `"not set"` means: nobody told this computer how to make the setup safe.** The
  power of the chip may still be on, the program may have stopped in the middle of a step. Look at the setup before the
  next test, and ask the ITS3 team for the command of `safeState`.

## The scope

A test can capture waveforms with the oscilloscope of the setup while its program drives a pattern, as today's script
does it. The capture code of today (`ITS3TestAgent/oscilloscope/`) is a part of the tool, copied into
`its3tool/scope/` ([progress.md](docs/poc/progress.md) lists every change); the scope and its settings come from the
setup configuration (`scope`); a test asks for the capture with `scopeCapture: true` in its test type configuration.
**Nobody here has a scope**: the tool is checked with the stand-in and with the dry run of the capture code, which
never opens an instrument.

### The key `scope` of the setup configuration

[examples/setup-config-scope.json5](examples/setup-config-scope.json5) has one:

```json5
scope: {
  model: "labmaster_mcm",
  address: "TCPIP0::192.0.2.30::inst0::INSTR",
  settings: { channel: "C4", trigger_source: "C3", sample_rate_sps: 8.0e10 },
  points: 1000000,
  preCaptureDelaySeconds: 3,
}
```

| Key | Type | Meaning and check |
|---|---|---|
| `model` | text, required | `labmaster_mcm` (Teledyne LeCroy LabMaster MCM Zi-A / 10-36Zi-A) or `dsa91204a` (Keysight/Agilent DSA91204A): the driver |
| `address` | text, required | The VISA address of the scope: **a network address only**, in the forms that pyvisa takes: `TCPIP<n>::<host>[::<device>][::INSTR]` (VXI-11 or HiSLIP: `::inst0::INSTR`, `::hislip0::INSTR`, `::hislip0,4880::INSTR`) or `TCPIP<n>::<host>::<port>::SOCKET` (`::5025::SOCKET`). `<host>`: an IPv4 address, or a host name of labels of ASCII letters, digits and `-`; `INSTR` and `SOCKET` in upper case; at most 255 characters. The local computer (`localhost`, `127.0.0.1`) is taken. Another kind of address (a serial port `ASRL...`, a USB device `USB...`, `GPIB...`, `VICP...`) is refused: a document of the database must not make the tool open a device of the computer |
| `settings` | object, default `{}` | The settings of the scope, **with the keys of today's scope file as they are** (`channel`, `channels`, `trigger_source`, `sample_rate_sps`, `math_enable`, ...), laid over the defaults of the model. `visa_address` and `output_dir` are refused here: the tool sets them. The tool passes the rest on as it is: only a scope can check it |
| `points` | whole number, -1 to 1,000,000,000, default -1 | -1: `acquire_points` of the settings; 0: all points |
| `preCaptureDelaySeconds` | number, 0 to 600, default 0 | The wait after a drive starts, before the acquisition (the link settles). Not in a dry run |
| `timeoutSeconds` | number, 1 to 172,800, default 3600 | The longest time the capture watches |
| `joinTimeoutSeconds` | number, 1 to 120, default 120 | How long the tool waits for a capture that still runs after the program ended in the normal way |
| `connectAttempts`, `connectBackoffSeconds` | whole number 1 to 10, default 3; number 0 to 60, default 1 | The tries of the first connection to the scope, and the wait between them |
| `skipSetup` | boolean, default false | Capture with the settings that the scope has (no set-up of the channels, the trigger, the acquisition) |
| `dryRun` | boolean, default false | Never open the scope: log what would be captured, and write one `.DRYRUN.txt` file per drive |

An unknown key inside `scope` is refused (400), and so is a wrong type, for every test of the setup. A test with
`scopeCapture: true` on a setup whose `scope` is `null`: 400. **The defaults of a model** are the values of today's two
scope files, kept in the package as Python data (`its3tool/scope/models.py`);
[examples/scope-settings-labmaster-mcm.json5](examples/scope-settings-labmaster-mcm.json5) and
[examples/scope-settings-dsa91204a.json5](examples/scope-settings-dsa91204a.json5) show each as a whole `scope`, with
every key of its settings and what it means, and an example address. A setup configuration names only the keys of
`settings` that differ.

### What a capture does

1. **Before the program** (after the steps that prepare the setup): the settings are written into the output folder
   (`scope-settings.json`: the defaults of the model, `settings` over them, `visa_address` from `address`, `output_dir`
   the folder `scope/` of the output folder), and the capture starts in a thread of its own, with the name of the chip
   as its label and the time limit `timeoutSeconds`.
2. **While the program runs** the capture watches the status file of the program. When the program drives a pattern
   (the state `driving`, with a fresh heartbeat), the capture takes one acquisition, then makes the stop file, so that
   the drive ends early: as today. In the mode one by one (`TEST_ONE_BY_ONE`) each channel is a drive of its own, so one
   capture per channel; in broadcast one capture for the one drive; in a scan one per point.
3. **What an acquisition exports** (the settings, as today): `channel` alone (the default); `channels: ["C3", "C4"]`:
   both raw channels from one trigger event; `math_enable: true`: the math trace `math_channel` (`F1 = C3 - C4`), and
   with `math_save_sources` the two raw channels too (LabMaster only). Each trace is a CSV file in `scope/`, named after
   the chip, the test type, the pattern, the channel (a scan point), the time, and a suffix per trace when there are
   several: `CHIP-0001_HsChannelPattern_PRBS31_HsChannel_HSCHA_3_20261220_130243_F1.csv`. The combination is checked
   when the capture starts (a driver that cannot do it fails at once, not in the middle). At 80 GSa/s the LabMaster
   takes at most 2 active channels.
4. **The end**, in the one clean-up function of the tool, in this order: **the capture is told to stop**, without a
   wait; **the safe state** step, when it is due ([The safe state](#the-safe-state)); **then the tool waits for the
   capture**: `joinTimeoutSeconds` after a normal end, **at most 30 s after any other end** (an abort, the time limit, a
   failure), and not at all after Ctrl+C or a signal to the tool (the tool must end; the agent kills it 10 s after its
   `SIGTERM`). An abort that comes while the tool waits after a normal end cuts the wait to 30 s from the abort. So an
   abort is never held up by a capture, and the safe state never waits behind it. A capture that has not ended by then
   is left: its thread ends with the tool, and the summary says so. Nothing of the scope can stop or hold up the safe
   state: each part of it is in its own `try`, and a failure is a `WARNING`.
5. **A failure of the capture never changes the outcome of the test**, as today: it is logged, and it is in the summary.

The summary gets `scope` (`null` for a test without the capture):

```json
"scope": {"captures": 2, "sawDriving": true, "ended": "caller_stopped", "dryRun": false, "error": null}
```

`captures`: the acquisitions taken. `sawDriving`: whether the program drove a pattern (`null`: not known, the capture
did not end). `ended`: how the capture ended, in the words of the capture code: `caller_stopped` (the tool told it to
stop after the program: the normal case), `timeout` (it ran into `timeoutSeconds`), or `null` (it failed, or did not end
in its wait). `dryRun`: true for a dry run. `error`: what went wrong, or `null`: the exception that ended the capture,
else its first ERROR line (`scope: could not connect to ...`, `scope: capture failed for generation ...`), or that the
capture did not end in its wait (`The scope capture did not end within 30 s of the wait after the test: it was left, and
ends with the tool`; the wait starts after the safe state; `... within 30 s of the abort` when an abort cut it; `The
scope capture was not waited for (Ctrl+C or a signal to the tool): ...`). Ctrl+C or a signal during the wait ends the
wait at once: the summary then says that the capture was left.

### The dry run, and `--mock`

With `dryRun: true` the capture never loads a driver and never opens the scope: it logs what it would capture and writes
one `<chip>_<test type>_<pattern>_<channel>_<time>.DRYRUN.txt` per drive into `scope/`. **With `--mock` the capture is
always a dry run**, whatever the document says. A real capture needs `pyvisa` and `pyvisa-py`, the extra `scope` of the
package: they are imported only when a real capture starts (only the drivers of `its3tool/scope/scopes/` import
`pyvisa`), and without them the checks refuse a real capture (409).

### The handshake files: one capture on a computer at a time

The test programs publish their state in two fixed files: `/tmp/mosaix_scope_mode.json` (the status, written by the
program) and `/tmp/mosaix_scope_mode.stop` (made by the capture to end a drive). So **one capture runs on a computer at
a time**; a setup runs one test at a time, so that holds for the tool. Do not run today's script with a scope test on
the same computer while the tool runs one. **Under `--mock` and in the tests** the two files are files of the output
folder, and the stand-in gets their paths in `ITS3_STANDIN_SCOPE_STATUS_FILE` and `ITS3_STANDIN_SCOPE_STOP_FILE`: two
simulated setups on one computer do not see each other's files.

### What a person sets up once on the computer of a setup

- **The extra `scope`** in the environment of the tool: `python -m pip install -e ".[scope]"` (or the wheel with
  `[scope]`).
- **The network adapter of the scope.** Today's script can set the address of the network adapter of the scope with
  `sudo` (`scope_network.py`). The tool does not, and its local file has no key for it: a tool that the agent runs does
  not change the network of the computer. Give the adapter that the scope is cabled to a fixed address in the network of
  the scope, once, with the tools of the system (NetworkManager, for example), so that it stays after a restart. The
  capture checks it before a real capture (`preflight_network`), and logs one `WARNING` when no local address is in the
  network (a /24) of a private address of the scope: then VISA would only time out.

**The one exception to the rule of `TestTools/README.md`** ("a test starts a program with `run_program`"):
`preflight_network` of the copied capture code runs `ip -o -4 addr show` with `subprocess`, with a time limit of 3 s, in
the thread of the capture, before a real capture. It is a short question to the system, not a program of the test, and
it stays as it is in the capture code of today.

## The outcome

D13: the line `Overall result: <X>` of the program gives the result status. With several, the last one counts.

| What happened | `resultStatus` | Message |
|---|---|---|
| A result line with `SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE` or `ERROR` | that status | `<the file name of the sequence or the test, without its ending> on <chip>` (`sequence` or `test` for a content form); with `(exit code <n>)` or `(signal <n>)` when the program did not end with 0 |
| A result line with another word | `ERROR` | `RunSequence reported the result "<word>", which the tool does not know` (`RunTest ...`) |
| `SingleTest`: no result line, exit code 0 | `SUCCESS` | `<name> on <chip> (RunTest gave no result line: exit code 0)` |
| No result line (`SingleTest`: and an exit code that is not 0) | `ERROR` | `RunSequence ended with exit code <n> and without a result line: see RunSequence.log`, or `RunSequence was ended by signal <n> and without a result line: ...` (`RunTest ...: see RunTest.log`) |
| The time limit | `ERROR` | `RunSequence ran longer than <n> minutes and was ended` |
| An abort | `CANCELLED` | `RunSequence was ended` (`setup.sh load was ended`, `program_mts.py was ended`, `set_daq.py was ended` in the earlier steps) |
| Ctrl+C or a signal to the tool | `CANCELLED`, in `result.json` | `the tool was stopped`; the tool then ends |
| `setup.sh load` failed | `ERROR` | `setup.sh load failed (exit code <n>): see environment.log` |
| A load of the FPGA failed | `ERROR` | `The FPGA could not be programmed with <file> (exit code <n>): see program_mts.log` |
| `set_daq.py` failed | `ERROR` | `The DAQ could not be prepared (set_daq.py, exit code <n>): see set_daq.log` |
| The program cannot be started | `ERROR` | The text of the kit, for example `RunSequence: cannot start <path>: Exec format error` |

The summary (`result.json` and the reply), filled as soon as each part is known, so that an aborted test reports what
it has:

```json
{
  "program": "RunSequence",
  "description": "Configs/SequenceConfigs/wafer_primary_seq.json5",
  "chip": "CHIP-0001",
  "exitCode": 0,
  "signal": null,
  "reportedResult": "SUCCESS",
  "resultFolder": "2026-12-20_10-00-00_CHIP-0001_WaferPrimaryTestingSequence",
  "seconds": 2.03,
  "stoppedWith": null,
  "stopSeconds": null,
  "versions": {"mosaixTest": {"commit": "<the commit of the tree>", "dirty": false}},
  "fpga": {"loaded": ["mosaix_test_system-v2.15.0.bit"], "now": "mosaix_test_system-v2.15.0.bit"},
  "safeState": "not needed",
  "scope": null
}
```

`program` is `RunSequence` or `RunTest`. `description` is the tree path, or `content`. `resultFolder` is the word after
`Output directory (chip 0):` that the program printed, or `null`: **the results stay where the programs write them**
(D16). `exitCode`, `signal`, `seconds`, `stoppedWith` (`interrupt`, `terminate`, `kill`) and `stopSeconds` are those of
the program of step 7, and say how the tool stopped it after an abort or a time limit. `fpga` and `safeState`: above.
`scope`: `null` for a test without the scope capture, else what the capture did ([The scope](#the-scope)).

## The files of a run

Each run writes into its output folder (`outputDir`), which must be new or empty:

| File | What |
|---|---|
| `RunSequence.log`, `RunTest.log` | Every line of the program but the `LIVE` lines, without ANSI colours, UTF-8, `\n` line ends. After an abort or the time limit it also has what the program prints while it is stopped (`Interrupted`). **After Ctrl+C or a signal to the tool it does not**: the kit stops calling the tool for each line then, so those lines go only to the log of the tool at DEBUG (its log file in `run`, `shell` and `call`; under an agent, which runs `--no-log-file` at INFO, they are lost) |
| `environment.log` | The output of `setup.sh load` (not the environment) |
| `program_mts.log` | The output of `program_mts.py`, of every load of the test (only when the tool loaded a firmware) |
| `set_daq.log` | The output of `set_daq.py` (only when it ran) |
| `safe_state.log` | The output of the safe state command (only when it ran and printed a line, and the file could be written: else a `WARNING`, and the lines are only in the log of the tool) |
| `test-system.json5`, `sequence.json5`, `test.json5` | The descriptions given as content, as JSON (only for a content form) |
| `scope-settings.json`, `scope/` | The settings of the scope capture, and its files: a `.csv` per trace of each acquisition, or a `.DRYRUN.txt` per drive (only for a test with `scopeCapture`) |
| `mosaix_scope_mode.json`, `mosaix_scope_mode.stop` | The two files of the handshake of the scope, under `--mock` and in the tests only (a real setup uses the fixed paths in `/tmp`) |
| `result.json` | Written by the kit for every test that started: the reply data, the tool, the device, `meta`, both documents |

## Try it with `--mock`

All commands from `TestTools/ITS3`. `--mock` runs the stand-in tree of the package: no local file, no hardware.
`python -m its3tool` is the same as `its3tool`.

**run**: [examples/run-sequence.yaml](examples/run-sequence.yaml) runs `wafer_primary_seq` on the device `CHIP-0001`
(about 2 s) and writes into `out/sequence` (git ignores `out/`): the FPGA with the test system firmware, `set_daq.py`,
the status file, `RunSequence`. [examples/run-single-test.yaml](examples/run-single-test.yaml) runs `RunTest` with
the impedance test `float`, without `-p` and with `set_daq.py -s imp`, as the impedance tests of today, into
`out/single-test`:

```text
$ its3tool --mock run examples/run-sequence.yaml
[1/1] RunTest
progress: {"message": "setup.sh load: the environment of the test programs"}
progress: {"message": "LIVE step 1 of 4: 75%"}
...
OK Sequence SUCCESS: wafer_primary_seq on CHIP-0001
{ ... the reply data ... }

$ its3tool --mock run examples/run-single-test.yaml
...
OK SingleTest SUCCESS: float on CHIP-0001 (RunTest gave no result line: exit code 0)
```

[examples/run-scope-test.yaml](examples/run-scope-test.yaml) runs the link test `wafer_prbs_txvdd_sweep_scope` with
the scope capture (about 4 s) into `out/scope-test`: the two loads of the FPGA, `set_daq.py`, `RunSequence`, which
drives two channels one by one, and the capture, a dry run under `--mock`. `out/scope-test/scope/` then has one
`.DRYRUN.txt` file per drive, and the summary `"scope": {"captures": 2, "sawDriving": true, "ended": "caller_stopped",
"dryRun": true, "error": null}`:

```text
$ its3tool --mock run examples/run-scope-test.yaml
...
OK Sequence SUCCESS: wafer_prbs_txvdd_sweep_scope on CHIP-0001
$ ls out/scope-test/scope
CHIP-0001_HsChannelPattern_PRBS31_HsChannel_HSCHA_0_20261220_100003.DRYRUN.txt
CHIP-0001_HsChannelPattern_PRBS31_HsChannel_HSCHA_3_20261220_100003.DRYRUN.txt
```

Every run needs its own folder: remove `out/sequence`, `out/single-test` and `out/scope-test` before a second run.
Every document of [the catalogue](#the-tests-of-today-the-catalogue) runs the same way: a script file with its text and
the text of its setup configuration ([docs/from-the-script.md](docs/from-the-script.md), "Try a document at the bench").

**shell**: type the commands; a document is one word, in quotes:

```text
$ its3tool --mock shell
its3-tool 0.1.0: type help for the commands, exit to end.
its3tool> RunTest testType=Sequence testConfig='{sequence: "Configs/SequenceConfigs/wafer_tile_seq_min.json5", options: ["reset-tile-status"], timeoutMinutes: 30}' setupConfig='{testSystem: "Configs/SetupConfigs/Probe/ts_mit_vertical.json5", output: "staging", power: {profile: "smu"}, daq: {prepare: false, removeStatusFile: false}}' dut='{"name": "CHIP-0001"}' outputDir=out/shell-sequence
OK Sequence SUCCESS: wafer_tile_seq_min on CHIP-0001
```

**call**: one command, its reply as one JSON line, with the setup configuration as the JSON5 text of the example file
(the FPGA and the DAQ steps), and a sequence of the stand-in that ends without a result line: the safe state of the
stand-in runs after it (`safe_state.log`, `"safeState": "done"`):

```sh
its3tool --mock call --no-log-file RunTest testType=Sequence \
  testConfig='{"sequence": "Configs/SequenceConfigs/standin_no_result_line.json5", "timeoutMinutes": 30}' \
  setupConfig="$(cat examples/setup-config.json5)" dut='{"name": "CHIP-0001"}' outputDir=out/call-sequence
```

**serve**: the JSON lines of the contract, as the agent of a setup runs the tool.

## The stand-in

[its3tool/standin/](its3tool/standin/README.md) has the names and the layout of the real tree:

```text
standin/mosaix_test/
  setup.sh                                  source setup.sh load: the environment of the programs
  build/RunSequence, build/RunTest          Python scripts (standard library, Python 3.9), executable
  utility_scripts/set_daq.py                the script of the DAQ
  utility_scripts/standin_safe_state.py     the safe state of a mocked tool (not a script of the ITS3 tree)
  bin/                                      the folder that setup.sh puts first on the PATH
  Configs/SequenceConfigs/*.json5           the sequences of today by their names, and the cases of the tests
  Configs/TestConfigs/HsChannel/, ImpedanceMeasurement/   the tests of today for RunTest
  Configs/SetupConfigs/Probe/ts_mit_vertical.json5, ts_mit_vertical_DME.json5
standin/fx3_tools/program_mts.py            the FPGA programmer (fpgaProgramDir under --mock)
standin/firmware/                           mosaix_test_system-v2.15.0.bit, mosaix_link_test-v2.15.0.bit: a few bytes each
```

- **`setup.sh load`** sets `ITS3_STANDIN_LOADED=1`, puts `bin/` first on the `PATH`, exports one value with a line
  break, and changes the arguments of the shell that sources it (`shift`, `set --`), as a real script of this kind
  may. Another word: a usage line, exit 1.
- **`RunSequence <sequence> <test system> -c <chip> [-p <profile>] -o <output> [--reset-tile-status]
  [--reset-hs-status]`**: another option, a missing one or one given twice is a usage line and the exit code 2. It
  refuses to run when `setup.sh load` did not run. It prints a start line with its arguments, a line for each step, and
  between them `LIVE` lines that end with `\r`, some with ANSI colours; at the end the two lines that the helper of
  today's script reads:

  ```text
  2026-12-20 10:00:03 [SUMMARY] TestSequence: Overall result: SUCCESS
  2026-12-20 10:00:03 [SUMMARY] TestSequence: Output directory (chip 0): 2026-12-20_10-00-00_CHIP-0001_WaferPrimaryTestingSequence
  ```

  The helper of today's script knows only `SUMMARY` somewhere in such a line before `TestSequence: Overall result:
  <word>` or `TestSequence: Output directory (chip 0): <name>`; the time, the brackets and every other line are made
  up. On the interrupt it prints `Interrupted` and ends with 130.
- **A sequence file says how the run goes**, in its block `standin`: `name` (the folder name of the sequence), `steps`,
  `stepSeconds`, `result` (`SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE`, `ERROR`, or another word), `exitCode`,
  `resultLine` (false: no result line), `hangAtStep`, `crashAtStep` (it ends with `SIGSEGV`, without a core file),
  `ignoreInterrupt`, `ignoreTerminate`, `child` (`withOutput` or `withoutOutput`: it starts a child process that sleeps
  an hour and ignores the interrupt and the terminate). Without the block: three short steps and `SUCCESS`.
- **The scope mode** (#497): with `scope: {mode, channels, pattern, driveSeconds, scanPoints}` in its block, the program
  plays the side of a test program in the handshake of the scope after its steps, with the logic of
  `its3tool/scope/scope_mode_sim.py` (copied into each program: they never import the package). `mode`: `one_by_one`
  (the default: one drive per channel) or `broadcast` (one drive of all channels); `scanPoints`: one drive per scan
  point on the first channel. Each drive writes `driving` into the status file (with the channels, the pattern, its
  process id, the start and a heartbeat every 0.5 s), and ends at the stop file or after `driveSeconds` (default 10);
  the last one writes `done`. The two files are those of `ITS3_STANDIN_SCOPE_STATUS_FILE` and
  `ITS3_STANDIN_SCOPE_STOP_FILE`, which the tool gives under `--mock` and in the tests; without them it publishes
  nothing, and each drive runs its whole time (nobody stops it). The scope tests of today have such a block
  (`wafer_prbs_txvdd_sweep_scope`: two channels one by one; the two `HsChannel/..._scope_scan`: a scan of three points),
  each drive up to 5 s; the channels, the modes and the times are made up.
- **`RunTest <test> <test system> -c <chip> [-p <profile>] -o <output>`**: as `RunSequence`, without its two flags.
  Its block `standin` has the same keys, but **by default it prints no result line** and no result folder line (the
  cautious guess: question 5 of #472); `resultLine: true` prints both, the same lines as `RunSequence`. The tests of
  today (`HsChannel/pattern_prbs31_5gbps_scope_scan`, `HsChannel/pattern_prbs31_10gbps_scope_scan`,
  `ImpedanceMeasurement/float`, `ImpedanceMeasurement/common`) each run 1.5 s, with the exit code 0; the two scope
  scans then drive three points (above): about a second more with the capture, 15 s more without it.
- **`program_mts.py <setup> <firmware file> [--no-spi]`**: a firmware file that is not a file is a line on the error
  output and the exit code 1; else two lines and 0. On the interrupt: `Interrupted`, 130. It gets no description file,
  so a test tells it how to end with the variable `ITS3_STANDIN_PROGRAM_MTS` (a JSON object: `exitCode`, `seconds`,
  and `firmware`: only for that file).
- **`set_daq.py <test system> -s <profile>`**: two lines and 0. The block `standin` of the test system file tells it
  how to end (`setDaqExitCode`, `setDaqSeconds`). It writes the status file `.daq_status.json` into the tree **only when
  `ITS3_STANDIN_WRITE_DAQ_STATUS` is set**.
- **`standin_safe_state.py`**: a line, a short wait, `done`, and 0; the variable `ITS3_STANDIN_SAFE_STATE` (`exitCode`,
  `seconds`) tells it otherwise. It is the safe state of `--mock`, whatever `safeState` a file names, and the command
  of the example local file.
- **The sequences of today** (`wafer_primary_seq`, `wafer_tile_seq`, `wafer_tile_seq_min`, `wafer_tile_seq_hs_ladder`,
  `ADC_seq`, `wafer_hsch_seq`, `wafer_hsch_seq_nj_test`, `wafer_prbs_seq`, `wafer_prbs_txvdd_sweep_crosstalk`,
  `wafer_prbs_txvdd_sweep_scope`, `sbb_crosstalk_faultsearch`) each run 1.5 to 2.5 s to `SUCCESS` (and
  `wafer_prbs_txvdd_sweep_scope` then drives two channels: about a second more with the capture, 10 s more without it).
  **The cases of the tests** show every outcome: `standin_fails`, `standin_partial`, `standin_error`, `standin_hangs`
  (for an abort, a time limit or a signal), `standin_crashes`, `standin_no_result_line`, `standin_ignores_interrupt`,
  `standin_unknown_result`, `standin_exit_code`, `standin_leaves_child`. With `--mock`, name them in `sequence`, for
  example `Configs/SequenceConfigs/standin_fails.json5`.
- **For the tests**: when `ITS3_STANDIN_CALLS` names a file, every program of the stand-in appends one JSON line there
  (its name, its arguments, its working folder, whether the environment was loaded; `RunSequence` and `RunTest` also
  whether the status file of the DAQ is in their working folder, and the two files of the handshake of the scope that
  they got). When `ITS3_STANDIN_FPGA` names a file, it stands in
  for the FPGA: `program_mts.py` writes the firmware that it loaded into it, and every program records what it says.
  When `ITS3_STANDIN_RESULTS_DIR` names a folder, `RunSequence` and `RunTest` make their result folder there with a
  summary file. **Without such a variable a program of the stand-in writes nothing anywhere**: the tree may be
  read-only, and it may be a developer's checkout.

The stand-in is package data, never a Python package, so that its programs stay executable after an install (pip
compiles its `.py` files into a `__pycache__` of the install; they are never imported); its files keep `\n` line ends
on every checkout (`.gitattributes`).

## Under a host

The agent of the ITS3 setup runs the tool with its local file, and appends the mode:

```json
{"ITS3": ["its3tool", "--config", "/etc/svt/its3tool.yaml"]}
```

and `["its3tool", "--mock"]` for a simulated setup (D18). The agent appends `describe`, and `serve --no-log-file
--log-level <level> --abort-at-end-of-input`. A host gives an absolute `outputDir`. With a wrong local file `describe`
ends with the exit code 2, and the agent shows the tool as one that cannot run tests. When the reply of an abort has
not come after `abortGraceSeconds` (180 s) and 5 s more, the agent ends the tool (`SIGTERM`, 10 s, `SIGKILL`): the
check of the local file keeps the end of a test within that time.

### On a real setup

The agent of the ITS3 setup runs **on the computer of the setup, as a service of systemd**, not in the image of the
agent (the image has no test programs and no extra `scope`): the unit and the example of its environment file are in
`TestProcessingAgent/deploy/`, the install step by step in
[TestProcessingAgent/docs/runtime-and-deployment.md](../../TestProcessingAgent/docs/runtime-and-deployment.md#on-the-computer-of-a-setup-without-a-container)
(#500). For the tool this means:

- **Its own virtual environment** on that computer (for example `/opt/svt/its3tool`), with the kit, installed from a
  checkout (not editable), and with the extra `scope` on a setup with a scope. The agent runs it by its absolute path,
  with the local file: `{"ITS3": ["/opt/svt/its3tool/bin/its3tool", "--config", "/etc/svt/its3tool.yaml"]}`, in single
  quotes in the environment file of the service (systemd takes double quotes away).
- **The user of the service** runs it, and the programs: the user who runs the measurements today. It must reach the
  tree, the FPGA programmer and its device, the firmware folder, `stateDir`, the results folder of the agent and `/tmp`
  (the handshake files of the scope). Check the local file as that user: `sudo -u <user> /opt/svt/its3tool/bin/its3tool
  --config /etc/svt/its3tool.yaml describe`.
- **The environment** that `setup.sh load` starts from is the one of the service (the environment of systemd, the
  variables of the environment file of the agent), not the one of a login shell: what a terminal of today has from the
  `.bashrc` of the user or from `/etc/profile.d/` is not there. To confirm at the bench.
- **The stop.** `systemctl stop` (and a shutdown, a restart) aborts the test as an abort of the UI does: the interrupt
  to the program, the safe state, the record `CANCELLED`. The unit sends the signal to the agent only (`KillMode=mixed`)
  and waits 260 s. **A crash or a `SIGKILL` of the agent**: systemd kills the tool and its program at once, with `SIGKILL`.
  No safe state runs; the agent starts again after 10 s and records the test `ERROR`, "The state of the setup is
  unknown": a person looks at the setup.
- **The first run at the bench** (#501): [docs/bench-checklist.md](docs/bench-checklist.md), step by step, with every
  guess of "To confirm at the bench".

## The simulated setup

**A simulated ITS3 setup** (#499, D18): the agent of a test setup with `its3tool --mock`, in the local stack and on
the dev server, and the tests of the catalogue in its database. A person sees ITS3 tests in the UI, runs them, aborts
them and queues them, with no hardware. The image of the agent holds this tool with its stand-in tree; its service
`svt-test-processing-agent-its3-sim` runs it with `{"ITS3": ["its3tool", "--mock"]}`, in a profile of its own
(`test-processing-its3-sim`). How to run it: [TestProcessingAgent/docs/runtime-and-deployment.md](../../TestProcessingAgent/docs/runtime-and-deployment.md#a-simulated-its3-setup).

**The seed**, `TestProcessingAgent/scripts/seed-its3.mjs`, puts a catalogue into a database through the DB agent: the
setup with its configurations, the test types with theirs (the family `ITS3`, the test type of the tool from
`familyTestType`), a template of every configuration for `MOSAIX` and `BABYMOSAIX`, and with `--create-test` one test of
every configuration on a device, each with the setup configuration that the catalogue names for it. It sends the text
of each file as it is: the comments of the documents reach the database. What it finds by its name it does not make
again, and it does not change it (nothing can change a configuration): a document that differs from the database, or
a test type of another family, is a warning. **A real setup** is seeded from the copy of the catalogue of the ITS3 team
(`--catalogue`, `--name`; [docs/from-the-script.md](docs/from-the-script.md)), without `--with-standin-cases`.

**The cases of the stand-in**, `--with-standin-cases`: the test type "ITS3 stand-in cases" (`Sequence`), one
configuration per case, each a document `examples/standin-case-*.json5` that names a sequence of the stand-in (the
cases of the tests of this tool), with the setup configuration "Vertical card, SMU". **Only for a simulated setup**: a
real tree has none of these sequences, and the first line of each document and of each note says so.

| Configuration | Sequence of the stand-in | `timeoutMinutes` | The end |
|---|---|---|---|
| Fails | `standin_fails` | 30 | `FAILURE`, a normal end |
| Partly good | `standin_partial` | 30 | `PARTIAL_SUCCESS`, a normal end |
| Breaks | `standin_error` | 30 | `ERROR` (the program reports it), a normal end |
| Hangs | `standin_hangs` | 1 | it waits for ever at step 2: after 1 minute the tool interrupts it, `ERROR`, `RunSequence ran longer than 1 minutes and was ended`; an abort before: `CANCELLED`. The safe state of the stand-in runs |
| Ignores the interrupt | `standin_ignores_interrupt` | 5 | it waits for ever and ignores the interrupt: on an abort the tool sends the interrupt, then after `stop.interruptSeconds` (10 s) the terminate: `CANCELLED`, `RunSequence was ended`. The safe state runs |
| Crashes | `standin_crashes` | 30 | `SIGSEGV` at step 2, no result line: `ERROR`, `RunSequence was ended by signal 11 and without a result line: see RunSequence.log`. The safe state runs |
| No result line | `standin_no_result_line` | 30 | exit code 1, no result line: `ERROR`, `RunSequence ended with exit code 1 and without a result line: see RunSequence.log`. The safe state runs |

`tests/test_catalogue.py` checks the block and each document, and runs each case that ends by itself with `--mock` to
the end of the table. The other two (an abort, a time limit) were run on the local stack (`docs/poc/progress.md`,
#499).

## Development

```sh
python -m flake8 its3tool tests
python -m pytest tests -q -rs
its3tool describe
its3tool --mock run examples/run-sequence.yaml       # every script file of examples/
its3tool --mock run examples/run-single-test.yaml
its3tool --mock run examples/run-scope-test.yaml
```

The tests need no network and no hardware, and take about 4 minutes (`tests/test_catalogue.py` runs the sixteen
documents of the catalogue in child processes: about 45 s). Three tests use the real `pyvisa` (two load the
drivers of the scope, one checks that pyvisa takes every address that the tool takes): they are skipped without the
extra `scope` (`python -m pip install -e ".[scope]"` in a second virtual environment runs them too); every other test of
the scope uses a fake `pyvisa` or the dry run. The fixture `bench` of
`tests/conftest.py` copies the stand-in tree into the folder of the test, writes a local file that points to it (with
`fpgaProgramDir`, `firmwareDir` and a `stateDir` of the test), and sets `ITS3_STANDIN_CALLS`, `ITS3_STANDIN_RESULTS_DIR`
and `ITS3_STANDIN_FPGA`. Most tests run one test in this process with the kit's `run_test`; `tests/test_serve.py` runs
the tool as a host does, in a child process (the abort in each step, a signal, the end of the input, the safe state).
`tests/test_installed.py` builds the wheel and installs it (not editable, no network). CI:
`.github/workflows/test-tools-its3.yml`, on Linux only.

| File | What |
|---|---|
| `its3tool/tool.py` | The `TestTool`, its config hook, the import of the test types, `main()` |
| `its3tool/local.py` | The local file: its keys and checks; what `--mock` puts in its place; Linux only |
| `its3tool/documents.py` | The keys of the two documents of each test type, and every check that needs no hardware |
| `its3tool/environment.py` | The environment of the programs (`setup.sh load`), and the version of the tree |
| `its3tool/programs.py` | The command of each program, as a list of words |
| `its3tool/steps.py` | The steps of a test, the same for both test types |
| `its3tool/fpga.py`, `its3tool/memory.py` | The FPGA step, and the memory of the loaded firmware |
| `its3tool/daq.py` | The DAQ step and the status file |
| `its3tool/safe_state.py` | The one clean-up function of a test, and the safe state |
| `its3tool/outcome.py` | What the output of a program says: the log, the progress, the result line, the outcome |
| `its3tool/sequence.py`, `its3tool/single_test.py` | The test types `Sequence` and `SingleTest` |
| `its3tool/scope/` | The scope capture: the code copied from `ITS3TestAgent/oscilloscope/` (`scope_mode_watcher.py`, `acquire.py`, the drivers in `scopes/`, `scope_mode_sim.py`), the defaults of each model (`models.py`), and the capture of a test (`capture.py`) |
| `its3tool/standin/` | The stand-in tree (package data) |
| `examples/` | The local file; the catalogue (`catalogue.json`) and its documents, the tests of today; the two scope files of today as examples of `scope`; the script files of `run` |
| `docs/poc/` | The start page of the tickets of #472 for this tool, and their notes |
