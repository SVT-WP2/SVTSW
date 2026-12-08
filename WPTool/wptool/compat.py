"""A client with the replies of WPAgent over Kafka, on top of `wptool.client` (#411, D21): a script written for
WPAgent's `send(command, params, timeout)` switches to the WP tool with a few lines.

    from wptool.compat import WPAgentStyleClient

    wp = WPAgentStyleClient(config="wptool.yaml")   # starts the tool and sends Initialize
    resp = wp.send("MoveChuckSeparation")
    if resp.get("status", "").lower() not in ("success", "ok"):
        print(resp.get("output", resp))
    wp.close()

The shapes are those of `WPAgent/utilities/WPResponseBuilder.py` (`success`, `error`) and of the timeout reply of the
ITS3 script's `WPAgentClient.send` (`ITS3TestAgent/its3_test_agent.py`). Only the standard library and
`wptool.client`.

What differs from WPAgent over Kafka:

- The script starts the tool, and the tool ends with the script. It connects at the start (`Initialize`): nobody else
  has to initialize it first.
- `UserLogIn`, `UserLogOut`, `ResetAgent`, `TestingLock` and `TestingUnlock` are not sent: the tool has no users and no
  agent state. They are answered `Success` here.
- One command at a time. A timeout leaves the tool busy until the command ends; the next command is sent only after
  it, and a command whose timeout ends first is not sent at all (its reply is the timeout reply with `"sent": false`).
  WPAgent runs up to four at once.
- One computer drives one machine (D20): no WPAgent listener of the machine may run while the tool uses it.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Mapping

from wptool.client import WpToolClient, WpToolEnded, WpToolNotSent, WpToolStartError

log = logging.getLogger("wptool.compat")

# WPAgent's status of a failed command (WPAgent/utilities/WPMessagesStatus.py).
UNEXPECTED_ERROR = "UnexpectedError"
# The keys that a WPAgent script sends with every command; the tool ignores them anyway (D13).
IGNORED_KEYS = ("user", "waferAgentName")
# How long close() gives the tool (WpToolClient.close), also after a failed Initialize.
CLOSE_TIMEOUT_S = 30.0


class WPAgentStyleClient:
    """`send()` returns the replies in the shape of WPAgent's Kafka replies.

    - `config`, `mock` and `client_kwargs` (`command`, `cwd`, `env`, `log_level`, `stderr`, `start_timeout`,
      `on_event`) go to `WpToolClient`.
    - `initialize`: send `Initialize` at the start, with `initialize_params` (by default none: the config gives the
      machine), waiting at most `initialize_timeout` seconds. An `Error` reply, a timeout or the end of the tool closes
      the tool and raises `WpToolStartError`.
    - `client`: the `WpToolClient` below, for the replies as the tool writes them.
    """

    NOT_SENT = frozenset({"UserLogIn", "UserLogOut", "ResetAgent", "TestingLock", "TestingUnlock"})

    def __init__(
        self,
        config: str | os.PathLike | None = None,
        *,
        mock: bool = False,
        initialize: bool = True,
        initialize_params: Mapping[str, Any] | None = None,
        initialize_timeout: float = 120.0,
        **client_kwargs: Any,
    ):
        self._initialized = False
        self.client = WpToolClient(config, mock=mock, **client_kwargs)
        if initialize:
            self._initialize(initialize_params, initialize_timeout)

    def _initialize(self, params: Mapping[str, Any] | None, timeout: float) -> None:
        try:
            reply = self.client.call("Initialize", params, timeout=timeout)
        except TimeoutError as e:
            code = self.client.close(CLOSE_TIMEOUT_S)
            raise WpToolStartError(f"Initialize of the WP tool: {e}", code) from None
        except WpToolEnded as e:
            self.client.close(CLOSE_TIMEOUT_S)
            raise WpToolStartError(f"The WP tool ended during Initialize (exit code {e.exit_code})", e.exit_code) from None
        except BaseException:
            self.client.close(CLOSE_TIMEOUT_S)
            raise
        if reply.get("status") != "Success":
            error = reply.get("error") or {}
            code = self.client.close(CLOSE_TIMEOUT_S)
            raise WpToolStartError(f"Initialize of the WP tool failed: {error.get('code')} {error.get('message')}", code)
        self._initialized = True

    def send(self, command: str, params: Mapping[str, Any] | None = None, timeout: float = 30.0) -> dict:
        """Run one command; the reply has WPAgent's shape. It never raises for a failed command.

        - a `Success` reply: `{"status": "Success", "type": "<command>Reply", "data": <the reply's data, with its
          facts>, "error": {"code": 0, "message": <data.message>}}` (WPAgent puts its success text into `error`);
        - an `Error` reply: `{"status": "UnexpectedError", "type": ..., "data": <the connection>, "error": {"code",
          "message"}}`;
        - a timeout: `{"status": "timeout", "output": <the text of the client>, "sent": <bool>}`, the status of
          WPAgentClient.send. `"sent": true`: the tool got the command and still runs it; `"sent": false`: the tool
          still ran an earlier command, and never runs this one (see `WpToolClient.call`; the call can take up to twice
          `timeout`);
        - the tool has ended: `UnexpectedError` with the code 503 and `data` None;
        - a command of `NOT_SENT`: `Success`, without sending it.

        The data that this client makes itself (`<the connection>`, of an `Error` reply and of a command of
        `NOT_SENT`) is `{"proberConnected": <bool>}` from the last `status` event, without the machine's address: a
        script logs whole replies, and its log may be posted where the address must not be.
        """
        reply_type = f"{command}Reply"
        if command in self.NOT_SENT:
            message = f"{command} not sent: the WP tool has no users or agent state"
            log.info(message)
            return _reply("Success", reply_type, self._connection(), 0, message)
        sent = {key: value for key, value in (params or {}).items() if key not in IGNORED_KEYS}
        try:
            reply = self.client.call(command, sent, timeout=timeout)
        except WpToolNotSent as e:
            return {"status": "timeout", "output": str(e), "sent": False}
        except TimeoutError as e:
            return {"status": "timeout", "output": str(e), "sent": True}
        except WpToolEnded as e:
            return _reply(UNEXPECTED_ERROR, reply_type, None, 503, f"The WP tool has ended (exit code {e.exit_code})")
        if reply.get("status") == "Success":
            data = reply.get("data")
            message = data.get("message", "") if isinstance(data, dict) else ""
            if command == "Initialize":
                self._initialized = True
            return _reply("Success", reply_type, data, 0, message)
        error = reply.get("error") or {}
        return _reply(UNEXPECTED_ERROR, reply_type, self._connection(), error.get("code"), error.get("message"))

    def _connection(self) -> dict | None:
        """The connection from the last `status` event, without the machine's address."""
        status = self.client.status
        return None if status is None else {"proberConnected": status.get("proberConnected")}

    def is_listener_alive(self, timeout: float = 2.0) -> tuple[bool, float]:
        """`(True, 0.0)` while the tool runs and `Initialize` succeeded, else `(False, inf)`: the tuple of
        WPAgentClient.is_listener_alive, which a script checks first. `timeout` is not used."""
        if self.client.alive and self._initialized:
            return True, 0.0
        return False, float("inf")

    def close(self, timeout: float | None = None) -> int | None:
        """End the tool (`WpToolClient.close`, by default within `CLOSE_TIMEOUT_S`) and return its exit code (None when
        it still ran after the kill)."""
        return self.client.close(CLOSE_TIMEOUT_S if timeout is None else timeout)

    def __enter__(self) -> WPAgentStyleClient:
        return self

    def __exit__(self, *exc) -> None:
        self.close()


def _reply(status: str, reply_type: str, data: Any, code: Any, message: Any) -> dict:
    return {"status": status, "type": reply_type, "data": data, "error": {"code": code, "message": message}}
