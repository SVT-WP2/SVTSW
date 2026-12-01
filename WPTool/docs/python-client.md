# Using the tool from a Python script (#411)

Part of the documentation of the WP tool: start at the [README](../README.md).

Two helpers of the package `wptool`, which need only the standard library:

- `wptool.client.WpToolClient` starts `wptool serve` as a program of its own and sends it one request at a time.
- `wptool.compat.WPAgentStyleClient`, on top of it: its `send()` gives the replies in the shape of WPAgent's Kafka
  replies, so that a script written for WPAgent switches with a few lines (the ITS3 script, #412).

**Install.** The script's environment always needs the package `wptool` for the client (`import wptool.client`). The
client needs only the standard library, so there `pip install --no-deps -e WPTool` (from the repository root,
Python 3.12) is enough. The tool itself runs where `command=` says: by default with the script's Python
(`[sys.executable, "-m", "wptool", "serve"]`), which then needs the full install (`cd WPTool`,
`pip install -r requirements.txt`); or from its own environment: `command=["<venv>/bin/wptool", "serve"]` (Windows:
`<venv>\Scripts\wptool.exe`).

**One computer drives one machine (D20)**: no WPAgent listener of the machine may run while a script uses the tool.

## WpToolClient

```python
from wptool.client import WpToolClient

with WpToolClient(config="wptool.yaml") as tool:
    tool.call("Initialize")
    tool.call("OpenProject", {"projectName": "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"})
    reply = tool.call("RunPTPA", timeout=600)
    if reply["status"] != "Success":
        print(reply["error"])
```

- `WpToolClient(config=None, *, mock=False, command=None, cwd=None, env=None, log_level="INFO", stderr=None,
  start_timeout=30.0, on_event=None)` starts the tool and waits for its `ready` event. `WpToolStartError` (with
  `exit_code`) when the program cannot run, ends first, or is not ready in time.
- `call(command, params=None, timeout=None)` returns the reply as the tool wrote it: `{id, status, data}` or `{id,
  status, error}`. An `Error` reply is returned, not raised. `WpToolEnded` (with `exit_code`) when the tool has ended.
  `TimeoutError` or `WpToolNotSent` (below). A request that is not JSON (NaN, a key that is not a text) is refused with
  `ValueError` or `TypeError`, and nothing is sent.
- `status` is the data of the last `status` event (the connection only, D10); `alive` is true while the tool runs.
- `on_event(event)` gets every event (`ready`, `status`, `progress`) as a dict, in the thread of the client that reads
  the replies: it must return quickly, and must not call `call()`.
- `stderr`: the error output of the tool (its log, one line per request) is inherited by default, so it appears in the
  script's error output; or give a file, `subprocess.DEVNULL`, or any object with `write()` (the client copies the text
  to it from a thread). The client always reads that pipe: a full pipe never blocks the tool.
- `close(timeout=30.0)` returns the exit code of the tool (None when it still ran after the kill); a second call gives
  the same code. The context manager calls it.

What the client does and does not do:

- **It adds no check and changes no request**: the tool's checks decide. It never sends a request again by itself, and
  it never hides an error reply.
- **One request at a time, and two waits.** When `timeout` seconds pass without the reply, `call()` raises
  `TimeoutError`, and the tool still runs the command to its end (the tool contract has no way to stop a command yet).
  Its reply comes later and is dropped, with a warning in the log. The client writes the next request only after that
  reply: while it waits behind it, at most `timeout` seconds, the request is not written, and when they pass first,
  `call()` raises `WpToolNotSent` (a `TimeoutError`, "was not sent"): the tool never runs it. Once written, the reply
  has its whole `timeout` from the write on. So a call can take up to twice its timeout, and the tool never runs a
  queue of commands that the script took for failed. A long command needs a long `timeout`, or none.
