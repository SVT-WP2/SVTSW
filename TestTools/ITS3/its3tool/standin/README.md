# The stand-in tree of the ITS3 test tool

Nobody can run the real test programs of ITS3 outside the computer of the setup (D3 of #472). This tree stands in for
them: the tests of the tool and its CI run against it, and `its3tool --mock` uses it (D18). It has the names and the
layout of the real one; what its programs print is made up, but for the two lines that the helper of today's script
reads. Every guess is in the list "To confirm at the bench" of [docs/poc/progress.md](../../docs/poc/progress.md).

| Path | What |
|---|---|
| `mosaix_test/` | The tree of the test programs (`mosaixRoot` under `--mock`) |
| `mosaix_test/setup.sh` | `source setup.sh load`: the environment of the programs |
| `mosaix_test/build/RunSequence`, `mosaix_test/build/RunTest` | Python scripts (standard library, Python 3.9), executable |
| `mosaix_test/utility_scripts/set_daq.py` | The script of the DAQ, executable |
| `mosaix_test/utility_scripts/standin_safe_state.py` | The safe state of a mocked tool (`safeState` under `--mock`, and of the example local file). Not a script of the real tree |
| `mosaix_test/bin/` | The folder that `setup.sh load` puts first on the `PATH` |
| `mosaix_test/Configs/SequenceConfigs/` | The sequences of today by their names, and the cases of the tests (`standin_*`) |
| `mosaix_test/Configs/TestConfigs/` | The tests of today for `RunTest` (`HsChannel/`, `ImpedanceMeasurement/`) |
| `mosaix_test/Configs/SetupConfigs/Probe/` | The descriptions of the test system of today's command lines |
| `fx3_tools/program_mts.py` | The FPGA programmer (`fpgaProgramDir` under `--mock`), executable |
| `firmware/` | `firmwareDir` under `--mock`: the two firmware files of today's names, a few bytes each (not a bitstream) |

It is package data, never a Python package: no `__init__.py` anywhere in it. Its files keep their line ends
(`.gitattributes`: `eol=lf`), and its programs keep their mode `x` in git and after an install.

**Without `ITS3_STANDIN_CALLS`, `ITS3_STANDIN_RESULTS_DIR`, `ITS3_STANDIN_FPGA`, `ITS3_STANDIN_WRITE_DAQ_STATUS` or the
two files of the handshake of the scope (`ITS3_STANDIN_SCOPE_STATUS_FILE`, `ITS3_STANDIN_SCOPE_STOP_FILE`, which the
tool gives under `--mock` and in the tests) a program of the stand-in writes nothing anywhere**: the tree may be
read-only, and it may be the checkout of a developer. `RunSequence` and `RunTest` play the side of a test program in the
handshake of the scope when the block `standin` of their description file has `scope` (#497). The tool's
[README](../../README.md), "The stand-in", says what each program does and what a sequence file, a test file, a test
system file or a variable of the tests can make it pretend.
