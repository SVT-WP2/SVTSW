# The first run at the bench: the checklist

For the people of the first run at the ITS3 setup ([#501](https://github.com/SVT-WP2/SVTSW/issues/501)), on the
computer of the setup, with a chip in contact. Nobody could run the real test programs while the tool was built: it was
built against a stand-in ([README](../README.md#the-stand-in)), and every guess about the real programs is in the list
"To confirm at the bench" of [poc/progress.md](poc/progress.md#to-confirm-at-the-bench). **This checklist is where those
guesses meet the real programs.** The table at its end ([Every item, and its step](#every-item-and-its-step)) names the
step that checks each item of that list, and of the list of the kit.

The order: first the tool alone, without the agent, and in it **first the abort**, on a short sequence, with a person
watching the setup; then the agent, from the UI; then the old way and the new way side by side; then what to bring back.

## How to use it

- **Every step says** what to do (**Do**), what to look at (**Look at**), what to write down (**Write down**), what to
  do when it fails (**When it fails**), and whether it is safe to repeat (**Repeat**).
- **A person watches the setup** during every step that runs a program: the chip, the power, the probe card. When the
  setup does something that nobody expects: stop it as today (Ctrl+C once, then the power by hand if needed), write
  down what happened and when, and do not go on before the team has looked at it.
- **Ctrl+C once.** The first Ctrl+C stops the program in the right way (the interrupt, then harder) and runs the safe
  state. A second Ctrl+C stops it harder and sooner (with the stand-in the log said `the kit stops at once: the kill of
  the program, without waiting for its end`), and may cut the safe state.
- **The notes**: one file for the day (`bench-notes.md`, kept by the team, not in this repository): for each step, the
  time, the chip, the command, what was seen, and the files of the output folder (copy the whole folder of each run).
- **One thing at a time on the setup**: never today's script and the tool together, never the tool alone while the
  agent of the setup runs (it would take a test of the queue).
- **Every value of a laboratory stays at the laboratory**: the notes, the copies of the documents and the local file
  are kept by the team, never in this repository.
- **Where it says `<user>`**: the user who runs the measurements today. `<tree>`: `mosaixRoot` of the local file.

## Before

### B1. The answers of the ITS3 team

- **Do**: collect the answers to the questions of #472 that are known by now ([from-the-script.md](from-the-script.md),
  "What is still open"): 1 the safe state and the interrupt; 2 the name of the chip; 3 files that name files; 4
  `set_daq.py`, the firmware, the restore; 5 `RunTest` and the exit codes; 6 progress; 7 `-o`; 8 Python.
- **Look at**: which answer changes a document (a new configuration), the local file (`stop`, `safeState`,
  `allowContent`), or the tool (a change of the code: what to bring back).
- **Write down**: each answer, and who gave it.
- **When it fails**: a question without an answer stays open; the steps below find out what they can, and say so.
- **Repeat**: yes.

### B2. The install

- **Do**: install the agent and the tool as
  [TestProcessingAgent/docs/runtime-and-deployment.md](../../../TestProcessingAgent/docs/runtime-and-deployment.md#on-the-computer-of-a-setup-without-a-container)
  says, steps 1 to 4 (the computer, the agent, the tool with the extra `scope` on a setup with a scope, the local file),
  and steps 5 and 6 when the documents are ready (B4). **Keep the service stopped, and off at the boot,** until part
  "With the agent": `sudo systemctl disable --now svt-test-processing-agent@<instance>` (step 6 enables it, and a reboot
  would start it again); A1 switches it on.
- **Look at**: `/opt/svt/its3tool/bin/its3tool --version`; `node --version`; `python3.12 --version`; the commit of the
  checkout (`git -C /opt/svt/src/SVTSW rev-parse HEAD`).
- **Write down**: the versions, the commit, the paths of this computer (in the notes of the team only).
- **When it fails**: the page has a part "When something is wrong". An install that needs PyPI or npm on a computer
  without access: the page says how.
- **Repeat**: yes.

### B3. The local file and the safe state

- **Do**: write `/etc/svt/its3tool.yaml` from `examples/local.example.yaml` with the paths of this computer. Put the
  safe state command of the team into `safeState`, if it is known. Else **leave the key out** (the example names the
  safe state of the stand-in, which a real tree does not have: every test is refused with it, 503). Check it as the
  user of the service: `sudo -u <user> /opt/svt/its3tool/bin/its3tool --config /etc/svt/its3tool.yaml describe`.
- **Look at**: `describe` prints the family `ITS3` and the test types `Sequence` and `SingleTest`; a wrong key says
  `config: <key>: <what is wrong>` (exit code 2).
- **Write down**: the safe state command, its `timeoutSeconds`, `after`; or that it is not set. Then **every test below
  that does not end in the normal way says `"safeState": "not set"`**: the person at the setup brings it into its safe
  state by hand, as today, before the next step.
- **When it fails**: the message names the key. A path that the user cannot read: the owner of the folder, or the user
  (the page: "The user of the service").
- **Repeat**: yes.

### B4. The documents and the script files

- **Do**: the copy of the catalogue of the team, with the real values: at least `scope.address` of the two DME setup
  configurations, the firmware files of the setup, the time limits the team knows, and `fpga.alwaysProgram: true`; and
  a copy of each DME setup configuration with `scope.dryRun: true`, under a name of its own, for A5
  ([from-the-script.md](from-the-script.md), "A configuration cannot be changed or deleted"). For each test to try, a
  script file of `run` with the two documents as text ([from-the-script.md](from-the-script.md), "Try a document at the
  bench"). First `its3tool --mock run <file>` with each: the tool takes the documents (a refusal names the key).
- **Look at**: each `--mock` run ends as its note in the catalogue says.
- **Write down**: the script files and the copy of the catalogue (kept by the team).
- **When it fails**: a refusal under `--mock` is a fault of the document: correct it before the bench.
- **Repeat**: yes.

### B5. The computer before the first run

- **Do**: as `<user>`: `ps -eo pid,ppid,pgid,user,args | grep -E
  'its3_test_agent|RunSequence|RunTest|program_mts|set_daq'` (nothing of today's script runs); `ls -l
  /tmp/mosaix_scope_mode.*` (the handshake files of the scope, and their owner); `ls -l <stateDir>`; `systemctl status
  svt-test-processing-agent@<instance>` (stopped, B2); a chip in contact, by hand or with today's tools.
- **Look at**: nothing runs; a handshake file that belongs to another user (it cannot be replaced: item 56).
- **Write down**: the chip (its name in the database and its name of today: question 2), the time.
- **When it fails**: a program of today still runs: wait for its end, or stop it as today. A handshake file of another
  user: remove it with that user (or `sudo rm`) before a scope test.
- **Repeat**: yes, before each part.

## The tool alone, without the agent

`its3tool --config /etc/svt/its3tool.yaml run <script file>`, as `<user>`, in a folder of the notes. Each run needs its
own output folder (`outputDir` of the script file). The command lines that the tool runs are in its log
(`its3tool.log` in the working folder) and on the terminal; the output of each program is in the output folder.

### T1. The abort first: Ctrl+C on a short sequence

The stop of a program is what protects the setup in every later step, so it comes first.

- **Do**: a person watches the setup. `its3tool --config /etc/svt/its3tool.yaml run try-primary.yaml` (the primary
  sequence, `wafer_primary_seq`, the shortest of today). When the program has started (its first lines on the
  terminal, `RunSequence: start ./build/RunSequence ...` in the log), press **Ctrl+C once**. The tool sends the
  interrupt (`SIGINT`) to the process group of the program, waits `stop.interruptSeconds`, then the terminate, waits
  `stop.terminateSeconds`, then the kill; then it runs the safe state step, writes `result.json` and ends.
- **Look at**:
  - **`its3tool.log`** in the working folder (its file gets every line, also at `DEBUG`), from the line `RunSequence:
    start ...` on, with the time of each line:
    - `RunSequence: Ctrl+C: SIGINT to its process group`: the time of the Ctrl+C;
    - when the program does not end within `interruptSeconds`: `RunSequence: it still runs 10 s after the interrupt:
      SIGTERM to its process group`, and after `terminateSeconds` the same with `SIGKILL`;
    - the lines that the program printed while it stopped, as `DEBUG ... RunSequence: <its line>` (the stand-in prints
      `Interrupted`);
    - `Sequence: KeyboardInterrupt; the clean-up runs and result.json is written, then the tool ends`: the program has
      ended by then. **The step that ended it** is the last `... to its process group` line before this one; **how
      long it took** is the time from the Ctrl+C line to this one;
    - the safe state: `The test did not end in the normal way: the safe state step runs`, `the safe state: start ...`,
      `the safe state ended by itself: exit code <n>, ...`, `The setup is in its safe state (<s> s)`;
  - `RunSequence.log` ends with the last line before the Ctrl+C: after a Ctrl+C the lines of the program go only to
    `its3tool.log` (item 14);
  - `result.json`: `resultStatus` `CANCELLED`, `message` `Sequence CANCELLED: the tool was stopped`, and `safeState` of
    its key `summary`. **The stop fields of the summary (`stoppedWith`, `stopSeconds`, `exitCode`, `signal`) stay
    `null` after a Ctrl+C**: only an abort fills them (T2, and the agent in A3 and A6);
  - `safe_state.log`: what the safe state command did; the setup: the power of the chip, the test system, what the
    program left on, whether the setup is now in its safe state;
  - `ps -eo pid,ppid,pgid,sid,user,args`: nothing of the program is left.
- **Write down**: which step of the stop ended the program, after how many seconds (from the times of `its3tool.log`);
  what it printed while it stopped (its `DEBUG` lines); the state of the setup after it; what the safe state did.
- **When it fails**: the program does not end on the interrupt, or the setup is not safe after it: bring the setup into
  its safe state by hand, write it down, and ask the team (question 1) before any other test. A program that is still
  there after the kill: the log says `does not end ... after the kill`; look at `ps` (state `D`?) and tell the team.
- **Repeat**: yes, when the setup is in order again; each run with a new output folder.

### T2. The abort as the agent does it: serve and its control line

The agent does not press Ctrl+C: it runs `its3tool serve`, sends the test as a JSON line, and sends the control line
of an abort. These few lines of Python do the same, with the helper `ServeSession` of the kit, without the agent. Save
them as `abort-like-the-agent.py` next to the script files, and run them with the Python of the tool:

```python
# abort-like-the-agent.py: one test of a script file of `run`, run as the agent runs it (`its3tool serve`), and its
# abort after <seconds>, as the agent sends it. The lines of the tool, its reply and its log are printed.
#   <python of the tool> abort-like-the-agent.py <script file> <seconds> <its3tool and its options before the mode>
import json
import sys
import time
from os.path import abspath

import yaml
from svt_tool_kit.harness import ServeSession

script, seconds, tool = sys.argv[1], float(sys.argv[2]), sys.argv[3:]
with open(script, encoding="utf-8") as file:
    [step] = yaml.safe_load(file)  # one RunTest
params = dict(step["params"], outputDir=abspath(step["params"]["outputDir"]))
with ServeSession([*tool, "serve", "--no-log-file", "--log-level", "INFO", "--abort-at-end-of-input"]) as session:
    session.wait_ready()
    started = time.monotonic()
    session.start_request("RunTest", params, request_id="bench")
    reply = None
    while reply is None and time.monotonic() < started + seconds:
        try:
            line = session.read(timeout=max(0.1, started + seconds - time.monotonic()))
        except TimeoutError:
            break
        print(json.dumps(line), flush=True)
        reply = line if "event" not in line and line.get("id") == "bench" else None
    if reply is None:
        print(f"the abort, {time.monotonic() - started:.1f} s after the start", flush=True)
        session.abort("bench")
        aborted = time.monotonic()
        while reply is None:
            line = session.read(timeout=240)  # abortGraceSeconds is 180
            print(json.dumps(line), flush=True)
            reply = line if "event" not in line and line.get("id") == "bench" else None
        print(f"the reply, {time.monotonic() - aborted:.1f} s after the abort", flush=True)
    session.request("Shutdown", timeout=30)
    session.wait_exit(timeout=30)
    print(session.stderr_text(), file=sys.stderr)
```

- **Do**: a person watches the setup. `/opt/svt/its3tool/bin/python abort-like-the-agent.py try-primary.yaml 20
  /opt/svt/its3tool/bin/its3tool --config /etc/svt/its3tool.yaml` (choose the seconds so that the abort comes while
  the program runs; another `outputDir` than in T1).
- **Look at**: the reply (`resultStatus` `CANCELLED`, `message` `Sequence CANCELLED: RunSequence was ended`); the log
  of the tool at the end (`RunSequence: the abort: SIGINT to its process group`, then `RunSequence was ended (abort)
  with the interrupt: exit code <n>, <lines> lines, <s> s, the stop <s> s`, or `with the terminate`, `with the kill`);
  the time from the abort to the reply; the summary in the reply and in `result.json`: here, unlike T1, `stoppedWith`
  (`interrupt`, `terminate`, `kill`), `stopSeconds`, `exitCode` and `signal` are filled, with `safeState`; the setup;
  `safe_state.log`.
- **Write down**: as T1, and the time from the abort to the reply. It must stay well under 180 s
  (`abortGraceSeconds`): the agent ends a tool that has not replied 185 s after the abort.
- **When it fails**: as T1. `ModuleNotFoundError: yaml` or `svt_tool_kit`: run it with the Python of the tool
  (`/opt/svt/its3tool/bin/python`), not with the one of the system.
- **Repeat**: yes, when the setup is in order again.
- **Then set `stop`** of the local file to what T1 and T2 showed: `interruptSeconds` a little longer than the program
  needs to end on the interrupt (at most 60), `terminateSeconds` as long as it needs on the terminate (at most 20).
  With `safeState.timeoutSeconds`, the three together at most 120 (the tool checks it).

### T3. The checks: a wrong document is refused before anything runs

- **Do**: three runs, each with one mistake in a copy of a script file: a word with a space (`power: {profile: "smu
  x"}`), a firmware file that is not in `firmwareDir`, a sequence that is not in the tree. And `describe` with a local
  file whose `mosaixRoot` is wrong.
- **Look at**: each run ends at once with a refusal that names the key (`setupConfig: power.profile must be a word:
  ...`, `setupConfig: fpga.firmware.testSystem: '<name>' is not a file of the firmware folder of this computer
  (firmwareDir)`, `testConfig: sequence: ...`); no output folder, no `environment.log`; `ps` shows no program; the
  FPGA was not loaded (the log of the tool has no `program_mts.py: start`).
- **Write down**: the messages; that nothing ran.
- **When it fails**: something ran for a wrong document: stop, and bring it back as a fault of the tool.
- **Repeat**: yes: nothing runs.

### T4. One short sequence to its end

- **Do**: a person watches the setup. `its3tool --config /etc/svt/its3tool.yaml run try-primary.yaml` (new output
  folder), to its end. During the run, in a second terminal: `ps -eo pid,ppid,pgid,sid,user,tty,args` (the programs,
  their process groups, children, a terminal).
- **Look at**:
  - **the command**: the line `RunSequence: start ./build/RunSequence ...` of `its3tool.log` against the command of
    today for the same chip (today's config file and the log of today's script): **word for word**, but for the name of
    the chip (`-c`, question 2) and the paths of a content form;
  - **the result**: `reportedResult` of the summary is the word of the line `Overall result:` of `RunSequence.log`; the
    reply `resultStatus` and `message`;
  - **the result folder**: `resultFolder` of the summary is the folder that the program made (look for it where `-o
    staging` puts it: question 7), and its name;
  - **the files**: `environment.log`, `program_mts.log`, `set_daq.log`, `RunSequence.log` in the output folder;
    `versions.mosaixTest` of the summary (the commit of the tree, `dirty`), its `fpga`;
  - the times: in `its3tool.log` each program logs `... ended by itself: exit code <n>, <lines> lines, <s> s`.
- **Write down**: the command of today and the command of the tool; the result; the result folder and where it is; the
  times of `setup.sh load`, `program_mts.py`, `set_daq.py` and `RunSequence`; the version of the tree.
- **When it fails**: a word that differs: write down both, and bring it back (a document or the tool must change). No
  result line found (`ERROR ... without a result line`): compare the last lines of `RunSequence.log` with the form that
  the tool reads (`SUMMARY ... TestSequence: Overall result: <X>`). A step that fails names its log.
- **Repeat**: yes: it is a normal test of the chip.

### T5. What the programs print

Items 1 to 8 of the list. With the output folders of T4 (and of T6 to T12 as they come).

- **Do**: read `RunSequence.log` (and `RunTest.log`) whole; run the same sequence once with today's script, and keep
  its log and its terminal output.
- **Look at**: the result line and the result folder line, as the tool reads them (item 1, 2), and whether a program
  prints them more than once; the folder name of each sequence (item 3); the other lines (item 4: is there a step and
  a total, question 6?); the `LIVE` lines on the terminal of today's script, how often they come, whether they end with
  `\r` (item 5), and that `RunSequence.log` has none of them; colours (item 6); very long lines, characters that are not
  UTF-8 (item 7: the log shows the replacement character); whether lines of the error output are mixed in (item 8). How
  the output comes: in bursts (a program that buffers its output into a pipe) or line by line (the progress in the UI
  follows it); a program that waits for input or a terminal (it has none: its standard input is the null device).
- **Write down**: every line form that the stand-in does not have, with an example line (no value of a laboratory in
  anything that goes back to this repository).
- **When it fails**: a result line of another form: bring the line back; the tool must change (its marks are in
  `its3tool/outcome.py`).
- **Repeat**: yes: it reads files.

### T6. How the programs end

Items 9 to 14, and the kit's items on children, `sudo`, `SIGKILL` and a terminal.

- **Do**: from T1, T2, T4 and every later run: the exit code and the signal of each program (`exitCode` and
  `signal` of the summary, the lines `... ended by itself: exit code <n>` of `its3tool.log`). During a run, `ps -eo
  pid,ppid,pgid,sid,user,tty,stat,args` once more: the children of `RunSequence`, and whether one has another process
  group or session (`setsid`), another user (`sudo`), or a terminal (`tty` not `?`). Ask the team what a crash of a
  program looks like (do not provoke one).
- **Look at**: the exit codes for each result (item 9, question 5); how the program ends on the interrupt and on the
  terminate (items 10, 11: from T1 and T2); a crash, if one happens (item 12); children (item 13); what the program
  prints while it is stopped (item 14: in `RunSequence.log` after an abort; after Ctrl+C only in `its3tool.log`, whose
  file gets every line at `DEBUG`; under the agent those lines are lost); a program that the kill does not end
  (`does not end ... after the kill` in the log: a driver in uninterruptible sleep).
- **Write down**: the exit codes, and what each means for the team; every child and its group, session and user.
- **When it fails**: a child that leaves the process group, or runs as another user, outlives the stop of its program:
  write down its name, and bring it back (the kit and the tool cannot end it).
- **Repeat**: yes.

### T7. The command line and the paths

Items 15 to 19.

- **Do**: from T4: the order of the options (item 15), the paths relative to the tree (item 16), the chip name of the
  database in `-c` and in the name of the result folder (item 18, question 2). Ask the team: may the options come in
  another order; does a program take an absolute path of a file outside the tree; what does it do without `setup.sh
  load` (item 17: do not try it on the setup without the yes of the team); what happens with two runs of the same
  sequence on the same chip within one second (item 19: look at how the folder name is made).
- **Look at**: the result folder of T4: does the database name of the chip work in it, or does the team need the name
  of today?
- **Write down**: the answers, and the name of the result folder.
- **When it fails**: the chip name is refused by a program, or the results of the team need the name of today: bring
  it back (question 2 decides the tool).
- **Repeat**: yes.

### T8. `setup.sh load` and the computer

Items 20 to 28.

- **Do**: from T4: `environment.log` (what `setup.sh load` prints; item 20), its time in `its3tool.log` (`setup.sh load
  ended by itself: ..., <s> s`; the tool gives it 60 s). Ask the team: does `setup.sh` change the arguments of its
  caller, call `exit`, use `set -e`, need a terminal (item 21); what it sets (item 22: a Python environment, ROOT,
  `LD_LIBRARY_PATH`, a token?). Whether running it before every test is too slow (item 24, question 4). git:
  `versions.mosaixTest` of the summary is a commit (item 25; `null` means no checkout, no git, or `detected dubious
  ownership`: `sudo -u <user> git -C <tree> status`). Python: which `python3` the programs use (item 26, question 8).
  The test system description files and the sequence files of the tree: their format (items 27, 28: JSON5?).
- **Look at**: `environment.log` must not hold a secret (the tool cannot tell); a `setup.sh` that prints its variables
  puts them there.
- **Write down**: the time of `setup.sh load`; the answers; the version of the tree in `result.json`.
- **When it fails**: `setup.sh load failed (...)`: `environment.log` says why. A version `null` on a git checkout:
  `safe.directory` for the user (the page of the agent, "When the user changes").
- **Repeat**: yes.

### T9. The steps that prepare the setup

Items 29 to 33 and 37.

- **Do**: from T4 and from a run with the setup configuration of each kind (B4): the order of the steps in
  `its3tool.log` (`program_mts.py` with the test system firmware, `set_daq.py`, the link test firmware for a link test,
  the status file, the program); `program_mts.log` and `set_daq.log` (what they print, their exit codes); the time of
  each step. **Right after `set_daq.py` ends** (the log line `set_daq.py ended by itself`), in a second terminal: `ps
  -eo pid,ppid,pgid,user,args` (item 32: a helper that `set_daq.py` leaves running is ended by the tool when the step
  ends; does the program need it?). The status file: `ls -l <tree>/.daq_status.json` before the program (item 37).
- **Look at**: whether the order is the one of today for one chip (item 29); what `program_mts.py` and `set_daq.py` need
  and print (items 30, 31: question 4); the times against the limits of the tool (600 s each, item 33); whether the
  program runs right after the tool removed the status file (item 37).
- **Write down**: the times; what each step printed; what ran after `set_daq.py`.
- **When it fails**: a step that fails ends the test (`The FPGA could not be programmed ...: see program_mts.log`,
  `The DAQ could not be prepared ...: see set_daq.log`) and the safe state runs. A step that needs longer than 600 s:
  bring the time back (a constant of the tool). A helper that the program needs and that the tool ended: bring it back.
- **Repeat**: yes, when the setup is in order.

### T10. The memory of the loaded firmware

Items 34 and 53.

- **Do**: the documents of the real setup start with `fpga.alwaysProgram: true`: every test loads. To see the memory
  work, a script file with a copy of the setup configuration with `alwaysProgram: false` (on the bench only: not in the
  database): run a test, then the same test again. **After a run of today's script, or after a person loaded a firmware,
  delete `<stateDir>/fpga.json` before a test without `alwaysProgram`**: the memory does not know of loads of others.
  Ask the team: does `--no-spi` lose the firmware on a power cycle of the test system; can the loaded firmware be read
  from the FPGA (question 4).
- **Look at**: the second run logs that the load is skipped, and `fpga.loaded` of the summary is empty; `fpga.json`
  names the firmware file, `programSetup`, `noSpi` and the boot id.
- **Write down**: the time a load takes; whether the team wants `alwaysProgram: false` later (a new configuration).
- **When it fails**: a program that ran with the wrong firmware (the memory was wrong): delete `fpga.json`, keep
  `alwaysProgram: true`, and write down how it happened.
- **Repeat**: yes.

### T11. A link test, and the same test again

Items 29, 30 and 53.

- **Do**: a link test (`firmware: "linkTest"`, for example "PRBS" with `wafer_prbs_seq`), then the same test again.
- **Look at**: `program_mts.log` holds two loads (the test system firmware before `set_daq.py`, then the link test
  firmware); `fpga.loaded` of the summary names both, `now` the link test firmware. The second run loads both again
  (`alwaysProgram: true`). The next test of the test system firmware loads it again (the tool does not restore it).
- **Write down**: the time of each load; whether `set_daq.py` needs the test system firmware (question 4).
- **When it fails**: as T9.
- **Repeat**: yes.

### T12. A test of `SingleTest` (`RunTest`)

Item 35.

- **Do**: an impedance test ("Impedance, float") with its setup configuration "Vertical card, impedance" (no `-p`,
  `set_daq.py -s imp`); compare its command with the line of today.
- **Look at**: whether `RunTest` prints a result line of the form of `RunSequence` (`reportedResult` of the summary not
  null); without one, the message `... (RunTest gave no result line: exit code 0)`; its exit code for a chip that fails.
- **Write down**: what `RunTest` prints at its end; what its exit codes mean (question 5).
- **When it fails**: a `RunTest` that reports a failure in another form, with the exit code 0, is recorded `SUCCESS`:
  bring the form back (the tool must read it).
- **Repeat**: yes.

### T13. The content form of a description (D9)

Items 16 and 31.

- **Do**: only after the team has answered question 3. A copy of the local file with `allowContent: true` (on the bench
  only), and a script file whose setup configuration gives the test system as `testSystemContent` (the content of the
  file of today, as JSON5) and whose test configuration gives `sequenceContent`.
- **Look at**: the files `test-system.json5` and `sequence.json5` in the output folder, given to `set_daq.py` and to the
  program by their absolute paths; whether the programs take them, and find the files that they name.
- **Write down**: whether the content form works, and what a description names (relative to what).
- **When it fails**: keep `allowContent: false` (the default): the documents name the files of the tree.
- **Repeat**: yes.

### T14. A scope test: first a dry run, then the scope

Items 38 to 46, and 56.

- **Do**: on a DME setup configuration with the scope of the setup. First a copy with `scope.dryRun: true` and a test
  with `scopeCapture: true` ("PRBS, TXVDD sweep, scope" or a "PRBS31 ... scope scan"); then the same with `dryRun:
  false`. Before: the extra `scope` in the environment of the tool (`/opt/svt/its3tool/bin/python -m pip show pyvisa
  pyvisa-py`), the address of the network adapter of the scope (`ip -o -4 addr show`), and the handshake files of
  `/tmp` (B5). Compare with a capture of today's script on the same chip.
- **Look at**: the dry run: one `.DRYRUN.txt` per drive in `scope/`, `scope.sawDriving` of the summary true (the program
  publishes the handshake: items 40, 41). The real capture: the driver loads and the scope opens (item 38: the first
  thing to try), the CSV files in `scope/` with the names of today, `scope` of the summary (`captures`, `ended`,
  `error`), the time of the set-up and of each acquisition (item 42), the lines of the drivers in `its3tool.log` (item
  45), a drive whose capture failed (item 46), the owner of `/tmp/mosaix_scope_mode.*` after it (item 56). `pip show`
  gives the versions (item 39); the warning `preflight_network` when the adapter has no address in the network of the
  scope (item 44). Under the agent: A5 (a capture that is left after its test, item 43; the lines of the drivers in
  the log of the agent, item 45).
- **Write down**: the versions of `pyvisa` and `pyvisa-py` of today's script and of the tool; the files and their size
  against today's; the times; every ERROR line of the capture.
- **When it fails**: `scope.error` of the summary and the log say why. A connection that fails: the address, the
  adapter, the VISA backend. The test itself goes on: a failed capture never changes its result.
- **Repeat**: yes.

### T15. The documents of the catalogue

Items 47 to 53.

- **Do**: with the team, against the copy of the catalogue: the firmware of "HS channels, NJ test" and "Tile, minimal"
  (item 47: today their files load none); the firmware version of each setup configuration (item 48: 2.15.0, but 2.14.0
  in `_scope` and 2.12.0 in `_prim_only` today); the time limits (item 49: each `timeoutMinutes` against the real time
  of the sequence, from T4 and today's logs); which setup configuration each test uses (item 50); the scope of the two
  DME setup configurations (item 51); what `-o local` chooses (item 52, question 7); `alwaysProgram: true` (item 53).
- **Look at**: each document that a run of T4 to T14 used.
- **Write down**: each correction, as a new configuration with a new name in the copy of the catalogue.
- **When it fails**: a document that is wrong is not seeded; it gets a new name.
- **Repeat**: yes.

## With the agent, from the UI

The documents are in the database (`seed-its3.mjs`, step 5 of the page of the agent), and the service of the setup runs
(step 6). The tests are made in the UI. Watch the setup, and `journalctl -u svt-test-processing-agent@<instance> -f` in
a terminal.

### A1. The service and its environment

Items 23, 54, 55 and 56.

- **Do**: `sudo systemctl enable --now svt-test-processing-agent@<instance>`; `node scripts/run-test.mjs state --setup
  <id> --broker <broker>` (the tool `ok: true`); the page of the test setups of the UI ("Ready: ITS3"). Compare the
  environment of the service with the one of a terminal of today: `sudo systemd-run --pipe --wait -p User=<user> -p
  EnvironmentFile=/etc/svt/test-processing-agent/<instance>.env -p Environment=NODE_ENV=production -p
  Environment=NO_COLOR=1 bash -c 'cd <tree> && source setup.sh load && env | sort' > env-service.txt` (the variables of
  the unit too), and the same `bash -c ...` in a terminal of `<user>` into `env-terminal.txt`; `diff` the two (keep both
  files at the laboratory: they may hold secrets). The device of the FPGA programmer: `ls -l` of its device file, and
  `id <user>`.
- **Look at**: what the terminal has and the service has not (item 54); whether the device of the FPGA programmer may be
  used by a group of `<user>`, or only by the `uaccess` of a desktop login (item 55: `getfacl` of the device shows a
  user entry); the owner of `/tmp/mosaix_scope_mode.*` (item 56).
- **Write down**: the variables that the service lacks and that the programs need; how the device is reached.
- **When it fails**: a variable that `setup.sh` needs from a login shell: set it in the environment file of the agent
  (it reaches the programs), or ask the team to make `setup.sh` set it; bring it back. A device that only a desktop
  login reaches: a rule of udev with a group of `<user>` (the admin of the computer).
- **Repeat**: yes.

### A2. One test from the UI: its progress and its result

Item 59.

- **Do**: in the UI, a new test of "ITS3 wafer primary" on the chip in contact, with the setup configuration of the
  setup; **Run**. Watch the panel of the setup and the list of the tests. During the test: `systemctl status
  svt-test-processing-agent@<instance>` (the tool and the program in the control group, under `node`).
- **Look at**: the progress message follows the newest line of the program (a line that comes right before a long
  silence may show only later: a known limit of the kit); the result in the list ("Completed", the message); the files
  in `<results folder>/test-<id>/`; after the test, `systemctl status` shows only `node` in the control group (item 59).
- **Write down**: the result against the run of T4; the time; what the UI showed.
- **When it fails**: the tool is not `ok`: the page of the agent, "When something is wrong". The test ends with "The
  state of the setup is unknown": look at the setup, then the files and the log.
- **Repeat**: yes (a new test each time: a test runs once).

### A3. An abort from the UI

Items 10, 14 and 36, under the agent.

- **Do**: a person watches the setup. A new test of the primary sequence; **Run**; when the program runs, **Abort**.
- **Look at**: the record `CANCELLED`, `Sequence CANCELLED: RunSequence was ended`; in `result.json` `stoppedWith`,
  `stopSeconds`, `safeState`; `safe_state.log`; the setup; the log of the agent (`[ITS3] ... RunSequence: the abort:
  SIGINT to its process group`).
- **Write down**: as T2; the time from the abort to the record.
- **When it fails**: as T1.
- **Repeat**: yes, when the setup is in order.

### A4. Two tests in the queue of the Supervisor

- **Do**: two new tests of the setup (the primary sequence twice, or the primary and a link test); select both; **Run
  selected**.
- **Look at**: the second starts after the first is recorded; each loads what it needs (`fpga` of the summary); the
  queue in the UI.
- **Write down**: the order and the times.
- **When it fails**: a test that waits: the reason of the queue in the UI (the Supervisor says why it waits).
- **Repeat**: yes.

### A5. A scope test from the UI: first a dry run, then the scope

Items 43, 45 and 56, under the agent.

- **Do**: as T14, but from the UI. In the database there must be a setup configuration of the setup with the scope and
  `scope.dryRun: true`, under a name of its own (B4: a configuration cannot be changed later). A new test of "ITS3 PRBS:
  PRBS, TXVDD sweep, scope" (or of "ITS3 HS channel pattern"), first with that dry run setup configuration, then with
  the real one; **Run**. Right after each, a second test that uses the scope (the same test again).
- **Look at**:
  - the log of the agent (`journalctl -u svt-test-processing-agent@<instance>`): the lines of the capture and of the
    drivers of the scope, marked `[ITS3]`. Under the agent the tool runs `serve`, and the drivers print their steps
    into its error output, which the agent logs (item 45): how many lines, and whether they help a person;
  - `scope` of the summary in `result.json` of the results folder (`captures`, `sawDriving`, `ended`, `dryRun`,
    `error`), and the folder `scope/` of the test: one `.DRYRUN.txt` per drive for the dry run, the CSV files for the
    real one, as in T14;
  - the time from the end of the program to the record: the tool waits for a capture that still runs
    (`joinTimeoutSeconds`, 120 s by default); a capture that did not end in that wait is left (`scope.error`: `The scope
    capture did not end within ... it was left, and ends with the tool`). Under the agent the tool ends after each test,
    so a left capture is cut with it, maybe in the middle of a transfer (item 43): does the second test connect to the
    scope, and take its acquisitions?
  - the owner of `/tmp/mosaix_scope_mode.*` after the test (item 56).
- **Write down**: the number of lines of the drivers in the log of the agent; the times; the files against T14 and
  against today's script; whether the second test could use the scope.
- **When it fails**: as T14. A scope that the second test cannot reach: write down how long it took to come back (or
  what brought it back), and bring it back.
- **Repeat**: yes.

### A6. A stop of the service during a test

Items 57 and 13.

- **Do**: a person watches the setup. A new test of the primary sequence; when the program runs: `time sudo systemctl
  stop svt-test-processing-agent@<instance>`.
- **Look at**: the record `CANCELLED` as for an abort; the log of the agent (the interrupt step of the stop of the
  program, the safe state, `The finish of test <n> is in the DB`); the time `systemctl stop` took (well under 260 s);
  `systemctl status`: `inactive (dead)`, no process left; `ps -eo pid,ppid,pgid,user,args`: nothing of the test.
- **Write down**: the time of the stop; the state of the setup.
- **When it fails**: a stop that ran into `TimeoutStopSec`: the journal says `State 'stop-sigterm' timed out. Killing.`;
  the test is recorded "unknown" at the next start: look at the setup.
- **Repeat**: yes, when the setup is in order. Start the service again after it.

### A7. Only with the yes of the team: a kill during a test

Item 58, and the kit's item on the parent-death signal. **A kill leaves the setup as the program left it, without the
safe state**: do it only on a sequence and at a moment where the team says that this is harmless, with a person ready
to bring the setup into its safe state by hand.

- **Do**: no other test in the queue of the setup. A new test; when the program runs, kill the tool: find it with
  `pgrep -af '[i]ts3tool --config'` (the brackets keep the line of `pgrep` itself out), then `sudo kill -KILL <its
  pid>`. Then, on another new test, kill the agent: `sudo kill -KILL "$(systemctl show -p MainPID --value
  svt-test-processing-agent@<instance>)"`. systemd starts it again after 10 s; to hold the queue until the setup is in
  order, `sudo systemctl stop svt-test-processing-agent@<instance>` (it records the test at its next start).
- **Look at**: the kill of the tool: the program ends with it (the parent-death signal), the record `ERROR`, `The tool
  of family ITS3 ended during test <n> without a reply (signal SIGKILL). The state of the setup is unknown: ...`. The
  kill of the agent: the journal says `Killing process <pid> (its3tool) with signal SIGKILL` and the same for the
  program; the agent starts again after 10 s, and records the test `ERROR`, `The agent stopped during test <n>. The
  state of the setup is unknown: ...` about 3 minutes later. The setup after each kill.
- **Write down**: what the setup looked like after the kill; how long the record took.
- **When it fails**: the program runs on after the kill of the tool: write down its process (`ps`), and stop it as
  today; bring it back.
- **Repeat**: only with the yes of the team.

## Side by side

### S1. The same chip, the same sequence, the old way and the new way

- **Do**: on the same chip in contact, the same sequence (the primary one first, then each kind that the team runs):
  once with today's script (its config file, one chip), once from the UI (A2). In that order or the other; never both
  at once. After today's script, delete `<stateDir>/fpga.json` if a document has `alwaysProgram: false`.
- **Look at**, and compare:
  - the result word (`Overall result`) of both, and the record of the new way;
  - the result folder of both: its name (the chip name: question 2), where it is (`-o`), its files, their names and
    sizes, and the summary files of the programs;
  - the command lines (the log of today's script, `its3tool.log` or the log of the agent);
  - the firmware loads and their time; `set_daq.py`; the time of the whole run;
  - with the scope: the CSV files of both.
- **Write down**: a table: sequence, chip, the old result, the new result, the result folders, what differs and why.
- **When it fails**: a result that differs: run both again; a difference that stays is the most important thing to
  bring back.
- **Repeat**: yes: each run is a normal test of the chip.

## What to bring back

### R1. The results of the day

- **The corrected documents**: the copy of the catalogue with every correction as a new configuration (T15), seeded
  only after it was tried.
- **The corrected facts of the stand-in**: for each item of "To confirm at the bench" what was seen, by its number
  (the table below), in the form "item 10: `RunSequence` ends on the interrupt within <n> s, exit code <n>". The next
  ticket of the tool marks each item in [poc/progress.md](poc/progress.md) and corrects the stand-in.
- **The answers of the team** to the questions of #472.
- **What must change in the tool**, in the kit or in the agent, each with what was seen and the files of the run (with
  example values in place of the values of the laboratory).
- **The local file**: `stop` and `safeState` as they were set at the end (T2), without the paths.

## Every item, and its step

The items of "To confirm at the bench" of [poc/progress.md](poc/progress.md#to-confirm-at-the-bench), by their number,
and the items of the kit ("What only a run at a real setup can show, from #494", in the
[progress page of the kit](../../../Documentation/Tools/test-tools/progress.md)), K1 to K8 in their order there.
`tests/test_bench_checklist.py` fails when an item of either list has no row here.

| Item | What | Checked in |
|---|---|---|
| 1 | The result line | [T4](#t4-one-short-sequence-to-its-end), [T5](#t5-what-the-programs-print) |
| 2 | The result folder line | [T4](#t4-one-short-sequence-to-its-end), [T5](#t5-what-the-programs-print) |
| 3 | The folder name of a sequence | [T5](#t5-what-the-programs-print), [S1](#s1-the-same-chip-the-same-sequence-the-old-way-and-the-new-way) |
| 4 | Every other line | [T5](#t5-what-the-programs-print) |
| 5 | `LIVE` lines | [T5](#t5-what-the-programs-print) |
| 6 | ANSI colours | [T5](#t5-what-the-programs-print) |
| 7 | Very long lines, other encodings | [T5](#t5-what-the-programs-print) |
| 8 | The two outputs | [T5](#t5-what-the-programs-print) |
| 9 | Exit codes | [T6](#t6-how-the-programs-end), [T12](#t12-a-test-of-singletest-runtest) |
| 10 | The interrupt | [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T2](#t2-the-abort-as-the-agent-does-it-serve-and-its-control-line), [A3](#a3-an-abort-from-the-ui) |
| 11 | The terminate | [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T6](#t6-how-the-programs-end) |
| 12 | A crash | [T6](#t6-how-the-programs-end) |
| 13 | Children | [T6](#t6-how-the-programs-end), [A6](#a6-a-stop-of-the-service-during-a-test) |
| 14 | What a program prints while it is stopped | [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T6](#t6-how-the-programs-end), [A3](#a3-an-abort-from-the-ui) |
| 15 | The options | [T4](#t4-one-short-sequence-to-its-end), [T7](#t7-the-command-line-and-the-paths) |
| 16 | Paths | [T7](#t7-the-command-line-and-the-paths), [T13](#t13-the-content-form-of-a-description-d9) |
| 17 | Without `setup.sh load` | [T7](#t7-the-command-line-and-the-paths) |
| 18 | The chip name | [T7](#t7-the-command-line-and-the-paths), [S1](#s1-the-same-chip-the-same-sequence-the-old-way-and-the-new-way) |
| 19 | Two runs within one second | [T7](#t7-the-command-line-and-the-paths) |
| 20 | `source setup.sh load` | [T8](#t8-setupsh-load-and-the-computer) |
| 21 | What it does to its caller | [T8](#t8-setupsh-load-and-the-computer) |
| 22 | What it puts into the environment | [T8](#t8-setupsh-load-and-the-computer) |
| 23 | The environment of the agent reaches the programs | [A1](#a1-the-service-and-its-environment) |
| 24 | Once per test | [T8](#t8-setupsh-load-and-the-computer) |
| 25 | git | [T8](#t8-setupsh-load-and-the-computer) |
| 26 | Python | [T8](#t8-setupsh-load-and-the-computer) |
| 27 | The test system descriptions | [T8](#t8-setupsh-load-and-the-computer) |
| 28 | The sequence files | [T8](#t8-setupsh-load-and-the-computer) |
| 29 | The order of the steps | [T9](#t9-the-steps-that-prepare-the-setup), [T11](#t11-a-link-test-and-the-same-test-again) |
| 30 | `program_mts.py` | [T9](#t9-the-steps-that-prepare-the-setup), [T11](#t11-a-link-test-and-the-same-test-again) |
| 31 | `set_daq.py` | [T9](#t9-the-steps-that-prepare-the-setup), [T13](#t13-the-content-form-of-a-description-d9) |
| 32 | What `set_daq.py` and the others leave running | [T9](#t9-the-steps-that-prepare-the-setup) |
| 33 | How long each step takes | [T4](#t4-one-short-sequence-to-its-end), [T9](#t9-the-steps-that-prepare-the-setup) |
| 34 | The memory of the loaded firmware | [T10](#t10-the-memory-of-the-loaded-firmware) |
| 35 | The rule of `SingleTest` | [T12](#t12-a-test-of-singletest-runtest) |
| 36 | The safe state | [B3](#b3-the-local-file-and-the-safe-state), [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T2](#t2-the-abort-as-the-agent-does-it-serve-and-its-control-line), [A3](#a3-an-abort-from-the-ui) |
| 37 | The status file | [T9](#t9-the-steps-that-prepare-the-setup) |
| 38 | A real capture | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 39 | The versions of `pyvisa` and `pyvisa-py` | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 40 | The handshake of the real programs | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 41 | Which tests drive a pattern | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 42 | How long a capture takes | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 43 | A capture that is left under `serve` | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope), [A5](#a5-a-scope-test-from-the-ui-first-a-dry-run-then-the-scope) |
| 44 | The network adapter of the scope | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 45 | The output of the drivers | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope), [A5](#a5-a-scope-test-from-the-ui-first-a-dry-run-then-the-scope) |
| 46 | A drive whose capture failed | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope) |
| 47 | The firmware of two tests | [T15](#t15-the-documents-of-the-catalogue) |
| 48 | The firmware version | [T15](#t15-the-documents-of-the-catalogue) |
| 49 | The time limits | [T15](#t15-the-documents-of-the-catalogue) |
| 50 | One setup configuration per test configuration | [T15](#t15-the-documents-of-the-catalogue) |
| 51 | The scope of the two DME setup configurations | [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope), [T15](#t15-the-documents-of-the-catalogue) |
| 52 | `-o local` | [T4](#t4-one-short-sequence-to-its-end), [T15](#t15-the-documents-of-the-catalogue) |
| 53 | `fpga.alwaysProgram: true` | [T10](#t10-the-memory-of-the-loaded-firmware), [T11](#t11-a-link-test-and-the-same-test-again), [T15](#t15-the-documents-of-the-catalogue) |
| 54 | The environment of the service | [A1](#a1-the-service-and-its-environment) |
| 55 | The device of the FPGA programmer under a service | [A1](#a1-the-service-and-its-environment) |
| 56 | The handshake files of the scope under the user of the service | [B5](#b5-the-computer-before-the-first-run), [T14](#t14-a-scope-test-first-a-dry-run-then-the-scope), [A1](#a1-the-service-and-its-environment), [A5](#a5-a-scope-test-from-the-ui-first-a-dry-run-then-the-scope) |
| 57 | How long a stop of the service takes | [A6](#a6-a-stop-of-the-service-during-a-test) |
| 58 | A crash or a `SIGKILL` of the agent kills the program | [A7](#a7-only-with-the-yes-of-the-team-a-kill-during-a-test) |
| 59 | A process that a program leaves running | [T6](#t6-how-the-programs-end), [A2](#a2-one-test-from-the-ui-its-progress-and-its-result) |
| K1 | How `RunSequence` and `RunTest` end on `SIGINT` | [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T2](#t2-the-abort-as-the-agent-does-it-serve-and-its-control-line) |
| K2 | A child that leaves its process group, or changes its user | [T6](#t6-how-the-programs-end) |
| K3 | A program that hangs on `SIGKILL` | [T1](#t1-the-abort-first-ctrlc-on-a-short-sequence), [T6](#t6-how-the-programs-end) |
| K4 | The form of the output, and its buffering into a pipe | [T5](#t5-what-the-programs-print) |
| K5 | No standard input, no terminal | [T4](#t4-one-short-sequence-to-its-end), [T5](#t5-what-the-programs-print) |
| K6 | The parent-death signal under the agent | [A7](#a7-only-with-the-yes-of-the-team-a-kill-during-a-test) |
| K7 | A program that opens a tty device | [T6](#t6-how-the-programs-end) |
| K8 | Windows | does not apply: the ITS3 tool runs on Linux only (D19) |