- The tool itself waits at most 900 s for an answer of SENTIO (see
  [When SENTIO does not answer](machine.md#when-sentio-does-not-answer)); a shorter timeout of the client only ends the
  wait of the script.
- **Ctrl+C reaches only the script.** The tool runs in its own process group (its own session on Linux,
  `CREATE_NEW_PROCESS_GROUP` on Windows). A call that waits raises `KeyboardInterrupt` within 0.1 s, the tool finishes
  the command, and the script's cleanup (for example `MoveChuckSeparation` in a `finally`) runs through the tool after
  it. In the same group the tool would end at the same moment, and the chuck could stay at contact. On Windows,
  Ctrl+Break in the console reaches the tool too: it gives the machine back and ends.
- **On Windows, run the script from a console.** `close()` stops a tool that is still in a command with
  `CTRL_BREAK_EVENT`, which needs a console that the script and the tool share. From a script without one (a service,
  `pythonw`) the signal cannot be sent, and such a tool is killed 10 s later without giving the machine back.
- **The end.** `close()` sends `Shutdown` and closes the input of the tool (when the tool still runs a request, it
  only closes the input: the tool ends after that command, contract rule 7). A tool that still runs `timeout` seconds
  later (a long command, or one that waits for SENTIO) gets SIGTERM on Linux, or `CTRL_BREAK_EVENT` on Windows, so that
  it gives the machine back itself (on Windows after the command ends); only 10 s later is it killed, with a warning
  that SENTIO may be left in remote mode (give it back on SENTIO's own screen). A script that ends without `close()`:
  the client closes the tool at the exit (`atexit`). A script that dies (killed, `os._exit`): the tool sees the end of
  its input and gives the machine back.

## WPAgentStyleClient

```python
from wptool.compat import WPAgentStyleClient

wp = WPAgentStyleClient(config="wptool.yaml")   # starts the tool and sends Initialize
alive, age = wp.is_listener_alive()             # (True, 0.0)
resp = wp.send("MoveChuckSeparation")
if resp.get("status", "").lower() not in ("success", "ok"):
    print(resp.get("output", resp))
wp.close()
```

The tool has no users (D13): a request names no `user` and no `waferAgentName`. A script written for WPAgent that still
sends them runs unchanged: `send()` drops them before the request goes to the tool.

`WPAgentStyleClient(config=None, *, mock=False, initialize=True, initialize_params=None, initialize_timeout=120.0,
**client_kwargs)`: the other options go to `WpToolClient`. An `Initialize` that fails, does not reply in time, or
whose tool ends closes the tool and raises `WpToolStartError`. `send(command, params=None, timeout=30.0)` removes
`user` and `waferAgentName` from `params` (above) and returns (the shapes of `WPAgent/utilities/WPResponseBuilder.py`):

| When | Reply |
|---|---|
| `Success` | `{"status": "Success", "type": "<command>Reply", "data": <the reply's data, with its facts>, "error": {"code": 0, "message": <data.message>}}` (WPAgent puts its success text into `error`) |
| `Error` | `{"status": "UnexpectedError", "type": "<command>Reply", "data": {"proberConnected": <bool>}, "error": {"code": <code>, "message": <message>}}` |
| a timeout | `{"status": "timeout", "output": <the text of the client>, "sent": <bool>}`: the status of the ITS3 script's `WPAgentClient.send`. `"sent": true`: the tool got the command and still runs it; `"sent": false`: it never got it (it still ran an earlier one) |
| the tool has ended | `{"status": "UnexpectedError", "type": "<command>Reply", "data": null, "error": {"code": 503, "message": "The WP tool has ended (exit code <n>)"}}` |
| `UserLogIn`, `UserLogOut`, `ResetAgent`, `TestingLock`, `TestingUnlock` | not sent: `{"status": "Success", "type": "<command>Reply", "data": {"proberConnected": <bool>}, "error": {"code": 0, "message": "<command> not sent: the WP tool has no users or agent state"}}` |

`client` is the `WpToolClient` below it. What differs from WPAgent over Kafka:

- The script starts the tool, and the tool ends with the script. It connects at its start (`Initialize`): today the
  ITS3 script needs a WPAgent that somebody else initialized.
- The user commands are not sent: the tool has no users and no agent state.
- A timeout leaves the tool busy until the command ends, and the next command waits for it; a command whose timeout
  ends before the tool is free is not sent at all (its reply is the timeout reply with `"sent": false`). A `send()` can
  so take up to twice its timeout. WPAgent runs up to four commands at once.
- A script that keeps its own state across a timeout must look at `sent`, and after a timeout of a move it must read
  the position (`GetChuckXY`) before it sends another move: the timed-out move still runs, and the client does not
  know where the chuck ends.
- `is_listener_alive()` is `(True, 0.0)` while the tool runs and `Initialize` succeeded, else `(False, inf)`: there is
  no heartbeat.
- The `data` of an error reply is the connection (`proberConnected` of the last `status` event), not the state of an
  agent, and without the machine's address: a script logs whole replies. The data of a `Success` reply is the tool's,
  and has the address in some commands (`Initialize`): replace it in a log before posting it anywhere public.
- The tool checks what WPAgent does not (the separation check, the contact check, the project of a die move): a move
  that WPAgent ran may be refused with 409 (the plan, "Behaviour that changes on purpose").
- One computer drives one machine (D20): stop every WPAgent listener of the machine first.
