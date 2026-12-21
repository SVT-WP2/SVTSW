# From today's script to the ITS3 test tool

For a person of the ITS3 team who knows the config files of the script of today (`its3_test_agent_config*.json` of
`ITS3TestAgent/`) and nothing of this system. It says where each line of such a file goes, what the documents of the
database look like, how to try them at the bench, and what is still open. The plan behind it is
[#472](https://github.com/SVT-WP2/SVTSW/issues/472); the tool itself is described in its [README](../README.md).

The words of this page:

- **The tool**: `its3tool`, the program of this folder. One call runs **one test program on one chip** that is already
  in contact, and says how it ended. It runs on the computer of the setup, next to the tree `mosaix_test`.
- **The agent**: the program of the setup that takes a test from the database, starts the tool, and writes the result
  back. Under the agent a test is created and started in the web page of the system.
- **A test type** (for example "ITS3 wafer tile") and its **configurations** (for example "Tile, full"): what to
  measure. **A setup configuration** (for example "Vertical card, SMU"): how the setup is equipped and set. Both are
  documents of the database (JSON5), and a test of the database names one of each.
- **The local file**: a file of the computer of the setup, never in the database: where the tree, the FPGA programmer
  and the firmware folder are on this computer.
- **The catalogue**: [examples/catalogue.json](../examples/catalogue.json), the list of all the documents of the tests
  of today, which a seed script puts into a database.

## What changes, and what stays

Today one script does three things. Each gets its own owner:

| Part of today's script | New owner |
|---|---|
| Which chips, which tests, in which order (`run_list`, the list `Sequence`) | The tests of the database, and the Supervisor that starts them one after the other |
| The moves of the prober, the alignment, the contact (`wp_*`, `ptpa_*`, `die_overrides`, ...) | The WP agent; later the Supervisor with it |
| Preparing the setup and running one test program for one chip (`set_daq.py`, `program_mts.py`, `RunSequence`, `RunTest`, the scope) | **The ITS3 tool** |

**The script of today keeps working.** Nothing of `ITS3TestAgent/` changes, and the test programs do not change. The
tool runs the same commands as the script, in the same tree. Two rules while both exist on one computer:

- **Never run both at the same time on one setup.** They share the FPGA, the DAQ, the tree, and the two files of the
  scope in `/tmp` (`/tmp/mosaix_scope_mode.json`, `/tmp/mosaix_scope_mode.stop`): one capture runs on a computer at a
  time.
- **After a run of today's script, the tool does not know which firmware is loaded.** The tool remembers the firmware
  that *it* loaded (`stateDir` of the local file). The setup configurations of a real setup start with
  `fpga.alwaysProgram: true`, so that the tool loads the firmware in every test. Without it, delete
  `<stateDir>/fpga.json` after each run of today's script, and after a person loaded a firmware by hand.

**The tool does not choose a test, and does not look at the name of a die.** Today the script runs the same list for
every chip of a run. From now on, a person (later the Supervisor) creates one test per chip and per configuration, and
the tool runs the one that it gets.

## Where each part goes

| Place | What it holds | Who changes it |
|---|---|---|
| **Test type configuration** (database) | What to measure: the sequence or the test, its options, the firmware it needs, whether the scope captures, a time limit | An expert, in the web page; a correction is a new configuration |
| **Setup configuration** (database) | How the setup is equipped and set: the description of the test system, the power source, the FPGA programmer setup and the firmware files, the DAQ, the scope | An expert, in the web page; a correction is a new configuration |
| **Local file of the tool** (the computer of the setup, `its3tool --config <file>`) | Where things are on this computer: the tree of the test programs, the FPGA programmer, the firmware folder; the file that the tool deletes; the command of the safe state | Whoever installs the software there |
| **Not in the tool** | Everything of the prober | The WP agent, the WP project of the database |

**No command line and no path of this computer is in the database** (D7, D8 of #472). A document of the database can be
edited by any user of the web page: it must not decide which program runs on a computer of a laboratory. So the tool
builds every command itself, from values that it checks. A document names things that are the same on every computer
(a file of the tree by its path inside the tree, a firmware file by its name, a profile by its name); the local file
says where they are.

## Every key of today's file

Every key of every `its3_test_agent_config*.json` of the bench branch (`sc_er2b_fromdev_its3agent`), and where it
went. The examples are those of the catalogue and of [examples/local.example.yaml](../examples/local.example.yaml);
every path is an example path.

| Key of today | Where it went | Example |
|---|---|---|
| `mosaix_root` | Local file: `mosaixRoot` | `mosaixRoot: /opt/its3/mosaix_test` |
| `build_dir` | Local file: `buildDir` | `buildDir: build` |
| `fpga_program_dir` | Local file: `fpgaProgramDir` | `fpgaProgramDir: /opt/its3/fx3_tools` |
| `fpga_firmware_test_system`, `fpga_firmware_link_test` (absolute paths) | The folder: local file, `firmwareDir`. The file names: setup configuration, `fpga.firmware.testSystem` and `fpga.firmware.linkTest` | `firmwareDir: /opt/its3/firmware`; `firmware: { testSystem: "mosaix_test_system-v2.15.0.bit", linkTest: "mosaix_link_test-v2.15.0.bit" }` |
| `fpga_program_setup` | Setup configuration: `fpga.programSetup`. `--no-spi`, which today's script always gives, is `fpga.noSpi: true` | `fpga: { programSetup: "prober_mit", noSpi: true, ... }` |
| `fpga_link_test_trigger` (words looked for in a command line) | Gone. Each test type configuration says the firmware it needs: `firmware` | `firmware: "linkTest"` in "PRBS" (`wafer_prbs_seq`) |
| `setup_config` | Setup configuration: `testSystem` | `testSystem: "Configs/SetupConfigs/Probe/ts_mit_vertical.json5"` |
| `power_profile` | Setup configuration: `power.profile` (the `-p` of the programs; `null`: no `-p`) and `power.daqProfile` (the `-s` of `set_daq.py`) | `power: { profile: "rs_ps", daqProfile: "ps" }` (the files `_er2b_sbb`, `_er2b_tile_ladder`, `_er2b_txvdd_sweep`) |
| `output` | Setup configuration: `output` (the `-o` of the programs) | `output: "staging"`; `output: "local"` in "DME with scope, SMU" |
| `remove_daq_status_file` | Setup configuration: `daq.removeStatusFile` | `daq: { prepare: true, removeStatusFile: true }` |
| `daq_status_file` | Local file: `daqStatusFile` (a document must not name a file that the tool deletes) | `daqStatusFile: .daq_status.json` |
| `Initialization` (command lines) | Gone. The tool runs `set_daq.py` itself before every test: `<python> utility_scripts/set_daq.py <testSystem> -s <power.daqProfile>`. Whether: setup configuration, `daq.prepare`. Which Python: local file, `python` | `daq: { prepare: true, ... }`, `power: { ..., daqProfile: "ps" }` |
| `Sequence` (command lines) | Gone. Each line is one test type configuration; the tool builds the command | `./{build_dir}/RunSequence Configs/SequenceConfigs/wafer_tile_seq.json5 ... --reset-tile-status` is "Tile, full": `sequence: "Configs/SequenceConfigs/wafer_tile_seq.json5", options: ["reset-tile-status"]` |
| `log_cmd_output`, `show_cmd_output` | Gone: the tool always keeps the whole output of every program, in the output folder of the test | `RunSequence.log`, `set_daq.log`, `program_mts.log` |
| `scope_capture` | The scope and its settings: setup configuration, `scope`. Whether a test captures: test type configuration, `scopeCapture` | `scope: { model: "labmaster_mcm", address: "TCPIP0::192.0.2.30::inst0::INSTR", ... }` |
| `scope_capture.enabled` | Test type configuration: `scopeCapture: true` (each test says whether it captures) | `scopeCapture: true` in "PRBS, TXVDD sweep, scope" |
| `scope_capture.model` | Setup configuration: `scope.model` | `model: "labmaster_mcm"` |
| `scope_capture.scope_config` (today's scope file) | Setup configuration: `scope.address` (its `visa_address`) and `scope.settings` (its other keys, as they are; the defaults of the model are the values of today's file) | `settings: { channel: "C4", trigger_source: "C3" }` |
| `scope_capture.output_dir` | Gone: the folder `scope/` of the output folder of the test | `<output folder>/scope/*.csv` |
| `scope_capture.points` | Setup configuration: `scope.points` | `points: 1000000` |
| `scope_capture.dry_run` | Setup configuration: `scope.dryRun` (and `its3tool --mock` is always a dry run) | `dryRun: false` |
| `scope_capture.pre_capture_delay_s` | Setup configuration: `scope.preCaptureDelaySeconds` | `preCaptureDelaySeconds: 3` |
| `scope_capture.timeout_s` | Setup configuration: `scope.timeoutSeconds` | `timeoutSeconds: 3600` |
| `scope_capture.join_timeout_s` | Setup configuration: `scope.joinTimeoutSeconds` (1 to 120) | `joinTimeoutSeconds: 120` |
| `scope_capture.trigger_when_cmd_contains` | Gone: `scopeCapture` of each test type configuration. Today a missing key (also one that is commented out, as `"//trigger_when_cmd_contains"` in `_scope`) means that every line of the file captures: so both `RunTest` lines of `_scope` became configurations with `scopeCapture: true` | `scopeCapture: true` in "PRBS31, 5 Gbps, scope scan" |
| `scope_capture.network` (`ensure`, `iface`, `ip`, `use_sudo`) | Not in the tool. A person gives the network adapter of the scope its address once, with the tools of the system, so that it stays after a restart ([README](../README.md#the-scope)). The tool never changes the network of the computer | the adapter of the scope with the address `192.0.2.1/24` |
| `kafka_broker`, `kafka_ip_family` | Not in the tool: the agent of the setup talks to the broker of its installation | `SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER=broker.example.org:9092` in the environment of the agent |
| `run_list` (the chips, `TEST=yes`) | Not in the tool: the tests of the database. One test is one configuration on one chip | a test of "Tile, full" on one device, created in the web page |
| `wp_user`, `wp_agent_name` | Not in the tool: the WP agent | the WP agent of the prober, with its own settings |
| `wp_project_bam`, `wp_project_seg`, `thinned_layer` | Not in the tool: the WP project of the wafer in the database | the project of the wafer, chosen by the WP agent |
| `die_overrides` (`via_die`, `precise_offset_um`) | Not in the tool: the moves of the prober | the WP agent moves to the die |
| `run_ptpa_bam`, `run_ptpa_seg`, `ptpa_chips_bam`, `ptpa_chips_seg`, `reset_on_ptpa_failure`, `re_enable_ptpa`, `reset_agent_at_login` | Not in the tool: the alignment and the contact. A person contacts the chip before a test (D2 of #472) | the chip is in contact when the test starts |
| `flatfield`, `flatfield_timeout_s`, `final_lec_imaging`, `final_lec_imaging_timeout_s` | Not in the tool: the imaging of the prober | done by the WP agent, outside a test |
| `testdie_wafer_type`, `testdie_flatfield`, `testdie_run_topography`, `testdie_final_imaging` (`--procedure testdie`) | Not in the tool: the test die procedure of the prober | done by the WP agent, outside a test |
| `_comment` | Not in the tool. A document of the database has comments (JSON5), and each configuration has a note | `// The configuration "Tile, full" ...` |

The words in braces of today's command lines:

| Word of today | Now | Example |
|---|---|---|
| `{chip_name}` (the die and the wafer, `BAM16_L1W04_S4`) | The name of the device of the test in the database: the `-c` of the program (D15 of #472; question 2 below) | `-c CHIP-0001` |
| `{die}`, `{wafer}` | Not in the tool: the device of the test | the device that the test names |
| `{setup_config}` | `testSystem` of the setup configuration | `Configs/SetupConfigs/Probe/ts_mit_vertical.json5` |
| `{power_profile}` | `power.profile` of the setup configuration | `-p smu` |
| `{output}` | `output` of the setup configuration | `-o staging` |
| `{build_dir}` | `buildDir` of the local file | `./build/RunSequence` |

The command line of the script: `<wafer>` is the device of each test; `--config` is the local file and the two
documents; `--log-file` is the output folder of each test; `--procedure testdie` is not in the tool. `--dry-run`
(which prints the commands and runs nothing) has no twin: the closest thing is `its3tool --mock`, which runs the same
commands against the stand-in of the tool (below).

Two things that the script does on its own and the tool does not: it loads the test system firmware again after every
chip (the tool does not: the next test loads what it needs), and it runs `set_daq.py` once at the start and once per
chip (the tool runs it before every test, while the test system firmware is loaded, as the script does before a chip).

## Your file of today, and its documents

Each config file of today with test commands became one setup configuration and some test type configurations of the
catalogue (the names of the configurations are separated by `;`). The files are in [examples/](../examples/).

| File of today | Setup configuration | Test type configurations |
|---|---|---|
| `its3_test_agent_config.json`, `_er2b`, `_thinned` | Vertical card, SMU | Primary; Tile, full; ADC; HS channels, status reset; PRBS |
| `_prim_only` | Vertical card, SMU (its firmware is version 2.12.0: to confirm) | Primary |
| `_tile_min` | Vertical card, SMU (it has no key of the FPGA) | Primary; Tile, minimal |
| `_hsch` | Vertical card, SMU | HS channels |
| `_nj` | Vertical card, SMU (it has no key of the FPGA) | HS channels, NJ test |
| `_er2b_sbb` | Vertical card, power supply | SBB crosstalk fault search |
| `_er2b_tile_ladder` | Vertical card, power supply | Tile, HS ladder |
| `_er2b_txvdd_sweep` | Vertical card, power supply | PRBS, TXVDD sweep, crosstalk |
| `_er2b_txvdd_sweep_scope` | DME with scope, power supply | PRBS, TXVDD sweep, scope |
| `_scope` | DME with scope, SMU (its firmware is version 2.14.0: to confirm) | PRBS31, 5 Gbps, scope scan; PRBS31, 10 Gbps, scope scan |
| `_thinned_impedance` | Vertical card, impedance | Impedance, float; Impedance, common |
| `_ER2B_Pad`, `_er2b_testdie_contact_only` | none: no test command, only the prober | none |

The eight test types and their sixteen configurations:

| Test type | Test type of the tool | Configuration | File | Its setup configuration |
|---|---|---|---|---|
| ITS3 wafer primary | `Sequence` | Primary | `test-config-wafer-primary.json5` | Vertical card, SMU |
| ITS3 wafer tile | `Sequence` | Tile, full | `test-config-wafer-tile.json5` | Vertical card, SMU |
| | | Tile, minimal | `test-config-wafer-tile-min.json5` | Vertical card, SMU |
| | | Tile, HS ladder | `test-config-wafer-tile-hs-ladder.json5` | Vertical card, power supply |
| ITS3 ADC | `Sequence` | ADC | `test-config-adc.json5` | Vertical card, SMU |
| ITS3 HS channels | `Sequence` | HS channels, status reset | `test-config-wafer-hsch-reset.json5` | Vertical card, SMU |
| | | HS channels | `test-config-wafer-hsch.json5` | Vertical card, SMU |
| | | HS channels, NJ test | `test-config-wafer-hsch-nj-test.json5` | Vertical card, SMU |
| ITS3 PRBS | `Sequence` | PRBS | `test-config-wafer-prbs.json5` | Vertical card, SMU |
| | | PRBS, TXVDD sweep, crosstalk | `test-config-prbs-txvdd-sweep-crosstalk.json5` | Vertical card, power supply |
| | | PRBS, TXVDD sweep, scope | `test-config-prbs-txvdd-sweep-scope.json5` | DME with scope, power supply |
| ITS3 SBB crosstalk | `Sequence` | SBB crosstalk fault search | `test-config-sbb-crosstalk-faultsearch.json5` | Vertical card, power supply |
| ITS3 HS channel pattern | `SingleTest` | PRBS31, 5 Gbps, scope scan | `test-config-hs-pattern-prbs31-5gbps.json5` | DME with scope, SMU |
| | | PRBS31, 10 Gbps, scope scan | `test-config-hs-pattern-prbs31-10gbps.json5` | DME with scope, SMU |
| ITS3 impedance | `SingleTest` | Impedance, float | `test-config-impedance-float.json5` | Vertical card, impedance |
| | | Impedance, common | `test-config-impedance-common.json5` | Vertical card, impedance |

The five setup configurations: `setup-config.json5` (Vertical card, SMU: the default),
`setup-config-power-supply.json5`, `setup-config-scope.json5` (DME with scope, power supply),
`setup-config-scope-smu.json5`, `setup-config-impedance.json5`. In the database the name of a setup configuration starts
with the name of the setup (it is unique in the whole database): "ITS3 simulated setup: Vertical card, SMU" for the
simulated setup. Each document has comments that name the line of today that it replaces, and each configuration of the
catalogue a note that says the same.

A test of a test type configuration uses the setup configuration of the last column: that is the one that its file of
today used. The tool does not check the pair: a test of "PRBS, TXVDD sweep, scope" with "Vertical card, SMU" is refused
(it needs a scope), but a test of "Tile, HS ladder" with the SMU would run.

**The time limit** (`timeoutMinutes`) is new: today's script has none. The limits of the catalogue are generous guesses
from one run of one chip of today (primary about 5 minutes, tile about 1 hour 50, ADC about 2, HS channels about 40):
30, 360, 30 and 120 minutes, 120 for the minimal tile, and 240 for every other test. **The ITS3 team sets the real
ones** (a new configuration, see below).

## One file of today, rewritten

`its3_test_agent_config_er2b.json` of the bench branch. **In this copy the values of a laboratory are example values**:
`mosaix_root`, `fpga_program_dir`, `fpga_firmware_*`, `kafka_broker`, `wp_user`, `wp_agent_name`, `wp_project_bam`,
`wp_project_seg`.

### Today's file, with example values

```json
{
  "mosaix_root": "/opt/its3/mosaix_test",
  "build_dir": "build",
  "run_list": "run_list_er2b.csv",
  "kafka_broker": "broker.example.org:9092",
  "kafka_ip_family": "v4",
  "wp_user": "example-user",
  "wp_agent_name": "example-wp-agent",
  "wp_project_bam": "example_ER2B_babyMOSAIX_project",
  "wp_project_seg": "example_ER2B_MOSAIX_project",

  "die_overrides": {
    "BAM12": {"via_die": "BAM09", "precise_offset_um": [0, 23474.965]},
    "BAM13": {"via_die": "BAM10", "precise_offset_um": [0, 23474.965]}
  },

  "run_ptpa_bam": true,
  "run_ptpa_seg": true,
  "ptpa_chips_bam": ["ALL"],
  "ptpa_chips_seg": ["ALL"],
  "reset_on_ptpa_failure": true,
  "re_enable_ptpa": false,

  "flatfield": true,
  "flatfield_timeout_s": 1800,
  "final_lec_imaging": true,
  "final_lec_imaging_timeout_s": 14400,

  "log_cmd_output": true,
  "show_cmd_output": true,

  "fpga_program_dir": "/opt/its3/fx3_tools",
  "fpga_program_setup": "prober_mit",
  "fpga_firmware_test_system": "/opt/its3/firmware/mosaix_test_system-v2.15.0.bit",
  "fpga_firmware_link_test": "/opt/its3/firmware/mosaix_link_test-v2.15.0.bit",
  "fpga_link_test_trigger": ["wafer_prbs_seq","wafer_hsch_seq_nj_test"],

  "setup_config": "Configs/SetupConfigs/Probe/ts_mit_vertical.json5",
  "power_profile": "smu",
  "output": "staging",
  "remove_daq_status_file": true,
  "daq_status_file": ".daq_status.json",

  "Initialization": [
    "python3 utility_scripts/set_daq.py {setup_config} -s {power_profile}"
  ],

  "Sequence": [
"./{build_dir}/RunSequence Configs/SequenceConfigs/wafer_primary_seq.json5 {setup_config} -c {chip_name} -p {power_profile} -o {output}",
"./{build_dir}/RunSequence Configs/SequenceConfigs/wafer_tile_seq.json5 {setup_config} -c {chip_name} -p {power_profile} -o {output} --reset-tile-status",
"./{build_dir}/RunSequence Configs/SequenceConfigs/ADC_seq.json5 {setup_config} -c {chip_name} -p {power_profile} -o {output}",
"./{build_dir}/RunSequence Configs/SequenceConfigs/wafer_hsch_seq.json5 {setup_config} -c {chip_name} -p {power_profile} -o {output} --reset-hs-status",
"./{build_dir}/RunSequence Configs/SequenceConfigs/wafer_prbs_seq.json5 {setup_config} -c {chip_name} -p {power_profile} -o {output}"
]
}
```

### The same, as a setup configuration, five test type configurations and a local file

**The setup configuration** "Vertical card, SMU" ([examples/setup-config.json5](../examples/setup-config.json5), here
without its comments): from `setup_config`, `power_profile`, `output`, `fpga_program_setup`, the file names of
`fpga_firmware_*`, `remove_daq_status_file`, and the line of `Initialization`.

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

**The five test type configurations**, one per line of `Sequence`, in its order (each file of
[examples/](../examples/) has comments that name its line of today). The firmware comes from `fpga_link_test_trigger`:
the lines that hold `wafer_prbs_seq` need the link test firmware.

```json5
// "Primary" of "ITS3 wafer primary": test-config-wafer-primary.json5
{ sequence: "Configs/SequenceConfigs/wafer_primary_seq.json5", options: [], firmware: "testSystem", scopeCapture: false, timeoutMinutes: 30 }
// "Tile, full" of "ITS3 wafer tile": test-config-wafer-tile.json5
{ sequence: "Configs/SequenceConfigs/wafer_tile_seq.json5", options: ["reset-tile-status"], firmware: "testSystem", scopeCapture: false, timeoutMinutes: 360 }
// "ADC" of "ITS3 ADC": test-config-adc.json5
{ sequence: "Configs/SequenceConfigs/ADC_seq.json5", options: [], firmware: "testSystem", scopeCapture: false, timeoutMinutes: 30 }
// "HS channels, status reset" of "ITS3 HS channels": test-config-wafer-hsch-reset.json5
{ sequence: "Configs/SequenceConfigs/wafer_hsch_seq.json5", options: ["reset-hs-status"], firmware: "testSystem", scopeCapture: false, timeoutMinutes: 120 }
// "PRBS" of "ITS3 PRBS": test-config-wafer-prbs.json5
{ sequence: "Configs/SequenceConfigs/wafer_prbs_seq.json5", options: [], firmware: "linkTest", scopeCapture: false, timeoutMinutes: 240 }
```

**The local file** of the computer (`/etc/svt/its3tool.yaml`, from
[examples/local.example.yaml](../examples/local.example.yaml)): from `mosaix_root`, `build_dir`, `fpga_program_dir`,
the folder of `fpga_firmware_*`, and `daq_status_file`. The rest is new: what the tool remembers, how a program is
stopped, and the safe state.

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
  command: [python3, utility_scripts/<the script of the team>.py]
  timeoutSeconds: 30
  after: abnormal
```

**Everything else** of the file (`run_list`, `kafka_*`, `wp_*`, `die_overrides`, `*ptpa*`, `flatfield*`,
`final_lec_imaging*`) is the prober's, and `log_cmd_output`, `show_cmd_output` and `fpga_link_test_trigger` are gone.

For one chip, the tool then runs what the script ran for that chip and that line, for example for "PRBS":

```text
./program_mts.py prober_mit /opt/its3/firmware/mosaix_test_system-v2.15.0.bit --no-spi      (in fpgaProgramDir)
python3 utility_scripts/set_daq.py Configs/SetupConfigs/Probe/ts_mit_vertical.json5 -s smu   (in mosaixRoot)
./program_mts.py prober_mit /opt/its3/firmware/mosaix_link_test-v2.15.0.bit --no-spi        (the link test firmware)
./build/RunSequence Configs/SequenceConfigs/wafer_prbs_seq.json5 Configs/SetupConfigs/Probe/ts_mit_vertical.json5 -c CHIP-0001 -p smu -o staging
```

Each with the environment of `source setup.sh load` of the tree, as today; the status file of the DAQ is removed just
before the program.

### The block scope_capture of another file, with example values

`its3_test_agent_config_er2b_txvdd_sweep_scope.json` has this block. Its `output_dir` and `network.ip` are example
values here.

```json
{
  "scope_capture": {
    "enabled": true,
    "model": "labmaster_mcm",
    "scope_config": "oscilloscope/configs/labmaster_mcm_config.json",
    "output_dir": "/opt/its3/scope_captures",
    "points": 1000000,
    "dry_run": false,
    "pre_capture_delay_s": 3,
    "timeout_s": 3600,
    "join_timeout_s": 120,
    "trigger_when_cmd_contains": ["wafer_prbs_txvdd_sweep_scope"],
    "network": {
      "ensure": true,
      "iface": null,
      "ip": "192.0.2.1/24",
      "use_sudo": true
    }
  }
}
```

It became the key `scope` of the setup configuration "DME with scope, power supply"
([examples/setup-config-scope.json5](../examples/setup-config-scope.json5)), and `scopeCapture: true` in "PRBS, TXVDD
sweep, scope". The address of the scope is the `visa_address` of today's scope file; in the catalogue it is an example
address, and the copy of the team gives the real one:

```json5
scope: {
  model: "labmaster_mcm",
  address: "TCPIP0::192.0.2.30::inst0::INSTR",
  settings: { channel: "C4", trigger_source: "C3", sample_rate_sps: 8.0e10 },
  points: 1000000,
  preCaptureDelaySeconds: 3,
  timeoutSeconds: 3600,
  joinTimeoutSeconds: 120,
  dryRun: false,
}
```

`settings` takes every key of today's scope file (`oscilloscope/configs/labmaster_mcm_config.json` or
`dsa91204a_config.json`) as it is, but `visa_address` and `output_dir`, which the tool sets. The defaults of each model
are the values of today's file:
[examples/scope-settings-labmaster-mcm.json5](../examples/scope-settings-labmaster-mcm.json5) and
[examples/scope-settings-dsa91204a.json5](../examples/scope-settings-dsa91204a.json5) show them all, with what each key
means. A setup configuration needs to name only what differs; the catalogue names the channel, the trigger and the
sample rate, with the values of today, so that a person sees where to change them.

## A configuration cannot be changed or deleted

**No message of the system changes or deletes a configuration in the database**: a setup configuration and a test type
configuration stay as they were put in. A correction is a new configuration with a new name. A test names the
configurations it ran with, for ever: so the record of a test always says with which sequence, which firmware and
which power source it ran.

So the documents of a real setup are prepared and tried before they go into the database:

1. **Copy the catalogue** ([examples/catalogue.json](../examples/catalogue.json)) and the documents it names into a
   folder of the team, outside this repository. Put the real values in: the address of the scope (`scope.address`), a
   firmware file of another version if the setup needs one, the time limits that the team knows. Give each changed
   configuration a name that says what differs.
2. **Try each document at the bench** with the tool alone (next section), and look at what it did.
3. **Then put them into the database** with the seed script `TestProcessingAgent/scripts/seed-its3.mjs` (#499), from
   a checkout of this repository with Node 22 (`npm ci` in `TestProcessingAgent/` once): `node scripts/seed-its3.mjs
   --catalogue <the copy> --name <the name of the real setup> --broker <the broker>`, without
   `--with-standin-cases` (the block `standinCases` of the catalogue is for a simulated setup only; the copy may leave
   it out). The name of each
   setup configuration is built from the name of the setup (`"configurationName": "{setup}: {name}"` of the catalogue):
   at most 100 characters in all. The script makes what is missing and changes nothing that is there: a document of
   the copy that differs from the one of that name in the database is a warning, and needs a new name. It prints the
   id of the setup plainly: the variable `SVT_TEST_SETUP_ID_ITS3_SIM` is for the simulated setup only, whose tests run
   on the stand-in; the agent of the real setup gets the id in its own environment file (#500).

## Try a document at the bench

Without the agent and without the database, on the computer of the setup, with a chip in contact:

1. **Install the tool** ([README](../README.md#install)), with the extra `scope` on a setup with a scope.
2. **Write the local file** from [examples/local.example.yaml](../examples/local.example.yaml), with the paths of this
   computer, and check it: `its3tool --config /etc/svt/its3tool.yaml describe` prints the list of the commands, or says
   what is wrong in the file.
3. **Write a script file** with one test: the two documents as text, as the database keeps them, the name of the chip
   (the `-c` of the program) and a new output folder. For example `try-tile.yaml`:

   ```yaml
   - command: RunTest
     params:
       testType: Sequence
       testConfig: |
         {
           sequence: "Configs/SequenceConfigs/wafer_tile_seq.json5",
           options: ["reset-tile-status"],
           firmware: "testSystem",
           scopeCapture: false,
           timeoutMinutes: 360,
         }
       setupConfig: |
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
       dut: {name: CHIP-0001}
       outputDir: out/try-tile
   ```

   A whole document file can go under `testConfig: |` or `setupConfig: |` as it is, comments and all, indented.
4. **Try the form first, without the setup**: `its3tool --mock run try-tile.yaml` runs the same test against the
   stand-in of the tool (a small tree with programs of the same names, which print what the tool reads; no hardware is
   touched). It shows whether the tool takes the documents (a refusal names the key), and how the test ends. The
   command lines that the tool runs (`program_mts.py`, `set_daq.py`, the program) are not in the output folder: they
   are printed on the terminal and written to the log of the tool (`its3tool.log` in the working folder), and under
   `--mock` their paths are those of the stand-in. The output folder `out/try-tile` gets `result.json` and the output of
   each program. Remove it after the run.
5. **Run it at the setup**: `its3tool --config /etc/svt/its3tool.yaml run try-tile.yaml`. The output folder gets
   `result.json` (how it ended, the result folder that the program names, the firmware it loaded), and the output of
   each program (`program_mts.log`, `set_daq.log`, `RunSequence.log`, `environment.log`). The results of the program
   stay where the program writes them, as today. Compare with a run of today's script on the same chip.

A refusal names the key, for example `setupConfig: power.profile must be a word: ...`, and nothing runs. Ctrl+C ends the
program as a person does it today (the interrupt, then harder), then runs the safe state.

## The safe state

After a test that did not end in the normal way (an abort, the time limit, a step that failed, a program without a
result), the tool runs **the command of the safe state** of the local file (`safeState`), so that the chip and the setup
are safe. **What that command is, only the ITS3 team can say** (question 1 below). The example local file
([examples/local.example.yaml](../examples/local.example.yaml)) names the script of the stand-in, which a real tree does
not have: with it the tool refuses every test until the command of the team is set. The local file above has a
placeholder: put the command of the team there, or leave the key out (then the tool warns, below).

Without `safeState`, the tool warns after such a test, and `result.json` says `"safeState": "not set"`. **"not set"
means: nobody told this computer how to make the setup safe.** The power of the chip may still be on, and the program
may have stopped in the middle of a step: look at the setup before the next test. When `safeState` says `"failed"`, do
the same. The [README](../README.md#the-safe-state) says more.

## The scope

- **The extra `scope`** of the tool (`pyvisa`, `pyvisa-py`) on a computer with a scope: `python -m pip install -e
  ".[scope]"`. Without it a test with `scopeCapture: true` and `dryRun: false` is refused.
- **The network adapter of the scope** gets its address once, from a person, with the tools of the system (today's
  `scope_capture.network`, which the script set with `sudo`).
- **One capture on a computer at a time**: the test programs use two fixed files in `/tmp`. Never run a scope test of
  today's script while the tool runs one.
- To try the capture without the scope: `dryRun: true` in a setup configuration (or `its3tool --mock`). The tool then
  writes one `.DRYRUN.txt` per drive into `scope/` of the output folder.

## Add a sequence

A new sequence of the tree needs **a new test type configuration, and no change of the tool**:

1. Copy a document of the same kind, for example
   [examples/test-config-wafer-primary.json5](../examples/test-config-wafer-primary.json5) for `RunSequence`, or
   [examples/test-config-impedance-float.json5](../examples/test-config-impedance-float.json5) for `RunTest`.
2. Set `sequence` (or `test`) to the path of the new file inside the tree, `options`, `firmware` (`testSystem` or
   `linkTest`), `scopeCapture` and `timeoutMinutes` (1 to 2880 minutes). Write in its comments what it does.
3. Choose its test type: a new configuration of a test type that exists ("ITS3 wafer tile"), or a new test type with the
   family `ITS3` and the test type of the tool `Sequence` (or `SingleTest`). The name of a configuration: at most 100
   characters, unique in its test type. The name of a new test type: at most 100 characters, unique in the whole
   database.
4. Add it to the copy of the catalogue, with the setup configuration that its tests use and a note; try it at the bench;
   seed it.

**The tool must change** (ask the owners of the tool, with an issue) for: a new option of `RunSequence` (today the tool
knows `reset-tile-status` and `reset-hs-status`), any option of `RunTest`, another program than `RunSequence` and
`RunTest`, another step before the program than the FPGA, the DAQ and the status file, another form of the line
`Overall result`, or a third kind of firmware.

## Add a setup configuration

For another power source, another firmware version, another test system description, another scope:

1. Copy the setup configuration that is closest, for example
   [examples/setup-config-power-supply.json5](../examples/setup-config-power-supply.json5).
2. Change what differs: `power.profile` (the `-p`; `null` for none) and `power.daqProfile` (the `-s` of `set_daq.py`);
   the file names of `fpga.firmware` (files of the firmware folder of the computer, `firmwareDir`); `testSystem`;
   `output`; `scope`. A firmware of version 2.14.0, as the file `_scope` of today names, is
   `firmware: { testSystem: "mosaix_test_system-v2.14.0.bit", linkTest: "mosaix_link_test-v2.14.0.bit" }`.
3. **For a real setup, start with `fpga.alwaysProgram: true`**: the tool then loads the firmware in every test. The
   memory of the tool does not know of a firmware that today's script or a person loaded, nor of a power cycle of the
   test system ([README](../README.md#the-fpga-and-what-the-tool-remembers)). Whether the loaded firmware can be read
   from the FPGA is question 4: until it is answered, keep `true`. Later, a new configuration with `false` saves the
   loads.
4. Its name, in the copy of the catalogue: what differs, for example "Vertical card, power supply, v2.14.0". In the
   database it becomes "<the name of the setup>: Vertical card, power supply, v2.14.0": at most 100 characters, unique
   in the whole database.
5. Try it at the bench with a test of each kind that will use it, then seed it.

## What is still open

**The questions of #472 for the ITS3 team:**

1. **The safe state**: what must happen after an abort and after a broken test, so that the chip and the setup are safe?
   Which program switches the power off? Is an interrupt (Ctrl+C) the right way to stop `RunSequence`, and how long
   does it need to end? (`safeState` and `stop` of the local file.)
2. **The name of the chip**: the database names a die `MOSAIX-1_<wafer serial number>`; the programs get
   `BAM16_L1W04_S4` today, and the result folders carry that name. May new measurements use the name of the database?
3. **Files that name files**: does a sequence description name its test descriptions by a path, and relative to what?
   (Whether a description can live in the database as content.)
4. **Once, or before every test**: how long does `set_daq.py` take? Can the loaded firmware be read from the FPGA? Must
   the test system firmware be loaded again after a link test?
5. **`RunTest`**: does it print an `Overall result` line as `RunSequence` does? What do the exit codes of both mean?
6. **Progress**: do the programs print lines from which a step and a total can be read?
7. **`-o staging` and `-o local`**: what do they choose, and can the place of the results be set from outside?
8. **Python**: which version is on the computer of the setup? The tool needs 3.12, in its own environment.

**The list "To confirm at the bench"** of [poc/progress.md](poc/progress.md#to-confirm-at-the-bench): every guess
that the tool and its stand-in make about the real programs, which a run at the bench confirms or corrects. Its groups:

- What the programs print (points 1 to 8): the result line `SUMMARY ... TestSequence: Overall result: <X>` and the line
  of the result folder are known from today's helper `extract_run_csv.py`; every other line of the stand-in is made up.
- How they end (9 to 14): the exit codes, the interrupt, a crash, the children of a program.
- The command line (15 to 19): the order of the options, a path out of the tree, a chip name of the database.
- `setup.sh load` (20 to 24): how long it takes, what it prints, once per test.
- The computer (25 to 28): git, the Python of the tree, the description files.
- The steps that prepare the setup (29 to 37): their order, `program_mts.py` and `set_daq.py` (their output, a time
  limit of 600 s each), that the tool ends what they leave running in their process group (look at `ps` after
  `set_daq.py`), the memory of the firmware, `RunTest` without a result line, the safe state.
- The scope (38 to 46): **a real capture was never tried here**, the first thing to try at the bench (a test with
  `scopeCapture: true` and `dryRun: false`, compared with a capture of today's script); the versions of `pyvisa`; the
  handshake files; how long a capture takes; the address of the adapter after a restart.
- The documents of this page (47 to 53), below.
- The agent on the computer of the setup (54 to 59, #500): the environment of the service against a login shell, the
  device of the FPGA programmer without a login session, the handshake files under the user of the service, how long a
  stop of the service takes, and what a kill of the agent leaves on the setup.

The checklist of the first run at the bench, [bench-checklist.md](bench-checklist.md), names the step that checks each
item.

**What the documents of this page guess:**

- The firmware of "HS channels, NJ test" (the link test firmware) and of "Tile, minimal" (the test system firmware):
  their files of today (`_nj`, `_tile_min`) have no key of the FPGA, so today's run of them never programs it. The
  firmware here comes from the trigger words of the other files.
- The firmware version 2.15.0 in every setup configuration: `_scope` names 2.14.0, and `_prim_only` 2.12.0.
- Every time limit (`timeoutMinutes`).
- The address of the scope (an example), and that the two DME setup configurations use the same scope.
- That a test of a configuration runs with the setup configuration that its file of today used (the last column of the
  table above).
- What `-o local` of "DME with scope, SMU" chooses (question 7).
- `fpga.alwaysProgram: true` in every setup configuration: every test loads the firmware, a link test twice (question
  4: how long a load takes).

**Open points of the plan**: new DUT types (the ER2B dies, the thinned wafers) may be needed in the database; which
user runs the agent on the computer of the setup; where the result files go (today a person copies them, and that
stays so).
