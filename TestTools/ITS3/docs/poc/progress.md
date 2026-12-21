# ITS3 test tool: progress notes

What each ticket of [#472](https://github.com/SVT-WP2/SVTSW/issues/472) from #495 on did, what it found, and what the
next ones must know. The notes of the two tickets of the kit (#493, #494) are in
[Documentation/Tools/test-tools/progress.md](../../../../Documentation/Tools/test-tools/progress.md). Every ticket
updates this page in its own commit. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as
done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Branch | Note |
|---|---|---|---|
| #495 I3 | done | `495-its3-tool-frame` | `TestTools/ITS3/` 0.1.0: the tool `its3tool` of the family ITS3, its local file, the two documents with all their keys and checks, the stand-in tree, the test type `Sequence`; the CI workflow `test-tools-its3.yml`; these pages |
| #496 I4 | done | `496-its3-tool-preparation` | The steps that prepare the setup (the FPGA with the memory of the loaded firmware, the DAQ and its status file), the test type `SingleTest`, the safe state and the one clean-up function; the local keys `daqStatusFile` and `safeState`; the stand-in's `RunTest`, `program_mts.py`, `set_daq.py`, `standin_safe_state.py` and firmware files |
| #497 I5 | done | `497-its3-tool-scope` | The scope capture: today's capture code copied into `its3tool/scope/`, the checks of the key `scope`, the capture in both test types with its end in the one clean-up function, the extra `scope` (`pyvisa`, `pyvisa-py`), the scope mode of the stand-in, the examples with a scope; the refusal of #495 for `scopeCapture` is gone |
| #498 I6 | done | `498-its3-documents` | Every test of today's config files as documents: five setup configurations, eight test types with sixteen configurations, `examples/catalogue.json`; the page for the ITS3 team `docs/from-the-script.md`; `tests/test_catalogue.py`. No change of the code of the tool or of the stand-in |
| #499 I7 | done, in review | `499-its3-seed-sim-setup` | The seed `TestProcessingAgent/scripts/seed-its3.mjs` (with `scripts/lib/its3-family.mjs`, the shared `scripts/lib/seed.mjs`, their specs); the stand-in cases as documents (`examples/standin-case-*.json5`, the block `standinCases` of the catalogue); the ITS3 tool in the image of the agent and its check in CI; the service `svt-test-processing-agent-its3-sim` (profile `test-processing-its3-sim`) on the local stack and the dev server; the docs. No change of the code of the tool, of the stand-in, of `TestProcessingAgent/src`, `SVTSupervisor/`, `DbAgentNext/`, `UI/` |
| #500 I8 | done, in review | `500-agent-native-service` | The agent on the computer of a setup, without a container: the template unit `TestProcessingAgent/deploy/svt-test-processing-agent@.service` and `deploy/agent.env.example` (with a spec of both), the section "On the computer of a setup, without a container" of the runtime page, the checklist of the first run `docs/bench-checklist.md` (with `tests/test_bench_checklist.py`), the items 54 to 59 of "To confirm at the bench"; run as a plain process and as a service of a user with `its3tool --mock`. No change of the code of the tool, of the stand-in, of the code of `TestProcessingAgent/src`, of the image and the compose files |

## To confirm at the bench

**Every guess that the stand-in and the tool make about the real programs.** Nobody here can run them (D3). What
today's script and its helpers show is named as such; everything else is a guess. The bench run (#501) confirms or
corrects each line; a ticket that learns one marks it here. The kit's own list ("What only a run at a real setup can
show, from #494", in the progress page of the kit) holds too: the reaction of a program to `SIGINT`, children that
leave the process group, `sudo`, a hang on `SIGKILL`, buffering into a pipe, no standard input and no terminal.

### What the programs print

1. **The result line.** Known (the helper of today's script, `extract_run_csv.py`, `RESULT_PATTERN`): a line that
   matches `SUMMARY.*TestSequence: Overall result: (\S+)`. Guessed: the rest of the line (the stand-in prints
   `<date> <time> [SUMMARY] TestSequence: Overall result: <X>`), that the word is one of `SUCCESS`, `PARTIAL_SUCCESS`,
   `FAILURE`, `ERROR` (the docstring of the helper says so), that it may be coloured (the stand-in colours it; the kit
   removes the ANSI sequences first), that it is not a `LIVE` line (the tool reads the result only in the other
   lines, as the helper reads the log of today's script, which has no `LIVE` line), and that a program may print it
   more than once (the tool takes the last).
2. **The result folder line.** Known (`OUTPUT_DIR_PATTERN`): `SUMMARY.*TestSequence: Output directory \(chip 0\):
   <name>`, with a name `<date>_<time>_<die>_<wafer>_<SequenceName>` in today's helper. Guessed: that `(chip 0)` is
   always written so for one chip; the tool takes the word after the colon, whatever its form. Where the folder is
   (it depends on `-o`: question 7 of #472).
3. **The folder name of a sequence.** Known for six (the helper): `wafer_primary_seq` WaferPrimaryTestingSequence,
   `wafer_tile_seq` WaferTileTestingSequence, `wafer_tile_seq_min` WaferTileTestingSequenceMinimal, `wafer_hsch_seq`
   WaferHschTestingSequence, `wafer_prbs_seq` WaferPRBSTestingSequence, `ADC_seq` AdcSequence. **Made up** for
   `wafer_tile_seq_hs_ladder`, `wafer_hsch_seq_nj_test`, `wafer_prbs_txvdd_sweep_crosstalk`,
   `wafer_prbs_txvdd_sweep_scope`, `sbb_crosstalk_faultsearch` (only the stand-in uses them; the tool does not).
4. **Every other line is made up**: the start line that repeats the arguments, a line per step (`TestSequence: step
   <s> of <n>`), `TestSequence: step <s> of <n>: done`, the `helper process` line. Whether the programs print a step
   and a total that the tool could read (question 6 of #472): the tool sends no step and no percent.
5. **`LIVE` lines.** Known (`iter_loggable_cmd_output` of today's script): it removes the ANSI sequences, splits at
   `\r`, and drops a line that starts with `LIVE` after spaces. Guessed: that they redraw themselves with `\r` and no
   `\n`, that some are coloured or start with an erase of the line (`\x1b[2K`), that they come between the step lines,
   and how often (the stand-in: four per step). The tool drops them from `RunSequence.log` and uses the newest line of
   any kind as the progress message.
6. **ANSI colours.** Known: today's script removes `\x1b\[[0-9;?]*[ -/]*[@-~]`, so the programs print some. Which ones,
   and where: a guess (the stand-in colours `done` and the result word, and one `LIVE` line of four).
7. **Very long lines, other text encodings**: not known. The kit cuts a line at 64 KiB and replaces a byte that is not
   UTF-8.
8. **The two outputs.** The kit reads the standard output and the error output of a program in one pipe, as today's
   script did: a line of one may come between lines of the other. Whether a program prints its result line on the
   error output does not matter to the tool.

### How the programs end

9. **Exit codes.** The stand-in ends with 0 for every result unless its block says `exitCode`. What the real exit codes
   mean (question 5 of #472), and whether a program ends with a code that is not 0 after a result line (the tool keeps
   the result and adds `(exit code <n>)` to the message), is not known.
10. **The interrupt.** The stand-in prints `Interrupted` and ends with 130 at once. Whether `RunSequence` ends cleanly
   on `SIGINT`, leaves the hardware in order, and how long it needs (question 1): not known. The defaults of `stop`
   (10 s after the interrupt, 10 s after the terminate) are the defaults of the kit, not a measured time.
11. **The terminate.** The stand-in dies of `SIGTERM` (unless `ignoreTerminate`).
12. **A crash** of the stand-in is `SIGSEGV` (without a core file). What a real crash looks like: not known.
13. **Children.** The stand-in's child stays in its process group, so the kit's kill of the group ends it. Whether a
   real program starts a child that leaves the group (a daemon, `setsid`) or changes its user: not known.
14. **What a program prints while it is stopped**, and whether it matters to keep it. After an abort or the time
   limit those lines reach `RunSequence.log` (the stand-in prints `Interrupted`). After Ctrl+C or a signal to the tool
   they do not: the kit stops calling `on_line` then, and they go only to the log of the tool at DEBUG (lost under an
   agent, which runs `--no-log-file` at INFO). If the programs print there what a person needs (where they stopped,
   the state of the hardware), a later change of the kit can keep them (below, "For a later ticket of the kit").

### The command line

15. **The options.** Known (the command lines of today's config files): `RunSequence <sequence> <test system> -c <chip>
   -p <profile> -o <output>`, with `--reset-tile-status` or `--reset-hs-status` after them for some sequences, in this
   order. Guessed: that `-p` may be left out (every `RunSequence` line of today has it; only the `RunTest` lines of the
   impedance tests leave it out), that the options may come in another order, and what the program does with a wrong
   or a missing option (the stand-in: a usage line on the error output and exit code 2).
16. **Paths.** Known: today the program gets the tree paths relative to the tree (`Configs/...`), with the tree as its
   working folder; the tool does the same. Guessed: that it takes an absolute path of a file outside the tree for a
   description given as content (D9), and how the description files name each other (question 3).
17. **Without `setup.sh load`.** The stand-in refuses (exit code 1). What the real `RunSequence` does: not known.
18. **The chip name** for `-c`: the name of the device of the database (D15). Whether the programs and the result
   folders take it (question 2).
19. **Two runs of the same sequence on the same chip within one second** would share a result folder name in the
   stand-in (it reuses the folder). What the real program does: not known.

### setup.sh

20. **`source setup.sh load`.** Known: today's script runs `source <mosaix_root>/setup.sh load && env -0` with bash, in
   the tree, and gives every program the environment it leaves. Guessed: how long it takes (the tool gives it 60 s),
   what it prints (the tool keeps it in `environment.log`: a script that prints its variables would put them there,
   and the tool cannot tell), that it does not call `exit` (then `env -0` does not run,
   and the tool says `setup.sh load failed (exit code <n>)`), that `set -e` or `set -u` in it does not end the shell,
   that it does not use the file descriptor 9 (the tool opens its capture file there), that it needs no terminal and
   no input (it gets the null device), and that `env` is still on the `PATH` after it.
21. **What it does to its caller.** The stand-in changes the arguments of the shell (`shift`, `set --`); the tool copes
   with that. Whether the real one does: not known. Without the word `load` the stand-in prints a usage line and ends
   the shell with 1; what the real one does then: not known (the tool always gives `load`).
22. **What it puts into the environment.** The stand-in sets `ITS3_STANDIN_LOADED`, puts its `bin/` first on the `PATH`
   (as a script that activates a Python environment would), and exports a value with a line break. What the real one
   sets (a Python environment, ROOT, `LD_LIBRARY_PATH`, a token?): not known. The tool treats the whole environment as
   secret.
23. **The environment of the agent reaches the programs**: `bash` runs with the environment of the tool (that of the
   agent), as today's script ran it with its own. Whether something of the agent must not reach them: to decide with
   #500. The kit's launcher (`python -I launch.py`) runs with the environment of the programs for a moment before it
   becomes the program: an `LD_PRELOAD` or `LD_LIBRARY_PATH` of `setup.sh` reaches that Python too. **Decided in
   #500**: the environment of the agent reaches the programs, as it does now. On the computer of a setup it is the
   environment of the service: that of systemd, the variables of the environment file of the agent (the setup id, the
   broker, the tools, the results folder, the log levels, `APP_VERSION`: no secret), and `NODE_ENV=production`,
   `NO_COLOR=1` of the unit. Nothing of it must be kept from the programs. What it lacks against a login shell: point
   54.
24. **Once per test.** The tool runs `setup.sh load` at the start of every test (today's script did it once per run).
   Whether that is too slow, or must be so: question 4.

### The computer

25. **git.** Whether the tree is a git checkout, whether git is installed, and whether the tree belongs to the user of
   the agent (else git refuses it, `safe.directory`, and the version is `null`).
26. **Python.** The programs of the stand-in run with the system's `python3`; checked here on Python 3.9.25 (the system
   Python of the image `ubi9/python-312`) and 3.14.4. Which Python the real scripts of the tree need (question 8).
27. **The test system descriptions** (`Configs/SetupConfigs/Probe/ts_mit_vertical.json5`, `..._DME.json5`): their
   content is not known; the stand-in's are made up, and only read as JSON.
28. **The sequence files** (`Configs/SequenceConfigs/<name>.json5`): their format is not known. Those of the stand-in
   are strict JSON with a key `about` and a block `standin` that only the stand-in reads. That a real `RunSequence`
   reads JSON5 is a guess from the file endings.

### The steps that prepare the setup (#496)

29. **The order of the steps** is the one of today's script for one chip (its `run_sequence`): `set_daq.py` while the
   test system firmware is loaded, the link test firmware after it, just before the program; the tool does not restore
   the test system firmware after a test (D11), the next test loads what it needs. Guessed: that `set_daq.py` needs the
   test system firmware (question 4); that a link test with `daq.prepare: false` needs the test system firmware first
   (the tool loads it, as the order of the ticket says: a load that may be wasted); that nothing needs the restore
   right after a link test (today it happens after every chip); that removing the status file just before the program
   (not before `set_daq.py`) is right (today: before every step, after the load of its firmware).
30. **`program_mts.py`.** Known (today's script, `_program_fpga`): `./program_mts.py <setup> <firmware path>
   --no-spi`, in `fpga_program_dir`, with the environment of `setup.sh`; today's script always gives `--no-spi` (a
   comment says "for DME"): the tool gives it when `fpga.noSpi` is true. Guessed: what it prints (the stand-in: two
   lines), its exit codes (0 is a load that worked), that a load takes less than 600 s (the time limit of the tool,
   `fpga.TIMEOUT_S`), what it does on `SIGINT` in the middle of a load (the FPGA is then in a state that nobody knows;
   the tool forgets what is loaded), that a firmware path may be absolute (today's config files give one).
31. **`set_daq.py`.** Known (today's config files): `python3 utility_scripts/set_daq.py <setup_config> -s
   <profile>`, in the tree, with the environment of `setup.sh`; the profile may differ from the `-p` of the programs
   (`rs_ps` and `ps`). Guessed: what it prints, its exit codes, that it takes less than 600 s (`daq.TIMEOUT_S`;
   question 4: how long?), that it writes the status file `.daq_status.json` into the tree (the stand-in does so only
   for the tests; today's script removes that file from the tree before each step), and what it does on `SIGINT`. For
   a setup configuration with `testSystemContent` it gets `<output folder>/test-system.json5`, an absolute path out of
   the tree, as the program does (point 16): that it takes such a path is a guess too.
32. **The tool ends what `setup.sh`, `set_daq.py` or `program_mts.py` leave running in their process group.** When a
   program of a step ends, the kit sends `SIGKILL` to its process group (so that nothing of a test is left). Today's
   script ends nothing after a command: a helper that one of them starts in the background (a DAQ server, a daemon of
   the USB link) and that lets go of the output keeps running there, and is ended by the tool. If `set_daq.py` must leave a process running for the program, the
   tool breaks it: look at `ps` after `set_daq.py` at the bench. (A helper that leaves the group, with `setsid`, is
   not ended, and the kit waits at most 2 s for the pipe that it may hold.)
33. **How long each step takes**: `setup.sh load` (limit 60 s), `program_mts.py` (600 s), `set_daq.py` (600 s), the
   safe state (`timeoutSeconds`, 30 s by default, at most 60 s). The limits are guesses; a real step that needs longer
   ends the test with `ERROR` (`... ran longer than 600 s and was ended`), and the limit is a constant of the code
   (`fpga.TIMEOUT_S`, `daq.TIMEOUT_S`, `environment.ENVIRONMENT_TIMEOUT_S`). The time limit of the test
   (`timeoutMinutes`) is the one of the program only. Two FPGA loads per link test: how long they take is question 4.
34. **The memory of the loaded firmware** can be wrong (README, "The FPGA, and what the tool remembers"): a firmware that
   today's script or a person loaded, a power cycle of the test system without a restart of the computer. Guessed:
   that with `--no-spi` the FPGA loses its firmware on a power cycle (the firmware is not written into its flash); that
   a load with the same file, `programSetup`, `noSpi` and boot id leaves the same FPGA; that the boot id of Linux
   (`/proc/sys/kernel/random/boot_id`) is readable by the user of the agent. Whether the loaded firmware can be read
   from the FPGA (question 4): until the team answers, the documents of a real setup have `alwaysProgram: true`. The
   tool deletes the memory before every safe state command, because the safe state may switch the test system or the
   FPGA board off: what the safe state does to the FPGA is part of question 1. If it never touches it, the deletion
   only costs a load in the next test.
35. **The rule of `SingleTest`.** Today's script judges a `RunTest` only by its exit code. The tool: a result line
   decides, read with the same marks as for `RunSequence` (`SUMMARY ... TestSequence: Overall result: <X>`, and the
   result folder line); without one, the exit code 0 is `SUCCESS` and another exit code `ERROR`. Guessed: that
   `RunTest` prints no result line (the stand-in prints none by default), or, if it prints one, that it has the same
   form; what its exit codes mean (question 5). A `RunTest` that prints its result in another form, with the exit code
   0 for a failed chip, would be recorded as `SUCCESS`.
36. **The safe state** (question 1): what it is; that it fits in 60 s; that its command ends within 5 s of `SIGINT`
   (else the terminate, 5 s, the kill); that it needs the environment of `setup.sh` (it gets it); that running it when
   the setup is already safe does no harm; whether it must run after a normal end too (`after: always`; then the memory
   of the firmware is deleted after every test, and every test loads); what it does to the FPGA (point 34); that the end
   of a test after an abort fits in `abortGraceSeconds` (180 s) with the stop times that the programs really need. A
   normal end is a result line of the program (also `FAILURE` or `ERROR`, also with an exit code or a signal after it):
   whether a program that printed its result and then crashed leaves the setup safe is not known.
37. **The status file.** Known (today's config files): `daq_status_file: .daq_status.json`, relative to the tree, and
   `remove_status_file: true` in the files that run `RunSequence` and `RunTest`. A removal that fails is a warning, as
   today. Guessed: what writes it and why it must go before a program.

### The scope (#497)

**Nobody here has a scope.** Checked here: the dry run of the capture code against the stand-in, and that the class of
each driver is found through `MODEL_REGISTRY` and imported (with a fake `pyvisa`, and with the real `pyvisa` 1.16.2 and
`pyvisa-py` 0.8.1 in a second virtual environment). Nothing here opened an instrument.

38. **A real capture loads its driver, opens the scope and saves a file.** Not seen here: that
   `acquire.load_scope_class` loads `its3tool.scope.scopes.labmaster_mcm_utils` (or `dsa91204a_utils`) at the bench
   (the module paths of `MODEL_REGISTRY` were changed, `oscilloscope.scopes...` would never load), that `pyvisa` with
   the backend `pyvisa-py` opens `TCPIP0::<address>::inst0::INSTR` (VXI-11) or `::5025::SOCKET`, that the set-up and one
   acquisition work as in today's script, and that the CSV files (one per trace: `F1`, `C3`, `C4` with the defaults of
   the LabMaster) land in `scope/` of the output folder with the names of today. **This is the first thing to try at
   the bench**, with a test that has `scopeCapture: true` and `dryRun: false`, and to compare with a capture of today's
   script.
39. **The versions of `pyvisa` and `pyvisa-py`.** Today's `requirements.txt` names them without a version; the extra
   `scope` pins `pyvisa==1.16.2` and `pyvisa-py==0.8.1` (the newest on 2026-12-20). Which versions run at the bench
   today, and whether the drivers work with these: not known.
40. **The handshake of the real programs.** Known only from the copied code (`scope_mode_watcher.py`,
   `scope_mode_sim.py`, which mirror `ScopeModeSignal` of mosaix_test) and today's README: the two fixed files
   `/tmp/mosaix_scope_mode.json` and `/tmp/mosaix_scope_mode.stop`, the keys of the status file (`state`, `test_type`,
   `pattern`, `channels`, `pid`, `start_time_s`, `heartbeat_time_s`, `scan_point`), the heartbeat every 0.5 s, the stop
   file that ends a drive early. That the real programs read no variable for the two paths (so the tool watches the
   fixed paths, and one capture runs on a computer at a time) is from the same code. Not seen here.
41. **Which tests drive a pattern, and how.** Today's README: `HsChannelPattern` and `HsChannelLpgbt` tests with
   `scope_mode: true`. Guessed: that `wafer_prbs_txvdd_sweep_scope` (`RunSequence`) and the two
   `HsChannel/pattern_prbs31_*_scope_scan` tests (`RunTest`) publish the handshake; the stand-in's channels, modes (two
   channels one by one; a scan of three points), pattern (`PRBS31`) and drive time (5 s) are made up.
42. **How long a capture takes.** The first capture of a test sets the scope up (the LabMaster: the default setup, 8 s
   of sleep, then 2 s and 3 s more), then acquires (up to `acquisition_timeout_s`, 60 s, plus 10 s) and transfers each
   trace (up to 120 s each): minutes in the worst case. The drive of the program must last longer than
   `preCaptureDelaySeconds` and the acquisition (today's README says so). After a normal end the tool waits
   `joinTimeoutSeconds` (120 s by default) for a capture that still runs; after an abort only 30 s, so a capture in the
   middle of a transfer is left, and its CSV file may be cut.
43. **A capture that is left under `serve`.** The tool of an agent runs on after a test, so a capture that did not end
   in its wait keeps its thread (and its VISA session) until the call it is in returns; then it ends at its next look.
   Until then it may hold the scope (the next capture may not connect), and it touches the stop file once more, which
   may end a drive of the next test early. The tool logs a WARNING when a new capture starts while an old one still
   runs. How often this happens with a real scope: not known. **#500:** under the agent the tool runs one test and ends
   (one tool process per test, D13 of #469): a capture that is left is cut when the tool ends, maybe in the middle of a
   transfer. Whether the scope then takes the next connection: the checklist, A5.
44. **The network adapter of the scope.** Today's script can set its address with `sudo` (`scope_network.py`); the tool
   does not. A person sets it once (README, "The scope"). Whether the USB network adapters of the setups keep that
   address after a restart or a new plug, and whether the check `preflight_network` (one WARNING when no local address
   is in the /24 of the scope) is right for the networks of the setups: to see at the bench.
45. **The output of the drivers.** The drivers print their steps (`print`). Under `serve` and `call` the kit points the
   standard output to the error output, so the lines reach the log of the agent, not the JSON lines. In `run` they
   reach the terminal. Whether their amount matters: to see.
46. **A drive whose capture failed** runs its whole `test_duration`: the capture code makes the stop file after a
   failed acquisition, but not after a failed connection (as today). The failure is in the summary (`scope.error`).

### The documents of today (#498)

Each point is also in "What is still open" of [docs/from-the-script.md](../from-the-script.md).

47. **The firmware of two tests.** The files of today `its3_test_agent_config_nj.json` and `_tile_min` have no key of the
   FPGA, so today's run of their lines never programs it (`_program_fpga` returns when `fpga_firmware_<kind>` is
   missing), and those lines ran with whatever was loaded. By their own files the trigger word is the default of the
   script, `wafer_prbs_seq`, which names neither. The catalogue takes the firmware from the trigger words of the other
   files: "HS channels, NJ test" (`wafer_hsch_seq_nj_test`) the link test firmware, "Tile, minimal"
   (`wafer_tile_seq_min`) the test system firmware. And the tool loads it, where today nothing was loaded.
48. **The firmware version.** Every setup configuration names version 2.15.0. Today `_scope` names 2.14.0 (the two
   `HsChannel/..._scope_scan` tests) and `_prim_only` 2.12.0 (`wafer_primary_seq`). Whether those tests need the older
   version: a setup configuration with the other files is the way (the page says how).
49. **The time limits** (`timeoutMinutes`) are guesses: today's script has none. From the folder times of one run of one
   chip of today (the run CSV of the bench branch): primary about 5 minutes, tile about 1 hour 50, ADC about 2, HS
   channels about 40. The catalogue: 30, 360, 30, 120; 120 for the minimal tile; 240 for every other test. A test that
   runs longer is ended and is an `ERROR`: the ITS3 team sets the real limits (a new configuration).
50. **One setup configuration per test configuration.** The catalogue gives each test configuration the setup
   configuration that its file of today used. Whether a test is also run today with another setup (for example the
   primary sequence with the power supply): not known. The tool does not check the pair (only what a test needs:
   `scopeCapture` needs a `scope`, `linkTest` a link test file).
51. **The scope of the two DME setup configurations.** Both files of today name the same scope file
   (`oscilloscope/configs/labmaster_mcm_config.json`), so one address: the catalogue gives both the same example
   address. Whether the two kinds of setup use the same scope, and its address: the copy of the team says.
52. **`-o local`** in "DME with scope, SMU" (from `_scope`): what it chooses is question 7.
53. **`fpga.alwaysProgram: true`** in every setup configuration of the catalogue: every test loads the firmware, a link
   test twice (question 4: how long a load takes).

### The agent on the computer of the setup (#500)

The agent runs there as a service of systemd (`TestProcessingAgent/deploy/`), as the user who runs the measurements
today. Checked here only as a service of a user (`systemctl --user`) with `its3tool --mock`: see "#500: the runs".

54. **The environment of the service.** The tool, `setup.sh load` and every program start from the environment of the
   service: the one of systemd (a short `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL` of the user, the language of the
   system), the variables of the environment file of the agent, and `NODE_ENV=production` and `NO_COLOR=1` of the unit.
   Not the one of a login shell: what a terminal of today gets from the `.bashrc` of the user, from `/etc/profile.d/`,
   from a `module load` or from a conda environment is not there. Today's script runs from a terminal. Whether the real
   `setup.sh` or a program needs something of a login shell: not known. A program that honours `NO_COLOR` prints no
   colours under the agent (no harm to the tool: it removes the ANSI sequences anyway).
55. **The device of the FPGA programmer** (and of any other USB device of a program) under a service: a service has no
   login session, so it gets no access that a desktop login gives (the `uaccess` tag of udev). The access must come
   from a group of the user (a rule of udev with `GROUP=` and `MODE=`), which the service has. How the computer gives
   that access today: not known.
56. **The handshake files of the scope** (`/tmp/mosaix_scope_mode.json`, `.stop`) under the user of the service: the
   unit has no `PrivateTmp`, so the agent, today's script and the programs see the same `/tmp`. A file left there by
   another user cannot be replaced (the sticky bit of `/tmp`): whether a capture or a program then fails, and how it
   says so, is not known.
57. **How long a stop of the service takes with a real program**: `systemctl stop` during a test aborts it (the
   interrupt, the end of the program, the safe state, the record). It must end within `TimeoutStopSec` (260 s), else
   systemd kills what is left. A shutdown of the computer during a test waits for the same stop. With the stand-in it
   took 4 s.
58. **A crash or a `SIGKILL` of the agent kills the program at once.** The unit (`KillMode=mixed`) has systemd send
    `SIGKILL`
   to everything left in the control group when the agent has gone: the tool and the program end without the interrupt
   and without the safe state. What a real program leaves on the setup after a `SIGKILL` (the power of the chip, the
   FPGA, the DAQ) is not known: a person looks at the setup (the test is recorded "unknown" at the next start). As a
   plain process (without the unit) a tool whose agent died ends its test by itself, with the safe state; the unit
   trades that for the certainty that nothing runs on.
59. **A process that a program leaves running** (points 13 and 32): one that left its process group is not ended by the
   kit at the end of a test, but it stays in the control group of the service until the agent stops, and
   `systemctl status` shows it under the agent. Whether the real programs leave one: look after each kind of test.

## #495: what was built

The third ticket of #472, the first of the tool.

- `TestTools/ITS3/`: the package `its3tool` (0.1.0, `svt-its3-test-tool`, Python 3.12, no dependency of its own, the
  console script `its3tool`), `requirements.txt` (the kit by its path, with `json5`), `.flake8`, `.gitignore`, the
  README, `docs/poc/README.md` and this page.
- `its3tool/tool.py`: `TestTool(name="its3-tool", command="its3tool", family="ITS3")`, the config hook
  `local.read_local_file`, the import of `sequence`.
- `its3tool/local.py`: the local file (`Settings`, a frozen dataclass), its eight keys and checks, `--mock`
  (`STANDIN`), Linux only (`on_linux()`, `LINUX_ONLY`).
- `its3tool/documents.py`: `SETUP_CONFIG`, `SEQUENCE_CONFIG`, every check (`check_sequence`, the precheck), the rules of
  a value (`check_tree_path`, `check_word`, `check_file_name`, `check_chip`), `SequencePlan`.
- `its3tool/environment.py`: `load_environment` (the capture of `setup.sh load`), `parse_environment`,
  `mosaix_version` (git).
- `its3tool/programs.py`: the commands as lists of words (`environment_command`, `git_commands`,
  `run_sequence_command`).
- `its3tool/outcome.py`: `OutputReader` (the `on_line` of `RunSequence`), `word_after`, `sequence_outcome`, `record`.
- `its3tool/sequence.py`: the test type `Sequence` (`abort_grace_seconds=180`).
- `its3tool/standin/`: `mosaix_test/setup.sh`, `mosaix_test/build/RunSequence` (mode 755 in git), `mosaix_test/bin/`,
  21 sequence files (the 11 of today and the 10 cases of the tests), the two test system files, `fx3_tools/` and
  `firmware/` (a README each: git keeps no empty folder, and `--mock` needs the folders).
- `examples/`: `local.example.yaml`, `setup-config.json5`, `test-config-wafer-primary.json5`, `run-sequence.yaml`.
- Tests (297 after the review, none skipped here; about 45 s): `test_local.py` (62), `test_documents.py` (133),
  `test_run.py` (48), `test_serve.py` (9), `test_environment.py` (7), `test_standin.py` (22), `test_installed.py` (6),
  `test_examples.py` (6), `test_describe.py` (4). The two tests that can be skipped, without `git`: the version of a
  tree that is a checkout, and that the tool does not write the index of the tree.
- `.gitattributes`: `TestTools/ITS3/its3tool/standin/** text eol=lf`. `.github/workflows/test-tools-its3.yml`: the
  form of the Dummy workflow, `ubuntu-latest` only, with the run of the example.
- Docs: `TestTools/README.md` (the row of ITS3, the exception of the rule "Linux and Windows"),
  `Documentation/Tools/README.md` (a row for the tool).
- Nothing changed under `Shared/svt-tool-kit/`, `TestTools/Dummy/`, `TestProcessingAgent/`, `ITS3TestAgent/`.

## #496: what was built

The fourth ticket of #472. The tool now does for one chip what today's script does for one chip, but the scope (#497).

- **The steps of a test** (`its3tool/steps.py`, shared by both test types): 1. the checks, the files of a content form,
  the environment, the version; 2. the clean-up registered; 3. the FPGA, test system firmware; 4. the DAQ
  (`set_daq.py`); 5. the FPGA, link test firmware; 6. the status file of the DAQ removed; 7. the program and the
  outcome. A step that fails is an `ERROR` with its message, and the later steps do not run.
- **The FPGA** (`its3tool/fpga.py`): `./program_mts.py <programSetup> <firmwareDir>/<file> [--no-spi]` in
  `fpgaProgramDir`, 600 s, `program_mts.log`. **The memory** (`its3tool/memory.py`): `<stateDir>/fpga.json` with the
  file name, size and change time (ctime, ns) of the firmware, `programSetup`, `noSpi`, the boot id, `loadedAt`; deleted
  before a load, written after a load that worked (a temporary file in `stateDir`, flushed with `fsync`, renamed with
  `os.replace`); a write that fails is a WARNING. The summary key `fpga: {loaded, now}`.
- **The DAQ** (`its3tool/daq.py`): `<python> utility_scripts/set_daq.py <testSystem> -s <daqProfile>` in the tree, 600 s,
  `set_daq.log`; the status file `<mosaixRoot>/<daqStatusFile>` removed with `os.unlink`, a failure is a WARNING.
- **`SingleTest`** (`its3tool/single_test.py`): `./<buildDir>/RunTest <test> <testSystem> -c <chip> [-p <profile>] -o
  <output>`, `RunTest.log`; the test type configuration `SINGLE_TEST_CONFIG` (`test`/`testContent`, `options` only
  `[]`). `documents.Kind` holds what differs between the two test types (`SEQUENCE`, `SINGLE_TEST`); `documents.Plan`
  is the plan of a checked request of either (it was `SequencePlan`).
- **The safe state** (`its3tool/safe_state.py`): `Cleanup.run`, the one clean-up function, registered at step 2, with
  the places for #497 around the safe state; `safeState.command` in the tree, with the environment of the programs,
  its time limit, `interrupt_seconds=5, terminate_seconds=5`, `safe_state.log`. The summary key `safeState`.
- **The outcome** (`its3tool/outcome.py`): `program_outcome` (it was `sequence_outcome`) gives an `Outcome(result,
  normal)`; `StepFailed` (and `environment.SetupFailed` is one now).
- **The local file** (`its3tool/local.py`): `daqStatusFile`, `safeState` (`SafeState`), the check of the time of an end
  (`END_SECONDS_MAX` 120, `END_TOO_LONG`); under `--mock` without `safeState`, `STANDIN_SAFE_STATE`.
- **The precheck**: the firmware files exist in `firmwareDir` (400); the keys `fpgaProgramDir` and `firmwareDir`,
  `program_mts.py`, `set_daq.py`, `RunTest`, the program of `safeState` (503). The refusal of #495 for the FPGA and the
  DAQ (`NOT_BUILT_FPGA_DAQ`) and its tests are gone; the one for the scope stays.
- **The stand-in**: `mosaix_test/build/RunTest`, `mosaix_test/utility_scripts/set_daq.py`,
  `mosaix_test/utility_scripts/standin_safe_state.py`, `fx3_tools/program_mts.py` (mode 755 in git), the four test
  files of today in `Configs/TestConfigs/`, the two firmware files in `firmware/` (the two READMEs of `fx3_tools/` and
  `firmware/` are gone). `RunSequence` records two more keys (`daqStatus`, `fpga`).
- **Examples**: `setup-config.json5` now has an `fpga` (with `alwaysProgram: true`) and the DAQ;
  `test-config-impedance-float.json5` (SingleTest); `run-single-test.yaml`; `run-sequence.yaml` with the FPGA and the
  DAQ; `local.example.yaml` with `daqStatusFile` and `safeState`.
- **Tests** (545 after the second review, none skipped here; about 2 minutes 20 s): new `test_steps.py` (30),
  `test_memory.py` (39), `test_safe_state.py` (32), `test_single_test.py` (15); more in `test_documents.py` (171), `test_local.py` (105),
  `test_serve.py` (18), `test_standin.py` (55), `test_installed.py` (12), `test_examples.py` (9), `test_describe.py`
  (4), `test_run.py` (48), `test_environment.py` (7).
- **Docs**: the README of the tool (the steps and why, the FPGA and its memory and how it can be wrong, the DAQ,
  `SingleTest`, the safe state and what `"not set"` and a cut mean for a person at the setup, the new keys);
  `TestTools/README.md` (the second half of the rule of what a tool keeps between two tests; the row of ITS3);
  `docs/poc/README.md` (the checks); the workflow runs both script files of `examples/`.
- Nothing changed under `Shared/svt-tool-kit/`, `TestTools/Dummy/`, `TestProcessingAgent/`, `ITS3TestAgent/`.

## #497: what was built

The fifth ticket of #472. A test can capture waveforms with the scope of the setup while its program drives a pattern,
as today's script does.

- **The copied code**, `its3tool/scope/`: `acquire.py`, `scope_mode_watcher.py`, `scope_mode_sim.py`,
  `scopes/__init__.py`, `scopes/instrument.py`, `scopes/labmaster_mcm_utils.py`, `scopes/dsa91204a_utils.py`, from
  `ITS3TestAgent/oscilloscope/` (the same blobs on master and on the bench branch). Each starts with a line that names
  its origin and its commit. Every change is listed below ("#497: every change in the copied files"). Not copied: the
  `_old` files, `scope_network.py`, `setup_scope_network.sh`, the two files of `configs/`.
- **Written new**: `its3tool/scope/__init__.py` (a docstring only: the one of today exports the network code),
  `its3tool/scope/models.py` (the defaults of each model: today's two scope files as Python data, without the comment
  keys, `visa_address` and `output_dir`), `its3tool/scope/capture.py` (`ScopePlan`, `Capture`: the start, the stop, the
  wait, the summary; `has_driver_packages`; the handshake files).
- **The documents** (`documents.py`): `check_scope` (every key of the table of the ticket, an unknown key refused,
  `settings` passed on but for `visa_address` and `output_dir`), the address (`VISA_ADDRESS`: a network address only),
  `scope_plan`, `Plan.scope`; `check_capture` (409, the extra `scope`) in place of `check_built` (`NOT_BUILT_SCOPE` is
  gone).
- **The capture in a test** (`steps.py`, step 7): `Capture.start` right before the program, with the environment of
  the program (under `--mock` and in the tests with the two variables of the handshake). **The end**
  (`safe_state.Cleanup.run`): the stop, the safe state, the wait, each part in its own `try`. `Cleanup.cut`: Ctrl+C or
  a signal in step 7.
- **The local file** (`local.py`): no new key. `Settings.scope_files_in_output` (never from the file): true under
  `--mock`; the bench of the tests sets it.
- **The extra** `scope` in `pyproject.toml`: `pyvisa==1.16.2`, `pyvisa-py==0.8.1`. `.flake8`: a `per-file-ignores` line
  for the two drivers, with a comment that says why.
- **The stand-in**: `RunSequence` and `RunTest` play the scope mode (`ScopeModeSignal`, `drive_scope`, `scope_files`:
  the logic of `scope_mode_sim.py`), with the block `scope` of their description file; they record `scopeFiles`. The
  block in `wafer_prbs_txvdd_sweep_scope` and the two `HsChannel/pattern_prbs31_*_scope_scan` tests.
- **Examples**: `scope-settings-labmaster-mcm.json5`, `scope-settings-dsa91204a.json5` (each a whole `scope` with an
  example address), `setup-config-scope.json5`, `test-config-prbs-txvdd-sweep-scope.json5`, `run-scope-test.yaml`. CI
  runs the third script file.
- **Tests** (636 after the review, 3 of them skipped without the extra `scope`; about 3 minutes): new `test_scope.py`
  (81), more in `test_standin.py` (59), `test_examples.py` (14), `test_installed.py` (13), `test_documents.py` (171, the
  refusal of #495 replaced); `test_run.py` (48) has `scope` in the summary; `test_safe_state.py` (32) counts the time of
  an end with the wait for the capture (174.5 s).
- **Docs**: the README of the tool (a section "The scope", and the key, the files, the time, the stand-in, the checks),
  the README of the stand-in, `TestTools/README.md` (the row of ITS3), `docs/poc/README.md` (the checks, the second
  virtual environment).
- Nothing changed under `ITS3TestAgent/`, `Shared/svt-tool-kit/`, `TestTools/Dummy/`, `TestProcessingAgent/`.

## #498: what was built

The sixth ticket of #472. Every test that the ITS3 script runs today exists as a document of the new form, and the ITS3
team has a page that takes them from their config file to these documents.

- **The documents** in `examples/`: five setup configurations (`setup-config.json5` "Vertical card, SMU", the default;
  `setup-config-power-supply.json5`; `setup-config-scope.json5` "DME with scope, power supply";
  `setup-config-scope-smu.json5`; `setup-config-impedance.json5`) and sixteen test type configurations
  (`test-config-*.json5`), each with comments that name the line of today that it replaces and the setup configuration
  that its tests use. Five of them were examples of #495 to #497 (`setup-config.json5`, `setup-config-scope.json5`,
  `test-config-wafer-primary.json5`, `test-config-impedance-float.json5`, `test-config-prbs-txvdd-sweep-scope.json5`):
  the same keys and values, new comments, and the time limits of the catalogue.
- **The catalogue**, `examples/catalogue.json`: `about`, `family` (`ITS3`), `setup` (`name`: `ITS3 simulated setup`,
  the default of `--name` of the seed of #499; `configurationName`: `{setup}: {name}`; `configurations`: `name`, `file`,
  `default`, `note`), `testTypes` (`name`, `familyTestType`, `configurations`: `name`, `file`, `setupConfiguration`,
  `note`). A note says what the test does (the program, its description file, the firmware, the scope) and the line of
  today that it replaces, with the files of today that hold it.
- **The page for the ITS3 team**, `docs/from-the-script.md`: the owners and the words; where each part goes; every key
  of every config file of today with its new place and an example (also `scope_capture.*`, the words in braces, the
  options of the script); each file of today with its documents; `its3_test_agent_config_er2b.json` rewritten (a copy
  with example values, the setup configuration, the five test type configurations, the local file, the commands that
  the tool runs); the block `scope_capture` of another file, with example values; that a configuration cannot be
  changed or deleted, and the way of a real setup (a copy of the catalogue, tried, then seeded); how to try a document
  at the bench (a script file of `run`, `--mock` first); the safe state and `"not set"`; the scope; how to add a
  sequence (and when the tool must change) and a setup configuration (`alwaysProgram: true` first); what is still open.
- **The script files of `run`** hold documents of the catalogue: `run-single-test.yaml` now holds
  `setup-config-impedance.json5` as it is (the same values as before), and the three have the new time limits.
- **Tests** (704 here, 3 of them skipped without the extra `scope`; about 4 minutes): new `tests/test_catalogue.py` (67):
  the keys of the catalogue; every file once, every document of `examples/` in it; the names (at most 100 characters,
  unique, a setup configuration name built from the name of the setup); the notes and the comments; each setup
  configuration and each test configuration against what today's files say (written down in the test: the command
  lines, the profiles, the trigger words, `scope_capture`); the stand-in has every file that a document names; **each
  of the sixteen runs to `SUCCESS` with `its3tool --mock run`**, as the texts of the database, with the setup
  configuration of the catalogue, and the programs of the stand-in get the command lines of today word for word (also
  the firmware that each ran with, and the captures of the dry run); nothing of a laboratory in `examples/` and the
  pages (by its form); the copies of today's files in the page have example values; the page names every key of
  today's files; the script file of the page runs with `--mock`. `tests/test_examples.py`: the list of the files, and
  the script files hold documents of the catalogue. `tests/conftest.py`: `catalogue()`, `catalogue_files()`.
- **Docs**: the README of the tool ("The tests of today: the catalogue", pointers, the examples without their
  comments, the time of the tests), `docs/poc/README.md` (what to read), `Documentation/Tools/README.md` (the row of
  the tool points to the catalogue and the page).
- **Nothing changed** in the code of the tool, in the stand-in (it had every file: the sequences, the tests, the test
  systems and the firmware of today's names, each with its block `standin`), in `Shared/svt-tool-kit/`,
  `TestTools/Dummy/`, `TestProcessingAgent/`, `ITS3TestAgent/`. No document that is right by today's files was refused
  by the tool.

**Each config file of today, and the documents it became:**

| File of today (`its3_test_agent_config*.json`) | Setup configuration | Test type configurations |
|---|---|---|
| `its3_test_agent_config.json`, `_er2b`, `_thinned` | Vertical card, SMU | Primary; Tile, full; ADC; HS channels, status reset; PRBS |
| `_prim_only` | Vertical card, SMU (its firmware: 2.12.0) | Primary |
| `_tile_min` | Vertical card, SMU (no key of the FPGA) | Primary; Tile, minimal |
| `_hsch` | Vertical card, SMU | HS channels |
| `_nj` | Vertical card, SMU (no key of the FPGA) | HS channels, NJ test |
| `_er2b_sbb` | Vertical card, power supply | SBB crosstalk fault search |
| `_er2b_tile_ladder` | Vertical card, power supply | Tile, HS ladder |
| `_er2b_txvdd_sweep` | Vertical card, power supply | PRBS, TXVDD sweep, crosstalk |
| `_er2b_txvdd_sweep_scope` | DME with scope, power supply | PRBS, TXVDD sweep, scope |
| `_scope` | DME with scope, SMU (its firmware: 2.14.0) | PRBS31, 5 Gbps, scope scan; PRBS31, 10 Gbps, scope scan |
| `_thinned_impedance` | Vertical card, impedance | Impedance, float; Impedance, common |
| `_ER2B_Pad`, `_er2b_testdie_contact_only` | none | none: they have no line in `Sequence` and none in `Initialization` (the prober only: a contact, the test die procedure) |

## #499: what was built

The seventh ticket of #472. A simulated ITS3 setup: the agent of a test setup with `its3tool --mock`, on the local
stack and on the dev server, and a seed that puts the catalogue into a database.

- **The seed**, `TestProcessingAgent/scripts/seed-its3.mjs` (plain Node, `kafkajs` of the app): reads the catalogue
  (`--catalogue`, default `TestTools/ITS3/examples/catalogue.json`) and every file that it names before it connects,
  then, in this order: `GetAllSvtTestSetups`, `GetAllSvtTestSetupConfigs`, `CreateSvtTestSetup` (the default
  configuration), `GetSvtTestSetupConfigBody` of each found one, `CreateSvtTestSetupConfig` of each missing one;
  `GetAllSvtTestTypes`, per test type `CreateSvtTestType` (family, familyTestType, first configuration),
  `GetAllSvtTestTypeConfigs`, `GetSvtTestTypeConfigBody` of each found one, `CreateSvtTestTypeConfig` of each missing
  one; `GetAllSvtTestTemplates` (filter `dutTypes`), `CreateSvtTestTemplate` of each missing pair; with `--create-test`,
  `CreateSvtTest` of each configuration with the setup configuration that the catalogue names for it (header
  `svt_userId` of `--user`). Options: `--broker`, `--user`, `--json`, `--timeout` (as `seed-dummy.mjs`), `--catalogue`,
  `--name` (default `setup.name` of the catalogue), `--location` (CERN), `--dut-types` (MOSAIX,BABYMOSAIX),
  `--no-setup`, `--create-test`, `--with-standin-cases`. It prints the ids, a line to queue the new tests, and (only
  for the catalogue of this repository, since the review) `SVT_TEST_SETUP_ID_ITS3_SIM=<id>`; warnings on the error
  output.
- **`scripts/lib/its3-family.mjs`**: `readCatalogue` (the checks of the catalogue, the built names, the texts) and
  `seedIts3(db, options, catalogue)` (the messages, through a client `db(type, data, userId)`, so that a spec gives a
  fake DB agent). **`scripts/lib/seed.mjs`**: what both seeds share, moved out of `seed-dummy.mjs`: `SeedError`,
  `NO_DB_AGENT`, `dbAgent` (the client), `made`, `runSeed` (the command line, `--help`, the read of the files before
  the broker, the broker, the seed, the output, the exit codes 0, 1, 2), `exitWith`. **`scripts/lib/arguments.mjs`**:
  `parseSeedIts3Args`, `SEED_ITS3_HELP`, `readDutTypes`, `ITS3_DEFAULT_DUT_TYPES`. `seed-dummy.mjs` keeps its logic, its
  options and its output; only its frame moved.
- **Specs** (`npm test`: 349 passed): `its3-family.spec.mjs` (13: the catalogue read byte for byte, the stand-in cases
  only with the option, the built names and a `--name` that is too long; the messages for an empty database in order
  with their payloads, built in the spec from the catalogue apart from the script; a second run finds everything and
  makes nothing; a body and a family that differ; a test type without a DUT type, a template that is off, another
  default configuration; `--no-setup`; another catalogue with its own names, default, location, DUT types and files
  with comments, CRLF and a character that is not ASCII, sent as they are; a catalogue that is not right; a setup
  configuration of another setup by the same name; `--create-test` with the setup configuration of the catalogue and
  the user; `--with-standin-cases`), `seed.spec.mjs` (8), five more cases in `arguments.spec.mjs`.
- **The stand-in cases as documents**: `examples/standin-case-fails.json5`, `-partial`, `-breaks`, `-hangs`
  (`timeoutMinutes: 1`), `-ignores-interrupt` (5), `-crashes`, `-no-result-line`, each naming a sequence of the
  stand-in, the first line of its comment `ONLY FOR A SIMULATED SETUP (its3tool --mock)`. The block `standinCases` of
  `examples/catalogue.json` (`about`, `testTypes`: "ITS3 stand-in cases", `Sequence`, the seven configurations, each
  with "Vertical card, SMU" and a note that starts with `Only for a simulated setup (its3tool --mock)`).
- **ITS3 tests** (714 passed, 3 skipped without the extra `scope`): `tests/test_catalogue.py` (the key `standinCases`;
  three new tests: the block, each document, and each of the five cases that end by itself run with `its3tool --mock
  run` to the status, message and safe state of its note), `tests/conftest.py` (`standin_case_files()`),
  `tests/test_examples.py` (the list of the files).
- **The image**: `TestProcessingAgent/Dockerfile` installs `./TestTools/ITS3` with the kit and the Dummy tool;
  `Dockerfile.dockerignore` lets in `TestTools/ITS3/pyproject.toml`, `README.md` and `its3tool/`. The default of
  `SVT_TEST_PROCESSING_AGENT_TOOLS` stays the Dummy tool. The check in `.github/workflows/test-processing-agent.yml`
  (job `docker-build`, step "The ITS3 tool and its stand-in in the image"): `its3tool describe` (family `ITS3`, profile
  `test/0.1`, `Sequence` and `SingleTest`), the five programs of the stand-in are files that the user of the image can
  execute, and `its3tool --mock run` of `examples/run-sequence.yaml` (mounted read-only) in the results folder as that
  user, `result.json` checked with `jq` (`SUCCESS`, `RunSequence`, the FPGA loaded, `program_mts.log`, `set_daq.log`,
  `RunSequence.log`, the output folder under `/var/lib/svt-test-results/`).
- **The local stack** (`Dev/docker-compose.swtsw.yml`): `svt-test-processing-agent-its3-sim` (its container has the
  name of the service with a dot after `svt`), profile `test-processing-its3-sim`, `SVT_TEST_SETUP_ID_ITS3_SIM`,
  `{"ITS3": ["its3tool", "--mock"]}`, volume `svt-test-results-its3-sim--local`, `127.0.0.1:7704:7696`,
  `stop_grace_period: 260s` (the sum in its comment: 180 + 5 + 20 + 10 + 10 + 5 = 230 s, and 30 s of room as the Dummy
  services have: 60 to 90). `Dev/.env.example`: the commented line `SVT_TEST_SETUP_ID_ITS3_SIM=` and where it comes
  from.
- **The dev server** (`Environment/Dev/`): the same service (its container: the name that `deploy-service.sh` makes,
  with `--dev` at its end), the same profile, volume `svt-test-results-its3-sim--dev`, no published port;
  `Environment/Dev/versions.env.example`: `SVT_TEST_PROCESSING_AGENT_ITS3_SIM_VERSION=dev`; `.env.example` the id and
  `COMPOSE_PROFILES=test-processing,test-processing-its3-sim`, commented. The deploy jobs need no change: they deploy
  what `config --services` lists with the profiles of the server (checked here with an example `.env`: without the
  profile the service is not listed).
- **Docs**: `TestProcessingAgent/docs/runtime-and-deployment.md` (two tools in the image; "A simulated ITS3 setup";
  "Another family" says what was done for ITS3; the seed in "The scripts"; the stop of 260 s; the UI sets the family
  since #478; the workflows), `Dev/README.md`, `Environment/README.md` (the three steps of an admin, in order),
  `TestTools/ITS3/README.md` ("The simulated setup", the key `standinCases`), `docs/from-the-script.md` (how the team
  seeds its copy), `Documentation/system-overview.md`, `Documentation/flows/run-svt-test.md`,
  `Documentation/glossary.md` (the families, the word "Stand-in").

## #500: what was built

The eighth ticket of #472. The agent of a real setup runs on the computer of the setup, as a service of systemd, with
the tool from a virtual environment of that computer; and the people of #501 have a checklist for the first run.

- **The unit**, `TestProcessingAgent/deploy/svt-test-processing-agent@.service`: a template (the instance name is a
  short name of the setup), `User=its3-measurements` (a placeholder: the user who runs the measurements today; a comment
  says what it must reach), `EnvironmentFile=/etc/svt/test-processing-agent/%i.env`, `Environment=NODE_ENV=production`
  and `NO_COLOR=1`, `WorkingDirectory=/opt/svt/test-processing-agent`, `ExecStart=/usr/bin/node dist/main.js` (no shell,
  no npm), `Restart=on-failure`, `RestartSec=10s`, `KillMode=mixed`, `KillSignal=SIGTERM`, `TimeoutStopSec=260s` (the
  sum in a comment: 180 + 5 + 40 + 5 = 230 s and 30 s of room), no sandbox (a comment says why),
  `WantedBy=multi-user.target`. Every path is an example under `/opt/svt/` and `/etc/svt/`; the three lines that a
  person changes are marked `CHANGE`.
- **The environment file**, `deploy/agent.env.example`: the rules of systemd for it and its trap in a comment; the setup
  id **empty** (an agent never serves the setup of another computer by mistake: the agent refuses to start until it is
  set), the broker `192.0.2.10:9096` (the OUTSIDE listener of the broker of dev, since the review), the tools in single
  quotes (`'{"ITS3": ["/opt/svt/its3tool/bin/its3tool", "--config", "/etc/svt/its3tool.yaml"]}'`), the results folder
  `/var/lib/svt/test-results/its3-prober`, the port, the two log levels, `APP_VERSION`.
- **A spec of both** (a `describe` block at the end of `src/config/svt-test-processing-agent-config.factory.spec.ts`, 5
  cases): a reader of the forms on which systemd and a shell agree (a plain value without quotes, backslashes, spaces or
  `#`; a value in single quotes) refuses every other line, also a value in double quotes and a comment after a value;
  the example has every required variable and only variables of the agent; the agent refuses it as it is for its empty
  setup id only; with an example setup id the agent's own reader gives the typed configuration (the tools, the broker,
  the folder, the version); the unit runs `<absolute path>/node dist/main.js`, has `KillMode=mixed`,
  `KillSignal=SIGTERM`, `Restart=on-failure`, a `User` that is not root, no sandbox key, and a `TimeoutStopSec` of at
  least the longest stop counted from the settings of the agent (`SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS`, the
  default DB timeout and 180 s) plus 30 s.
- **The runtime page**, `TestProcessingAgent/docs/runtime-and-deployment.md`: the section "On the computer of a setup,
  without a container" in the order of the ticket (what the computer needs; the agent; the tool; the local file; the
  setup in the database; the service, with the trap; the user of the service and what to do when it changes; the stop
  of the service; check it; an update; when something is wrong; what stays as today; a container; Windows), a row in
  "Where it runs", and notes in "The stop", "A test that ends with ...", "One instance per setup", "How to add an
  instance" and "Ending a tool from outside".
- **The checklist**, `TestTools/ITS3/docs/bench-checklist.md`: before (B1 to B5), the tool alone (T1, the abort with
  Ctrl+C on the primary sequence with a person watching the setup, first; T2 the abort as the agent sends it, with a
  script of `ServeSession`; T3 to T15), with the agent from the UI (A1 to A6), side by side (S1), what to bring back
  (R1), and the table "Every item, and its step": every item 1 to 59 of "To confirm at the bench" and K1 to K8 of the
  list of the kit, each with the steps that check it. Every step has **Do**, **Look at**, **Write down**, **When it
  fails** and **Repeat**.
- **`tests/test_bench_checklist.py`** (8 tests since the review): the list of this page is numbered without a gap; every
  item of it, and every item of the list of the kit, has its row in the table of the checklist (a new item fails the
  test until the checklist names it); every link of the table leads to a step; every step has the five labels; the tool
  alone starts with the abort; the Ctrl+C of T1 against the stand-in (`its3tool run` in a session of its own, `SIGINT`
  to its group: the lines of `its3tool.log` and the fields of `result.json` that T1 names are there, and T1 names each);
  the Python of T2, taken from the page as it is, runs against the stand-in (`--mock`, a sequence that hangs, the abort
  after 3 s: `CANCELLED`, `stoppedWith: interrupt`, the safe state `done`, and the log line `RunSequence: the abort:
  SIGINT to its process group`).
- **`tests/test_catalogue.py`**, the search for a laboratory (since the review): a dotted name right before `(` is a
  call of code, not a host (the Python of the checklist calls `session.read(...)`); a "mail host" that ends with an
  ending of a unit of systemd (`UNIT_ENDINGS`: `service`, `target`, `slice`, ...) is the instance of a unit
  (`svt-test-processing-agent@its3-bench.service`); the endings of the files of systemd (`service`, `target`, `slice`,
  `env`, `conf`) are endings of files for a dotted name. A test for each, and that a mail address whose host ends
  with the ending of another file, and a name of two labels that is no call, are still found.
- **"To confirm at the bench"**: point 23 decided (the environment of the agent reaches the programs; it holds no
  secret); the new group "The agent on the computer of the setup (#500)", points 54 to 59.
- **Docs**: `TestProcessingAgent/README.md` (the agent on the computer of a setup, the environment file, `deploy/` in
  the layout), `TestProcessingAgent/docs/architecture.md` (a tool that hangs outlives a killed agent only as a plain
  process; the unit's `TimeoutStopSec`), `TestTools/ITS3/README.md` ("On a real setup" under "Under a host"),
  `Documentation/system-overview.md` ("Where it runs": the computer of a real test setup), `docs/poc/README.md` (the
  checklist in the row of #501). `.gitattributes`: `TestProcessingAgent/deploy/** text eol=lf`.

## Changes to the ticket

### #495

- **The process.** No pull request, nothing pushed; "the checks pass" means the checks on this computer. The branch is
  cut from `472-its3-test-tool` (the commit of #494).
- **Linux only, in the config hook.** The hook refuses first (`config: its3tool runs on Linux only`, exit code 2), so
  every mode that reads the config refuses at its start: `shell`, `run`, `serve`, `call`, and **also `describe
  --config`**. `describe` without `--config` (also with `--mock`) and `--version` work. A host on another system thus
  sees a tool that cannot run tests, as for a wrong local file. A test pretends another system with
  `platform.system` patched (`local.on_linux()`), in this process and in a child process.
- **The local file, beyond the ticket**: a key whose value is null counts as not given (as in the documents). Under
  `--mock` the three paths and `allowContent` of a file are not looked at ("whatever a file says"); the other keys
  are checked. `python` "one word" is read as a program name `[A-Za-z0-9][A-Za-z0-9._-]*` (so `python3.12` passes),
  or an absolute path without `..`. `buildDir` also refuses `\` and a control character, and is kept with `/` and
  without a `/` at its end. `stateDir` is only checked (absolute): the hook never writes, #496 makes the folder.
- **The sum of `stop`** can never be above 80 with the limits of the ticket (60 + 20). The check is there anyway, and a
  test proves it with a larger limit patched in.
- **A tree path, beyond the ticket**: also refused are an empty part (`//`, a `/` at an end), a `.` part, a `\`, and a
  control character (a line break; a NUL would make Python raise before the disk is looked at). A path that cannot be
  resolved (a loop of links) is a 400. A drive (`C:/...`) is a folder name on Linux: not a file of the tree, 400.
- **A file name** (`fpga.firmware.*`) is at most 255 characters (the ticket gives no limit).
- **Messages.** A key inside an object is named as `<document>: <object>.<key>` (`setupConfig: power.profile must be a
  word: ...`); a missing one as the kit does (`setupConfig: missing required key 'daq.prepare'`); an unknown one
  `setupConfig: unknown key 'power.x' (the keys of power: profile, daqProfile)`. The 409 of a content form is
  `setupConfig: testSystemContent: this computer does not take ...` (the ticket: `<key>: this computer ...`).
- **`power.daqProfile` missing or null** is the value of `profile` (null counts as not given, as in the kit). So `daq.
  prepare: true` needs one of the two.
- **The order of the checks**: every 400 (the setup configuration, the test type configuration, the rules across, the
  chip), then the 409s (a content form, then the FPGA and DAQ, then the scope), then the 503. A wrong document is a 400
  also when it asks for what is not built yet.
- **The kit turns a number into a text** for a key of the type `string` (`output: 5` is `"5"`, a word). Not a fault of
  the kit: its documented rule. Keys inside objects are checked by hand, without that conversion.
- **The progress**: also `setup.sh load: the environment of the test programs` at step 3 and `RunSequence <name> on
  <chip>` before step 5. A line that is empty is no progress message; a message is the line without the spaces at its
  ends, cut to 200.
- **The result line is read without a regular expression** (`outcome.word_after`, linear in the line: `on_line` must
  stay fast, and a line has up to 64 KiB): the word after the last `TestSequence: Overall result: ` of a line that has
  `SUMMARY` before it, as the pattern of the helper finds it. The word of a result and of a result folder is cut to 200
  characters.
- **Outcome messages the ticket does not name**: a result line with an end by a signal adds `(signal <n>)`; the time
  limit wins over a result line; `setup.sh load` that was ended by a signal: `setup.sh load failed (signal <n>)`, its
  time limit: `setup.sh load failed (it ran longer than 60 s and was ended)`, and without `bash`: the text of
  `ProgramError`. An environment that is empty or has no `PATH` gets one line in `environment.log`: `its3tool:
  setup.sh load ended with exit code 0, but it gave no environment` (or `an environment without PATH`): the fact,
  never a value.
- **The environment is decoded as the system decodes its own** (`os.fsdecode`): a byte that is not UTF-8 reaches the
  program as it was.
- **git**: any failure (also of `git status` after `rev-parse`) gives `null`. Its lines go to the log of the tool at
  DEBUG only, into no file (D16 names the output of the test programs; git is a helper of the tool). Under `--mock`
  the version is `null` and git does not run (since the review: the stand-in has no version).
- **The summary has every key from the start** (null while not known), also `stoppedWith` and `stopSeconds`.
- **The content form**: the message of the outcome names the sequence `sequence` (the file `sequence.json5`), and
  `description` in the summary is `content`.
- **The stand-in, beyond the ticket**: `setup.sh` also appends its JSON line to `ITS3_STANDIN_CALLS` (so a refused
  precheck shows that not even `setup.sh` ran); `RunSequence` records also `pathFirst` (the first folder of its PATH),
  `multiline` (the value with a line break that `setup.sh` exported) and `pid`, never the environment; `child` takes
  `withOutput` or `withoutOutput`, and the child ignores `SIGINT` and `SIGTERM` (only the kill of the group ends it);
  `crashAtStep` ends with `SIGSEGV` after `PR_SET_DUMPABLE 0` and `RLIMIT_CORE 0` (no core file anywhere); the result
  folder of the tests is reused when it exists (two quick runs in one second); a sequence file also has a key `about`.
  The PATH folder is `mosaix_test/bin/`, with a README in it.
- **Tests**: the fixture `bench` writes a short sequence `quick` into its copy of the tree (two steps of 0.05 s),
  used where the sequence does not matter. The time limit is tested with `sequence.SECONDS_PER_MINUTE` patched (a
  minute of 0.5 s); the limit of `setup.sh load` with `environment.ENVIRONMENT_TIMEOUT_S` patched. The fixture points
  `tempfile` at a folder of the test and checks at its end that no file of the environment is left.
- **The extra `dev` has `setuptools==80.9.0`** (the pin of the kit's extra `dev`): `tests/test_installed.py` builds the
  wheel with `--no-build-isolation`, without the network, as the kit's test does. It installs the wheel with `pip
  install --target --no-index --no-deps` (not by unpacking the zip, which loses the modes), and runs the tool from
  there with that folder first on `PYTHONPATH`.
- **The mode of a `.py` file.** With setuptools 80.9.0 a `.py` file of the stand-in kept its mode `x` in an install
  also with namespace packages on (tried by hand, not kept). `namespaces = false` stays: the stand-in is never a
  package. `tests/test_installed.py` checks the mode of each program after a real install, whatever setuptools does.
- **Python 3.9**: the tests check the programs of the stand-in with `ast.parse(..., feature_version=(3, 9))` and that
  they import only modules of the standard library (`sys.stdlib_module_names`). By hand, the stand-in also ran on
  Python 3.9.25 (the system `python3` of the local image `registry.access.redhat.com/ubi9/python-312`, no network):
  the usage line, the refusal without `setup.sh`, a run with a result, the crash, the interrupt, the child.
- **The checks**, on Linux, Python 3.12.16 in a venv: see the report of the ticket. **Windows does not apply** (D19).

### #495, after the review

The independent review found no fault that must be fixed; these points were fixed:

- **The lines of a program while the tool stops it after Ctrl+C or a signal** do not reach `RunSequence.log` (the kit
  stops calling `on_line`); after an abort or the time limit they do. Not changed (the kit stays as it is, and a second
  complete log would double the output against D16): said in the README ("The files of a run"), in "To confirm at the
  bench" (point 14), and as a note for a later ticket of the kit (below).
- **`GIT_OPTIONAL_LOCKS=0` is tested**: `tests/test_run.py::test_the_tool_does_not_touch_the_index_of_the_tree`
  touches a tracked file of a committed tree (its time, not its content) and checks that the time of `.git/index` is
  unchanged after a run. Without the variable `git status` writes the index anew, and the test fails (tried).
- **`--untracked-files=no` is tested**: an untracked file in a committed tree gives `dirty: false`. Without the option
  the test fails (tried).
- **A watchdog for every test** (`tests/conftest.py`, autouse, `SIGALRM` after 60 s). A run in this process of
  `standin_hangs` ends only by a time limit of the tool; with the limit broken (`timeout_seconds=None`, tried) the
  test now fails after 60 s with `the test ran longer than 60 s: a time limit of the tool did not end it`, the program
  is ended by the stop plan of the kit, and no process is left. Before, it hung.
- **A number of any size in `stop`** of the local file: the bounds are compared first, so `10 ** 400`, NaN and the
  infinities give `config: stop.<key> must be a number from <low> to <high>, not <value>`, never a fault of the hook
  (`math.isfinite` raised `OverflowError`). A value in a message of the local file is cut to 80 characters, as in the
  documents. The documents check no number by hand: a huge `timeoutMinutes` is refused by the kit (`invalid type`), a
  huge number inside an object by the rule of its key; tests for both.
- **Under `--mock` the version is `null`, and git does not run**: the stand-in has no version. Before, from a checkout
  of this repository it was the commit of SVTSW, and `git status` ran over the whole repository (the simulated setup of
  #499 would have shown it). Tests: in this process with git forbidden, and the script file of the examples.
- **Docs**: the README splits the stop of a program (an abort, the time limit and Ctrl+C: the stop plan; a signal to
  the tool: the kit's short way, the terminate, 2 s, the kill), says what of the two `SUMMARY` lines the helper of
  today knows (as point 1 of "To confirm at the bench"), and `TestTools/README.md` says `describe` "without
  `--config`" for another system.

### #496

- **The process**, as for #495. The branch is cut from `472-its3-test-tool` (the commit of #495).
- **The version of the tree** (git) stays in step 1, before the clean-up is registered: it does not touch the setup.
- **The environment of the safe state.** The clean-up is registered after the environment was captured, so the safe
  state always has it; the fallback of the ticket ("else with the one of the tool") is in `Cleanup` (an environment of
  None) and tested by itself (`test_safe_state.py::test_the_command_its_stop_and_a_cut`), but no way through a test
  reaches it.
- **A link test with `daq.prepare: false`** loads the test system firmware first, as the order of the ticket says (step
  3 is skipped only with `fpga: null`). It may be a wasted load: in "To confirm at the bench" (point 29).
- **A normal end, beyond the ticket**: a result line with one of the four words ends normally also with an exit code
  that is not 0 or a signal after it (the program ended by itself, and the table gave its status from the result
  line). A word that the tool does not know is not normal (the table gives `ERROR` for it). A program that cannot be
  started is not normal.
- **`safeState` in the summary is `"not needed"` from the start**, so a test that ended before step 2 (`setup.sh load`
  failed) says `"not needed"` too: it did not touch the setup. With `after: always` the safe state does not run then
  either.
- **A failed safe state does not change the result status** (the kit puts the failure into `cleanupErrors`; it changes
  only a success of a test whose kit step failed). The summary says `"failed"`. A cut (Ctrl+C, a signal) is
  `"failed"` too, with an ERROR in the log, and nothing in `cleanupErrors` (the kit keeps the interrupt, not an error).
- **The memory, beyond the ticket**: a memory that is there and cannot be deleted before a load ends the test with
  `ERROR` before the load (`The FPGA was not programmed: the memory of the tool <path> cannot be deleted (...)`): a load
  that failed would not be seen. A memory that is not a JSON object, not a regular file (a FIFO would hold the test),
  or whose values have another JSON type (1 for true) counts as another. Without a boot id (the file cannot be read)
  the tool has no memory: it loads in every test, and writes none. `stateDir` is made with its parents at the first
  write; the memory gets the mode 0644 (not a secret). A load is skipped with a log line at INFO and no progress
  event.
- **The firmware files**: each file that the setup configuration names must be a file of `firmwareDir`: a 400 (the
  document names what this computer does not have, as for a tree path), checked only when `firmwareDir` is set (else
  the 503 of the missing key comes later, in the order of the checks).
- **More 503s than the ticket names**: `set_daq.py` must be a file of the tree when `daq.prepare` is true (the Python of
  the local file runs it, so the mode `x` is not needed); `RunTest` as `RunSequence`; the program of `safeState.command`
  when it has a `/` in its name (a relative path in the tree, an absolute one as it is), a file that can be executed. A
  program without a `/` (`python3`) is looked for on the `PATH` of `setup.sh`, which the precheck does not have.
- **`daqStatusFile`**: `\.?[A-Za-z0-9][A-Za-z0-9._-]*`, at most 255 characters: the rule of a file name of #495 with
  one dot that may come first (so not `.`, `..`, `..x` or `.-x`). Removed with `os.unlink`: a link is removed, not what
  it points to; a folder is a WARNING (`Is a directory`).
- **`safeState`, beyond the ticket**: `command` is a list of at least one text, each without a control character, the
  first not empty and not starting with `-`; a key that is null counts as not given. Under `--mock` a `safeState` of
  the file wins over the script of the stand-in. The check of the time counts the 30 s of the stand-in's safe state
  under `--mock` without the key (it can never be refused then: 80 + 30). The message of a failure: `The safe state
  step failed (exit code <n>): see safe_state.log`, `The safe state step ran longer than <n> s and was ended: see
  safe_state.log`, `The safe state step could not be started: <the text of the kit>`.
- **The messages of a step**, beyond the ticket: a time limit, `The FPGA could not be programmed with <file>
  (program_mts.py ran longer than 600 s and was ended): see program_mts.log`, `The DAQ could not be prepared
  (set_daq.py ran longer than 600 s and was ended): see set_daq.log`; a signal, `(signal <n>)`; a program that cannot be
  started, `The FPGA could not be programmed with <file>: <the text of the kit>`, `The DAQ could not be prepared: <the
  text of the kit>`.
- **`RunTest` is read with the marks of `RunSequence`** (`TestSequence: Overall result:`, `TestSequence: Output
  directory (chip 0):`): the ticket says "a result line decides, as for Sequence"; the form of a real line is in "To
  confirm at the bench" (point 35). The stand-in `RunTest` prints both lines only with `resultLine: true`.
- **The stand-in, beyond the ticket**: `ITS3_STANDIN_FPGA` (a file that stands in for the FPGA: `program_mts.py` writes
  the firmware that it loaded into it, empties it before a load, and every program records what it says), so that a
  test shows which firmware each step ran with, and that the memory can be wrong; `ITS3_STANDIN_PROGRAM_MTS` also has
  `firmware` (only the load of that file behaves so), so that only the load of the link test firmware fails;
  `ITS3_STANDIN_SAFE_STATE` (`exitCode`, `seconds`) for the safe state script; `RunSequence` and `RunTest` record
  `daqStatus` (whether `.daq_status.json` is in their working folder) and `fpga`; `program_mts.py` refuses a missing
  firmware file before it touches the stand-in FPGA. The result folder of `RunTest` gets a `test_summary.txt`.
- **pip compiles the `.py` programs of the stand-in** into a `__pycache__` of a non-editable install (they are package
  data, but `.py` files). Harmless: they are never imported. `tests/test_installed.py` leaves `__pycache__` out of its
  comparison of the files.
- **Tests**: `conftest.setup_document()` is now the example setup configuration without the FPGA and the DAQ (the
  example has both now), so the tests of #495 keep their calls; `prepared_setup()` has both. The fixture `bench`
  writes `fpgaProgramDir`, `firmwareDir` and a `stateDir` of the test into its local file, sets `ITS3_STANDIN_FPGA`,
  and writes a short test `quick` for `RunTest` too. The memory tests point `memory.BOOT_ID_FILE` at a file of the test.
  The suite takes about 2 minutes here (45 s before): every test with the steps runs three or four programs more.
- **The checks**, on Linux, Python 3.12.16 in a venv: see the report of the ticket. **Windows does not apply** (D19).

### #496, after the review

The independent review confirmed the order of the steps against today's script, the commands word for word, the
refusals, the memory, and the safe state after every abnormal end. Fixed:

- **Nothing cosmetic may stop the safe state.** The progress call before the command raised `BrokenPipeError` when a
  person ran `its3tool run x.yaml | tee log` and pressed Ctrl+C (it ends `tee` too), and the command never started.
  Every step of `Cleanup` before the command (forget the firmware, the wait, the progress event) is now in its own
  `try` (`Cleanup.quietly`): a failure is a WARNING, `The clean-up could not <what> (<why>): the safe state step runs
  anyway`. Ctrl+C and a signal still go on (they cut the safe state, as while it runs). Tests: a progress call that
  raises `BrokenPipeError` (the command runs to its end, `done`), and each step failing in turn. The log of the command
  too, since the second review (below).
- **The memory is read safely.** Any exception of reading or parsing is "not known" (a `RecursionError` of a deep JSON
  came out of `load_firmware` and failed every test). It is read with `O_NOFOLLOW | O_NONBLOCK`, checked as a regular
  file on the open handle (no race, no wait on a FIFO), and only up to `MEMORY_MAX` (4096 bytes; a real one is under
  1 KiB). A link is not followed: a link in the place of `fpga.json` is "not known", deleted before the load, and
  replaced by a regular file. Tests: a deep file, a file of 200,000 brackets, a large object, any fault of the parser,
  a FIFO, a link to a memory, a link to a FIFO, a link that leads nowhere (removing the check of the regular file makes
  the FIFO case fail).
- **The safe state forgets the loaded firmware.** Before its command runs, the tool deletes `fpga.json` and sets
  `fpga.now` of the summary to null: a safe state that switches the test system or the FPGA board off would leave a
  memory that names a firmware that is gone. A memory that cannot be deleted then is a WARNING, never a reason to skip
  the safe state. In the README list of how the memory can be wrong, and in "To confirm at the bench" (points 34, 36).
- **The host sees the safe state step while it runs.** The kit sends the last progress event of the test right before
  the clean-up and holds a new one for the progress interval, so `Bringing the setup into its safe state` came only with
  the reply. The tool now waits out its interval first (`ctx.sleep`, which waits its whole time in a clean-up; 0.5 s,
  counted in the time of an end; 0 under the kit's `run_test`). Test through `serve`: the event reaches the host while
  the command still runs (it fails without the wait).
- **`--mock` ignores `stateDir` and `safeState` of a file** (both are still checked): a mocked run on the computer of
  the setup with its real local file must not rewrite the real `fpga.json` or run the real safe state command. It has
  no memory, and always the safe state of the stand-in. README, `local.py`, the example local file; tests.
- **The change time is the ctime** (`st_ctime_ns`, the key `ctimeNs` of `fpga.json`; it was `st_mtime_ns`): it
  changes also when a file is replaced or copied with its modification time kept. A needless load is the safe
  direction. Test: another firmware of the same size, copied over the file with the old modification time.
- **The time of an end, counted again**: 120 s (stop and safe state) + 5 + 5 (the safe state's own stop) + 2 × 5
  (after the kills) + 2 × 2 (the pipes) + 0.5 (the wait) = 144.5 s of 180 (it said "20 s more for the two kills").
  README, `local.py`, `steps.py`, and the test of the time.
- **Docs**: point 31 says that `set_daq.py` gets the content file of the output folder for `testSystemContent`;
  `TestTools/README.md` says when the ITS3 tool forgets (before a load and before the safe state; a failed
  `set_daq.py` keeps the memory only when no safe state runs after it, since the second review).
- Not changed: a folder in the place of `fpga.json` blocks every test with an `fpga` (an `ERROR` before the load); it
  fails closed and is documented.

### #496, after the second review

- **The log of the safe state cannot stop it.** With the `output_file` of the kit, a line that could not be written
  (a full disk: `/dev/full` in the place of the file) was a fault, and the kit stopped the command at its first line;
  a file that could not be opened kept it from starting. The tool now writes `safe_state.log` itself, in the `on_line`
  of the command (`safe_state.SafeStateLog`): opened at the first line, every `Exception` caught, one WARNING (`The
  output of the safe state step cannot be written to <path> (<why>): its lines go only to the log of the tool now`),
  then the lines are dropped there; the kit still writes each line to the log of the tool at DEBUG. A command that
  prints nothing leaves no `safe_state.log`. Tests: a log that cannot be written and one that cannot be opened; the
  command runs to its end, and the summary says `done`. "Nothing cosmetic may stop the safe state" holds for the log
  too.
- **When a failed step keeps the memory**: only when no safe state runs after it (`TestTools/README.md` and the note
  above said that a failed `set_daq.py` keeps it; with `safeState` set, the safe state runs and forgets it).
- **`--mock`**: the docs and the comment of `local.STANDIN_SAFE_STATE` say that it is the stand-in's safe state
  whatever the file names, and that the check of the time counts the stand-in's 30 s. The log line of a load without
  memory: `No memory of the FPGA (no stateDir, or --mock): the tool loads the firmware in every test`.
- **The memory**: a link in the place of `fpga.json` is logged as `it is a link` (it was `Too many levels of symbolic
  links`); a memory written with the key of before (`modifiedNs` in place of `ctimeNs`) counts as another (a load, no
  fault), tested.

### #497

- **The process**, as for #495. The branch is cut from `472-its3-test-tool` (the commit of #496).

#### #497: every change in the copied files

The originals: `ITS3TestAgent/oscilloscope/<file>` at the commit that each first line names (850572a for `acquire.py`,
`scope_mode_watcher.py`, `scopes/labmaster_mcm_utils.py`; cff4116 for the others; the same blobs on master and on
`origin/sc_er2b_fromdev_its3agent`). `diff ITS3TestAgent/oscilloscope/<file> TestTools/ITS3/its3tool/scope/<file>` shows
exactly these hunks (line numbers of the original):

- **`acquire.py`** (5 hunks):
  - `1c1`: the first line names the origin; it takes the place of `#!/usr/bin/env python3` (the file is a module of a
    package, not a program; on line 2 the shebang is what flake8 refuses, E265).
  - `81c81`, `86c86`: the module paths in `MODEL_REGISTRY`, `oscilloscope.scopes.labmaster_mcm_utils` and
    `oscilloscope.scopes.dsa91204a_utils`, are now `its3tool.scope.scopes.labmaster_mcm_utils` and
    `its3tool.scope.scopes.dsa91204a_utils` (texts: without this a real capture could never load its driver).
  - `222,223c222`: flake8 E131: the two lines of `"trigger_channel": cfg.get("trigger_source") or (...)` on one line.
  - `413c412`: flake8 E226: `srate/1e9` is `srate / 1e9`.
- **`scope_mode_watcher.py`** (18 hunks):
  - `1c1`: the first line, in the place of the shebang (as above).
  - `51d50`: flake8 F401: `from pathlib import Path` (not used) is gone.
  - `56c55`: the logger: `logging.getLogger("its3.scope")` is `logging.getLogger("its3tool.scope")`, a child of the
    logger of the tool (`its3tool`).
  - `97c96`, `118c117`: the addresses of the scope network of a laboratory in two docstrings (the address of the scope,
    and the address with its /24 that a person gives the adapter) are the example values `192.0.2.30` and
    `192.0.2.1/24`.
  - `139c138`: the same address of the adapter in the message of `preflight_network` is `192.0.2.1/24`.
  - `159,164c158,163`, `169c168`: flake8 E116: seven comment lines of `ScopeCaptureConfig` that went on at column 37
    now start at column 5 (the text is the same).
  - `171c170,173`: the same E116 for the eighth; after it the two handshake paths become values of the capture
    configuration: `status_file: str = STATUS_FILE`, `stop_file: str = STOP_FILE` (today's paths as their defaults),
    with a comment line.
  - `191,192c193`, `207,208c208`: `read_status` and `request_stop` are methods of the object, no longer static methods
    (`@staticmethod` gone, `self` added).
  - `197c198`, `204c205`: `read_status` reads `self.cfg.status_file` (it read `STATUS_FILE`).
  - `211c211`, `214c214`, `218c218`, `222c222`: `request_stop` makes `self.cfg.stop_file` (it made `STOP_FILE`).
  - `327c327`: the log line `scope: watching %s` names `self.cfg.status_file`.
- **`scope_mode_sim.py`** (1 hunk): `1c1`, the first line, in the place of the shebang. The tool does not use this file;
  its logic is copied into the stand-in programs (below).
- **`scopes/__init__.py`**, **`scopes/labmaster_mcm_utils.py`**, **`scopes/dsa91204a_utils.py`** (1 hunk each): `0a1`,
  the first line. They are otherwise copied as they are, with their style: `.flake8` has a `per-file-ignores` line for
  the two drivers (`E128,E226,F541` and `E226,E241`), with a comment that says why.
- **`scopes/instrument.py`** (2 hunks): `0a1`, the first line; `29c30`, the address in the usage of its docstring,
  a made-up address, is `TCPIP0::192.0.2.30::inst0::INSTR`. Not an address of a laboratory, but an address that is not
  an example: the test of the ticket refuses any.

**Not changed, though allowed**: the settings come from a file, as today: the tool writes them into
`scope-settings.json` of the output folder and gives that file to the capture (`scope_config`), so the copied code
needs no other way. **Not changed, and not allowed to change**: the docstrings and the command lines (`main()`) of the
copied modules still name `python -m oscilloscope.<module>`, `configs/` and the network setup of today; the tool does
not use these command lines.

#### #497: the rest, beyond the ticket or other than it

- **The handshake files in the tests.** The ticket: "with `--mock`, and in the tests, the tool makes the two paths
  inside the output folder". A test without `--mock` is a real run of the tool; it needs a way to say so that is not a
  key of the local file: `Settings.scope_files_in_output`, which `read_local_file` sets under `--mock` and the bench of
  the tests sets with `dataclasses.replace`. A child process started with `--config` (the tests of `serve`) uses the
  fixed paths: the tests of the scope in a child process run with `--mock`.
- **No wait after Ctrl+C or a signal to the tool** (in step 7 or in the clean-up): "at most 30 s after any other end"
  is 0 then. The agent kills a tool 10 s after its `SIGTERM`; a wait of 30 s would lose `result.json`. The summary says
  `The scope capture was not waited for (Ctrl+C or a signal to the tool): ...`.
- **An abort that comes while the tool waits after a normal end** cuts the wait to 30 s from the abort (the wait after
  a normal end may be 120 s, and with `safeState.after: always` the safe state runs first: else an abort could take
  197.5 s). The summary then says `... did not end within 30 s of the abort`.
- **The time of an end, counted again**: 144.5 s (#496) + 30 s (the wait for the capture after an abort) = **174.5 s of
  the 180 s** of `abortGraceSeconds`. The stop of the capture takes no time (an event). After an abort during the wait
  of a normal end: the safe state (at most 77.5 s with its own stop) and 30 s, from the abort. `ABORT_GRACE_SECONDS`
  stays 180. `tests/test_safe_state.py::test_the_whole_end_fits_in_abort_grace_seconds` counts it.
- **The limits of the numbers** (the ticket gives them only for `joinTimeoutSeconds`): `points` a whole number from -1
  to 1,000,000,000; `preCaptureDelaySeconds` 0 to 600; `timeoutSeconds` 1 to 172,800 (the longest `timeoutMinutes`);
  `connectAttempts` a whole number 1 to 10; `connectBackoffSeconds` 0 to 60. A whole number is an integer of JSON:
  `1e6` is refused for `points`.
- **`settings.visa_address` and `settings.output_dir` are refused** (400, `the tool sets it, from ...`), not silently
  overwritten. Every other key of `settings` is passed on as it is.
- **The address** (`documents.network_address`, made strict after the review): the forms that pyvisa 1.16.2 takes,
  `TCPIP<n>::<host>[::<device>][::INSTR]` and `TCPIP<n>::<host>::<port>::SOCKET`, ASCII only: `TCPIP` in any case,
  `INSTR` and `SOCKET` in upper case (pyvisa refuses `instr`), a device name that starts with a letter (`inst0`,
  `hislip0,4880`, `gpib0,7`), a port from 1 to 65535, a host of labels of letters, digits and `-` that start and end
  with a letter or a digit, and a host of digits only a real IPv4 address; at most 255 characters. An IPv6 address is
  not taken. The local computer (`localhost`, `127.0.0.1`) is taken: it is on the network too.
- **The key `scope` is checked for every test of the setup** (also without `scopeCapture`), as `fpga` is: one setup
  configuration serves every test type of the setup. The tests of #495 and #496 that passed `scope: {"model": "x"}`
  now pass a real one (`conftest.SCOPE`).
- **The 409 of the extra** looks for both `pyvisa` and `pyvisa_py` without importing them (`importlib.util.find_spec`;
  a name that is None in `sys.modules` counts as missing), after the 409 of a content form.
- **The summary**: `scope` is `null` from the start and for a test without the capture. `ended` keeps the words of the
  capture code (`caller_stopped`, `timeout`), or `null`. `sawDriving` is `null` when not known (the capture failed or
  was left without a capture). `error` is the exception that ended the capture, else its first ERROR line (the capture
  code logs a failed connection or acquisition and goes on to the next drive, so an exception alone would miss them:
  `capture.ErrorLines`, a handler on the logger of the capture code for the thread of the capture), with `(and <n> more
  ERROR line(s) ...)`. A capture that cannot even start (the settings file cannot be written) is an ERROR line and the
  error of the summary; the program runs without it.
- **A capture that is left** (a daemon thread) under `serve` lives on after its test: a new capture logs a WARNING when
  an old one still runs ("To confirm at the bench", point 43).
- **The handshake files stay in the output folder** after a test under `--mock` (and in the tests): the last status of
  the program, and the stop file, which the copied code makes with the mode 0666 (a need of the shared `/tmp` of the
  real programs).
- **The stand-in, beyond the ticket**: the block `scope` also takes `scanPoints` (the scan of `scope_mode_sim.py`: one
  drive per point on the first channel, each with its `scan_point`), and the two `HsChannel/..._scope_scan` tests use
  it. Without the two variables a drive is not published and runs its whole `driveSeconds` (as a real program, whom
  nobody stops). The copy of `ScopeModeSignalSim` leaves out the mode 0666 of the status file. `RunSequence` and
  `RunTest` record `scopeFiles` (the two paths they got, or null). The drives come after the steps, before the result
  line. The drive time of today's three scope tests is 5 s (made up).
- **The two scope files of today as examples** are each a whole `scope` (`model`, an example `address`, `settings`
  with every key of today's file and a comment per key), because `settings` has no address of its own. Their
  `settings` are the defaults of the model (a test checks it).
- **The example setup configuration with a scope** is the DME variant with the power supply of today's scope config
  file (`ts_mit_vertical_DME.json5`, `rs_ps`, `set_daq.py -s ps`, `prober_mit_DME`), with `dryRun: false` as at a setup;
  `--mock` makes it a dry run, and the tests in this process set `dryRun: true`.
- **The checks of this ticket ran in two virtual environments**: the normal one (without the extra: the tests of
  the real `pyvisa` are skipped) and one with the extra `scope` (outside the folder of the tool), where every test ran.

### #497, after the review

The independent review found no fault that must be fixed. Its checks: every hunk of the copied files is allowed and
listed; the drivers load, also with the real `pyvisa` 1.16.2 and `pyvisa-py` 0.8.1, and a real capture without a scope
failed cleanly at the VXI-11 open with the test still `SUCCESS`; the end of a test with the largest values and a
blocking driver took 160.7 s through `serve`; two mocked tools did not see each other's files. Fixed:

- **The end of the capture is its own record.** In Python 3.12 a Ctrl+C or a signal that interrupts `Thread.join()`
  marks a thread that still runs as stopped (CPython's handling of bpo-45274), so `is_alive()` said False: after
  `kill -INT` (or the agent's `SIGTERM`) during the wait, the summary said that a capture had ended that was left. Now
  the thread of the capture records its end itself (`Capture.ended`, in a `finally`) and releases a lock that the tool
  waits on (`Capture._running`, one C call per slice: an interrupt leaves it whole); the tool never calls
  `Thread.join()` or `is_alive()`. `capture.RUNNING` holds the captures whose thread still runs (for the WARNING of a
  left capture). An interrupt during the wait ends it at once, the summary says `The scope capture was not waited for
  (Ctrl+C or a signal to the tool): ...` when the capture still runs, and the interrupt goes on. Test:
  `test_ctrl_c_during_the_wait_leaves_the_capture` (a `SIGUSR1` whose handler raises `KeyboardInterrupt`, 0.3 s into
  the wait).
- **The address is checked in the forms that pyvisa takes** (above, "The address"): `re.ASCII` (`TCP\u0131P0` and the
  Kelvin sign are refused), host labels (`a..b`, `1..`, `scope-` are refused), a real IPv4 address for a host of digits,
  `INSTR` and `SOCKET` in upper case at the end only (`::instr`, `::socket`, `::INSTR::x::y`, `::SOCKET` without a port,
  `::5025` without `::SOCKET` are refused). Tests: a list of taken and of refused addresses, and, with the extra
  `scope`, that pyvisa parses every taken one (`test_every_address_taken_is_one_of_pyvisa`, skipped without it).
- **The message of a capture that did not end in its wait**: `... did not end within <n> s of the wait after the test`
  (it said "after the program", but the wait starts after the safe state), and `... within 30 s of the abort`.
- **The search for addresses of a laboratory** finds an address glued to a word (`host_<address>`), reads every file of
  the tool but its tests (the package with the stand-in, the examples, the README, these notes), and also requires that
  the host of every `TCPIP<n>::<host>` names an example host (`192.0.2.x`, `localhost`, `127.0.0.1`, a name under
  `example.org` or `example.com`, or a placeholder in angle brackets).
- **Lines over 120 columns** of this ticket in the docs, the docstrings, the comments and the examples are wrapped (the
  code keeps the 200 of `.flake8`, as the rest of the tool; the lines of earlier tickets are not touched).
- **A thread that cannot start** (`RuntimeError: can't start new thread`, or Ctrl+C inside `Thread.start()`) leaves
  the capture as one that never started: `_start` clears `Capture.thread` and releases `Capture._running`, so
  `finish()` returns at once and never waits on a lock that no thread releases. (For a `RuntimeError`, `start()` already
  cleared `thread`; for Ctrl+C it did not.) Test: `test_a_capture_whose_thread_cannot_start`.

### #498

- **The process**, as for #495. The branch is cut from `472-its3-test-tool` (the commit of #497).
- **The two tables of the ticket against the 15 config files of the bench branch.** Every row of both tables holds: the
  command, its options, the firmware that the trigger words give, the setup configuration of its file; and for the
  five setup configurations `testSystem`, `power.profile` and `power.daqProfile`, `fpga.programSetup`, `noSpi`
  (`_program_fpga` always gives `--no-spi`), `output`, the scope with its `scope_capture` values. There are exactly 16
  different command lines: no row is missing. What the tables do not say, found in the files and the script:
  - **How the trigger words work**: `any(t in cmd_template for t in link_test_triggers)`, a part of the line of the
    template, and a missing key is `"wafer_prbs_seq"`. So `wafer_hsch_seq_nj_test` does not make `wafer_hsch_seq` a link
    test (it is not a part of `.../wafer_hsch_seq.json5`), and `wafer_prbs_txvdd_sweep` (in `_er2b_tile_ladder`,
    `_er2b_txvdd_sweep`, `_er2b_txvdd_sweep_scope`) makes both TXVDD sweeps link tests. `_prim_only` and `_thinned*`
    give one word as a text, not a list.
  - **The scope of `_scope`**: its `trigger_when_cmd_contains` is commented out (`"//trigger_when_cmd_contains"`), and
    without it today's script watches every line: both `RunTest` lines capture. `_er2b_txvdd_sweep_scope` watches the
    lines with `wafer_prbs_txvdd_sweep_scope`: its one line.
  - **`_ER2B_Pad` and `_er2b_testdie_contact_only`** have no line in `Sequence` and none in `Initialization`: no
    document. The tables do not list them.
  - **`-p` of the `RunTest` lines of `_scope`**: they have `-p {power_profile}` (`smu`); only the impedance lines have
    none.
  - **`set_daq.py`**: `-s {power_profile}` in every file but the three of the power supply and the one of the scope with
    the power supply (`-s ps`).
- **`fpga.alwaysProgram: true`, not `false`** in the five setup configurations: the note of #496 for this ticket (below,
  "For #498, from #496", which wins over the ticket), the README, the checklist of #500 and the page all say that the
  documents of a real setup start with `true`, and the catalogue is the start of the copy of the team. Under `--mock` it
  changes nothing (the tool has no memory there). "To confirm at the bench", point 53.
- **Five example files of earlier tickets became documents of the catalogue** (above): the catalogue names every
  document of `examples/`, and two files for one configuration would differ. Their time limits are those of the
  catalogue now (primary 60 to 30 minutes, the impedance float 30 to 240, the TXVDD sweep with the scope 120 to 240),
  and `run-single-test.yaml` holds the setup configuration "Vertical card, impedance" (the same values as the example
  before). No test depended on the old values.
- **The names.** The configurations as in the tables. The setup: `ITS3 simulated setup`, the default `--name` of the
  seed of #499, since the catalogue of this repository is that of the simulated setup; the rule `{setup}: {name}` builds
  "ITS3 simulated setup: Vertical card, SMU" (40 characters; with the longest configuration name a setup name may have
  70 characters). "The test type of the tool" is the key `familyTestType`, the name of the column of the database; the
  setup configuration of a test configuration is `setupConfiguration`, by its name in `setup.configurations`.
- **`settings` of the scope** has three keys of today's scope file, equal to the defaults of the model (`channel`,
  `trigger_source`, `sample_rate_sps`), as the example of #497 had: the note of #497 said "only where they differ".
  They change nothing in a capture, and show the form where a person changes a scope.
- **The values of a laboratory in the page.** Replaced by example values in the copy of `_er2b` and in the block
  `scope_capture`: the keys that the ticket names, and also `wp_project_bam` and `wp_project_seg` (project names of the
  prober of a laboratory). Kept as they are: `run_list` (a file name of `ITS3TestAgent/`), `die_overrides` (the
  geometry of the wafer), the tree paths, the profiles and `prober_mit`, `prober_mit_DME` (names of the tree of the test
  programs, which the documents need). No path in a home folder is written in any file of this ticket.
- **The test for a laboratory** (`test_no_value_of_a_laboratory_in_the_examples_or_the_pages`) looks for forms, and
  holds no value of a laboratory: an IPv4 address that is not `192.0.2.x` or `127.0.0.1`, a path in a home folder
  (`/home` and a slash), the host of a URL, of a host with a port and of a mail address, and a name in a domain of a
  network (`.ch`, `.org`, `.local`, ...) that is not under `example.org` or `example.com`. Two public hosts are allowed,
  which the pages already named: `github.com` (the issues) and `registry.access.redhat.com` (the image of Python 3.9 of
  #495). A host name without a dot and without a port (as a short host name in a sentence) has no form to find: the
  copies of today's files in the page are checked by their keys (`kafka_broker` an example host, `wp_*` a value with
  `example`, every path under `/opt/its3/` or `/etc/svt/`).
- **The page in a test**: its tables are checked against the list of every key of today's files (the names of the keys,
  written in the test), and its script file runs with `--mock`.
- **`catalogue.json` has long lines**: a note is one text of JSON, which cannot be wrapped.
- **The checks**, on Linux, Python 3.12.16 in a venv: see the report of the ticket. **Windows does not apply** (D19).

### #498, after the review

The independent review found no fault that must be fixed. It checked every one of the 16 command lines of today
against its own reading of the 15 files of the bench branch, the four guesses, and the values replaced in the copy of
the page. The catalogue key names and `alwaysProgram: true` are accepted. Fixed:

- **The check "word for word" was circular.** The test took `-p`, `-o`, the test system and `set_daq.py -s` from the
  `setupConfiguration` of the catalogue, so a test configuration with another setup configuration (tried: "Tile, HS
  ladder" with "Vertical card, SMU") passed every test. Now `tests/test_catalogue.py` has `SETUP_OF`: the name of the
  setup configuration of the file of today that holds each line (names only, the files in a comment). The catalogue
  must name it, the comment of the document must name it, and the expected command lines, firmware and scope of the
  run come from `TODAY`, `SETUP_OF` and `TODAY_SETUP`, never from the catalogue. The same change now fails three tests:
  the key of the catalogue, the comment, and the run (its `-p rs_ps` and `-s ps`). The docstring of the test and the
  README say what the test proves.
- **The search for a laboratory finds more forms**: any dotted name whose last label is not the ending of a file (so
  `.it`, `.de` and every other domain), in lower or upper case; an IPv6 address of two groups or more that is not `::1`
  or in `2001:db8::/32`; a path in the folder of a user (`home`, `root` and `Users` at the root of the file system, and
  `~`); the host of a VISA address (`TCPIP<n>::<host>`) must be an example host, also a short name. Its limits, in the
  docstring of `found_in`: a short host name without a dot in a sentence; a dotted name in mixed case
  (`fpga.alwaysProgram`, `logging.getLogger`), or of two labels whose first one is a module of Python, a key of the
  documents or a name of the code that the pages quote (`power.profile`, `os.unlink`), is taken for code; a path of a
  laboratory outside the folders of the users. The roots of those folders are built at run time: no such path is written
  in the test.
- **The page**: the `--mock` run of "Try a document at the bench" puts the command lines on the terminal and into
  `its3tool.log`, with the paths of the stand-in, not into the output folder; the seed script comes with #499; a missing
  or commented-out `trigger_when_cmd_contains` means that every line captures (why both `RunTest` lines of `_scope`
  have `scopeCapture: true`); the name of a test type is unique in the whole database, that of a configuration in its
  test type; `--dry-run` has no twin, `--mock` is the closest thing.

### #499

- **The process**, as for #495. The branch is cut from `472-its3-test-tool` (the commit of #498).
- **The seed checks before it writes**: it reads every setup configuration of the database first, and one with a
  name of the catalogue that another setup has (the name is unique in the whole table) ends the script before it
  makes anything (`Nothing was made: seed with another --name`). Beyond the ticket, also a warning: a test type that is
  found without a DUT type of `--dut-types` (its templates are made all the same), a template that is switched off
  (as `seed-dummy.mjs`), and a found setup whose default configuration is another. The ticket says "seed under another
  name" for the warnings: they say it, and for a family also that the UI can set it (it can since #478).
- **`--no-setup` with `--create-test` is refused** (`--create-test needs the setup configurations of the catalogue:
  it cannot go with --no-setup`): the tests need the setup configurations. `--no-setup` prints no id line.
- **`--create-test` takes one device**, as in `seed-dummy.mjs`: the run of the stack seeded twice, once per ASIC (the
  second run made nothing but the tests).
- **The catalogue of a team**: `--name` defaults to its `setup.name` (`ITS3 simulated setup` for the one of this
  repository); a file is named relative to the folder of the catalogue; a catalogue that is not right (a key, a
  default, a name twice, a `setupConfiguration` that names no setup configuration, a name over 100 characters, a file
  that cannot be read) ends the script before it connects, with the key in the message. The bodies are never parsed,
  also not to check them: a body that is not JSON5 is refused by the DB agent (`BadRequest`) when its turn comes.
- **The notes of the configurations** are the notes of the catalogue as they are (`seed-dummy.mjs` wrote its own).
- **The stand-in cases** use the sequences of the stand-in that the tests of #495 have (`standin_fails`,
  `standin_partial`, `standin_error`, `standin_hangs`, `standin_ignores_interrupt`, `standin_crashes`,
  `standin_no_result_line`): no change of the stand-in. `standinCases` holds `testTypes` of the form of the catalogue,
  so the seed reads both with one function. "Hangs" has `timeoutMinutes: 1` (the ticket), "Ignores the interrupt" 5 (a
  queue does not wait an hour for it), the others 30.
- **The stop of the service**: `stop_grace_period: 260s`, counted as "The stop" of the runtime page says (180 + 5 + 40
  + 5 = 230 s), with the 30 s of room of the Dummy services (60 s counted, 90 s given).
- **The check of the image in CI** mounts `examples/run-sequence.yaml` into the container (the examples are not in the
  image) and reads `result.json` on the runner with `jq` (the image has no `jq`).
- **No change of the code of the tool**: the image needed none. In the image pip keeps the mode `x` of the programs of
  the stand-in (with the setuptools that pip takes for the build, not the pin of the extra `dev`): checked by the step
  of the workflow, run here against the local image.

### #499, after the review

The independent review found no fault that must be fixed (the messages of the seed against the DB agent, the bodies
byte for byte, nothing made twice, `seed-dummy.mjs` unchanged, the profile, the image and the step of CI). Fixed:

- **The line for `Dev/.env` only for the catalogue of this repository.** The seed always printed
  `SVT_TEST_SETUP_ID_ITS3_SIM=<id>`; a team that seeds its real setup from its copy and follows that line would point
  the `--mock` agent at the real setup, whose tests would then run on the stand-in and be recorded `SUCCESS`. Now
  `isSimulatedCatalogue` (the resolved path is the one of `TestTools/ITS3/examples/catalogue.json`; a copy, even
  unchanged, is another catalogue) decides: the key `simulated` of the result, `env` only then, and
  `setupIdLines(result)` prints the line for `Dev/.env`, or for another catalogue `The id of the test setup "<name>":
  <id>` and that the variable is for the simulated setup only (the agent of a real setup: its own environment file,
  #500). The help says it. Specs for both cases, `--no-setup` (no line) and a copy of the catalogue; run against the
  stack: the repository catalogue printed the line, a copy printed the plain id.
- **The family warning in two cases**: another family (`... has the family "Dummy" (its test type "VoltageSweep"), not
  "ITS3": no agent runs its tests with the tool of the family ITS3`), or only another test type of the same family
  (`... has the test type "Sequence" of the family ITS3, not "SingleTest": the agent runs its tests with that test type
  of the tool, not with the one of the catalogue`); the family comes from the key `family` of the catalogue. A spec for
  each.
- **The stop time in two places**: `TestProcessingAgent/docs/architecture.md` (90 s with the Dummy tool, 260 s with the
  ITS3 tool) and the header of the agents in `Dev/docker-compose.swtsw.yml` (also: the ITS3 service has a profile of its
  own; the image installs the ITS3 tool too).
- **The step of CI checks every program of the stand-in**: every file under `standin/` with a `#!` line (whatever its
  mode) must be executable by the user of the image and start with the `python3` of the image: run with no arguments,
  each prints a first line that starts with its name and ends with 2 (its usage), but `standin_safe_state.py`, which
  takes no argument, does its work (it writes nothing without the variables of the tests) and ends with 0; at least
  five programs. The script runs in the container through `sh -s` and a here-document. Run word for word (the `run`
  text taken from the workflow file) against a fresh image (`docker build --no-cache ... -t
  svt-test-processing-agent:ci`): both steps of the job pass; against an image built from it with `chmod a-x` on
  `RunTest`, the step fails with `svt cannot execute .../RunTest`.
- **Docs**: `Dev/README.md` (the two Dummy agents in `test-processing`, the ITS3 one in its own profile; lines wrapped),
  `Documentation/system-overview.md` (the Supervisor runs with the profile `test-processing`, not "the same switch";
  lines wrapped), `Documentation/flows/run-svt-test.md` and the header of the workflow wrapped. A line that is one link
  stays long.
- **This page**: what the orchestrator saw in the UI (end of "the run with the local stack").

### #499: the run with the local stack

All built from this branch, the compose project `svt-472-stack` (`source .claude/stack-499.sh` of the worktree: it
sets `STACK_COMPOSE`, sources the environment file of the stack of the run and the id, and `DC_ITS3="$DC --profile
test-processing-its3-sim"`), the database `svt_sw_db_472_stack`, the user 2 (role User) in `--user`. **No browser was
driven: no page of the UI was looked at here** (the orchestrator looks at them). What was seen is from the scripts
(`seed-its3.mjs`, `supervisor.mjs`, `run-test.mjs`), the records of the database (`psql` in `postgres-db--local`), the
files of the results volume and `docker exec ... ps`.

0. **The stack**: `$DC up -d --build svt-db-agent-next svt-supervisor svt-ui` failed at first: stopped containers of the
   project `svt-471-stack` (of the run of #471, exited 7 days before) held the container names of `svt-supervisor`
   and `svt-db-agent-next` (and later of the two Dummy agents). They were removed with `docker rm`
   (stopped containers only; their volumes stay); then the three services were up and healthy, the DB agent with `No
   pending migration`. The ASICs: `select id, "serialNumber", "familyType" from main."Asic"` gave ASIC 1 (`MOSAIX`) and
   ASIC 2 (`BABYMOSAIX`); none had to be made.
1. **The seed, the service, the setup.** `node scripts/seed-its3.mjs --with-standin-cases --create-test Asic:1 --user
   2`: exit 0 in 4 s; it made the setup 4 `ITS3 simulated setup` (configurations 4 to 8, 4 the default), the test types
   5 to 13 (configurations 12 to 34), the templates 11 to 56 (`MOSAIX` and `BABYMOSAIX` of each), the tests 764 to 786,
   and printed `SVT_TEST_SETUP_ID_ITS3_SIM=4`. The bodies in the database are the files byte for byte (the MD5 of
   `configBody` against each file: 5 of 5 setup configurations, 23 of 23 test configurations, each of the family `ITS3`
   and the test type of the catalogue). The id went into a file of the worktree's `.claude/` that the shell sources
   (not into `Dev/.env` of the main checkout). The second run, `--create-test Asic:2`: every row `found`, nothing
   `created`, the tests 787 to 809. A third run with `--json` and without `--create-test`: 0 of 84 rows created, no
   warning. `$DC_ITS3 up -d --build svt-test-processing-agent-its3-sim`: `healthy` within 30 s; `curl
   http://127.0.0.1:7704/health` `{"status":"ok",...}`; the log: `This instance serves test setup 4 now`, `Test setup 4
   is in the DB`, `The tool of family ITS3: its3-tool 0.1.0, test types Sequence, SingleTest`; `run-test.mjs state
   --setup 4`: `setup.found: true`, `ITS3 simulated setup`, the tool `ok: true` with `Sequence` and `SingleTest`
   (`abortGraceSeconds` 180 each). `docker inspect`: `StopTimeout` 260, the volume `svt-test-results-its3-sim--local`,
   the port `127.0.0.1:7704`, the user `svt` (10001). **The page of the test setups: not looked at.**
   - The warnings against the real DB agent: a copy of the catalogue in the scratch folder, with a line added to
     `test-config-wafer-primary.json5` and `familyTestType: "SingleTest"` for "ITS3 wafer primary", `seed-its3.mjs
     --catalogue <copy> --no-setup`: exit 0, nothing created, no setup message, and the two warnings (the family, and
     the text of "Primary" (id 12)). The same copy without `setup-config-scope.json5`: exit 1,
     `... setup.configurations[2].file: the file setup-config-scope.json5 cannot be read (ENOENT): nothing was sent`.
   - `seed-dummy.mjs --setups 2` against the same stack: as before (`found` for every row, the two id lines).
2. **The test types and the templates.** In the database: the nine test types 5 to 13 with `family` `ITS3`, the
   `familyTestType` of the catalogue, the DUT types `MOSAIX,BABYMOSAIX`, and an enabled template of each configuration
   for both (46). **The page of the test types and the dialog of a new test: not looked at.**
3. **Every configuration runs to its end.** `node scripts/supervisor.mjs run --tests 764,...,779 --user 2` (the 16 of
   ASIC 1), with `run-test.mjs watch --setup 4` and `supervisor.mjs watch` in the background: all 16 `SUCCESS`, one
   after the other, from 01:57:14 to 01:57:56 (1 to 4 s each). The result messages: `Sequence SUCCESS: <sequence> on
   W-470_0_0` (the serial number of the ASIC is the chip) for the twelve of `Sequence`, `SingleTest SUCCESS: <test> on
   W-470_0_0 (RunTest gave no result line: exit code 0)` for the four of `SingleTest`. The progress messages of each:
   `setup.sh load: the environment of the test programs`, the `LIVE` lines (`LIVE step 1 of 4: 25%`), then the result
   folder line (`... [SUMMARY] TestSequence: Output directory (chip 0):
   2026-12-21_01-57-14_W-470_0_0_WaferPrimaryTestingSequence`) or `ScopeMode: done` / `TestRun: step 3 of 3: done`. The
   scope tests (774, 776, 777): `"scope": {"captures": 2 (3, 3), "sawDriving": true, "ended": "caller_stopped",
   "dryRun": true, "error": null}` in `result.json`, `scope/` with one
   `.DRYRUN.txt` per drive, `scope-settings.json` and the two handshake files in the folder; `fpga.loaded` both firmware
   files (a link test). Each test had the setup configuration of the catalogue (`--create-test` printed it: 767, 773,
   775 configuration 5; 774 configuration 6; 776, 777 configuration 7; 778, 779 configuration 8).
4. **An abort of a running test**: test 806 ("Hangs", ASIC 2) queued, `ps` in the container showed `its3tool --mock
   serve ...` (its own process group) and `python3 .../build/RunSequence Configs/SequenceConfigs/standin_hangs.json5
   ... -c W-470_0_1 -p smu -o staging` (the `python3` of the image, in the group of the program); `run-test.mjs abort
   --setup 4 --test 806 --user 2` at 02:02:24 (`phase: aborting`); the record at 02:02:28: `CANCELLED`, `Sequence
   CANCELLED: RunSequence was ended`; the summary `"stoppedWith": "interrupt"`, exit code 130, `"safeState": "done"`,
   `safe_state.log` in the folder; `ps` after: `tini`, `node main.js` and the `ps`.
5. **The stand-in cases.** `supervisor.mjs run --tests 780,781,782,785,786,783`: 780 `FAILURE` `Sequence FAILURE:
   standin_fails on W-470_0_0`; 781 `PARTIAL_SUCCESS`; 782 `ERROR` `Sequence ERROR: standin_error on W-470_0_0` (safe
   state `not needed`: a result line is a normal end); 783 ("Hangs") ran 61 s, `ERROR` `Sequence ERROR: RunSequence ran
   longer than 1 minutes and was ended`, `"stoppedWith": "interrupt"`, the safe state `done`, `Interrupted` at the end
   of `RunSequence.log`; 785 ("Crashes") `ERROR` `Sequence ERROR: RunSequence was ended by signal 11 and without a
   result line: see RunSequence.log`, safe state `done`; 786 `ERROR` `... ended with exit code 1 and without a result
   line ...`, safe state `done`. 784 ("Ignores the interrupt"): queued, `ps` showed its `RunSequence`; abort at
   02:01:54; the record at 02:02:09: `CANCELLED`, `Sequence CANCELLED: RunSequence was ended`, `"stoppedWith":
   "terminate"`, `"stopSeconds": 10.014`, signal 15, the safe state `done`; `ps` after: nothing of the test.
   **What the UI shows: not looked at.**
6. **`docker kill` during a test**: test 807 ("Ignores the interrupt", ASIC 2) running (`current.json` with
   `"abortLimitMs": 185000`), `docker kill` of the container of the service at 02:02:43: the container `Exited
   (137)`, not started again by itself (`unless-stopped`). `docker start` at 02:02:49: `ps` showed only `tini` and
   `node main.js`; the log `Test 807 was left by an earlier run of the agent ...` and `the agent waits at most 185 s for
   /var/lib/svt-test-results/test-807/result.json`; at 02:05:57 the record `ERROR`, `The agent stopped during test 807.
   The state of the setup is unknown: a person must look at it`, `current.json` gone. The folder of the test holds the
   logs up to `step 2 waits for the hardware`, no `result.json` and no `safe_state.log` (a kill runs no clean-up).
7. **A stack with the profile `test-processing` and without the ITS3 id starts as before**: in a shell without
   `SVT_TEST_SETUP_ID_ITS3_SIM`, `$DC config --services` (the profile `test-processing`) lists the DB agent, the
   Supervisor, the two Dummy agents, the UI and the WP services, not `svt-test-processing-agent-its3-sim`; `$DC up -d
   --dry-run` (the whole profile, nothing started) names no ITS3 service; `$DC up -d svt-test-processing-agent-dummy-1
   svt-test-processing-agent-dummy-2` (the image of this branch): both `healthy`, `Test setup 1 (2) is in the DB`, `The
   tool of family Dummy: dummy-tool 0.1.0, test types SelfCheck, VoltageSweep`; a Dummy test through the Supervisor
   (754, `Self check` of setup 1): `SUCCESS`, `SelfCheck SUCCESS: Both instruments answer`. Then the two were stopped.
   The dev server: `docker compose ... config --services` with `Environment/Dev/versions.env.example` and an example
   `.env` lists no agent without `COMPOSE_PROFILES`, the Dummy agent and the Supervisor with `test-processing`, and also
   the ITS3 service only with `test-processing,test-processing-its3-sim`.
8. **The image**, built from the root of the worktree: `docker run --rm svt-test-processing-agent its3tool describe`
   lists `ITS3` with `Sequence` and `SingleTest`; the commands of the new step of the workflow, run here against the
   local image: the five programs executable by `svt`, `python3` is `/usr/local/bin/python3` (3.12), and
   `its3tool --mock run /tmp/run-sequence.yaml` as `svt` in the results folder: `Sequence SUCCESS: wafer_primary_seq on
   CHIP-0001`, `outputDir` `/var/lib/svt-test-results/out/sequence`, `versions.mosaixTest` null (no git in the image).

**Found, not fixed here (no change of the tool in this ticket):**

- **The progress message of a program that goes silent is an older line.** The kit sends at most one progress event
  per 0.5 s (`ProgressLimit`, `Shared/svt-tool-kit/svt_tool_kit/testtool.py`) and keeps a newer one until the next
  call that is late enough or the reply: it has no timer. The stand-in cases that hang print `step 2 waits for the
  hardware` within 0.5 s of the line before, so the state shows `setup.sh load: the environment of the test programs`
  for the whole wait (`run-test.mjs watch`); the line shows only when the test ends. A real program that prints a line
  and then works for an hour would show its line before that. To show it: queue "Hangs" and watch the state. A timer in
  the kit (send the kept event when its time has come) would close it: a later ticket of the kit.
- **The progress text of the safe state** says `Bringing the setup into its safe state (safeState of the local file)`
  also under `--mock`, where the safe state is the one of the stand-in (`safe_state.PROGRESS`). Cosmetic.
- **A restart after a kill holds the setup 185 s.** The agent waits for the `result.json` of a left test as long as the
  abort of its test type may take (`abortLimitMs` of `current.json`: 180 + 5 s for ITS3), then records `ERROR`. For a
  tool that died with its container no `result.json` comes, so the setup shows the test in `recording` for three
  minutes. By the design of the agent (#469); said on the runtime page.

**Left running for the orchestrator**: the services `svt-db-agent-next`, `svt-supervisor`, `svt-ui`
(http://localhost:7575/app) and `svt-test-processing-agent-its3-sim` (setup 4). The tests 787 to 805, 808 and 809
(ASIC 2) were not run.

**What the orchestrator saw in the UI** (http://localhost:7575/app, logged in as a local test user of the role User;
no password is written anywhere), after this run:

- **Admin, SVT Test, Test Setups**: "ITS3 simulated setup" (id 4), its agent "Ready: ITS3".
- **Test Types**: the eight ITS3 test types and "ITS3 stand-in cases", each with the DUT types MOSAIX, BABYMOSAIX and
  the family "ITS3 / Sequence" or "ITS3 / SingleTest". **The dialog of a new test**, setup "ITS3 simulated setup":
  its five setup configurations; the templates for the ASIC W-470_0_1 (BABYMOSAIX): the sixteen and the seven stand-in
  cases; for W-470_0_0 (MOSAIX) the same and the Dummy ones.
- **Runs from the UI**: test 810 ("Primary", made in the dialog), Run: "Test 810 is in the queue of test setup 4",
  then Completed, `Sequence SUCCESS: wafer_primary_seq on W-470_0_1`. Tests 803 and 804 selected, "Run selected":
  "2 tests are in the queue"; 803 Failed (`Sequence FAILURE: standin_fails ...`), 804 Running, then Completed
  (`Sequence PARTIAL_SUCCESS ...`). Test 800 (a scope test) from the UI: Completed, `SingleTest SUCCESS:
  pattern_prbs31_10gbps_scope_scan on W-470_0_1 (RunTest gave no result line: exit code 0)`; its `result.json`:
  `scope.captures` 3, `dryRun` true, three `.DRYRUN.txt` files, the FPGA loaded with the test system firmware, then
  the link test firmware.
- **An abort from the UI**: test 811 ("Hangs", made in the dialog), Run, Running. The panel of setup 4 showed "Runs
  test 811", `its3-tool 0.1.0`, Sequence, SingleTest, the phase running and a progress bar, with the **stale** message
  `setup.sh load: the environment of the test programs` while RunSequence ran (the progress limit of the kit holds the
  last line before a silence: "Found, not fixed here", above). Abort in the list (its dialog): Cancelled, `Sequence
  CANCELLED: RunSequence was ended`, within about 5 s; `result.json` `"stoppedWith": "interrupt"`, `"safeState":
  "done"`; `ps` in the container: only `tini` and `node`.
- **The reviewer** made the tests 812 to 857 on ASIC 1 with `--create-test`; 812, 822 and 829 ran, 831 ("Hangs") was
  aborted: CANCELLED, the safe state done.

### #500

- **The process**, as for #495. The branch is cut from `472-its3-test-tool` (the commit of #499).
- **No change of the code of `TestProcessingAgent/src`**: nothing blocked an item. The spec that the ticket asks for
  ("a spec that loads it with example values") is a `describe` block added to the spec of the reader of the variables,
  `src/config/svt-test-processing-agent-config.factory.spec.ts` (a spec sits next to what it tests; the block also
  checks the unit against the settings of the agent). No change of the image, of the compose files, of the tool, of the
  stand-in, of the kit, of `ITS3TestAgent/`.
- **The setup id is empty in the example environment file**, not an example number: a file copied without a change must
  not make an agent serve another setup (it would run the tests of that setup on this hardware). The spec fills in `7`.
- **`NO_COLOR=1` in the unit**, beyond the ticket: the logger of NestJS colours every line unless it is set, and the
  journal keeps the escape sequences of a line as they are (a probe service that printed a coloured line: `journalctl
  -o cat | cat -v` gave `^[[32mLOG^[[39m ...`). With it the journal of the agent had none (0 lines with an escape). It
  reaches the programs too (point 54). The frames of a stack trace of a failed start still have colour codes (the error
  of the trap, run 6).
- **The user is a placeholder, `User=its3-measurements`**: not a name of a laboratory, and not root. A user that does
  not exist fails the start, `status=217/USER` (tried: `systemd-run --user -p User=its3-measurements /usr/bin/true`
  ended with 217, `Failed at step USER`). A placeholder in angle brackets would be taken too (`systemd-analyze verify`:
  `Accepting user/group name '<user>', which does not match strict user/group name rules`), so the plain word is enough.
- **The paths of the example**: the agent `/opt/svt/test-processing-agent/` (`dist/`, `node_modules/` of `npm ci
  --omit=dev`, `package.json`, `package-lock.json`, as the image takes them), the checkout `/opt/svt/src/SVTSW`, the
  tool `/opt/svt/its3tool/`, the local file `/etc/svt/its3tool.yaml`, the environment file
  `/etc/svt/test-processing-agent/<instance>.env`, the results folder `/var/lib/svt/test-results/<instance>/`, the state
  folder of the tool `/var/lib/svt/its3tool` (the one of the example local file). The instance name of the examples is
  `its3-prober`.
- **`KillMode=mixed` against a plain process.** Tried here (below, runs 10 and 11): as a plain process, a tool whose
  agent was killed ends its test by itself (the end of its input: the interrupt, after 10 s the terminate, the safe
  state, `result.json` `CANCELLED`), and the next start of the agent records `CANCELLED`. Under the unit systemd kills
  the tool and the program at once: no safe state, and the test is recorded "unknown" after 185 s. The ticket chose this
  (the certainty that nothing runs on, also a tool that hangs); the page says both halves. An open point for the owner,
  not a change: systemd has no way to let the rest of a service run for a while after its main process has gone and then
  kill it.
- **With the default `KillMode=control-group`** (run 12, a drop-in of the test only): `systemctl stop` gave the program
  `SIGTERM` from systemd (no `Interrupted` in `RunSequence.log`), the tool ended by its short way without a reply, and
  the test was recorded `ERROR`, `The tool of family ITS3 ended during test 946 without a reply (exit code 143). The
  state of the setup is unknown: a person must look at it`: what the ticket says.
- **What systemd 259 does with the forms of a value** (`systemd-run --user -p EnvironmentFile=<file> /usr/bin/env`):
  `'{"ITS3": [...]}'` gives the JSON; `"{"ITS3": [...]}"` gives `{ITS3": [...]}"` (the first two double quotes are
  taken away, the rest is kept); the JSON without quotes is kept as it is (a quote inside a value is not special); a
  comment after a value is a part of the value (`192.0.2.10:9094   # a comment after a value`); `"{\"ITS3\": ...}"`
  gives the JSON. The example and the page say single quotes, which a shell reads alike.
- **`systemd-analyze verify`** finds the template only by an instance name and a folder of units
  (`SYSTEMD_UNIT_PATH=<folder>: systemd-analyze verify svt-test-processing-agent@its3-prober.service`); a unit file in
  the working folder is taken before it. It checks that the program of `ExecStart` exists: the unit as it is says
  `Command /usr/bin/node is not executable` here (no `/usr/bin/node` on this computer: node comes from nvm), and nothing
  with the node of this computer. It does not look at `User=` or at the environment file.
- **The seed** with `--name "ITS3 bench service test"` printed `SVT_TEST_SETUP_ID_ITS3_SIM=5`, not the plain id: the
  catalogue was the one of this repository (by its path, the rule of the review of #499), and the setup is a simulated
  one (its tests run on the stand-in). Right as it is.
- **The page of the setups of the UI: not looked at** (no browser here).
- **Windows does not apply** (D19 of #472); the unit is for systemd.

### #500: the runs

On this computer: systemd 259, Node 22.24 (from nvm: not `/usr/bin/node`), Python 3.12.16 (the local copy); the local
stack of #499 (the broker `localhost:9085`, the DB agent, the Supervisor, the UI, the database `svt_sw_db_472_stack`),
not stopped; the service of the simulated ITS3 setup (setup 4) stayed stopped. `$T` is the scratch folder of the
ticket, `<node>` the node of this computer. The times of the database are UTC, those of the logs local (UTC + 1).

0. **What the runs used.**
   - The agent, built and installed as the page says: `npm ci` and `npm run build` in `TestProcessingAgent/` of the
     worktree, then `cp -r dist package.json package-lock.json $T/opt/test-processing-agent/` and `npm ci --omit=dev
     --no-audit --no-fund` there (184 packages, 63 MB). `NODE_ENV=production node dist/main.js` there without the
     variables: exit 1, `Invalid svt-test-processing-agent environment:` and the four variables.
   - The tool: `python3.12 -m venv $T/venv`, `$T/venv/bin/python -m pip install "<checkout>/Shared/svt-tool-kit[json5]"
     "<checkout>/TestTools/ITS3"` (not editable): `svt-its3-test-tool-0.1.0 svt-tool-kit-0.2.0`. The same command again
     uninstalled and installed both again (an update of the page). With `"<checkout>/TestTools/ITS3[scope]"` in a second
     environment: `pyvisa-1.16.2 pyvisa-py-0.8.1` too.
   - `describe` as the service runs it: `systemd-run --user --quiet --wait --pipe --collect -p
     EnvironmentFile=$T/etc/its3-bench.env -p WorkingDirectory=/tmp $T/venv/bin/its3tool --config $T/etc/its3tool.yaml
     describe` (a local file that names the stand-in tree of the environment): `its3-tool ITS3 ['test/0.1'] ['Sequence',
     'SingleTest']`, exit 0. With `interruptSeconds: 100`: `config: stop.interruptSeconds must be a number from 1 to 60,
     not 100`, exit 2; with the example local file as it is: `config: mosaixRoot: '/opt/its3/mosaix_test' is not a
     folder`, exit 2.
   - The setup: `node TestProcessingAgent/scripts/seed-its3.mjs --broker localhost:9085 --user 2 --name "ITS3 bench
     service test" --with-standin-cases --create-test Asic:1`: setup **5** "ITS3 bench service test" (configurations 9
     to 13), the test types and templates of #499 found, tests 858 to 880. Three more runs (`Asic:2`, `Asic:1`,
     `Asic:2`) made only tests: 881 to 903, 904 to 926, 927 to 949.
   - The environment file of the runs, `$T/etc/its3-bench.env`: `deploy/agent.env.example` with four lines changed
     (`sed`): `SVT_TEST_PROCESSING_AGENT_SETUP_ID=5`, `..._KAFKA_BROKER=localhost:9085`, `..._TOOLS='{"ITS3":
     ["$T/venv/bin/its3tool", "--mock"]}'`, `..._RESULTS_DIR=$T/results/its3-bench`.
   - The tests were queued with `node SVTSupervisor/scripts/supervisor.mjs run --tests <id> --user 2` (each said `test
     <id> (setup 5): queued`), followed with `node TestProcessingAgent/scripts/run-test.mjs watch --setup 5`, and read
     in the database (`select ... from main."SvtTestList" where id in (...)`, in `postgres-db--local`).

**The agent as a plain process** (`cd $T/opt/test-processing-agent`, the environment file read with `set -a; .
$T/etc/its3-bench.env; set +a`, `NODE_ENV=production NO_COLOR=1`, `exec timeout -s TERM 1800 <node> dist/main.js`):

1. **The start.** The log: `Starting the agent of test setup 5 on the broker localhost:9085`, `This instance serves
   test setup 5 now`, `SvtTestProcessingAgent 0.1.0 of test setup 5 is running on: http://localhost:7696 (GET
   /health)`, `Test setup 5 is in the DB`, `The tool of family ITS3: its3-tool 0.1.0, test types Sequence, SingleTest`.
   `tr '\0' '\n' < /proc/<pid of node>/environ`: `NODE_ENV=production`, `SVT_TEST_PROCESSING_AGENT_TOOLS={"ITS3":
   ["$T/venv/bin/its3tool", "--mock"]}`. `curl http://127.0.0.1:7696/health`: `{"status":"ok",...}`. `run-test.mjs state
   --setup 5`: `Success`, `setup` `{"found": true, "name": "ITS3 bench service test", "generalLocation": "CERN"}`,
   the DB agent reachable, the tool `ITS3` `ok: true` with `Sequence` and `SingleTest` (`abortGraceSeconds` 180 each),
   `current` and `last` `null`.
2. **A test to its end**: test 858 (Primary): `watch` showed `starting`, `running "setup.sh load: the environment of the
   test programs"`, the `LIVE` lines, the result folder line, `recording`, then `free | last: test 858 SUCCESS: Sequence
   SUCCESS: wafer_primary_seq on W-470_0_0`. The record: `SUCCESS`, `Sequence SUCCESS: wafer_primary_seq on W-470_0_0`,
   started 02:56:48.9, finished 02:56:51.3, `pathToResult` `$T/results/its3-bench/test-858` (`RunSequence.log`,
   `environment.log`, `program_mts.log`, `result.json`, `set_daq.log`).
3. **An abort**: test 877 ("Hangs"); `ps -eo pid,ppid,pgid,args` during it: `node dist/main.js`, its child `its3tool
   --mock serve --no-log-file --log-level INFO --abort-at-end-of-input` (a group of its own), and `python3
   .../build/RunSequence Configs/SequenceConfigs/standin_hangs.json5 ... -c W-470_0_0 -p smu -o staging` (a group of its
   own); `run-test.mjs abort --setup 5 --test 877 --user 2`: `"phase": "aborting"`. The record: `CANCELLED`, `Sequence
   CANCELLED: RunSequence was ended`; the summary `exitCode` 130, `stoppedWith` `interrupt`, `safeState` `done`,
   `safe_state.log` in the folder; the log: `[ITS3] ... RunSequence: the abort: SIGINT to its process group`,
   `RunSequence was ended (abort) with the interrupt: exit code 130, 12 lines, 4.3 s, the stop 0.0 s`. `ps` after:
   nothing of the test.
4. **`SIGTERM` to the agent during a test**: test 900 ("Hangs"); `kill -TERM <pid of node>` at 03:57:43.5. The log, in
   this order: `Test 900 is aborted: the tool has 185 s to end it`, `[ITS3] ... Abort of request test-900: RunTest is
   asked to stop`, `RunSequence: the abort: SIGINT to its process group`, `RunSequence was ended (abort) with the
   interrupt: exit code 130, 12 lines, 0.8 s, the stop 0.0 s`, `The test did not end in the normal way: the safe state
   step runs`, `the safe state ended by itself: exit code 0, 2 lines, 0.2 s`, `Test 900 ended: CANCELLED Sequence
   CANCELLED: RunSequence was ended`, `The finish of test 900 is in the DB: CANCELLED`, `This instance gives test setup
   5 up (stop)`. The record: `CANCELLED`, finished 02:57:44.25. The agent ended at 03:57:47.5 (4 s), by the signal (exit
   status 143). `ps` after: nothing of the agent, the tool or the program.

**The unit as a service of the user** (`systemctl --user`; linger is off, which matters only at a logout). The copy of
the test, `$T/user-unit/svt-test-processing-agent@.service`, made with `sed` from the unit of the repository, installed
into the folder of the units of the user (`$XDG_CONFIG_HOME/systemd/user/`), then `systemctl --user daemon-reload`.
`diff` of the unit of the repository and the copy:

```text
33d32
< User=its3-measurements
37c36
< EnvironmentFile=/etc/svt/test-processing-agent/%i.env
---
> EnvironmentFile=$T/etc/%i.env
45c44
< WorkingDirectory=/opt/svt/test-processing-agent
---
> WorkingDirectory=$T/opt/test-processing-agent
48c47
< ExecStart=/usr/bin/node dist/main.js
---
> ExecStart=<node> dist/main.js
```

**What differs, and why the proof holds.** `User=` is gone: a service of a user runs as that user, and its manager
cannot change the user. The three paths are those of this computer. Everything else is the line of the repository:
`KillMode=mixed`, `KillSignal=SIGTERM`, `TimeoutStopSec=260s`, `Restart=on-failure`, `RestartSec=10s`, the two
`Environment=` lines, `EnvironmentFile=` with `%i`. The manager of a user is the same program as the manager of the
system: it reads the environment file by the same rules, puts the service into a control group of its own
(`.../app.slice/app-svt\x2dtest\x2dprocessing\x2dagent.slice/svt-test-processing-agent@its3-bench.service`), sends the
signal of a stop as `KillMode` says, kills what is left of the control group, and starts the service again as `Restart`
says. **Not proven here**: the change of the user (`User=`: the access of that user to the tree, the devices and
`/tmp`), the environment of a service of the system (its `PATH`, `HOME` of the user), the order at the boot
(`network-online.target` is no unit of the manager of a user: the `Wants=` of it does nothing there) and `enable`
(`WantedBy=multi-user.target`: the copy was started, never enabled). The checklist has them (A1, and the install of B2).

5. **`systemd-analyze verify`**, with the instance name: `SYSTEMD_UNIT_PATH=<folder with the unit>: systemd-analyze
   verify svt-test-processing-agent@its3-prober.service` on the unit of the repository: `Command /usr/bin/node is not
   executable: No such file or directory`, exit 1 (this computer has no `/usr/bin/node`); with `ExecStart=<node>
   dist/main.js`: nothing, exit 0; the template without an instance: exit 0. `systemd-analyze --user verify
   svt-test-processing-agent@its3-bench.service` (the copy): exit 0 (one line about another unit of the computer).
6. **The trap.** `$T/etc/its3-trap.env`: the file of the runs with the tools in double quotes (and its own results
   folder). What systemd gives a process, `systemd-run --user --quiet --wait --pipe --collect -p
   EnvironmentFile=<file> /usr/bin/env | grep ^SVT_TEST_PROCESSING_AGENT_TOOLS=`:

   ```text
   its3-bench.env:
   SVT_TEST_PROCESSING_AGENT_TOOLS={"ITS3": ["$T/venv/bin/its3tool", "--mock"]}
   its3-trap.env:
   SVT_TEST_PROCESSING_AGENT_TOOLS={ITS3": ["$T/venv/bin/its3tool", "--mock"]}"
   ```

   `systemctl --user start svt-test-processing-agent@its3-trap`, 4 s later `status`: `activating (auto-restart) (Result:
   exit-code)`, `Main PID: ... (code=exited, status=1/FAILURE)`. The journal (`journalctl --user -u ... -o cat`): `ERROR
   [ExceptionHandler] Error: Invalid svt-test-processing-agent environment:` / `- SVT_TEST_PROCESSING_AGENT_TOOLS:
   SVT_TEST_PROCESSING_AGENT_TOOLS must be a JSON object from a test family to the command line of its tool, as a list
   of words, for example {"Dummy": ["dummytool"]}: it is not JSON`, `Main process exited, code=exited,
   status=1/FAILURE`, `Scheduled restart job, restart counter is at 1` (10 s later), the same error again. `systemctl
   --user stop`: `inactive`.
7. **The start**: `systemctl --user start svt-test-processing-agent@its3-bench`. `status`: `active (running)`, `Main
   PID: <pid> (node)`, the control group with `<node> dist/main.js` only. `tr '\0' '\n' < /proc/<MainPID>/environ`:
   `NODE_ENV=production`, `NO_COLOR=1`, `SVT_TEST_PROCESSING_AGENT_TOOLS={"ITS3": ["$T/venv/bin/its3tool", "--mock"]}`.
   The journal: the five lines of run 1; `journalctl ... -o cat | cat -v | grep -c '\^\['`: 0. `/health` ok;
   `run-test.mjs state --setup 5`: `setup.found: true`, `ITS3 bench service test`, the tool `ok: true`.
8. **A test to its end**: test 881 (Primary, ASIC 2): `SUCCESS`, `Sequence SUCCESS: wafer_primary_seq on W-470_0_1`,
   02:58:59.2 to 02:59:01.5.
9. **`systemctl --user stop` during a test**: test 923 ("Hangs"). `systemctl --user status` during it:

   ```text
   CGroup: .../svt-test-processing-agent@its3-bench.service
           ├─<pid> <node> dist/main.js
           ├─<pid> $T/venv/bin/python $T/venv/bin/its3tool --mock serve --no-log-file --log-level INFO --abort-at-end-of-input
           └─<pid> python3 $T/venv/lib/python3.12/site-packages/its3tool/standin/mosaix_test/./build/RunSequence Configs/SequenceConfigs/standin_hangs.json5 Configs/SetupConfigs/Probe/ts_mit_vertical.json5 -c W-470_0_0 -p smu -o staging
   ```

   `systemctl --user stop svt-test-processing-agent@its3-bench` at 03:59:14.50, back at 03:59:18.46 (4.0 s). The
   journal: `Stopping svt-test-processing-agent@its3-bench.service ...`, `Test 923 is aborted: the tool has 185 s to end
   it`, `[ITS3] ... RunSequence: the abort: SIGINT to its process group`, `RunSequence was ended (abort) with the
   interrupt: exit code 130, 12 lines, 0.8 s, the stop 0.0 s`, `The test did not end in the normal way: the safe state
   step runs`, `the safe state ended by itself: exit code 0, 2 lines, 0.2 s`, `The setup is in its safe state (0.2 s)`,
   `Test 923 ended: CANCELLED Sequence CANCELLED: RunSequence was ended`, `The finish of test 923 is in the DB:
   CANCELLED`, `This instance gives test setup 5 up (stop)`, `Stopped svt-test-processing-agent@its3-bench.service`.
   `status` after: `inactive (dead)` (not `failed`: node ends by the `SIGTERM` that NestJS sends itself again after its
   stop, and systemd takes an end by `SIGTERM` as clean), no control group. `ps` after: nothing. The record:
   `CANCELLED`, `Sequence CANCELLED: RunSequence was ended`; `result.json`: `exitCode` 130, `stoppedWith` `interrupt`,
   `safeState` `done`; `safe_state.log` in the folder.
10. **`SIGKILL` of the agent during a test**: `systemctl --user start` again; test 878 ("Ignores the interrupt");
    `current.json` during it: `{"testId": 878, ..., "abortLimitMs": 185000}`; the control group: node, the tool,
    `RunSequence ... standin_ignores_interrupt.json5`. `kill -KILL <MainPID>` at 03:59:53.00. 1 s later `ps`: nothing of
    the tool or of the program; `status`: `activating (auto-restart) (Result: signal)`, `Main PID: <pid> (code=killed,
    signal=KILL)`. The journal of systemd:

    ```text
    03:59:53.007651 svt-test-processing-agent@its3-bench.service: Main process exited, code=killed, status=9/KILL
    03:59:53.007695 svt-test-processing-agent@its3-bench.service: Killing process <pid> (its3tool) with signal SIGKILL.
    03:59:53.007717 svt-test-processing-agent@its3-bench.service: Killing process <pid> (python3) with signal SIGKILL.
    03:59:53.008745 svt-test-processing-agent@its3-bench.service: Failed with result 'signal'.
    04:00:03.209546 svt-test-processing-agent@its3-bench.service: Scheduled restart job, restart counter is at 1.
    04:00:03.210503 Started svt-test-processing-agent@its3-bench.service - SVT test processing agent of the test setup its3-bench.
    ```

    The new agent: `Test 878 was left by an earlier run of the agent: its finish is recorded when this instance serves
    the setup` (04:00:03), `Test 878 was left: the agent waits at most 185 s for
    $T/results/its3-bench/test-878/result.json` (04:00:06), `Test 878 ended: ERROR The agent stopped during test 878.
    The state of the setup is unknown: a person must look at it` and `The finish of test 878 is in the DB: ERROR`
    (04:03:11). The folder: `RunSequence.log` (its last line `step 2 waits for the hardware`), `environment.log`,
    `program_mts.log`, `set_daq.log`; no `result.json`, no `safe_state.log`.
11. **For comparison, `SIGKILL` of the plain agent during a test** (run 4's way, test 901, "Ignores the interrupt"):
    `kill -KILL <pid of node>` at 04:05:17; 1 s later `ps` still showed the tool (its parent now the manager of the
    user) and `RunSequence`; the tool aborted its test by itself (the end of its input): `result.json` at 04:05:28,
    `CANCELLED`, `RunSequence was ended`, `stoppedWith` `terminate`, `stopSeconds` 10.0, signal 15, `safeState` `done`;
    then nothing left. The agent started again: `Test 901 was left ...`, at once `Test 901 ended: CANCELLED`, the record
    `CANCELLED`.
12. **For comparison, the default `KillMode=control-group`** (a drop-in `killmode.conf` of the test, removed after it):
    test 946 ("Hangs"), `systemctl --user stop` (4 s). The log: `[ITS3] ... SIGTERM: the tool ends (exit code 143)`,
    `RunSequence: the tool is stopped: SIGTERM to its process group`, the safe state ran, `Sequence CANCELLED: the tool
    was stopped`; the agent: `Test 946 ended: ERROR The tool of family ITS3 ended during test 946 without a reply (exit
    code 143). The state of the setup is unknown: a person must look at it`. `RunSequence.log` ends with `step 2 waits
    for the hardware` (no `Interrupted`: the program got `SIGTERM` from systemd).
13. **A kill of the tool from outside** (the way of the page "Ending a tool from outside"): test 947 ("Ignores the
    interrupt"), the tool killed with `SIGKILL`: the program ended with it (the parent-death signal of the kit), the
    control group kept only node, the record `ERROR`, `The tool of family ITS3 ended during test 947 without a reply
    (signal SIGKILL). The state of the setup is unknown: a person must look at it`.
14. **Wrong starts** (`systemd-run --user` with one wrong property): `WorkingDirectory=` a folder that is not there:
    `Failed at step CHDIR ...`, `status=200/CHDIR`; `EnvironmentFile=` a file that is not there: `Failed to spawn
    'start' task: No such file or directory`, `Failed with result 'resources'`. Both on the page ("When something is
    wrong").
15. **The end**: `systemctl --user stop svt-test-processing-agent@its3-bench`; the unit removed from the folder of the
    units of the user, `systemctl --user daemon-reload`; `systemctl --user list-units 'svt-*'`: none; `ps`: no agent, no
    tool, no program. The setup 5 and its tests stay in the database of the stack (the tests 859 to 876, 879, 880, 882
    to 899, 902 to 922, 924 to 945, 948, 949 were not run).

### #500, after the review

The orchestrator's checks of 0b8af28 passed; the spec under `src/config/`, the placeholder user, the empty setup id and
`NO_COLOR=1` are accepted. The reviewer repeated the runs of the service of a user, the trap, the spec and the install
page up to its first `sudo`. Fixed:

- **T1 named what a Ctrl+C does not give** (MUST). After Ctrl+C in `run` there is no line `RunSequence was ended ...`,
  `stoppedWith`, `stopSeconds`, `exitCode` and `signal` of the summary stay `null`, the message is `Sequence CANCELLED:
  the tool was stopped`, and the lines of the program while it stops (`Interrupted`) are only in `its3tool.log` at
  `DEBUG` (the limit of #495). Tried here: `its3tool --mock run` in a session of its own, `SIGINT` to its group 3 s
  later (as a terminal sends Ctrl+C), with `standin_hangs` and with `standin_ignores_interrupt`. `its3tool.log`:

  ```text
  05:04:57,724 INFO ... RunSequence: Ctrl+C: SIGINT to its process group
  05:05:07,737 INFO ... RunSequence: it still runs 10 s after the interrupt: SIGTERM to its process group
  05:05:07,738 WARNING ... Sequence: KeyboardInterrupt; the clean-up runs and result.json is written, then the tool ends
  05:05:07,738 WARNING ... The test did not end in the normal way: the safe state step runs
  05:05:08,464 INFO ... The setup is in its safe state (0.2 s)
  05:05:08,465 INFO ... Sequence CANCELLED: the tool was stopped (...)
  ```

  (with `standin_hangs`: the Ctrl+C line, then `DEBUG ... RunSequence: Interrupted`, then the `KeyboardInterrupt` line
  in the same millisecond). `RunSequence.log` ended with the last line before the Ctrl+C. T1 now points at these lines
  and their times (the step that ended the program is the last `... to its process group` line before the
  `KeyboardInterrupt` line), and says that only an abort (T2, A3, A6) fills the stop fields. T2 names the fields it
  fills. `tests/test_bench_checklist.py::test_the_ctrl_c_of_step_t1_shows_the_lines_that_t1_names` does the same run
  (with `stop: {interruptSeconds: 1, terminateSeconds: 1}` in a local file and `--mock`) and checks the lines, the
  fields and that T1 names them. (A run started from a non-interactive shell with `&` ignores `SIGINT`: the test starts
  the tool with `start_new_session`.)
- **The broker of the examples was the INSIDE listener** (9094), which hands its clients the name of the container of
  the broker (`kafka`), known only on the network of the server. The example and the page now give the OUTSIDE listener
  (`192.0.2.10:9096`: 9096 on dev, 9092 on prod, by the compose files of the Kafka stack), say in two sentences what the
  listeners are, and that the check of the port passes on the INSIDE one too. Tried: `timeout 5 bash -c
  '</dev/tcp/127.0.0.1/9084'` passed on the INSIDE port of the local stack, and the agent logged `Preparing the topics
  on the broker failed (Connection error: getaddrinfo EAI_AGAIN kafka): trying again in 5 s`; that message is in "When
  something is wrong" now.
- **`systemctl kill --signal=SIGKILL` alone lets the agent start again** and the queue go on: the page follows it with
  `systemctl stop`. Tried with a transient service of a user with `Restart=on-failure`: `activating auto-restart` after
  the kill, `inactive dead` after the stop, and still 12 s later.
- **Item 43 had no step that can check it** (A2 runs no scope test). New step A5, "A scope test from the UI: first a
  dry run, then the scope" (a setup configuration with `scope.dryRun: true` under its own name, prepared in B4); items
  43, 45 and 56 map to it; the stop of the service is A6, the kill A7. Point 43 got a line: under the agent the tool
  ends after each test (D13 of #469), so a capture that is left is cut with it.
- **Nits**:
  - "A crash or a kill" is "a crash or a `SIGKILL`" in the unit, the page, the ITS3 README, this page and the
    checklist. A `SIGTERM` to the node of the service is a clean stop: tried (`kill -TERM <MainPID>`, 15 s later
    `inactive dead success`, 0 restarts).
  - `.gitattributes` gives the real reasons: systemd 259 reads both files with CR LF too (tried: no `\r` in the
    variable, `systemd-analyze verify` of a CR LF unit exit 0), but the spec reads the example by LF lines, and a shell
    that sources a CR LF file keeps the `\r` in every value (tried: `5\r`) and complains about each empty line.
  - The search for a laboratory (`tests/test_catalogue.py`): only the endings of units of systemd (`UNIT_ENDINGS`) make
    a mail host no host; `session` and `line` are out of `CODE_WORDS` again, and a dotted name right before `(` is a
    call of code. Tests for both, and that a mail host with the ending of another file and a two-label name that is no
    call are still found.
  - The unit: `After=network-online.target` keeps the network up at a shutdown while the agent records its test.
  - A1: its `systemd-run` has `-p Environment=NODE_ENV=production -p Environment=NO_COLOR=1`; so has the one of "The
    tool is not `ok`" on the page.
  - No `pkill -f` with the words of the tool (it matches a `sudo` around it): `pgrep -af '[i]ts3tool ...'`, then
    `kill` by the pid, on the page and in A7.
  - The spec reads the `abortGraceSeconds` of the ITS3 tool from the tool (`ABORT_GRACE_SECONDS` of
    `TestTools/ITS3/its3tool/steps.py`; the unit's comment says the two change together), and its reader takes a plain
    value of `A-Z a-z 0-9 _ . / : @ % + , = -` only: a `$` (systemd keeps `$HOME`, tried; a shell expands it), a `;` or
    a space is refused, also in a test. The example says "no comment after a value" and "no `$`".
  - The page: pip leaves `build/` and `*.egg-info` folders in the checkout (tried: `svt_tool_kit.egg-info`,
    `svt_its3_test_tool.egg-info`), both are removed; a missing environment file logs `Failed to load environment
    files: No such file or directory` (a service of a user: `Failed to spawn 'start' task`); no release tag of the agent
    exists yet ("a release tag, when there is one, else a commit"); the three lines of the unit go into a drop-in
    (`systemctl edit`), and an update installs the new unit over the old one (tried: the unit of the repository as it
    is, `User=`, `EnvironmentFile=`, `WorkingDirectory=` and `ExecStart=` in a drop-in of a service of a user: it
    started and served setup 5); B2 says `disable --now`, A1 `enable --now`; "no comment after a value" in the trap.
  - The workflow of the tool (`test-tools-its3.yml`) runs on a change of `Documentation/Tools/test-tools/progress.md`
    too: the kit's list is read by `tests/test_bench_checklist.py`.
- **Left running**: nothing. The units of the user that the checks made were removed, `systemctl --user daemon-reload`.

## Notes for later tickets

### For #501, from #500

- **Start with the checklist**, `docs/bench-checklist.md`: the tool alone first, and in it the abort (T1, T2); keep the
  service of the agent stopped until part "With the agent". Its table names, for each item of "To confirm at the
  bench" (1 to 59) and of the list of the kit (K1 to K8), the step that checks it. A new item in either list fails
  `tests/test_bench_checklist.py` until the table names it.
- **The install**: `TestProcessingAgent/docs/runtime-and-deployment.md`, "On the computer of a setup, without a
  container", steps 1 to 10. The three lines of the unit to change (`User=`, `WorkingDirectory=`, the path of node), the
  setup id in the environment file (empty in the example), the JSON of the tools in single quotes.
- **Not tried here**: a service of the system (`User=`, the boot, `enable`), the access of the user to the device of the
  FPGA programmer without a login session (item 55), the environment of the service against a login shell (item 54).
- **After a crash or a `SIGKILL` of the agent** the system kills the tool and the program at once (no safe state), and
  the next test of the queue starts once the left test is recorded (185 s after the restart): stop the service to hold
  the queue while a person looks at the setup (the page says how).


### For #500, from #499 (done in #500)

- **The seed of a real setup**: `node scripts/seed-its3.mjs --catalogue <the copy of the team> --name <the setup>
  --broker <the broker>` from a checkout with Node 22, without `--with-standin-cases`. With another catalogue than the
  one of this repository it prints the id plainly (`The id of the test setup "<name>": <id>`) and says that
  `SVT_TEST_SETUP_ID_ITS3_SIM` is for the simulated setup only: the agent of the real setup gets the id in its own
  environment file (#500). What is there by its name is not changed: a document that the team changes needs a new name
  of its configuration.
- **The image of the agent holds the ITS3 tool without its extra `scope`**: an agent of a real setup in this image
  could not capture with a real scope (409). The agent on the computer of the setup (#500) installs the tool with the
  extra into its own environment.
- **The stop of an agent with the ITS3 tool** takes up to 230 s; a restart after a crash or a kill holds the setup
  185 s before the left test is recorded (above, "Found, not fixed here").

### For #499 and #500, from #498

- **The catalogue** (`examples/catalogue.json`): the seed sends the text of each file as it is (comments and all).
  The name of a setup configuration is `configurationName` with `{setup}` (the name of the setup: `--name`, default
  `setup.name`) and `{name}`; the default configuration is the one with `"default": true`. A test configuration names
  its setup configuration by its short name (`setupConfiguration`): `--create-test` uses the built name of that one.
  `familyTestType` is the column of the database. The test types of the database: the eight names of `testTypes`.
- **The stand-in cases of #499** (`standin-case-*.json5` and their block in the catalogue): `tests/test_catalogue.py`
  checks the keys of the catalogue (`about`, `family`, `setup`, `testTypes`) and that every `setup-config*` and
  `test-config*` file of `examples/` is in it; a new block and new files need their place in these tests, and
  `OTHERS` of `tests/test_examples.py`.
- **Under `--mock`** a test of the catalogue takes 1.5 to 4 s (the scope scans about 4 s with the capture).
- **A real setup** (#500, #501): the copy of the team changes at least `scope.address` of the two DME setup
  configurations, keeps `alwaysProgram: true`, and sets the time limits it knows; `--name` of the seed gives its setup
  name (at most 70 characters keeps every configuration name within 100).


### For #498, from #497 (done in #498)

- **The scope tests of today as documents**: the setup configurations "DME with scope, power supply" and "DME with
  scope, SMU" get a `scope` with the model and the address of the scope of that setup (a value of the database, never of
  git), `settings` only where they differ from the defaults of the model (`examples/scope-settings-*.json5` show them),
  `points: 1000000`, `preCaptureDelaySeconds: 3`, `timeoutSeconds: 3600`, `joinTimeoutSeconds: 120`, as today's scope
  config file. The test type configurations of `wafer_prbs_txvdd_sweep_scope` and the two
  `HsChannel/pattern_prbs31_*_scope_scan` get `scopeCapture: true` and `firmware: "linkTest"`.
- **The page for the ITS3 team**: the network adapter of the scope (set once by a person), the extra `scope`, one
  capture per computer (today's script must not run a scope test at the same time), and the points 38 to 46 of "To
  confirm at the bench".

### For #499 and #500, from #497

- `--mock` is always a dry run: a simulated setup shows `scope/` with one `.DRYRUN.txt` per drive, and
  `"scope": {"captures": ..., "dryRun": true, ...}` in the summary. The handshake files are in the output folder.
- The computer of the setup (#500) installs the extra `scope` into the environment of the tool
  (`pip install -e ".[scope]"`, or the wheel with `[scope]`; PyPI or a folder of wheels), and a person sets the address
  of the network adapter of the scope once. Without the extra a test with `scopeCapture` and `dryRun: false` is refused
  (409), and the agent shows the message.
- A capture that is left after its test keeps running in the tool of the agent (`serve` does not end): point 43.

### For #497, from #496 (done in #497)

- **The clean-up**: `safe_state.Cleanup.run` has the two places, as comments: 1. what must stop at once (the stop of
  the scope capture), before the safe state; 3. what may wait (the end of the capture), after it. Put each part in its
  own `try`/`finally`, so that a failure (or Ctrl+C) in part 1 does not skip the safe state: the kit runs the clean-up
  functions each in its own `try`, but inside this one function nothing does that yet.
- **The time**: the stop of a program and the safe state take at most 120 s (`local.END_SECONDS_MAX`), and 24.5 s more
  (the safe state's own stop, the kit's waits after the two kills and for the two pipes, the wait of the progress
  interval): 144.5 of the 180 s of `abortGraceSeconds`
  (`tests/test_safe_state.py::test_the_whole_end_fits_in_abort_grace_seconds`). The scope has the 35.5 s that are
  left, and must not cut the safe state.
- **Before the safe state** `Cleanup.safe_state` forgets the firmware, waits out the progress interval and sends its
  progress event, each through `Cleanup.quietly` (a failure is a WARNING). Put the steps of the scope through it too,
  or through a `try` of their own.
- **Where the capture starts**: step 7 of `steps.run_test`, next to the program; `Plan` does not carry `scopeCapture`
  yet. `documents.check_built` keeps only `NOT_BUILT_SCOPE`.
- **A normal end** is `Outcome.normal` (`outcome.program_outcome`): set on `Cleanup.normal_end` after step 7.

### For #498, from #496 (done in #498)

- The setup configurations of a real setup start with `fpga.alwaysProgram: true` (question 4). The impedance tests of
  today: `power: {profile: null, daqProfile: "imp"}` (no `-p`, `set_daq.py -s imp`), as in
  `examples/run-single-test.yaml`. The DME variant: `programSetup: "prober_mit_DME"` in today's scope config file.
- The safe state is a key of the local file: the page for the ITS3 team asks for its command (question 1), and says
  what `"not set"` means.

### For #499 and #500, from #496

- `--mock` runs the stand-in's safe state after every end that is not normal (a simulated abort shows
  `safe_state.log` and `"safeState": "done"`), whatever `safeState` the local file names, and has no memory (it loads
  the firmware in every test, whatever `stateDir` says). The stand-in's `program_mts.py` and `set_daq.py` take 0.1 s
  each.
- The local file of the setup (#500): `stateDir` must be a folder that the user of the agent can write
  (`/var/lib/svt/its3tool` needs to be made for it); `safeState` with the command of the team, `timeoutSeconds` short
  enough. **The agent gives a tool 10 s after its `SIGTERM`** (when the agent stops): a safe state that needs more is
  cut then. The checklist says what a person does when `safeState` is not `done`.
- The example local file names the stand-in's safe state (`utility_scripts/standin_safe_state.py`, a path in the tree):
  a real computer does not have it, so a copy of the example is refused by the precheck (503) until the command of
  the team is set.

### For #496, from #495 (done in #496)

- **Where the steps go**: `sequence.py`, between step 4 (the version) and step 5 (the program). The environment of
  step 3 (`load_environment`) is captured once per test: give it to `set_daq.py` and `program_mts.py` too (today's
  script ran every command with it). `run_program` with the stop times of the local file
  (`settings.interrupt_seconds`, `settings.terminate_seconds`).
- **Remove the refusals**: `documents.check_built` (`NOT_BUILT_FPGA_DAQ`; keep `NOT_BUILT_SCOPE` for #497) and the
  tests that expect them in `tests/test_documents.py` (`test_the_fpga_and_the_daq_are_not_built_yet`,
  `test_link_test_needs_a_link_test_file_when_the_tool_programs_the_fpga`, `test_the_order_of_the_checks`).
- **The documents read already**: `fpga` (`programSetup`, `noSpi`, `alwaysProgram`, `firmware.testSystem`,
  `firmware.linkTest`, checked as words and file names; not that a file exists in `firmwareDir`: #496 adds it to
  `check_setup_config`, which has the settings), `daq.prepare` (it needs a profile: `documents.daq_profile(power)`
  gives `daqProfile`, else `profile`), `daq.removeStatusFile`, `firmware` of the test type configuration (`testSystem`
  or `linkTest`; the rule across with `fpga` is in `check_across`). `SequencePlan` does not carry them yet: add them.
- **The local file**: `daqStatusFile` and `safeState` are unknown keys now (refused). Add them to `local.KEYS` (in the
  order of the example file: `tests/test_examples.py` checks `list(raw) == list(KEYS)` and a comment line before each
  key), to `Settings`, the README and `examples/local.example.yaml`. `stateDir` is made by the test when it is missing
  (the hook never writes). `python` is the first word of `set_daq.py`'s command; it is looked for on the `PATH` of the
  environment of `setup.sh`.
- **The stand-in**: put `program_mts.py` into `standin/fx3_tools/` and `set_daq.py` into
  `standin/mosaix_test/utility_scripts/` (mode 755 in git, `#!/usr/bin/env python3`, Python 3.9, the standard library
  only, one JSON line into `ITS3_STANDIN_CALLS`, nothing written without it). Add each to `PROGRAMS` of
  `tests/test_standin.py` and of `tests/test_installed.py`. A `.py` file there is a data file (no `__init__.py`): it
  keeps its mode. Firmware files go into `standin/firmware/` (the README there can go then).
- **`abort_grace_seconds` is 180**: the stop of a program (at most 80 s of `stop`, and 5 s after the kill) plus the
  safe state, with its own time limit, in a clean-up function (`ctx.on_cleanup`; the abort is muted there).
- **SingleTest**: `SETUP_CONFIG` and `check_setup_config` serve it as they are. Its test type configuration is that of
  `Sequence` with `test`/`testContent`; `check_tree_path` takes any key. `OutputReader` reads `TestSequence: Overall
  result:`: what `RunTest` prints is not known (question 5; D13: exit code 0 without a result line is a success).
- **Tests**: `tests/conftest.py` has `bench` (its `sequence_file`, `setup_script`, `with_local`, `calls`, `env`),
  `run_sequence`, `run_params`, `serve_argv`, `wait_gone` (a zombie counts as ended), and the autouse `watchdog`
  (`SIGALRM` after 60 s: a test whose program does not end fails with an ERROR that names it, and does not hang).

### For #499 and #500, from #495

- The command of the agent: `{"ITS3": ["its3tool", "--config", "/etc/svt/its3tool.yaml"]}`, or `["its3tool",
  "--mock"]` for the simulated setup. `describe --config` checks the local file, also on a system that is not Linux.
- The environment of the agent reaches the test programs (point 23 above).
- `--mock` gives `versions.mosaixTest: null`, and git does not run: the stand-in has no version.

### For a later ticket of the kit, from the review of #495

- **The lines of a program while the tool stops it after Ctrl+C or a signal** reach neither `on_line` nor a file of
  the tool: the kit stops calling `on_line` after an interrupt (rightly: the tool must end soon), and the ITS3 tool
  writes `RunSequence.log` in `on_line` (to drop the `LIVE` lines, D16). They go only to `ctx.log` at DEBUG. A second
  complete log through `output_file` would double the output against D16. What would close it: a hook of
  `run_program` for a callback that only writes a log (no progress, no abort point), which the kit keeps calling
  after an interrupt as it keeps writing `output_file`. Not done in #495: the kit does not change in this ticket.

### For CI

- `test-tools-its3.yml` runs on a change of `TestTools/ITS3/**`, of the kit and of itself, on `ubuntu-latest` only. A
  change of the kit now runs three workflows: the kit, the Dummy tool, the ITS3 tool.
- The suite takes about 45 s here. The slow tests: the child processes (`tests/test_serve.py`, the examples, the
  install with its wheel build, about 4 s) and the runs of the stand-in (the sequences of today take 1.5 to 2.5 s).
- Since #497 the suite takes about 3 minutes here (the scope tests about 30 s). Three tests need the extra `scope` and
  are skipped in CI, which installs only `requirements.txt` (the extra `dev`): to run them, install the extra once in a
  second virtual environment (`docs/poc/README.md`). CI runs the third script file of `examples/`.
- It needs `bash`, `git` (two tests are skipped without it), the system's `python3` on the `PATH` (the stand-in) and
  `/proc` (the tests look whether a process has ended).
- Since #500 it also runs on a change of `Documentation/Tools/test-tools/progress.md`: `tests/test_bench_checklist.py`
  reads the list of the kit there (the rows K1 to K8 of the checklist).
