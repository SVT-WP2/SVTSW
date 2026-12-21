"""The scope capture of the ITS3 test tool (#497): today's capture code of ITS3TestAgent/oscilloscope/, copied, and the
part of the tool that runs it next to the program of a test.

Copied (the first line of each names its origin and commit; docs/poc/progress.md lists every change):

- `scope_mode_watcher.py`: the other side of the handshake of mosaix_test (the status file and the stop file): it
  captures at each drive of a pattern, and makes the stop file so that the drive ends early;
- `acquire.py`: how a scope is opened, set up, and one acquisition is saved; `MODEL_REGISTRY` names the drivers;
- `scopes/`: the drivers of the two models, and the generic VISA instrument. **Only they import `pyvisa`**, and only
  a real capture loads them (`acquire.load_scope_class`): the extra `scope` of the package;
- `scope_mode_sim.py`: the side of the test program, in Python. The tool does not use it; the stand-in programs carry
  a copy of its logic (they never import the package).

Not copied: the network code (`scope_network.py`, `setup_scope_network.sh`: they change the network of the computer
with sudo), the files with `_old` in their names, and the two scope files of `configs/` (their values are `models.py`
and the examples). This file is new: the one of today exports the network code.

Written for the tool: `models.py` (the default settings of each model) and `capture.py` (the capture of a test).
"""
