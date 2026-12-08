# Development

Part of the documentation of the WP tool: start at the [README](../README.md).

```sh
cd WPTool
pip install -r requirements.txt
python -m flake8 wptool tests
python -m pytest tests -q
wptool describe
```

The tests in `tests/` (the ones CI runs) need no network and no prober: they run on the simulator. The test-only
commands (`_Echo`, `_Fail`, `_Print`, `_Progress`, `_Wait`, `_Interrupt`, `_Move`, `_Query`, `_Pid`, `_Sim`) are
registered only when the environment variable `WPTOOL_TESTING=1` is set; the tests set it, and `describe` lists them
only then.

`_Sim` (#426) drives the simulator from outside the process, for a host that tests what it does when the machine is
lost or slow (the hooks of the simulator are attributes inside the tool process). It works only on the simulator
(`--mock`, or the seam below), else `400 _Sim works only on the simulator`. It does not use the connection: no
separation check, no `local_mode()`, no facts.

| `action` | Parameters | Does |
|---|---|---|
| `dropConnection` | none | the machine went away: every connection of the simulator is dropped (a call fails as on a closed socket, `is_alive()` is false), and while it is gone `Initialize` with `--mock` answers `503 The machine at mock:0 is not reachable` |
| `failNext` | `method`, `message` (optional) | the next call of that method of the SENTIO driver raises `ConnectionError(message)`, once |
| `delay` | `method`, `seconds` (0 to 3600) | every call of that method takes `seconds` more, until `restore` (a command that runs; a read that hangs) |
| `restore` | none | the machine is back: ends `dropConnection` and every `delay`, clears a pending `failNext`. Dropped connections stay dead, as after a restart of a machine: only a new `Initialize` connects |

A `method` that the simulator does not have, a parameter that the action needs and is missing, or one that it does
not take, is 400. With `WPTOOL_TEST_MACHINE=sim-over-tcp` the TCP check of `Initialize` is real, so `dropConnection`
only makes the simulator fail; the test that owns the listener closes it.

```text
> {"id": "1", "command": "_Sim", "params": {"action": "delay", "method": "move_chuck_xy", "seconds": 5}}
< {"id": "1", "status": "Success", "data": {"message": "Every call of move_chuck_xy takes 5 s"}}
```

With `WPTOOL_TESTING=1` two more variables are read, and ignored otherwise:

- `WPTOOL_TEST_MACHINE=sim-over-tcp`: a real address works as for a real machine (the TCP check, the lock, the
  address in the state), but the simulator is behind it. The tests start a local TCP listener as the machine.
- `WPTOOL_TEST_LOCK_DIR=<folder>`: the lock files go there, not into the folder shared by the users of the computer.
CI: [.github/workflows/wp-tool.yml](../../.github/workflows/wp-tool.yml), on Linux and Windows. Notes between the
tickets: [progress.md](../../Documentation/Tools/wp-tool/progress.md).

## The end-to-end tests on the prober

Unlike `tests/`, the tests in [e2e/](../e2e/) need the prober: they send every command to SENTIO and write a record of
the run. They are not in CI: a person runs them by hand at the machine. How to run them, and the plan of the test
cases: [e2e-tests.md](e2e-tests.md). Without `--e2e-config` they are all skipped. Their
rehearsal on the simulator, with no machine:

```sh
python -m pytest e2e --e2e-config e2e/config-e2e.example.yaml -v -rs
```
