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
the handler. Every message but `GetState` and `GetCommands` needs it, and checks the user and the role (#432; the texts
are in [§6](#6-executecommand), `user` and `role`). `GetState` and `GetCommands` ignore it, also a wrong one.

**The users** (`SvtWpAgentNextUsers`, `src/modules/users/`): the agent reads a user by its id with `GetAllUsers {
filter: { ids: [id] } }`, **without** the header (the DB agent refuses a request whose header names a user that it does
not have, and the agent wants the answer "no such user"), and keeps each answer 30 s. No such user: 401. While the DB
agent does not answer, a user read before counts as it was, however old; one never read is 503. It never logs a name or
a login. **The roles** are `User` < `Expert` < `Developer` < `Admin` (`isSvtUserRoleAtLeast` of
`Shared/svt-ts-types`): a command needs its `level` of the command list, at least `Expert` for a raw command of the tool
(#464, [§3](#3-getcommands)); `OpenSession`, `CloseSession`, `SetLoadedWafer` and `SetInstalledProbeCard` need `User`
(`SVT_WP_AGENT_NEXT_MESSAGE_LEVELS`; `SetInstalledProbeCard` since #464, `Expert` before); `TakeOverSession`
needs `User`, and `Expert` for the session of another user (#459, [§7](#7-the-sessions)); a function needs its `level`
of the table of the functions (#462, [§9](#9-the-functions)).
A request never carries a role. **The header is passed on**: the agent's writes to the DB agent for a user (the session
messages, the setup messages and the alignment record, #433) carry the same `svt_userId`; its own requests (the periodic
read, the reads of users, the close of a session at a stop or after a crash) carry none.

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
- **Until it has worked once**: the agent's `RestartTool` only, `toolVersion: null`. A later run that fails keeps
  the last list (said once in the log).
- **The entries**: the commands of `describe` without `Shutdown` and without the tool's `Initialize` and `Disconnect`
  (the functions `Connect` and `Disconnect` send those, [§9](#9-the-functions));
  `OpenProject` and `InitProbing` without `waferOrientation` and `probeCardOrientation` (the agent adds them from the DB,
  [§8](#8-the-setup-and-the-alignment)); plus the agent's one command, `RestartTool` (level `Developer`,
  `origin: "agent"`). `Initialize` and `Disconnect` were agent commands until #464. Each with its `group`, `requires`
  and `hints`, by the tables of `svt-wp-agent-next-command-rules.ts`; sorted by group (`Connection`, `Project and alignment`, `Chuck`, `Die`,
  `XY moves`, `Heights`, `Other`, `Testing`), then by name.
- **The test commands of the tool** (their names start with `_`, group `Testing`) are in the list only when the agent
  runs with `SVT_WP_AGENT_NEXT_TOOL_TESTING=true`: the tool lists them only with `WPTOOL_TESTING=1`.
- **The level of a raw command** (#464; the owner's decision of 2026-12-11): the `level` of a command of the tool is the
  highest of the level that `describe` gives, the floor `SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR` (`Expert`), and its level
  in `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS` (`svtWpAgentNextRawCommandLevel`, `svt-wp-agent-next-command-rules.ts`). So a
  raw command needs at least `Expert`: with the tool of today `ShowStatus`, `MoveChuckSeparation`, `MoveChuckOffAxis`,
  `MoveChuckSafePosition`, `MoveChuckContact`, `OpenProject` and `InitProbing` go from `User` to `Expert`; a command that
  needs `Developer` keeps it. A `User` moves the chuck away with the functions and watches with `GetState` and the
  state events. The table `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS` is empty: a later ticket raises a raw command to
  `Developer` with one line there, when a function replaces it. The levels inside the tool (`wptool describe`) stay as
  they are: they are for a person at the command line.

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
| `machine`, `setup`, `alignment` | from the last read that was answered (below), and from the agent's own writes: the setup messages and the alignment record (#433, [§8](#8-the-setup-and-the-alignment)) |
| `session` | the open session (#432, [§7](#7-the-sessions)): what the DB says, from the last read that was answered or the agent's own last write; `userName` is the `name` of the owner, `null` while the agent cannot read it. `null` while the session of the last run is being closed |
| `oldAgent` | the heartbeats of the old WPAgent for this machine (#431, [below](#6-executecommand), `noOldAgent`): `seenAt` the time the agent got the last one, `active` while it is less than 10 s old. Only a change of `active` makes an event |
| `tool` | the tool process (#429): `running` once it sent `ready`, its `version` and `startedAt`, `restarts` (the starts after the first), `lastExit` `{ code, signal, at }` after it ended ([architecture](architecture.md#the-tool)) |
| `connection` | from the `status` events of the tool (#429) and from the functions `Connect` and `Disconnect` (the agent commands `Initialize` and `Disconnect` until #464; [§9](#9-the-functions)): `connected`, `since` when it turned true, `address` and `port` while connected (what the agent sent with the tool's `Initialize`; the simulator's tool reports `mock:0`), `addressChanged` (the record of the last read of the DB has another address, trimmed, or port than the connection), `lastError` (below). The agent sends no `Initialize` by itself |
| `operation` | the command that runs (#430): set when every check passed, with the `progress` events of the tool; `null` when it ended |
| `lastResult` | the last command of this run that passed its checks, and `RestartTool` (#430) |
| `facts` | the copy of the machine facts (#430): the `data.facts` of a `Success` (`after` the command), or of a read of the agent's own (`after: ShowStatus`: after a failed command, during a session, when a session opens); a reply without facts keeps it |
| `unmet` | `toolRunning` while the tool does not run; `connected` while it is not connected; `idle` while the operation slot is held (#430); `waferLoaded` while the record has no wafer with a load record; `aligned` while there is no alignment |
| `hints` | while connected and with facts (#430): `separation` when the copy says the chuck is not in separation (in separation: `In Separation`, or `In Default` with `cameraMountPoint` `OffAxisCamera`, the rule of the tool); `probingArea` when `currentWorkingArea` is not `Probing`; `openProject` when `projectName` is an empty text (SENTIO has no project open, #462; a `projectName` that could not be read, `null`, makes no hint) |

`unmet`, `hints` and `connection.addressChanged` follow from the rest of the document: the state service works them out at
every change, so every writer leaves them right.

`connection.lastError` is `null` from a new connection on, and else one of these texts:

| When | `connection.lastError` |
|---|---|
| a `status` event says not connected, and it did not follow the reply of `Disconnect` | `The connection to the machine was lost` |
| the tool ended while connected, not by a clean end with exit code 0 (a crash, a kill, a signal) | `The tool ended while connected (<exit>): SENTIO may be left in remote mode. Connect again, or give it back on its own screen.` |
| the tool ended otherwise (also at the stop of the agent: `exit code 0`) | `The tool ended (<exit>)` |
| a failed `Connect` while not connected (#430, #464) | its message, for example `The machine at 192.0.2.10:35555 is not reachable` |
| a read of the agent's own has no reply after 30 s, while connected (#430) | `The machine does not answer since <time>`; when the reply comes, the text that it replaced is back |
| the tool did not start (no process, no `ready` within 30 s, an end before it) | `The tool did not start: <reason>`, the reason one of `the program <program> was not found: check SVT_WP_AGENT_NEXT_TOOL_COMMAND` (also `may not be run (no permission)`, `cannot be run (<why>)`), `it sent no ready event within 30 s`, `it ended before it was ready (<exit>): its lines in the log of the agent ([wptool]) say why` |

`<exit>` is `exit code <n>` or `signal <name>`; `Disconnect` keeps the `lastError` that was there. **The warning that
SENTIO may be left in remote mode stays until a new connection**: a later end of the tool, a start that fails, or a
failed `Connect` (#430; `Initialize` until #464) does not replace it (the owner's answers of 2026-11-30, on #447 and,
for `Initialize`, on #448). Their texts go to the log, and `tool.running`, `tool.lastExit`, `tool.restarts` and the
reply of `Connect` show them. The mock agent does the same.

## 5. The read of the machine's data

At every tick of the state timer when no read is pending, once when the instance becomes active, and once when the
client of the DB agent becomes able to send (while the instance is active), the agent sends
`GetWpMachineOperatingData { wpMachineName }` to the DB agent ([its messages](../../DbAgentNext/docs/messages.md)) and
waits at most `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`:

| Reply | State |
|---|---|
| `Success` | `db.ok` true; `machine { id, address: hostName, port: connectionPort }`; `setup.wafer` `{ id: loadedWaferId, orientation: loadedWaferOrientation, loadId: loadedWaferLoadId }` or null; `setup.probeCard` `{ id: installedProbeCardId, orientation: installedProbeCardOrientation }` or null; `alignment { loadId: waferLoadId, alignedAt, projectName, alignmentProject, die: { col: alignDieCol, row: alignDieRow }, userId: alignedByUserId }` or null; `session { id, userId, userName, process, openedAt }` or null, as the sessions show it ([§7](#7-the-sessions)) |
| `NotFound` | `db.ok` true; `machine`, `setup`, `alignment`, `session` null |
| any other status | `db.ok` false, `db.lastError` `The DB agent answered <status>: <message>`; the rest stays |
| no reply | `db.ok` false, `db.lastError` `The DB client is not ready` or `The DB agent did not answer within <n> ms`; the rest stays |

A read that was on its way while the agent wrote a session, the setup or an alignment (sent before the write was
answered, answered after it was sent) puts only `db` and `machine` into the state: its session, setup and alignment may be
older than the write (#432, #433).
`db.checkedAt` is the time of the last attempt. The agent also keeps whether the DB agent ever answered since the start
(`dbEverRead`): later tickets answer "not read yet" (503) apart from "no record" (404). A changed `hostName` shows in the
next state, with no restart; the address is kept nowhere else. The check `machineRecord` of `Connect` (#430, #464) reads
once more, at that moment, whether the instance is active or not ([below](#6-executecommand)).

## 6. ExecuteCommand

`{ "type": "ExecuteCommand", "data": { "wpMachineName": "<name>", "command": "<name>", "params": { ... }, "requestId": "<id>",
"sessionId": <id> } }` with the header `svt_userId` (`sessionId` only for an exclusive session, [§7](#7-the-sessions)) →
`ExecuteCommandReply` with `{ requestId, command, result, warnings }`: `result` is the `data` of the tool's reply (or
the agent's own for `RestartTool`), `warnings` a list of texts, empty when there are none. The code is in
`src/modules/commands/pipeline/` ([architecture](architecture.md#the-run-of-a-command)).

**Before the checks**, in this order:

| What | Reply |
|---|---|
| `command` is not a text that is not empty | 400 `command must be the name of a command: a text that is not empty` |
| `params` is given and is not an object (`null` counts as none) | 400 `params must be an object` |
| `sessionId` is given and is not a JSON integer from 1 to 2147483647 (`null` counts as none; `"1"`, `1.5`, `0` do not fit; #459) | 400 `sessionId must be a positive integer: the id of the session that OpenSession gave` |
| `requestId` is given and is not 1 to 64 characters of `A-Z a-z 0-9 . _ -` | 400 `requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)` |
| `requestId` was taken in the last 10 minutes (at most 1000 kept; taken once it passed the rows above, also when the request was refused later) | 409 `The request <id> was taken before` |
| the name is not in the command list (also `Shutdown`, `_Mock`, a command of the old agent, and `Initialize` and `Disconnect`: the functions `Connect` and `Disconnect` since #464) | 404 `Unknown command: <name>`; never passed to the tool |
| the command list of the tool is not known yet (`describe` never worked) and the name is neither `RestartTool` nor one that the list always leaves out (`Shutdown`, `Initialize`, `Disconnect`) | 503 `The command list of the tool is not known yet` |
| `params` of `OpenProject` or `InitProbing` has `waferOrientation` or `probeCardOrientation` (also `null`): the agent adds them (#433, [§8](#8-the-setup-and-the-alignment)) | 400 `<parameter> comes from the machine record: do not send it` |

Without `requestId` the agent makes one (a UUID). The agent does not check the parameters of a tool command: the tool
does, and its 400 comes back. `RestartTool` takes no parameter, checked after the requirement checks with the tool's
text: `400 Unknown parameter '<name>' for RestartTool`. `user` and `waferAgentName` are ignored, as the tool ignores
them.

**The requirement checks**: the `requires` of the command, in their order; the first that fails is the reply. A check
that needs no `await` runs at once, so nothing changes between `session`, `toolRunning` and `idle`.

| Key | Fails with |
|---|---|
| `user` | 401 `ExecuteCommand needs a user: send the header svt_userId` (no header; the session messages say their own type); 401 `The header svt_userId must be a positive integer` (not a positive integer in plain decimal form up to 2147483647, `^[1-9][0-9]{0,9}$`: an empty value, `0`, `-1`, `1.5`, `01`, `abc`); 401 `Unknown user: <id>` (the DB agent has no such user); 503 `The DB agent does not answer: the user <id> cannot be checked` (no reply, for a user that was never read; one read before counts as it was) |
| `role` (#432) | 403 `User <id> is switched off` (`isActive` false, whatever the role); 403 `<what> needs the role <level>; user <id> has the role <role>: ask a user with the role <level> or higher` (`<what>` the command or the message type, `<level>` its level; the next step since the review of #464) |
| `session` (#432, #459) | It reads nothing: the session of the state and the `sessionId` of the request, by the table of [§7](#7-the-sessions). 423 `<what> needs a session: take control first (OpenSession)` (none is open); 423 `The machine is held by <name> (<process>) since <time>` (another user's: `<name>` the owner's name, or `user <id>` while the agent cannot read it, `<time>` its `openedAt`); 423 `Session <id> is not the open session: the machine is held by <name> (<process>) since <time>` (the sender's own session, another id); 423 `The machine is held by <name> (<process>) since <time>: a request for that session carries its sessionId. To work by hand, take it over (TakeOverSession)` (the sender's exclusive session, no id). After a take-over, the old owner's next command gets the second text when another user took over; when the same user took over, a request with the old id gets the third, and a manual request in the new exclusive session the fourth |
| `toolRunning` | 503 `The tool is not running`; after an end of the tool `The tool is not running (it ended: <exit> at <time>): wait until it runs again` |
| `idle` | 409 `<what> is running since <time>: wait for it to end`. It takes the operation slot in the same step; a check after it that fails frees it |
| `machineRecord` (no command since #464; the function `Connect`, [§9](#9-the-functions)) | a read of the DB now (`GetWpMachineOperatingData`), not the copy of the state; its answer changes the state as the periodic read does. 404 `The DB has no WP machine named <name>`; 503 `The DB agent does not answer: <reason>` (no reply); 503 `The DB agent answered <status>: <message>` (another status); 409 `The record of <name> has no address` (`hostName` empty after trimming, or a port that is not 1 to 65535) |
| `noOldAgent` (every command with `changesMachine`, and the functions; #431) | It sends nothing: it reads the state and what the consumer of heartbeats knows, in this order: 409 `An old WPAgent listener runs for <name> (heartbeat <n> s ago): stop it first` (`oldAgent.active`: a heartbeat for this machine in the last 10 s); met when the broker has no topic `svt.wp-agent.heartbeat`; 503 `The agent cannot tell yet whether an old WPAgent runs: try again in <n> s` while the consumer of heartbeats has been in its group for less than 6 s, or is not in it (`<n>` is the rest of the 6 s, or 6); else met. Which heartbeat is for this machine, and the consumer: [architecture](architecture.md#the-old-wpagent) |
| `connected` | 503 `Not connected to the machine: connect first (Connect)` (#464: the text names the function) |
| `waferLoaded` (`InitProbing`, `AlignWafer`, `MoveChuckRowColumn`, `MoveChuckContact`; #433) | It reads the `setup` of the state: 503 `The setup of <name> is not known: the DB agent does not answer` (`setup` null: the DB was never read); 409 `No wafer is recorded as loaded on <name>: record it first (SetLoadedWafer)`; 409 `The loaded wafer of <name> has no load record: record it again (SetLoadedWafer)` (`setup.wafer.loadId` null: a wafer put on the record by hand or by old data; an alignment cannot be recorded for it) |
| `aligned` (`MoveChuckRowColumn`; #433) | 409 `The loaded wafer is not aligned: align it first (AlignLoadedWafer)` (`alignment` of the state null: no alignment recorded for the current load; #464: the text names the function) |

So for one command the order is 401 before 403 before 423 before 503 (`toolRunning`) before 409 (`idle`). Which commands
need `waferLoaded` and `aligned` is one table, `svt-wp-agent-next-command-rules.ts` (`SVT_WP_AGENT_NEXT_NEEDS_WAFER`,
`SVT_WP_AGENT_NEXT_NEEDS_ALIGNMENT`); the run on the machine (#438) may change it. **Every key has a check** (#433): a key
of a `requires` list without one never passes (the request is 500 `Unexpected error while processing <type>`), and the
agent says so at its start, as an error in its log.

**The run** of every command but `RestartTool` (it holds the slot that `idle` took):

1. `operation` is `{ requestId, command, userId, startedAt, progress: null }`: one event.
2. When a read of the agent's own (below) waits for the tool, the command waits for it, at most until that read is
   30 s old. Then: 503 `The machine does not answer (a read waits since <time>): wait, or send RestartTool`, and the
   command was never sent. When the tool ended meanwhile: the 503 of `toolRunning`, never sent either.
3. The request goes to the tool, with the orientations of the setup for `OpenProject` and `InitProbing` (#433,
   [§8](#8-the-setup-and-the-alignment); `setup` null: 503 before anything is sent). A `progress` event `{ step, of,
   what }` sets `operation.progress` (`what` null when the tool gives none): one event each.
4. A `Success` with `data.facts`: they become `facts`, with `readAt` now and `after` the command, in the keys of the
   contract. After a `Success` of `OpenProject` or `InitProbing` with `orientationChecked: false`: the warning of the
   orientation; after an alignment: its record in the DB, which the slot waits for (#433, [§8](#8-the-setup-and-the-alignment)).
5. The slot is free: `operation` null and `lastResult { requestId, command, userId, status, code, message, warnings,
   finishedAt }` (and the alignment that was recorded) in one event. `message` is the `data.message` of a `Success`, or
   the text of the error; `warnings` are those of the reply.
6. The reply: a `Success` with the tool's `data`; an `Error` of the tool with its code and message and the status of
   that code (400, 404, 409, 500, 503 pass through; any other code is 500 `UnexpectedError`).
7. After an `Error` with 409, 500 or 503 of a command with `needsConnection`, while connected: one `ShowStatus` as a
   read of the agent's own, whose facts become the copy (`after: ShowStatus`); the reply does not wait for it. After a
   400 or 404 nothing ran: no read.

Nothing is retried. A second command while one runs gets the 409 of `idle`; it is not queued. When the tool ends during
the command: 503 `The tool ended during <command>: the machine may have carried it out. Read the state (GetState)
before you send it again.` (the slot is free, and the tool is started again by #429's schedule); when `RestartTool` ended
it: 503 `The tool was restarted during <command>: ...` with the same end. An error that the agent did not expect is 500
`Unexpected error while processing ExecuteCommand`, with `lastResult`.

**The agent command** (one since #464: `Initialize` and `Disconnect` are the functions `Connect` and `Disconnect`,
[§9](#9-the-functions), which keep their code):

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
  is connected and no session is open. It sends nothing to SENTIO; the tool closes a dead connection, and its `status`
  event makes the state say `connected: false` with `The connection to the machine was lost`.
- **The read during a session** (#432, A14): while a session is open, the tool is connected and no command runs, the
  agent reads the machine (`ShowStatus`, `after: ShowStatus`) when its copy of the facts is older than
  `SVT_WP_AGENT_NEXT_MACHINE_READ_MS` (5000 by default); it looks once a second. A read that failed (it changes nothing
  but what the tool reports; a lost connection shows through the `status` event) is tried again after that period,
  not every second. It takes the place of the check of the connection while a session is open. Without a session the
  agent never reads the machine by itself (but after a failed command).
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
in flight. A request that is in the tool then and connects after it (the `Initialize` of a `Connect`) is followed by
`Disconnect` at its end. One `Disconnect` at a time; none once the stop of the tool began (its `Shutdown`, or the end of its input after the
command in flight, gives the machine back).

## 7. The sessions

A session holds the machine (A10; #432): one open session per machine, in the DB (`WpAgentSession`, written with
`OpenWpAgentSession` and `CloseWpAgentSession` of the DB agent), with an owner and a `process`, and no time limit. A
command that changes the machine (`session` in its `requires`) needs the sender's open session. A session is not the
connection: opening or closing one connects and disconnects nothing. The code is `src/modules/sessions/`
([architecture](architecture.md#the-sessions)), the rules of #459 `src/modules/commands/svt-wp-agent-next-session-rules.ts`
(shared with the mock agent).

**Manual and exclusive sessions** (#459). A session of the process `Manual` (the default) is shared: every client of
its owner (two tabs of the page, a script by hand) works in it without an id. A session of any other process is
exclusive: it is one program's, and a request for it carries its id (`sessionId`, the `id` of the reply of
`OpenSession` or `TakeOverSession`) in `ExecuteCommand`, `SetLoadedWafer`, `SetInstalledProbeCard` and `CloseSession`.
The process is compared exactly after trimming: `manual` is exclusive. A request without `sessionId` is a manual one.
The id is not a secret (every state event shows it): it keeps a program and a person of the same user from mixing their
requests, not one user from another. **The check `session`**:

| The machine has | The request | Result |
|---|---|---|
| no open session | anything | 423 `<what> needs a session: take control first (OpenSession)` |
| another user's session | anything | 423 `The machine is held by <name> (<process>) since <time>` |
| the sender's manual session | no `sessionId` | passes |
| the sender's session | its id | passes (manual or exclusive) |
| the sender's session | another id | 423 `Session <id> is not the open session: the machine is held by <name> (<process>) since <time>` |
| the sender's exclusive session | no `sessionId` | 423 `The machine is held by <name> (<process>) since <time>: a request for that session carries its sessionId. To work by hand, take it over (TakeOverSession)` |

The writes to the DB agent (the setup, the close, the record of an alignment) carry the id of the session of the state:
the one that the check let the request into.

**The session in the state** is what the DB says: the last read that was answered, or the agent's own last write (the
agent is the only writer of the sessions of its machine). A write is a state event at once.

**The checks of the three messages**, in this order: `process` (`OpenSession`, `TakeOverSession`: a text of 1 to 50
characters after trimming, `Manual` when absent; else 400 `process must be a text of 1 to 50 characters`), or
`sessionId` (`CloseSession`: the 400 of [§6](#6-executecommand)), then `user` and `role` (and `idle` for
`TakeOverSession`) with the texts of [§6](#6-executecommand), then:

| What | Reply |
|---|---|
| the session of the last run is being closed (below) | 503 `The agent is closing the session of its last run: try again` |
| the machine was never read from the DB (also: not since the instance became active again after it gave the machine up, below), or the last read failed (the DB agent is away) | 503 `The DB agent does not answer: <reason>` (`<reason>` the text of the failed read, or `the machine was not read from the DB yet`); 503 `The DB agent answered <status>: <message>` when it answered another status |
| the last read found no record of the machine (`OpenSession`, `TakeOverSession`) | 404 `The DB has no WP machine named <name>` |

So while the DB agent is away the three messages answer 503 (also `OpenSession` of another user), and the commands
inside a session that is open keep running: the check `session` uses the session of the state.

**`OpenSession { process? }`**, role `User`, by the session of the state:

| The machine has | Result |
|---|---|
| no open session | `OpenWpAgentSession { wpMachineId, process }` with the sender's header; reply `{ session }` |
| the sender's manual session, and `process` is `Manual` | reply `{ session }`, the session as it is: nothing is written (a second client of the same person) |
| the sender's session in any other case (an exclusive one, or a manual one and another `process`) | 423 `The machine is held by <name> (<process>) since <time>: wait until that session is closed, or take it over (TakeOverSession)` |
| another user's session | 423 `The machine is held by <name> (<process>) since <time>` |

When the DB agent refuses the open (a session was opened in the same moment), the agent reads the DB again and answers
by the table once more (a second refusal: 503 `The DB agent answered <status>: <message>`). No reply: 503 `The DB
agent does not answer: <reason>`.

**`TakeOverSession { process? }`**, role `User`, and `Expert` for the session of another user (#459; the role is checked
against the session of the state in the same step as `idle`), not while a command runs (`idle`, 409: the command of the
old owner ends first):

| The machine has | Result |
|---|---|
| no open session | as `OpenSession` |
| the sender's manual session, and `process` is `Manual` | reply `{ session }`, nothing is written |
| the sender's session in any other case | a take-over, as below: a new session with a new id (the person takes the machine from their own program; the program's next request with the old id gets 423) |
| another user's session (role `Expert` or higher; else 403 `TakeOverSession needs the role Expert; user <id> has the role <role>: ask a user with the role Expert or higher`) | `OpenWpAgentSession { wpMachineId, process, takeOver: true }` with the sender's header: the DB closes the old one (`TakenOver`, `closedByUserId` the sender) and opens the new one in one step; reply `{ session }`, the new one |

When the DB agent refuses the open and the second look finds the session of another user, the role `Expert` is checked
again before anything is written (403 as above).

**A new session** (both messages): the state has it at once (one event); then the agent reads
`GetWpMachineOperatingData` once and puts the session, the setup and the alignment of that read into the state (until
now anybody could change the setup, and the copy can be one period old; from here on the guard of #427 keeps them
true); then, when the tool is connected, it reads the machine (`ShowStatus`) and waits for it at most 5 s (a SENTIO
that does not answer keeps the tool waiting up to 900 s; the facts go into the state when they come); then it answers.
A failure of either read does not fail the message.

**`CloseSession { sessionId? }`**, role `User`: no session is open: 409 `No session is open`; another user's: 423 `The
machine is held by <name> (<process>) since <time>` (they take it over first); the sender's own: the table of the check
`session` above (a manual session closes with no id or its id, an exclusive one with its id only); then `idle` (409 while
a command runs). Then
`CloseWpAgentSession { wpMachineId, sessionId, reason: 'Closed' }` with the sender's header; reply `{ session }`, the
closed one; the state shows none. The connection stays as it is. When the DB agent refuses (the session was closed in
the DB meanwhile), the agent reads the DB again and answers 409 or 423 by what it says.

**The machine is held while a session changes**: `CloseSession` and `TakeOverSession` take the operation slot when
their checks have passed (no `await` between the last check and the slot), and free it when the DB agent has answered
(for a new session, after the read of the DB that follows). They set no `operation`; `unmet` has `idle`. A command
meanwhile gets 409 `<type> is running since <time>: wait for it to end`; after a take-over the old owner's command gets
the 423 of `session`. `OpenSession` takes no slot.

**A user who was switched off while holding the machine**: the owner's commands and `CloseSession` get 403 (`role`
comes first), the session stays open, and a user with the role `Expert` or higher ends it with a take-over.

**A stop or a restart of the agent closes the session** (A10): whoever held the machine takes control again, because
the agent no longer knows what was running; and an open session with no agent behind it would make the guard of #427
refuse every setup write of the old WPAgent and of today's WP machines page.

- **A clean stop** (the shutdown hook; `docker stop`, Ctrl+C): after the consumer of requests has stopped and before the
  tool and the client of the DB agent stop, the agent closes its open session with `CloseWpAgentSession { wpMachineId,
  sessionId, reason: 'AgentRestart' }` and no header (`closedByUserId` null). A session message that writes is let end
  first. It waits at most 3 s in all, and logs a failure. Only an instance that kept the machine closes anything.
- **After a crash**: when the instance becomes active (for a single instance, at its start), the first read of the DB
  that is answered shows the session that was left open, one that this run did not open. The agent closes it the same
  way (no header), and again with every read until it worked; meanwhile the state shows no session, and the three
  messages answer 503 `The agent is closing the session of its last run: try again`. A session that the agent opened in
  this run is never closed this way, also not after a return within 30 s of its consumer of requests (#431).
- **Two agents with one machine name**: only the active one closes. A standby instance closes nothing and reads nothing;
  when it becomes active (the other one ended), the other one's session is a session of the last run. An instance that
  becomes active again after it gave the machine up (standby, or not active again within 30 s) drops the session that
  its state had: until a read of the DB is answered, the state shows no session, commands get the 423 of `session`, and
  the three messages answer 503 `The DB agent does not answer: the machine was not read from the DB yet`. A session
  that this run opened and that is still open then comes back with that read.
- **An agent that crashed and is not started again leaves its session open.** Start it again (its start closes the
  session), or close the session in the DB agent by hand: send `CloseWpAgentSession` to the DB agent (topic
  `svt.db-agent.request`, as any request of the DB agent, `DbAgentNext/docs/messages.md`) with the data
  `{ "wpMachineId": <machine.id>, "sessionId": <session.id>, "reason": "AgentRestart" }`, the two ids from
  `GetWpMachineOperatingData { "wpMachineName": "<name>" }` (or from the last state event of the agent). Then
  `GetWpMachineOperatingData` shows `session: null`.

## 8. The setup and the alignment

What is on the machine and whether the wafer is aligned (A11 to A13; #433): the loaded wafer and the installed probe
card of the machine record (`setup` of the state), and the alignment of the current load of the wafer (`alignment`). The
code is `src/modules/setup/` (the two messages) and `src/modules/commands/pipeline/` (the checks, the orientations and
the record of the alignments; [architecture](architecture.md#the-setup-and-the-alignment)).

**`SetLoadedWafer { waferId, orientation }`**, role `User`: records that a person loaded a wafer by hand (`waferId` an
integer) or took it out (`null`; the orientation is then ignored). **`SetInstalledProbeCard { probeCardId,
orientation }`**, role `Expert`: the same for the probe card; `null` removes it (also when none is installed: a
`Success`); its orientation may be `null`, also with a probe card. In both, the key `orientation` is required (its value
may be `null`), as the contract and the types of `Shared/` say. Neither sends anything to the machine. Their checks, in
this order:

| What | Reply |
|---|---|
| `waferId` (`probeCardId`) is not an integer or `null` (also a missing key) | 400 `waferId must be an integer, or null` (`probeCardId must be ...`) |
| `orientation` is not a text or `null` (also a missing key) | 400 `orientation must be a text (North, East, South or West), or null` |
| `SetLoadedWafer`: a wafer without an orientation (`null`, or blank) | 400 `orientation is required with a wafer: North, East, South or West` |
| `sessionId` (#459): given, and not an integer from 1 to 2147483647 (`null` counts as none) | 400 `sessionId must be a positive integer: the id of the session that OpenSession gave` |
| `user`, `role`, `session`, `idle` | the texts of [§6](#6-executecommand) (`session` by the table of [§7](#7-the-sessions): an exclusive session needs its id); `idle` takes the operation slot |
| the DB was never read, or the last read failed; the last read found no record | the 503 and the 404 of the session messages ([§7](#7-the-sessions)) |
| the instance is not active any more (#431) | 503 `This agent instance does not serve <name> at this moment: send the command again in a few seconds` |

The values (the ids, the orientation: `North`, `East`, `South`, `West` of the enum `waferMapOrientation`) are the DB
agent's to check. **The write**: `UpdateWpMachineLoadedWafer { wpMachineId, loadedWaferId, loadedWaferOrientation,
sessionId }` or `UpdateWpMachineInstalledProbeCard { wpMachineId, installedProbeCardId, installedProbeCardOrientation,
sessionId }` (the orientation `null` without an id), with the sender's `svt_userId` and the id of the session of the
state, the one that the check `session` let the request into (the guard of #427). Its answer:

| Answer of the DB agent | Reply |
|---|---|
| `Success` | below |
| `BadRequest` | 400 with its text: `Wafer <id> does not exist`, `<value> is not a value of the waferMapOrientation enum`, `No wafer is loaded in wafer probe machine <id>`, `Probe card <id> does not exist`, or a refusal of the guard (`Session <n> is not the open session of wafer probe machine <id>`) |
| `NotFound` | 404 with its text (`Wafer probe machine <id> not found`) |
| another status | 500 `The DB agent answered <status>: <message>` |
| no answer | 503 `The DB agent does not answer: <reason>` |

**After a `Success`** the agent reads `GetWpMachineOperatingData` and puts the setup and the alignment (with the
session and the machine) into the state: one event. A load is a new load row with a new load id, also for the same
wafer, so the alignment of the load before is left behind: `alignment` is `null` at once (a person records a wafer again
only after touching it). `SetLoadedWafer` also forgets a remembered `AlignWafer` (below), also when its write gets no
answer (the DB agent may have written the load all the same). The reply is `{ setup,
alignment }` (`{ setup }` for the probe card) as the state has it. **When that read fails** although the write was done,
the reply is still a `Success`, with the setup of the write's reply (a wafer's `loadId` is `null`: that reply has none)
and, for a wafer, `alignment: null`; the state shows the same (`waferLoaded` then says `The loaded wafer of <name> has no
load record`), and the next periodic read completes it. The slot is held from `idle` until here, so no command starts
with the setup of before; `unmet` has `idle`, and a command meanwhile gets 409 `<type> is running since <time>: wait for
it to end`.

**The orientations of `OpenProject` and `InitProbing`** (A13). The command list shows the two commands without
`waferOrientation` and `probeCardOrientation`; a caller that sends one gets 400 ([§6](#6-executecommand)). Before the
command goes to the tool, the agent adds `waferOrientation` when the state has a loaded wafer with an orientation, and
`probeCardOrientation` when it has a probe card with one; with one or both missing it adds what it has. The tool compares
them with the project name only when it has both and the name names an orientation
(`WPTool/wptool/checks/orientation.py`); a mismatch is its 400, with its text. The values are those of `setup` in the
state: during a session nobody else can change them (the guard of #427), the agent reads them when a session opens
(#432), and its own writes update the state at once. `setup` null (the DB was never read): 503 `The setup of <name> is
not known: the DB agent does not answer`. **The warning follows the result, not the request**: when the tool reports
`orientationChecked: false`, `warnings` gets `The orientation was not checked: <reason>`, the reason
`the wafer orientation is not recorded`; else `the probe card orientation is not recorded`; else (both were sent)
`the project name names no orientation`.

**The checks `waferLoaded` and `aligned`** are in [§6](#6-executecommand): no alignment and no contact without a recorded
wafer that has a load record; no move to a die before the wafer is aligned. `unmet` of the state follows the same rules
([§4](#4-the-state-event)).

**The alignment record** (A12): one row of `WpAgentWaferAlignment` through the DB agent, `AddWpAgentWaferAlignment {
wpMachineId, sessionId, projectName, alignmentProject, alignDieCol, alignDieRow }` with the sender's `svt_userId`:

- **after a successful `InitProbing`**: from the `data` of the tool's reply: `projectName`, `alignmentProject`,
  `alignDie.col`, `alignDie.row`;
- **after a successful `FindHome` that follows a successful `AlignWafer` for the same load**. By hand the order is
  `OpenProject` of the alignment project, `AlignWafer`, `OpenProject` of the work project, `FindHome`, so the two names
  come from two replies. Of a successful `AlignWafer` the agent remembers, in memory only, the load id, the die (its
  parameters `align_die_col`, `align_die_row`) and `facts.projectName` of its reply. After the `FindHome`,
  `alignmentProject` is the remembered name and `projectName` is `facts.projectName` of the `FindHome` reply. When one of
  the two is null or empty, nothing is sent, and the reply gets the warning `The alignment was not recorded: SENTIO did
  not report the open project. Align the wafer again (AlignLoadedWafer).` (#464: the text names the function). The agent forgets the `AlignWafer` when the load changes (a
  `SetLoadedWafer`, or another load id in the state at the `FindHome`), when an `AlignWafer` fails (an `Error` of the tool,
  or the end of the tool during it), after an `InitProbing` whatever its outcome (it aligns again with its own die and
  project, so a `FindHome` after it must not record those of the older `AlignWafer`), and when it restarts. Without it,
  `FindHome` records nothing. A second `FindHome` after the same `AlignWafer` records one more row (the ticket's rule).

**The write is part of the operation**: the slot is freed and `lastResult` set after the DB agent has answered or its
wait (`SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`) has ended, so no `SetLoadedWafer` can come between an alignment and its
record. After the write the alignment of the reply is in the state, in the event of `lastResult`. **When the write
fails** (no answer, or a refusal of the DB agent: the guard, no load record), the command stays a `Success`, because
the machine did align; `alignment` of the state stays as it was (what the DB has: `null` for the first alignment of a
load, the earlier row for a later one; the next read corrects it when the write arrived late after all). The reply gets
`The alignment was not recorded: <reason>.` (the text of the DB agent, `The DB agent answered <status>: <message>`, or
why there was no answer) and, only when the state has no alignment for this load, `The wafer counts as not aligned: run
the alignment again.` The warnings of the reply are also the `warnings` of `lastResult`, so that they reach a person
whose command took longer than the BFF waits (`InitProbing` takes minutes on a prober). Nothing else resets or changes
an alignment; a new load leaves it behind by itself.

**What "aligned" means**: an alignment was recorded for this load. It does not mean that SENTIO is aligned now: after a
restart of the agent or of the machine, and after a later alignment that failed, the row of the DB is still what the
agent shows (state decision 9). The agent does not try to find out whether SENTIO still has it. On the `AlignWafer`
path the project names are in SENTIO's form (`facts.projectName`); on the `InitProbing` path as the caller wrote them
(the tool takes the spaces around them away).

The mock agent (#441, [mock.md](mock.md)) answers all eight messages and the functions the same way, with a simulated
machine.

## 9. The functions

Requests in the terms of the work (#462): "connect", "move the chuck away", "align the loaded wafer". Each is its own
message type, also when it is one command of the tool. The caller gives only what a person must decide; the agent takes
the rest from the DB and from its state, checks it, and sends the tool the right command with the right data.
`ExecuteCommand` stays for raw commands, for an `Expert` and a `Developer` (#464, [§3](#3-getcommands)): what a `User`
does is a function. The code is `src/modules/functions/` and its handlers `handlers/functions/`;
the run is the pipeline of the commands, by its second way in
([architecture](architecture.md#the-run-of-a-command)). The mock agent answers the functions by the same table and
the same rules ([mock.md](mock.md)).

**The table** is `EPIC_WP_AGENT_FUNCTIONS` of `Shared/svt-ts-types` (`main/src/wp-agent/rules/`): for each function its
level, its keys, its `requires` in their order, its hints, which project must be open, whether it moves the chuck and
whether it takes long, and a one-line summary. It is the one place for the agent, the mock agent and the page. The
roles are the owner's of 2026-12-11: a `User` connects and disconnects, and moves the chuck away to load or unload by
hand; an `Expert` also aligns the wafer and moves the chuck on it. `user` and `role` come first in every `requires`.

| Function | Level | `requires` after `user`, `role` | Open project | The tool gets |
|---|---|---|---|---|
| `Connect { force? }` | `User` | `session`, `toolRunning`, `idle`, `machineRecord`, `noOldAgent` | | `Initialize { address, port, force }`, with the address and the port of the record read now |
| `Disconnect` | `User` | `session`, `toolRunning`, `idle`, `noOldAgent` | | `Disconnect` |
| `MoveChuckToSeparation` | `User` | `session`, `toolRunning`, `idle`, `noOldAgent`, `connected` | any | `MoveChuckSeparation` |
| `MoveChuckToOffAxis` | `User` | the same | any | `MoveChuckOffAxis` |
| `MoveChuckToSafePosition` | `User` | the same | any | `MoveChuckSafePosition` |
| `AlignLoadedWafer { wpProjectId }` | `Expert` | the same, and `waferLoaded` | | `InitProbing` with everything filled in (below) |
| `MoveChuckToProbingArea` | `Expert` | the same as the moves, and `waferLoaded`, `aligned` | alignment | `MoveChuckWide` |
| `MoveToDie { col, row }` or `{ label }` | `Expert` | the same | alignment (the tool checks it) | `MoveChuckRowColumn` with `projectName` of the alignment |
| `Contact` | `Expert` | the same | alignment | `MoveChuckContact` |

Hints: `separation` on `MoveChuckToOffAxis`, `MoveChuckToSafePosition`, `MoveChuckToProbingArea` and `MoveToDie` (the
tool's separation check); `probingArea` on `Contact`; `openProject` on every function with an open project. `Disconnect`
has `noOldAgent` (A16: it changes the machine), as the agent command `Disconnect` had it until #464 (#462 left it out of
its table; [progress.md](poc/progress.md)). `Contact` needs the alignment; the raw `MoveChuckContact` only a recorded
wafer.

**The frame.** `data` has `wpMachineName`, optionally `requestId` and `sessionId`, and the keys of the function. In
this order:

| What | Reply |
|---|---|
| a key that is not one of these (also `user`, which the tool ignores) | 400 `Unknown parameter '<name>' for <Function>` (the first one) |
| `Connect`: `force` is not a boolean, nor `true`/`false`, `1`/`0`, `yes`/`no` as text (`null` or absent: false) | 400 `Invalid type for 'force': expected boolean` |
| `AlignLoadedWafer`: `wpProjectId` is not a JSON integer from 1 to 2147483647 (also absent) | 400 `wpProjectId must be a positive integer: the id of a WP project` |
| `MoveToDie`: not `col` and `row` (both integers) without `label`, nor a `label` (a text that is not blank) without `col` and `row` | 400 `MoveToDie takes col and row, or a label` |
| `sessionId`, `requestId` | the rows of [§6](#6-executecommand); the `requestId` is taken here, in one store with `ExecuteCommand` |
| the `requires` of the function | the texts of [§6](#6-executecommand), with the name of the function as `<what>` and `<type>` |

The reply is `<Function>Reply` with `{ requestId, result, warnings }`: `result` is the `data` of the tool's reply,
`warnings` a list of texts.

**The run** is that of a command of `ExecuteCommand` ([§6](#6-executecommand)): `operation` and `lastResult` with the
name of the function as `command`, the wait for a read of the agent's own, the `progress` events, the facts of the reply
(`after` the function), the read after a 409, 500 or 503 (every function but `Connect` and `Disconnect`), the record of
an alignment, nothing while the instance is not active.

**`Connect` and `Disconnect`** are the only way to connect and to give the machine back since #464 (the agent commands
`Initialize` and `Disconnect` of `ExecuteCommand` had this code; they are unknown commands now, 404):

- **`Connect { force? }`**: sends the tool `Initialize { address, port, force }` with the `hostName` (trimmed) and
  `connectionPort` of the record that `machineRecord` read now. After a `Success`: `connection` is `{ connected: true,
  address, port }` as sent (also on the simulator, whose tool reports `mock:0`; `data.machine` of the reply is only
  logged when it differs), `since` now (kept when the tool was connected to the same address and port and `force` is
  false: nothing changed), `addressChanged` false, `lastError` null; the facts of the reply become the copy. The
  `status` event of the tool comes after the reply: the state does not wait for it. After an `Error` while not
  connected: `lastError` is its message, except that a warning that SENTIO may be left in remote mode stays.
- **`Disconnect`**: sends the tool `Disconnect`. After a `Success`: not connected, `lastError` as it was. No facts.

**The open project** (the owner's decision 4: no chuck move without an open project, because the project holds the
heights of the chuck). A function with "any" or "alignment" moves nothing unless SENTIO has a project open at that
moment. The tool does not check this, so the agent reads the machine itself: when the checks have passed, the slot is
held and `operation` is set, it sends the tool one `ShowStatus`; the facts of its reply go into the state (`after:
ShowStatus`), and `projectName` of those facts decides, never an older copy:

| The read says | Reply |
|---|---|
| the read failed (an `Error` of the tool, or the tool ended), or `projectName` is not a text (its query failed: the reason is its error in `facts.errors`, or an earlier one; without one `SENTIO did not report it`) | 503 `The open project could not be read from the machine: <reason>. Nothing was moved` |
| `projectName` is empty: no project is open | 409 `No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning the wafer (AlignLoadedWafer)` |
| "alignment": another project than `alignment.projectName` of the state | 409 `The machine has the project <open> open, not <aligned>, the project of the recorded alignment: align the wafer again (AlignLoadedWafer)` |
| else | the move is sent |

Two names are the same project by the rule of the tool (`WPTool/wptool/checks/project.py`): trimmed, without case,
and a `.trex` at the end of SENTIO's answer dropped (`svtWpAgentNextSameProject`). Each refusal ends the operation: the
slot is free and `lastResult` is set. `MoveToDie` needs no read of the agent's: it sends `projectName`, and the tool
compares it with the open project right before it moves (its 409 passes through). `AlignLoadedWafer` needs no open
project: `InitProbing` opens it. This is the first refusal of the agent on a fact of the machine; it reads the machine
at that moment, so the reason of A8 (a copy can be stale) holds.

**`AlignLoadedWafer { wpProjectId }`.** After the checks, with the slot held and `operation` set, the agent reads from
the DB agent, without a header, each with the wait of `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`: the project
(`GetAllWaferProbeProjects` with the filter `ids: [wpProjectId]`), then the loaded wafer (`GetAllWafers` with the filter
`ids: [setup.wafer.id]`). No answer: 503 `The DB agent does not answer: <reason>`; another status: 503 `The DB agent
answered <status>: <message>`; data that cannot be read: 503 `The DB agent sent data that the agent cannot read`. (A
record of the machine that a read of the DB took away since the checks: 404 `The DB has no record of the WP machine
<name> any more: nothing was sent. Check the machine in the DB, then align again`, before the reads.) Then the first of
these that applies (`svtWpAgentNextAlignmentFit`):

| What | Reply |
|---|---|
| the DB has no such project | 404 `The DB has no WP project <id>` |
| the project is of another machine (`wpMachineId` is not `machine.id` of the state) | 409 `The project <name> is of another machine: pick a project of <machine>` |
| the DB has no such wafer | 409 `The loaded wafer <id> is not in the DB: record the wafer again (SetLoadedWafer)` |
| `waferTypeId` of the project is not that of the wafer | 409 `The project <name> is for another wafer type than the loaded wafer: pick a project of its wafer type` |
| `orientation` of the project is not `setup.wafer.orientation` (compared exactly; a project or a wafer with none never fits, and shows as `none`) | 409 `The project <name> is for the orientation <a>; the loaded wafer is recorded with <b>: pick a project of that orientation, or record the wafer again (SetLoadedWafer)` |
| `alignmentDie` is not a die (`parseEpicWpDie` of #461; `null` shows as `""`) | 409 `The project <name> has no valid alignment die ("<value>"): correct the project (col,row)` |
| `alignmentProjectName` is empty | 409 `The project <name> has no alignment project: set it in the project` |

Each of these ends the operation with `lastResult`. Then the tool gets `InitProbing { projectName: <name of the
project>, alignmentProject: <alignmentProjectName>, align_die_col, align_die_row }` with the two orientations of the
setup added as for the raw `InitProbing` ([§8](#8-the-setup-and-the-alignment)); its `progress` events pass through.
After a `Success` the alignment is recorded as for the raw `InitProbing`, with the same warnings: the record knows a run
by the tool command that it sent. Neither read is kept: the next call reads again, so a corrected project counts at
once.

**`MoveToDie`.** The tool gets `MoveChuckRowColumn` with the keys of the request (`col` and `row`, or `label`) and
`projectName: alignment.projectName` of the state. The tool turns a label into a die with the map of that project, and
refuses (409) when SENTIO has another project open.

## 10. Known limits

- A request produced while no agent of its machine runs, or in the moment of a restart or of a change of the group
  (a second instance joining or leaving), gets no reply: its sender times out.
- Two instances with one machine name are a mistake of configuration: one serves, the other waits and says so.
- The guard against the old WPAgent (`noOldAgent`) sees an old listener on the same broker only. One that runs for the
  machine on another broker (the production broker, seen from the dev stack or from a laptop) is not seen: that stays a
  rule for people (#434, #438).
- For the first 6 s after its consumer of heartbeats joined its group (the first activation, a crash of that consumer,
  a return after more than 30 s without the partition), `Connect` and the commands that change the machine get the
  503 of `noOldAgent` on a broker that has the topic of the heartbeats.
- The correlation ids that the agent took live in the memory of its run: a second copy of a request (a sender's
  producer that sent again) that reaches the topic only after a restart of the agent, or after the partition went to
  another instance, is run there. The producer of a sender sends again within seconds, so this needs a restart in
  exactly that moment.
- A session that a crashed agent left open stays open until that agent starts again, or until somebody closes it in
  the DB agent by hand ([§7](#7-the-sessions)). A session has no time limit and never ends by itself.
- The id of an exclusive session is not a secret (#459): every state event shows it. It keeps a program and a person of
  the same user apart; it is no lock against a client that sends it on purpose.
- An exclusive session is not alone on the machine: a command that needs no session (`ShowStatus`, and every command
  with no `session` in its `requires`) runs for any client of any user, and takes the operation slot while it runs; the
  program's command meanwhile gets the 409 of `idle`.
- "Aligned" is what the DB recorded for the load ([§8](#8-the-setup-and-the-alignment)), not what SENTIO has now; and the
  `AlignWafer` that a `FindHome` completes lives in the memory of one run (a restart between the two records nothing).
- The read of the open project before a move (#462, [§9](#9-the-functions)) is one more `ShowStatus` before each such
  function: SENTIO goes into remote mode for it, and the function waits for its reply as long as the tool waits for
  SENTIO.
- The first read of the DB at the start: the consumer of requests and the client of the DB agent join their groups at
  the same time. When the instance becomes active before the client can send, that read fails with
  `The DB client is not ready` (one state event says so), and the agent reads again as soon as the client can send.
