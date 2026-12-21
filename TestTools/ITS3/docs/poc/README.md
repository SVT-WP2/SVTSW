# ITS3 test tool: start here

The start page for anyone, person or AI agent, who works on a ticket of the ITS3 test tool: feature
[#472](https://github.com/SVT-WP2/SVTSW/issues/472) (ITS3 Test Tool :: PoC) and its tickets. The tickets are written to
be done one per session, by somebody who has not seen the discussion behind them. This page and
[progress.md](progress.md) carry what one session must pass to the next.

## Read, in this order

1. **The ticket.** It names what to read for it, what to build, the tests, and when it is done.
2. **This page**, then **[progress.md](progress.md)**: what earlier tickets did differently from their text, what they
   found, and the list "To confirm at the bench". It wins over a ticket where they differ, because it is newer.
3. **The plan**: #472, all of it: the goal, the decisions D1 to D19, "The configuration", "One test, step by step", the
   questions for the ITS3 team.
4. **How to write a test tool**: [TestTools/README.md](../../../README.md), with "A test that runs a program" and "A
   local file of the computer". The kit: [Shared/svt-tool-kit/README.md](../../../../Shared/svt-tool-kit/README.md),
   above all "The modes", "The hooks", "A test tool", "A test that runs a program", "Test helpers". What the two
   tickets of the kit built (#493, #494): the
   [progress page of the kit](../../../../Documentation/Tools/test-tools/progress.md).
5. **The tool**: its [README](../../README.md), then the code: `its3tool/`, the stand-in `its3tool/standin/`, the tests.
   The tests of today as documents: [examples/catalogue.json](../../examples/catalogue.json) and the files it names
   (#498); the page for the ITS3 team: [docs/from-the-script.md](../from-the-script.md).
6. **Today's script, on the branch that is used at the bench**: read it there, never check it out, never merge it:
   `git show origin/sc_er2b_fromdev_its3agent:ITS3TestAgent/<file>` (the list: `git ls-tree --name-only
   origin/sc_er2b_fromdev_its3agent ITS3TestAgent/`). `its3_test_agent.py` (`_source_setup`, `_run_cmd`,
   `iter_loggable_cmd_output`, `_program_fpga`, `run_sequence`), `extract_run_csv.py` (`RESULT_PATTERN`,
   `OUTPUT_DIR_PATTERN`: all that is known here of what a real program prints), and the config files
   `its3_test_agent_config*.json` (the command lines of today). **Those config files hold host names, a user name,
   addresses and paths of a laboratory: none of them may reach a file, a test, a log or a report of this feature.**

## The tickets

In the tickets **I1 is #493, I2 is #494, I3 is #495, I4 is #496, I5 is #497, I6 is #498, I7 is #499, I8 is #500 and I9
is #501**.

| # | Ticket | Needs |
|---|---|---|
| [#493](https://github.com/SVT-WP2/SVTSW/issues/493) | I1: Tool Kit :: A Local File for a Tool (Options before the Mode, the Config Hook, the Precheck) | phase 1 (#465) |
| [#494](https://github.com/SVT-WP2/SVTSW/issues/494) | I2: Tool Kit :: Programs in a Test | phase 1 (#465) |
| [#495](https://github.com/SVT-WP2/SVTSW/issues/495) | I3: ITS3 Test Tool :: Frame, Configurations and the Test Type Sequence | #493, #494 |
| [#496](https://github.com/SVT-WP2/SVTSW/issues/496) | I4: ITS3 Test Tool :: Firmware, DAQ, the Test Type SingleTest and the Safe State | #495 |
| [#497](https://github.com/SVT-WP2/SVTSW/issues/497) | I5: ITS3 Test Tool :: Scope Capture | #496 |
| [#498](https://github.com/SVT-WP2/SVTSW/issues/498) | I6: ITS3 :: The Tests of Today as Documents, and the Page for the ITS3 Team | #497 |
| [#499](https://github.com/SVT-WP2/SVTSW/issues/499) | I7: ITS3 :: Seed and a Simulated Setup | #498, phases 2 to 4 |
| [#500](https://github.com/SVT-WP2/SVTSW/issues/500) | I8: ITS3 :: The Agent on the Computer of the Setup | #499 |
| [#501](https://github.com/SVT-WP2/SVTSW/issues/501) | I9: ITS3 :: First Run at the Bench, Side by Side | #500. **For people at the setup, not for an AI agent**: [the checklist](../bench-checklist.md) |

The notes of the two tickets of the kit (#493, #494) are in
[Documentation/Tools/test-tools/progress.md](../../../../Documentation/Tools/test-tools/progress.md); the notes of the
tickets of the tool, from #495 on, in [progress.md](progress.md).

## Branches and commits

- **One commit per ticket** on the feature branch `472-its3-test-tool`. Each ticket is done on its own branch
  (`<issue>-<short-name>`), cut from the tip of the feature branch. The session that runs the tickets for the owner has
  the work reviewed, and squashes it into one commit on the feature branch.
- **No pull request per ticket, and nothing is pushed** while a ticket is done. When the tickets are in, the owner
  opens one pull request of the whole feature.
- Commit messages: `#<issue> :: <what the commit does>`. No AI attribution lines.
- What a ticket did differently from its text, and what the later tickets must know, goes into
  [progress.md](progress.md), in the same commit as the work. Every guess about the real programs goes into its list
  "To confirm at the bench".

## How to run the checks

From the folder of the tool, with Python 3.12, in a virtual environment `.venv` (git ignores it). The tool runs on
Linux only (D19).

```sh
cd TestTools/ITS3
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m flake8 its3tool tests
python -m pytest tests -q -rs
its3tool describe
its3tool --mock run examples/run-sequence.yaml      # every script file of examples/
its3tool --mock run examples/run-single-test.yaml
its3tool --mock run examples/run-scope-test.yaml
```

The last checks write `out/sequence`, `out/single-test` and `out/scope-test` into the working directory (git ignores
`out/`; remove them before the next run). Three tests of the scope (#497) use the real `pyvisa`: they are skipped
without the extra `scope`. To run them, install it once in a second virtual environment (outside the folder, or one
that git ignores): `python -m pip install -r requirements.txt` and `python -m pip install -e ".[scope]"`, then
`python -m pytest tests/test_scope.py -q -rs` there.
The tests need `bash`, `git` (two tests are skipped without it) and the system's `python3` (the programs of the stand-in
run with it). CI runs the same on Linux (`.github/workflows/test-tools-its3.yml`).

A ticket that changes the kit (`Shared/svt-tool-kit/`) also runs the checks of the kit and of the Dummy tool: both use
the kit. A ticket of the tool does not change the kit: a fault of the kit goes into [progress.md](progress.md) and the
report of the ticket.

## Rules for every ticket

- **Side by side.** Nothing of `ITS3TestAgent/` changes, and the tool imports nothing from it. The measurements of
  today keep running. The one ticket that copies code from it (#497) says which files and which changes are allowed.
- **No value of a document reaches a shell (D7).** A command is a list of words that the tool builds from values that
  its checks passed; the precheck refuses a wrong document before anything runs, with a message that names the key.
- **The environment of the programs is never written down**: not into a file of the output folder, not into a log,
  not into the summary. It may hold secrets of the computer.
- **Nobody here can run the real test programs** (D3). A fact about them that today's script does not show is a guess:
  write it into "To confirm at the bench" of [progress.md](progress.md), and go on. Never present a guess as a fact.
- **The programs of the stand-in** use the standard library only, run on Python 3.9 (the system's `python3` of the
  servers), are package data (never a Python package), keep their mode `x`, and write nothing anywhere without the
  variables of the tests.
- **The repository is public.** No real address, host name, user name, password, token or person's name in code,
  tests, logs, examples, docs or commit messages: example values only (`192.0.2.x`, `/opt/its3/...`, `/etc/svt/...`).
- **Linux only** (D19), Python 3.12 for the tool. The tests need no network and no hardware; bound every child process
  of a test with a time limit, and leave no process running.
- **Plain English** in messages, docs and commit messages: short sentences.
- **A doc changes in the same ticket as the behaviour it describes.**

## When the ticket and the code disagree

The tickets were written against the commit "#471 :: SVTSupervisor :: PoC", before the code.

- A small mistake (a name, a test that cannot work as written): the code wins. Fix it in your work, and say what and
  why in [progress.md](progress.md).
- A change of a key of one of the two documents or of the local file, of the name of a test type, of an option of the
  kit, or of a file name that a later ticket or the ITS3 team relies on: stop and ask the owner, or the session that
  runs the tickets for the owner. Do not decide it alone.
- Never weaken a check of a document or the clean-up of a test to make a test pass.
