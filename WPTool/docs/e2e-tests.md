# WP tool: the end-to-end tests on the prober

The end-to-end tests send every command of `wptool` to a real prober (SENTIO), the way the tool is used: through
`wptool serve` (the host's path, with `wptool.client`), and through the modes `call`, `shell` and `run`. A person runs
them by hand at the machine. They are not part of CI: CI runs `WPTool/tests/` on the simulator.

They automate the checklist of the run on WPMIT ([progress.md](../../Documentation/Tools/wp-tool/progress.md), "The
run on WPMIT", and the checklist of #413 under it): the same steps, the same "only if" rules, and every value that the
checklist says to write down goes into a record by itself. The record is what the comment on
[#405](https://github.com/SVT-WP2/SVTSW/issues/405) needs.

The code: [WPTool/e2e/](../e2e/). The settings: [config-e2e.example.yaml](../e2e/config-e2e.example.yaml).

## Quick start

**At your desk, before the day (10 minutes):** the rehearsal on the simulator. It runs every test, the opt-in ones
too, with no machine, and shows what the run at the machine will look like.

```powershell
cd WPTool
.venv\Scripts\Activate.ps1        # Linux: . .venv/bin/activate (the install: WPTool/README.md, "Install")
python -m pytest e2e --e2e-config e2e/config-e2e.example.yaml -v -rs
```

Expected: `67 passed, 2 skipped` (the two tests that need a real address and the lock), and a record in
`WPTool/e2e/records/<date>-mock/record.md`.

**At the machine** (or from your own computer, through an SSH tunnel: see "Through an SSH tunnel" below):

1. Do "Before the run" below (WPAgent stopped, what is mounted, no other `wptool`).
2. Make your settings file and fill it in:
   ```powershell
   Copy-Item e2e\config-e2e.example.yaml e2e\config-e2e-WPMIT.yaml   # Linux: cp
   notepad e2e\config-e2e-WPMIT.yaml
   ```
   `mock: false`, what is `mounted`, and the opt-in parts you want (see "Passes" below). The machine is
   `localhost:35555` by default, which is right through the SSH tunnel; on a computer next to the prober, put its real
   address and port in the copy. Git ignores the copy.
3. Run:
   ```powershell
   python -m pytest e2e --e2e-config e2e/config-e2e-WPMIT.yaml -s -v -rs
   ```
   `-s` shows every command of the modes and the flows as it runs, and lets the tests ask you questions (the
   overtravel, the safe position). `-rs` lists at the end what was skipped, and why.
4. Read the end of the output: the path of the record, and the findings. Then "After the run" below.

## Safety

The tests move the chuck of a real machine. They follow the checklist, and add these guards:

- **The first failed test stops the run** (as `pytest -x`). Do not give `--maxfail` on the machine.
- **When a test module ends after a failure**, after a request that was cut off (Ctrl+C), or with the chuck in a state
  that the separation check of the tool would refuse, and the tool is still connected, the run sends
  `MoveChuckSeparation`, then `ShowStatus`, then the tool ends and gives the machine back. This is step 1 of the
  checklist. The record shows it as "(end of the module)".
- **A step that the checklist sends "only if"** a state is seen is skipped when the facts do not show that state, with
  the reason in the record and in the `-rs` list.
- **The two refusals that protect a contact are tested only when it is safe**: `MoveChuckXY` at contact must be refused
  (409); if it is not, the test sends `MoveChuckSeparation` at once and stops the run with "A BUG of the separation
  check". The same for `MoveChuckContact` in the off-axis area ("A BUG of the contact check").
- **Every `MoveChuckZ` goes down**: 100 µm below a height that SENTIO itself reported (Z0 in the off-axis area, Z1 at
  separation in the probing area). `SetContactHeight` is sent only with the height that `OpenProject` reported (nothing
  changes).
- **Off until you switch it on** in your settings file: contact, the flow files, `MoveChuckSafePosition`, and the
  overtravel. On the simulator they always run.
- **Ctrl+C** stops pytest. The tool runs in its own process group: the command that runs ends first, then the module
  ends as after a failure (the `MoveChuckSeparation` above). A second Ctrl+C leaves that out: then do step 1 of the
  checklist by hand (`wptool shell --config ...`, `Initialize`, `ShowStatus`, `MoveChuckSeparation`).
- What the tests cannot see: what is mounted, and SENTIO's screen. Look at the machine; stop it on SENTIO or with the
  machine's own stop when something looks wrong.

## Before the run

Step 0 of the checklist:

- Stop every WPAgent listener of the machine: the service and any DEV listener (D20). WPAgent connects to SENTIO every
  5 seconds; the lock of the tool does not see it.
- No other `wptool` on this computer: close any `wptool shell` (the lock answers 409, and test E2E-C12 checks exactly
  that, so a second tool fails the run).
- Look at what is mounted. `mounted` in the settings is what the tests send as `waferOrientation` and
  `probeCardOrientation`; the orientation check of the tool compares it with the project name (`..._NotchW_ArrowW`:
  West and West). Other orientations need other projects: change `project`, `alignmentProject`, `die`, `otherProject`.
- Start after a `MoveChuckHome` of the last run (the checklist); the tests send `MoveChuckSeparation` first anyway.
- The flows and the contact tests touch the wafer: only on a wafer where that is allowed.

## Through an SSH tunnel

The tests can run on your own computer, with SENTIO's port brought to `localhost` by an SSH tunnel through lxplus.
In a terminal of its own (PowerShell has `ssh` on Windows 10 and 11; the same line on Linux):

```powershell
ssh -Y -L localhost:35555:<PROBER_HOST>:35555 <YOUR_CERN_LOGIN>@lxplus.cern.ch
```

`<PROBER_HOST>` is the host name of the prober (WPMIT): ask the team, it is not written here (the repository is
public). Keep that terminal open while the tests run: the tunnel ends with it. (`-Y` is not needed for the tunnel;
`-N` instead keeps the tunnel up without a shell on lxplus.)

The machine is then available on this computer, at `localhost:35555`: the default of the settings, so through the
tunnel your copy needs no `machine` change:

```yaml
machine:
  address: localhost
  port: 35555
```

When the local port 35555 is taken (another tunnel), use another one on both sides:
`-L localhost:35556:<PROBER_HOST>:35555` and `port: 35556`.

**Nobody at the machine:** the tool does not need you there, but the safety does (what is mounted, SENTIO's screen,
the stop of the machine). From afar, run only the two files that do not move the chuck: they check the tunnel, the
settings and the tool before the day.

```powershell
python -m pytest e2e/test_01_connection.py e2e/test_02_modes.py --e2e-config e2e/config-e2e-WPMIT.yaml -s -v -rs
```

Even these put SENTIO into remote mode for a moment at each command (its screen is locked then): run them when nobody
works at the prober, and only when its WPAgent listeners are stopped (somebody at the machine has to do that). Run the
passes that move the chuck only while a person at the machine watches it.

What the tunnel changes for the tool:

- **The lock** is that of `127.0.0.1:35555`: it sees the `wptool`s of this computer only. A `wptool` or a tunnel on
  another computer is not seen, as always (D20).
- **`Initialize`** checks with a TCP connect that the machine answers; through a tunnel the ssh client on this computer
  answers it. So `503 The machine at localhost:35555 is not reachable` means that the tunnel is not up, and a prober
  that is off (or a wrong `<PROBER_HOST>`) gives a failed connect (`500 Failed to connect: ...`) or a lost connection
  instead.
- **A prober that goes away during the run** may be found only after the 15 minutes of `ANSWER_TIMEOUT_S`, not after
  the 30 s of `TCP_USER_TIMEOUT` on Linux: the ssh client acknowledges the data on this computer. A tunnel that ends is
  found at once (the connection is closed).
- **The times** in the record include the trip through lxplus: tens of milliseconds per query (and the facts are seven
  queries). It does not matter for the long commands; measure the short ones at the machine.
- **The record**: the tool only knows `localhost`, and the record keeps it as it is (it names no machine). The host
  name of the prober is in no file of the run.

## Passes

You can run everything in one go, or in passes, each with its own settings. The passes in the order of the checklist:

| Pass | Settings | Files that send commands | What it touches |
|---|---|---|---|
| 1. No contact | as the example (opt-ins off) | `test_01` to `test_04`, `test_07` | the connection, the modes, the XY moves, the project, the alignment, PTPA, the Z moves down, the contact height (same value) |
| 2. Contact | `contact: true` | `test_05` | two contacts on the die, the two refusals |
| 3. Flows | `contact: true`, `flows: [ER2-BAM-PTPA-TopRight, ITS3-order-WPMIT]` | `test_06` | the production flow and the ITS3 order with `wptool run` (contacts on two dies each) |
| 4. Overtravel | `overtravelGap: <gap of the wafer site>`, pytest `-s` | `test_07` (E2E-H08) | the overtravel gap of every chuck site |
| 5. Safe position | `safePosition: true` | `test_07` (E2E-H06) | not before the decision on the guard of the Z moves (progress.md) |

The fastest path, with the opt-ins you agree to: switch them all on in one settings file and run the whole folder once.

One file, or one test, at a time:

```powershell
python -m pytest e2e/test_05_contact.py --e2e-config e2e/config-e2e-WPMIT.yaml -s -v -rs
python -m pytest e2e --e2e-config e2e/config-e2e-WPMIT.yaml -s -v -rs -k "precise"
```

Each file starts with `Initialize` and its own `MoveChuckSeparation`, so it runs alone. `test_05_contact.py` needs the
wafer aligned (`test_04_project.py`, or the alignment of an earlier run: SENTIO keeps it).

How long: the commands without `long` in `wptool describe` take seconds. `InitProbing`, `AlignWafer`, `FindHome` and
`RunPTPA` take minutes; pass 1 sends one `InitProbing`, one `AlignWafer`, one `FindHome` and one `RunPTPA`, pass 2 one
`RunPTPA`, and each flow file one `InitProbing` or `AlignWafer`, up to four `FindHome` and two `RunPTPA`. The record
has the time of every request, and of every step of `InitProbing`: the first run measures it.

## When the run stops

pytest prints the failed test and its reason, and the record has the steps up to it. The run has already sent
`MoveChuckSeparation` (see "Safety"), unless the tool had ended.

- Read the reason. A refusal that the test did not expect (`409 The chuck is not in separation (SENTIO reports ...)`) is
  most often a state that SENTIO reports and that the simulator did not know: that is what the run is for. Write it
  down (it is in the record).
- "A BUG of the separation check" or "A BUG of the contact check": stop. Do not run more. Report it.
- To go on, run the files after the one that failed, for example
  `python -m pytest e2e/test_06_flows.py e2e/test_07_heights.py --e2e-config ...`. Each run makes a new record folder.

## After the run

The record folder `WPTool/e2e/records/<date>-machine/` (git ignores it):

| File | What | Post it? |
|---|---|---|
| `record.md` | every request in order, with its reply and the facts after it (Z hint, area, x, y, z, open project), the time, the progress of the long commands, the answers, the findings, and a summary: how often each command was sent and how it was answered, every command never sent, the lines `Precise move` of the log | yes, after a look |
| `replies.jsonl` | every request and its whole reply, one JSON per line | if needed, after a look |
| `*.redacted.txt` | the whole output of the `shell`, `run` and flow runs | if needed, after a look |
| `wptool.redacted.log` | the log of the tool (DEBUG) | if needed, after a look |
| `wptool.log`, `config-e2e-tool.yaml`, `*.stderr.log`, `tool-stderr.log` | the raw files | **no**: they have the real address |

In every file that may be posted, the real address (and the address it resolves to), the name of this computer and
your home folder are replaced (`192.0.2.10`, `this-computer`, `~`). Look once more before posting: no host name, no
person's name (the checklist, step 7).

What to do with it (the checklist, steps 7 and 9):

1. The **answers** (the summary, "Answers to the open questions"): what SENTIO reported after each move, at contact,
   after the Z moves; the open project's name; the contact height; the corrections of PTPA, `FindHome` and the
   precise move; whether SENTIO keeps the height across a change of the area (E2E-H04). Compare them with the tables of
   `WPTool/wptool/simulator.py`, `ALLOWED` of `wptool/checks/separation.py`, `CONTACT_AREAS` of
   `wptool/checks/contact.py`, `MAX_CORRECTION_UM` of `wptool/moves.py`, `ANSWER_TIMEOUT_S` of
   `wptool/connection.py`. Correct them only from this record.
2. The **findings**: values that did not stop the run but are off (a move outside the drift of the stage, facts that
   could not be read, a refusal that `tool.move` went around with `MoveChuckSeparation`). `test_99_findings.py` fails
   when there is any, so a run with findings ends red.
3. A comment on #405 with `record.md` (the repository and its issues are public).

## The settings

A copy of [config-e2e.example.yaml](../e2e/config-e2e.example.yaml); every key is explained there. A wrong
file stops pytest before any test, with the key named (`ERROR: --e2e-config: ... machine.port must be ...`).

| Key | Default | |
|---|---|---|
| `mock` | false | true: the simulator. Every opt-in part runs then, and `flows: []` runs the two flows of the checklist |
| `machine.address`, `machine.port` | `localhost`, `35555` | where SENTIO listens (with `mock: false`): the default is the SSH tunnel; the example address `192.0.2.10` is refused |
| `mounted.wafer`, `mounted.probeCard` | | needed: what is mounted now (North, East, South, West) |
| `project`, `alignmentProject` | | `alignmentProject` defaults to `project` |
| `die` | | a label of the die map of the project's wafer type (`BAM05`) |
| `alignDie` | `{col: -1, row: 1}` | the die of `InitProbing` and `AlignWafer` |
| `otherProject` | | a project that is not the open one: only its name is sent, in a die move that must be refused |
| `contact` | false | opt-in: `test_05_contact.py`; the flows need it |
| `flows` | `[]` | opt-in: names of `WPTool/examples/flows/*.yaml`, without `.yaml` |
| `safePosition` | false | opt-in: `MoveChuckSafePosition` |
| `overtravelGap` | null | opt-in: the gap of the wafer site (µm) as SENTIO's screen shows it; the test sets it back to it |

Options of pytest: `--e2e-config FILE` (needed; without it every e2e test is skipped), `--e2e-records FOLDER` (where
the record folders go; default `WPTool/e2e/records`).

## The test cases

Each test has its id at the start of its docstring. "Passes when" is what the test asserts; a failure stops the run.
Most tests also write down values (the answers) and compare values that do not stop the run (the findings). Every
move of `test_03` to `test_07` goes through `tool.move`: when the separation check refuses it, the record gets a
finding with the state that SENTIO reported, and the move is sent again after `MoveChuckSeparation` (step 2 of the
checklist).

### E2E-00: the plan

| Id | Test | Passes when |
|---|---|---|
| E2E-00.1 | `test_every_command_has_an_e2e_test` | every command of `wptool describe` is sent by a test file of `e2e/`. Sends nothing |

### E2E-C: the connection and the status (`test_01_connection.py`; no move)

| Id | Commands | Passes when | Checklist |
|---|---|---|---|
| C01 | `ShowStatus` | not connected, `machine` null, no facts | |
| C02 | `GetChuckXY` | 503 `run Initialize first` | |
| C03 | `Initialize` | `Initialized ...` with the facts; the answer: the state the last run left | step 2 |
| C04 | `ShowStatus` | connected, facts, `\| Chuck: <hint> \| Area: <area>` in the message | step 2 |
| C05 | `ShowStatus {facts: false}` | connected, no facts | |
| C06 | `LocalMode` | the facts | |
| C07 | `ShowStatus`, `GetChuckPosition` | `chuckPosition` is the Z hint of the facts, no facts in the reply | |
| C08 | `ShowStatus`, `GetChuckXY` | (finding) x and y within 1 µm of the facts | step 6 |
| C09 | `Initialize` | `Already connected to ...` | |
| C10 | `Initialize force=true`, `GetChuckPosition` | `Initialized ...`, still connected, the new connection answers | |
| C11 | `Initialize address=192.0.2.1` | 503 `is not reachable`, the live connection is kept and answers. Machine only | |
| C12 | `wptool call LocalMode` (a second tool) | exit code 1, 409 `is used by another wptool`, the first tool still connected. Machine only | D20 |
| C13 | `Disconnect` | `Disconnected from ...`, not connected | |
| C14 | `GetChuckPosition` | 503 | |
| C15 | `Disconnect` | `Not connected` | |
| C16 | `Initialize` | connected | |
| C17 | `Shutdown`, then `wptool call LocalMode` | `Shutting down`, the tool ends with 0, a new tool connects (the lock is free) | |

### E2E-M: the modes as programs (`test_02_modes.py`; no move)

| Id | Command line | Passes when |
|---|---|---|
| M01 | `wptool call ShowStatus` | exit code 0, not connected |
| M02 | `wptool call LocalMode` | exit code 0, `Success` with facts (call connects and disconnects by itself) |
| M03 | `wptool call GetChuckXY`, `wptool call GetChuckPosition` | exit code 0, `x`, `chuckPosition` |
| M04 | `wptool call GetChuckXY oops` | exit code 2, nothing runs |
| M05 | `wptool run` of `Initialize`, `ShowStatus`, `GetChuckPosition`, `GetChuckXY`, `LocalMode`, `Disconnect` | exit code 0, `[6/6] Disconnect` |
| M06 | `wptool run` of `Initialize`, `MoveChuckXY x=15 y=0` (no `position`) | exit code 2, step 1 never runs, `step 2` named |
| M07 | `wptool shell`: `Initialize`, `status`, `GetChuckXY`, `GetChuckPosition`, `Disconnect`, `exit` | exit code 0, every reply `OK` |

### E2E-X: the moves without contact (`test_03_moves.py`)

| Id | Commands | Passes when (findings in brackets) | Checklist |
|---|---|---|---|
| X01 | `Initialize` | | |
| X02 | `MoveChuckSeparation` | (the separation check allows the next move); the answer: Z hint, area | step 2 |
| X03 | `MoveChuckHome` | the answer: Z hint, area | |
| X04 | `MoveChuckOffAxis` | (area `OffAxisCamera`) | |
| X05 | `MoveChuckCenter` | the answer | |
| X06 | `MoveChuckWide` | (area in `CONTACT_AREAS`: `Probing`) | step 3 |
| X07 | `MoveChuckSeparation` | (Z hint `In Separation`); the answer with z | |
| X08 | `MoveChuckXY x=15 y=0 Relative`, back with `x=-15`, `GetChuckXY` around each | (each moved by the offset within the drift: 8 µm in x, 13 µm in y) | step 5, step 18 of the ITS3 order |
| X09 | `MoveChuckXY x y Zero` to where the chuck is | (it stays, within the drift) | |
| X10 | `MoveChuckTopLeft` then `MoveChuckBottomRight`; `MoveChuckTopRight` then `MoveChuckBottomLeft` | (each moved by its offset within the drift) | step 4 |
| X11 | `MoveChuckXYPrecise x=0 y=10`, then `x=0 y=-10` | `Success`, or 500 `Precision not reached` (a finding: a result, the chuck moved); any other error stops (`Precise move stopped before correction`: the stage did not follow). (Reached; back within 2 µm of the start.) The answer: corrections and error; the log lines in the summary | step 5, steps 19 and 23 of the ITS3 order |
| X12 | `MoveChuckOffAxis`, `MoveChuckHome`, `Disconnect` | the answer: the end state | |

### E2E-P: the project, the alignment, the die (`test_04_project.py`; no contact)

| Id | Commands | Passes when (findings in brackets) | Checklist |
|---|---|---|---|
| P01 | `Initialize`, `MoveChuckSeparation` | | |
| P02 | `OpenProject` with the opposite wafer orientation | 400 `orientation mismatch` (nothing is sent) | |
| P03 | `OpenProject` with the mounted orientations | `orientationChecked` true; (SENTIO's open project is the project); the answer: `contactHeight`, SENTIO's answer to `get_project Name` | step 3 |
| P04 | `InitProbing` | `Success`; the time of each of its steps | step 3 |
| P05 | `MoveChuckRowColumn label=<die> projectName=<project>` | (the facts show the die) | step 3 |
| P06 | `MoveChuckRowColumn col row projectName=<otherProject>` | 409 `is not the open project`; (the chuck did not move) | |
| P07 | `MoveChuckRowColumn col row` | the die (no project check: the ITS3 script's form) | |
| P08 | `SetPTPA enable=false`, `SetPTPA enable=true`, `RunPTPA` | the answer: the correction | step 3 |
| P09 | `MoveChuckOffAxis`, `MoveChuckCenter`, `AutoFocus` | the answer: the focus | the ITS3 init |
| P10 | `AlignWafer` on `alignDie` | `Success` | the ITS3 init |
| P11 | `FindHome` | the answer: the correction | the ITS3 init |
| P12 | `MoveChuckOffAxis`, `MoveChuckHome`, `Disconnect` | | |

### E2E-K: contact (`test_05_contact.py`; opt-in `contact`)

| Id | Commands | Passes when (findings in brackets) | Checklist |
|---|---|---|---|
| K01 | `Initialize`, `MoveChuckSeparation`, `OpenProject`, `MoveChuckRowColumn label`, `SetPTPA enable=true`, `RunPTPA` | | step 3 |
| K02 | `MoveChuckWide` | the area is in `CONTACT_AREAS`; **else the run stops** (every contact would be refused) | step 3 |
| K03 | `MoveChuckContact` | `Success`; (Z hint `In Contact`); the answer: hint, area, z at contact | step 3 |
| K04 | only if `In Contact` in `Probing`: `MoveChuckXY x=15 Relative`, `ShowStatus` | 409 `not in separation`; (x and y unchanged within 0.5 µm). **Not refused: `MoveChuckSeparation` at once, the run stops** | step 3 |
| K05 | `MoveChuckSeparation` | (Z hint `In Separation`) | step 3 |
| K06 | `MoveChuckOffAxis`; only if `OffAxisCamera`: `MoveChuckContact` | 409 `Contact only in the probing area`. **Not refused: `MoveChuckSeparation` at once, the run stops** | step 3 |
| K07 | `MoveChuckRowColumn label`, `MoveChuckWide`, `MoveChuckTopRight`, `MoveChuckContact`, `MoveChuckSeparation` | (the corner move is x -15, y -10 µm from the facts of `MoveChuckWide`, within the drift). Look at SENTIO's screen: the corner meant | step 4 |
| K08 | `MoveChuckOffAxis`, `MoveChuckHome`, `Disconnect` | | step 3 |

### E2E-F: the flow files (`test_06_flows.py`; opt-in `flows`, needs `contact`)

| Id | Command line | Passes when | Checklist |
|---|---|---|---|
| F01 | `wptool run examples/flows/<flow>.yaml`, one test per flow of the settings | exit code 0. For `ITS3-order-WPMIT`: a 500 `Precision not reached` at step 19 is a finding, and the run goes on as the file says (no contact for that chip; `Initialize`, `ShowStatus`, then the steps from 21 on). Any other stop: `Initialize`, `ShowStatus`, `MoveChuckSeparation`, `ShowStatus`, `Disconnect`, and the run stops | steps 4 and 5 |

### E2E-H: the settings and heights (`test_07_heights.py`; no contact)

The checklist of #413, step by step (its step numbers in brackets).

| Id | Commands | Passes when (findings in brackets) |
|---|---|---|
| H01 (1) | `Initialize`, `MoveChuckWide`, `MoveChuckSeparation` | `In Separation` in `Probing`, **else the run stops**; its z is Z1 |
| H02 (2) | `MoveChuckOffAxis` | its z is Z0; the answer |
| H03 (3) | `MoveChuckZ z=Z0-100` (down) | (z within 1 µm); the answer |
| H04 (4) | only if Z0 is not above Z1: `MoveChuckWide` | `Success` or 409 of the separation check; the answer: does SENTIO keep the height across the change of the area (z = Z0-100) or go to separation (z = Z1)? The open question of the Z guard |
| H05 (5) | `MoveChuckSeparation`, `MoveChuckWide`, `MoveChuckSeparation`; only if `In Separation`, `Probing`, z = Z1: `MoveChuckZ z=Z1-100`, `MoveChuckXY x=15`, `MoveChuckSeparation` | the XY move refused (409) or not: the answer, either is safe |
| H06 (6) | opt-in `safePosition`: `MoveChuckOffAxis`; only if 10377.7 is not above its z: `MoveChuckSafePosition`, a question (off the wafer on the screen?), `MoveChuckSeparation` | the answers: the position, the hint, the area, before and after the separation |
| H07 (7) | `MoveChuckWide`, `MoveChuckSeparation`, `OpenProject` (its `contactHeight` is H); only if not off-axis: `SetContactHeight H`; `MoveChuckOffAxis`, `SetContactHeight H` | (SENTIO reports H; z and hint unchanged); the second is 400 `off-axis` (not refused: a finding) |
| H08 (8) | opt-in `overtravelGap`, pytest `-s`: `MoveChuckWide`, `MoveChuckSeparation`, a question (every site written down?), `DisableOvertravel`, a question (the screen shows gap 0, on, hover unchanged?), `SetChuckOvertravel overtravelGap=<gap>`, a question (every site restored?) | (`DisableOvertravel`: on, gap 0; `SetChuckOvertravel`: the gap); **"not restored" stops the run**: make no contact until every site is as it was |
| H09 (9) | `MoveChuckHome`, `Disconnect` | |

### E2E-99

| Id | Test | Passes when |
|---|---|---|
| E2E-99.1 | `test_no_findings` | the run wrote no findings |

## Every command, and its tests

| Command | Test cases |
|---|---|
| `AlignWafer` | P10, F01 |
| `AutoFocus` | P09, F01 |
| `DisableOvertravel` | H08 (opt-in) |
| `Disconnect` | C13, C15, M05, M07, X12, P12, K08, H09, F01 |
| `FindHome` | P11, F01 |
| `GetChuckPosition` | C07, C10, C11, C14, M03, M05, M07 |
| `GetChuckXY` | C02, C08, M03, M05, M07, X08 to X11, P06 |
| `InitProbing` | P04, F01 |
| `Initialize` | C03, C09, C10, C11, C16, M05, M07, and the start of every file |
| `LocalMode` | C06, M02, M05, C12 (refused by the lock), C17 |
| `MoveChuckBottomLeft`, `MoveChuckBottomRight`, `MoveChuckTopLeft` | X10 |
| `MoveChuckCenter` | X05, P09, F01 |
| `MoveChuckContact` | K03, K06 (refused), K07, F01 (opt-in) |
| `MoveChuckHome` | X03, X12, P12, K08, H09, F01 |
| `MoveChuckOffAxis` | X04, X12, P09, P12, K06, K08, H02, H06, H07, F01 |
| `MoveChuckRowColumn` | P05, P06 (refused), P07, K01, K07, F01 |
| `MoveChuckSafePosition` | H06 (opt-in) |
| `MoveChuckSeparation` | X02, X07, P01, K05, H01, H05, H07, and the safety at the end of a module |
| `MoveChuckTopRight` | X10, K07, F01 |
| `MoveChuckWide` | X06, K02, K07, H01, H04, H05, H07, H08, F01 |
| `MoveChuckXY` | X08, X09, K04 (refused), H05, M06 (refused before step 1), F01 |
| `MoveChuckXYPrecise` | X11, F01 |
| `MoveChuckZ` | H03, H05 |
| `OpenProject` | P02 (refused), P03, K01, H07, F01 |
| `RunPTPA` | P08, K01, F01 |
| `SetChuckOvertravel` | H08 (opt-in) |
| `SetContactHeight` | H07 |
| `SetPTPA` | P08, K01, F01 |
| `ShowStatus` | C01, C04, C05, C07, C08, M01, M05, M07, and after the steps that need the facts |
| `Shutdown` | C17, and the end of every file (the client closes the tool with it), M07 (`exit`) |

On the machine with no opt-in part switched on, four commands are never sent: `MoveChuckContact`,
`MoveChuckSafePosition`, `DisableOvertravel`, `SetChuckOvertravel`. The summary of the record lists them as
"never sent".

## How the tests are made

For whoever changes them. `WPTool/e2e/`:

| File | What |
|---|---|
| `conftest.py` | the option `--e2e-config`, the stop at the first failure, the safety at the end of a module, the record of each test's outcome |
| `e2e_support.py` | the settings, the record (`Record`), the tool in serve mode (`Tool`), the modes as programs (`Modes`), the person at the machine (`Operator`), the redaction |
| `test_00` to `test_99` | the tests, in the order of the checklist. pytest runs the files by name and the tests in a file from top to bottom; each file has one `wptool serve` (the fixture `tool`) |

- `tool.step(command, params, expect=...)`: one request; it goes into the record; `expect` is `"Success"` (default),
  an error code (`409`), or `None` (the test reads the reply itself).
- `tool.move(command, params)`: a move, with the separation fallback above.
- `only_if(condition, reason, tool.record)`: the "only if" of the checklist: skips the test.
- `tool.check(condition, text)`: a finding when false; the run goes on. `assert` and `pytest.fail` stop the run: use
  them only where going on would be unsafe or meaningless.
- `tool.answer(text)`: a value that the run on WPMIT is for; listed in the summary.
- `@pytest.mark.machine_only`: not run on the simulator.
- A new command of the tool: E2E-00.1 fails until a test file sends it. Add the test, its row in "The test cases", and
  its line in "Every command, and its tests".

Before a change goes in: `python -m flake8 e2e` and the rehearsal (`--e2e-config e2e/config-e2e.example.yaml`).
