# WPAgentNext: what the agent does for each message

The behaviour of the agent, message by message, as the code does it today. The interface itself (the topics, the
envelope, the statuses, the headers, the schemas) is the contract,
[svt.wp-agent-next.kafka.yaml](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml); the inside is
[architecture.md](architecture.md).

## 1. Every request

1. **Routing.** The agent acts only on a request whose `data.wpMachineName` names its machine (trimmed, compared
   without case). Every other record gets no reply: a request for another machine is ignored without a log line above
   debug; a record that is not JSON, has no text `type` or no text `data.wpMachineName` gets one log line.
2. **Taken before.** A request whose `kafka_correlationId` the agent took in the last 10 minutes (at most 1000 ids) is
   dropped with a log line: no run, no reply.
3. **Age.** By the time stamp of the record (the broker's, `LogAppendTime`): older than 30 s, `Unavailable`
   `The request is too old (<n> s): send it again`; more than 30 s in the future, `Unavailable`
   `The clocks of the broker and the agent differ by <n> s`. Not run.
4. **Type.** An unknown `type`: `BadRequest` `Unknown request type: <type>`, reply type `<type>Reply`.
5. **Data.** `data` that is not an object: `BadRequest` `data must be an object`. (A record without an object `data`
   never gets here: it names no machine.)
6. **The handler.** Its result is the `data` of a `Success`. A refusal is its status and message. An error that the
   handler did not expect is `UnexpectedError` `Unexpected error while processing <type>`; the error goes to the log
   only.
7. **The reply** goes to `kafka_replyTopic` (none without it), to the partition of `kafka_replyPartition`, with
   `kafka_correlationId` copied and `kafka_nest-is-disposed` set. The log has one line per request for this machine:
   `<type> → <status> in <n> ms user=<id, -, or invalid> [<correlation id>]`, never a raw value of the request.

The header `svt_userId` is read (its text, `null` for a header without text, nothing when it is missing) and handed to
the handler. For `ExecuteCommand` a header that is there must name a user that exists; a request without it runs with
no user (#430, [below](#6-executecommand)). The role comes with #432.

## 2. GetState

`{ "type": "GetState", "data": { "wpMachineName": "<name>" } }` → `GetStateReply` with `{ state }`: the state document
of this moment, with the `seq` of the last event (0 before the first) and `sentAt` now. It reads nothing from the
machine and makes no event. No user needed.

## 3. GetCommands

`{ "type": "GetCommands", "data": { "wpMachineName": "<name>" } }` → `GetCommandsReply` with `{ toolVersion, commands }`:
one entry per command that `ExecuteCommand` will take (the shape `Command` of the contract). No user needed; it never
waits for the tool.

The list is built by `buildSvtWpAgentNextCommandList` (`src/modules/commands/`) from the `describe` of the tool at run
time (`src/modules/tool/`, `SvtWpAgentNextToolCommands`):

- **When `describe` runs**: `<SVT_WP_AGENT_NEXT_TOOL_COMMAND> describe`, as a short process of its own (at most 10 s;
  it needs no machine), at the start of the agent, again after every later start of the tool, and at every tick of the
  state timer while it has never worked. One run at a time.
- **Until it has worked once**: the three commands of the agent only, `toolVersion: null`. A later run that fails keeps
  the last list (said once in the log).
- **The entries**: the commands of `describe` without `Shutdown` and without the tool's `Initialize` and `Disconnect`;
  `OpenProject` and `InitProbing` without `waferOrientation` and `probeCardOrientation` (the agent adds them from the DB,
  #433); plus the agent's `Initialize` (level `User`, one parameter `force`), `Disconnect` (level `User`) and
  `RestartTool` (level `Developer`), `origin: "agent"`. Each with its `group`, `requires` and `hints`, by the tables of
  `svt-wp-agent-next-command-rules.ts`; sorted by group (`Connection`, `Project and alignment`, `Chuck`, `Die`,
  `XY moves`, `Heights`, `Other`, `Testing`), then by name.
- **The test commands of the tool** (their names start with `_`, group `Testing`) are in the list only when the agent
  runs with `SVT_WP_AGENT_NEXT_TOOL_TESTING=true`: the tool lists them only with `WPTOOL_TESTING=1`.

## 4. The state event

On `svt.wp-agent-next.state`, key the machine name, value `{ "type": "WpMachineState", "data": { "state": { ... } } }`,
from an active agent only:

- when the instance becomes active;
- after every real change of the state (all the changes of one turn of the event loop are one event; a change of
  `db.checkedAt` alone is none);
- every `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS` (5 s), changed or not; the timer waits for nothing.

`seq` grows by one with every event of a run; an event that cannot be sent is dropped (logged once until events go out
again). One event is on its way at a time; a change meanwhile makes one more event after it.

What the state holds today:

| Key | Today |
|---|---|
| `wpMachineName`, `agent` | from the configuration and the start (`agent.mock` is `SVT_WP_AGENT_NEXT_TOOL_MOCK`) |
| `db` | the last read of the DB agent: `ok`, `lastError`, `checkedAt` |
| `machine`, `setup`, `alignment`, `session` | from the last read that was answered (below); `session.userName` is `null` until #432 |
| `oldAgent` | the heartbeats of the old WPAgent for this machine (#431, [below](#6-executecommand), `noOldAgent`): `seenAt` the time the agent got the last one, `active` while it is less than 10 s old. Only a change of `active` makes an event |
| `tool` | the tool process (#429): `running` once it sent `ready`, its `version` and `startedAt`, `restarts` (the starts after the first), `lastExit` `{ code, signal, at }` after it ended ([architecture](architecture.md#the-tool)) |
| `connection` | from the `status` events of the tool (#429) and from `Initialize` and `Disconnect` (#430, [below](#6-executecommand)): `connected`, `since` when it turned true, `address` and `port` while connected (what the agent sent with `Initialize`; the simulator's tool reports `mock:0`), `addressChanged` (the record of the last read of the DB has another address, trimmed, or port than the connection), `lastError` (below). The agent sends no `Initialize` by itself |
| `operation` | the command that runs (#430): set when every check passed, with the `progress` events of the tool; `null` when it ended |
| `lastResult` | the last command of this run that passed its checks, and `RestartTool` (#430) |
| `facts` | the copy of the machine facts (#430): the `data.facts` of a `Success` (`after` the command), or of the read after a failed command (`after: ShowStatus`); a reply without facts keeps it |
| `unmet` | `toolRunning` while the tool does not run; `connected` while it is not connected; `idle` while the operation slot is held (#430); `waferLoaded` while the record has no wafer with a load record; `aligned` while there is no alignment |
| `hints` | while connected and with facts (#430): `separation` when the copy says the chuck is not in separation (in separation: `In Separation`, or `In Default` with `cameraMountPoint` `OffAxisCamera`, the rule of the tool); `probingArea` when `currentWorkingArea` is not `Probing` |

`unmet`, `hints` and `connection.addressChanged` follow from the rest of the document: the state service works them out at
every change, so every writer leaves them right.

`connection.lastError` is `null` from a new connection on, and else one of these texts:

| When | `connection.lastError` |
|---|---|
| a `status` event says not connected, and it did not follow the reply of `Disconnect` | `The connection to the machine was lost` |
| the tool ended while connected, not by a clean end with exit code 0 (a crash, a kill, a signal) | `The tool ended while connected (<exit>): SENTIO may be left in remote mode. Connect again, or give it back on its own screen.` |
| the tool ended otherwise (also at the stop of the agent: `exit code 0`) | `The tool ended (<exit>)` |
| a failed `Initialize` while not connected (#430) | its message, for example `The machine at 192.0.2.10:35555 is not reachable` |
| a read of the agent's own has no reply after 30 s, while connected (#430) | `The machine does not answer since <time>`; when the reply comes, the text that it replaced is back |
| the tool did not start (no process, no `ready` within 30 s, an end before it) | `The tool did not start: <reason>`, the reason one of `the program <program> was not found: check SVT_WP_AGENT_NEXT_TOOL_COMMAND` (also `may not be run (no permission)`, `cannot be run (<why>)`), `it sent no ready event within 30 s`, `it ended before it was ready (<exit>): its lines in the log of the agent ([wptool]) say why` |

`<exit>` is `exit code <n>` or `signal <name>`; `Disconnect` keeps the `lastError` that was there. **The warning that
SENTIO may be left in remote mode stays until a new connection**: a later end of the tool, a start that fails, or a
failed `Initialize` (#430) does not replace it (the owner's answers of 2026-11-30, on #447 and, for `Initialize`,
on #448). Their texts go to the log, and `tool.running`, `tool.lastExit`, `tool.restarts` and the reply of
`Initialize` show them. The mock agent does the same.

## 5. The read of the machine's data

At every tick of the state timer when no read is pending, once when the instance becomes active, and once when the
client of the DB agent becomes able to send (while the instance is active), the agent sends
`GetWpMachineOperatingData { wpMachineName }` to the DB agent ([its messages](../../DbAgentNext/docs/messages.md)) and
waits at most `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`:

| Reply | State |
|---|---|
| `Success` | `db.ok` true; `machine { id, address: hostName, port: connectionPort }`; `setup.wafer` `{ id: loadedWaferId, orientation: loadedWaferOrientation, loadId: loadedWaferLoadId }` or null; `setup.probeCard` `{ id: installedProbeCardId, orientation: installedProbeCardOrientation }` or null; `alignment { loadId: waferLoadId, alignedAt, projectName, alignmentProject, die: { col: alignDieCol, row: alignDieRow }, userId: alignedByUserId }` or null; `session { id, userId, userName: null, process, openedAt }` or null |
| `NotFound` | `db.ok` true; `machine`, `setup`, `alignment`, `session` null |
| any other status | `db.ok` false, `db.lastError` `The DB agent answered <status>: <message>`; the rest stays |
| no reply | `db.ok` false, `db.lastError` `The DB client is not ready` or `The DB agent did not answer within <n> ms`; the rest stays |

`db.checkedAt` is the time of the last attempt. The agent also keeps whether the DB agent ever answered since the start
(`dbEverRead`): later tickets answer "not read yet" (503) apart from "no record" (404). A changed `hostName` shows in the
next state, with no restart; the address is kept nowhere else. The check `machineRecord` of `Initialize` (#430) reads
once more, at that moment, whether the instance is active or not ([below](#6-executecommand)).

## 6. ExecuteCommand

`{ "type": "ExecuteCommand", "data": { "wpMachineName": "<name>", "command": "<name>", "params": { ... }, "requestId": "<id>" } }`
with the header `svt_userId` (until #432 a request without it runs with no user: `userId: null`) →
`ExecuteCommandReply` with `{ requestId, command, result, warnings }`: `result` is the `data` of the tool's reply (or
the agent's own for `RestartTool`), `warnings` a list of texts, empty when there are none. The code is in
`src/modules/commands/pipeline/` ([architecture](architecture.md#the-run-of-a-command)).

**Before the checks**, in this order:

| What | Reply |
|---|---|
| `command` is not a text that is not empty | 400 `command must be the name of a command: a text that is not empty` |
| `params` is given and is not an object (`null` counts as none) | 400 `params must be an object` |
| `requestId` is given and is not 1 to 64 characters of `A-Z a-z 0-9 . _ -` | 400 `requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)` |
| `requestId` was taken in the last 10 minutes (at most 1000 kept; taken once it passed the rows above, also when the request was refused later) | 409 `The request <id> was taken before` |
| the name is not in the command list (also `Shutdown`, `_Mock`, a command of the old agent) | 404 `Unknown command: <name>`; never passed to the tool |
| the command list of the tool is not known yet (`describe` never worked) and the name is not an agent command | 503 `The command list of the tool is not known yet` |

Without `requestId` the agent makes one (a UUID). The agent does not check the parameters of a tool command: the tool
does, and its 400 comes back. The agent commands take only their own parameters, checked after the requirement checks
with the tool's texts: `Initialize` takes `force` (a boolean, or `true`/`false`, `1`/`0`, `yes`/`no` as text, as the
tool takes it; false when absent), `Disconnect` and `RestartTool` none: `400 Unknown parameter '<name>' for <command>`,
`400 Invalid type for 'force': expected boolean`. `user` and `waferAgentName` are ignored, as the tool ignores them.

**The requirement checks**: the `requires` of the command, in their order; the first that fails is the reply. A check
that needs no `await` runs at once, so nothing changes between `session`, `toolRunning` and `idle`.

| Key | Fails with |
|---|---|
| `user` | No header: passes with no user (`userId: null` in `operation` and `lastResult`; the owner's answer on #448, until the permissions of #432). A header that is there: 401 `The header svt_userId must be a positive integer` (no user id, up to 2147483647); 401 `Unknown user: <id>` (the DB agent has no such user: `GetAllUsers` with the filter `ids`, by `SvtWpAgentNextUsers`, which keeps a user 30 s); 503 `The DB agent does not answer: the user <id> cannot be checked` (no reply, for a user that was never read; one read before counts as it was) |
| `toolRunning` | 503 `The tool is not running`; after an end of the tool `The tool is not running (it ended: <exit> at <time>): wait until it runs again` |
| `idle` | 409 `<what> is running since <time>: wait for it to end`. It takes the operation slot in the same step; a check after it that fails frees it |
| `machineRecord` (`Initialize`) | a read of the DB now (`GetWpMachineOperatingData`), not the copy of the state; its answer changes the state as the periodic read does. 404 `The DB has no WP machine named <name>`; 503 `The DB agent does not answer: <reason>` (no reply); 503 `The DB agent answered <status>: <message>` (another status); 409 `The record of <name> has no address` (`hostName` empty after trimming, or a port that is not 1 to 65535) |
| `noOldAgent` (`Initialize`, and every command with `changesMachine`; #431) | It sends nothing: it reads the state and what the consumer of heartbeats knows, in this order: 409 `An old WPAgent listener runs for <name> (heartbeat <n> s ago): stop it first` (`oldAgent.active`: a heartbeat for this machine in the last 10 s); met when the broker has no topic `svt.wp-agent.heartbeat`; 503 `The agent cannot tell yet whether an old WPAgent runs: try again in <n> s` while the consumer of heartbeats has been in its group for less than 6 s, or is not in it (`<n>` is the rest of the 6 s, or 6); else met. Which heartbeat is for this machine, and the consumer: [architecture](architecture.md#the-old-wpagent) |
| `connected` | 503 `Not connected to the machine: run Initialize first` |
| `role`, `session`, `waferLoaded`, `aligned` | no check yet: they pass (#432, #433). The agent logs once at its start which keys are not enforced |

**The run** of every command but `RestartTool` (it holds the slot that `idle` took):

1. `operation` is `{ requestId, command, userId, startedAt, progress: null }` (`userId` null without the header): one
   event.
2. When a read of the agent's own (below) waits for the tool, the command waits for it, at most until that read is
   30 s old. Then: 503 `The machine does not answer (a read waits since <time>): wait, or send RestartTool`, and the
   command was never sent. When the tool ended meanwhile: the 503 of `toolRunning`, never sent either.
3. The request goes to the tool. A `progress` event `{ step, of, what }` sets `operation.progress` (`what` null when the
   tool gives none): one event each.
4. A `Success` with `data.facts`: they become `facts`, with `readAt` now and `after` the command, in the keys of the
   contract.
5. The slot is free: `operation` null and `lastResult { requestId, command, userId, status, code, message, warnings,
   finishedAt }` in one event. `message` is the `data.message` of a `Success`, or the text of the error.
6. The reply: a `Success` with the tool's `data`; an `Error` of the tool with its code and message and the status of
   that code (400, 404, 409, 500, 503 pass through; any other code is 500 `UnexpectedError`).
7. After an `Error` with 409, 500 or 503 of a command with `needsConnection`, while connected: one `ShowStatus` as a
   read of the agent's own, whose facts become the copy (`after: ShowStatus`); the reply does not wait for it. After a
   400 or 404 nothing ran: no read.

Nothing is retried. A second command while one runs gets the 409 of `idle`; it is not queued. When the tool ends during
the command: 503 `The tool ended during <command>: the machine may have carried it out. Read the state (ShowStatus)
before you send it again.` (the slot is free, and the tool is started again by #429's schedule); when `RestartTool` ended
it: 503 `The tool was restarted during <command>: ...` with the same end. An error that the agent did not expect is 500
`Unexpected error while processing ExecuteCommand`, with `lastResult`.

**The agent commands:**

- **`Initialize { force }`** (`requires`: user, role, session, toolRunning, idle, machineRecord, noOldAgent): sends the
  tool `Initialize { address, port, force }` with the `hostName` (trimmed) and `connectionPort` of the record that
  `machineRecord` read now. After a `Success`: `connection` is `{ connected: true, address, port }` as sent (also on the
  simulator, whose tool reports `mock:0`; `data.machine` of the reply is only logged when it differs), `since` now (kept
  when the tool was connected to the same address and port and `force` is false: nothing changed), `addressChanged`
  false, `lastError` null; the facts of the reply become the copy. The `status` event of the tool comes after the reply:
  the state does not wait for it. After an `Error` while not connected: `lastError` is its message, except that a warning
  that SENTIO may be left in remote mode stays.
- **`Disconnect`**: sends the tool `Disconnect`. After a `Success`: not connected, `lastError` as it was. No facts.
- **`RestartTool`** (`requires`: user, role): no slot, no `operation`. It ends the tool from the `SIGTERM` step of #429's
  stop on (`terminate()`: no wait for a command to end; on Windows `taskkill /T /F`), starts it again at once, and
  answers after the new `ready`: `{ result: { message: 'The tool was restarted', toolVersion }, warnings }`, `warnings`
  `SENTIO may be left in remote mode: connect again, or give it back on its own screen.` when the tool was connected.
  Without `ready` within 30 s: 503 `The tool did not start again within 30 s: the agent keeps starting it, and its log
  says why`. When the stop of the agent began while the tool ended, it is not started again: 503 `The agent stops: the
  tool is not started again`. Each sets `lastResult`. A second `RestartTool` meanwhile waits for the same restart.

**Reads of the agent's own** (`SvtWpAgentNextOwnReads`): the requests that the agent sends the tool by itself.

- The read after a failed command (step 7): `ShowStatus`.
- **The check of the connection**: `ShowStatus { facts: false }` at every tick of the state timer (5 s) while the tool
  is connected and no session is open (from #432 the read during a session takes over while one is). It sends nothing
  to SENTIO; the tool closes a dead connection, and its `status` event makes the state say `connected: false` with `The
  connection to the machine was lost`.
- They hold no slot and set no `operation`; none starts while the slot is held, while another one waits for its reply,
  while the tool does not run, or while the instance is not active.
- One that has no reply after 30 s: `connection.lastError` is `The machine does not answer since <time>` (one event),
  and commands get the 503 of step 2. When the reply comes, the text that it replaced is back. `RestartTool` ends it.

**While the instance is not active** (#428: joining or standby) it runs nothing. A command whose checks end then, or
that waited for a read of the agent's own (step 2), is 503 `This agent instance does not serve <name> at this moment:
send the command again in a few seconds`, and was never sent to the tool (the first sets no `lastResult`, as a refusal
of the checks; the second does, as step 2). No read of its own goes out.

**When the instance gives the machine up** while connected, the agent sends the tool `Disconnect`, so that the machine
is given back. It gives it up when it becomes standby (another instance holds the partition), when the agent stops (its
consumer of requests leaves), and when it is not active again within 30 s of losing the partition. **A consumer of
requests that is back within 30 s keeps the connection** (a crash that kafkajs starts again, for example after a
restart of the broker): the session and the connection go on, and so do the commands once it is active again (the
owner's decision of 2026-12-01, on #448). The tool takes one request at a time: the `Disconnect` goes after the command
in flight. A command that is in the tool then and connects after it (an `Initialize`) is followed by `Disconnect` at its
end. One `Disconnect` at a time; none once the stop of the tool began (its `Shutdown`, or the end of its input after the
command in flight, gives the machine back).

## 7. The other messages

`OpenSession`, `CloseSession`, `TakeOverSession` (#432), `SetLoadedWafer`, `SetInstalledProbeCard` (#433): the
contract describes them whole; until their ticket the agent answers them `BadRequest` `Unknown request type: <type>`.
Each ticket adds its section here.

The mock agent (#441, [mock.md](mock.md)) answers all eight already, with the texts of those tickets; it is what the BFF
and the page are built against until the agent answers them.

## 8. Known limits

- A request produced while no agent of its machine runs, or in the moment of a restart or of a change of the group
  (a second instance joining or leaving), gets no reply: its sender times out.
- Two instances with one machine name are a mistake of configuration: one serves, the other waits and says so.
- The guard against the old WPAgent (`noOldAgent`) sees an old listener on the same broker only. One that runs for the
  machine on another broker (the production broker, seen from the dev stack or from a laptop) is not seen: that stays a
  rule for people (#434, #438).
- For the first 6 s after its consumer of heartbeats joined its group (the first activation, a crash of that consumer,
  a return after more than 30 s without the partition), `Initialize` and the commands that change the machine get the
  503 of `noOldAgent` on a broker that has the topic of the heartbeats.
- The correlation ids that the agent took live in the memory of its run: a second copy of a request (a sender's
  producer that sent again) that reaches the topic only after a restart of the agent, or after the partition went to
  another instance, is run there. The producer of a sender sends again within seconds, so this needs a restart in
  exactly that moment.
- The first read of the DB at the start: the consumer of requests and the client of the DB agent join their groups at
  the same time. When the instance becomes active before the client can send, that read fails with
  `The DB client is not ready` (one state event says so), and the agent reads again as soon as the client can send.
