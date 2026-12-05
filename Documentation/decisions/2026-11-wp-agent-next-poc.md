# 2026-11: the WPAgentNext proof of concept

**Decided 2026-11-29.** A new agent for the wafer prober, WPAgentNext, written in NestJS and built side by side with WPAgent on top of the WP tool. The feature is [#425](https://github.com/SVT-WP2/SVTSW/issues/425) with its sub-issues. Who works on a ticket starts at [WPAgentNext/docs/poc](../../WPAgentNext/docs/poc/README.md). The design it follows: [2026-11-wp-state](2026-11-wp-state.md). The tool it builds on: [2026-11-wp-tool-phase-1](2026-11-wp-tool-phase-1.md).

## Goal

A proof of concept of **WPAgentNext**: a new agent for the wafer prober, written in NestJS, that runs next to today's WPAgent. It starts the command-line tool `wptool` (#405) as a child process and adds what the tool leaves out on purpose: Kafka, users and roles, sessions, the DB, and a live view of the machine for the UI. It follows the design of [2026-11-wp-state](2026-11-wp-state.md).

The proof of concept is done when a person can drive a wafer prober from a page of the UI through the new agent, and the agent keeps running whatever happens to a command or to the machine.

## Acceptance criteria

1. WPAgentNext runs as a service: one container per WP machine.
2. It survives any command error, and a shutdown or a restart of the WP machine: it never stops, it says what happened, and a person can connect again without restarting it.
3. It has its own Kafka layer: its own topics and its own contract, apart from WPAgent's.
4. The UI has a page for each WP machine with:
   - the current state of the machine and of the agent;
   - every command that the agent offers, with a form for its parameters;
   - recording a loaded or unloaded wafer, and an installed or removed probe card;
   - the session that holds the machine now, and taking it over;
   - the session rules for commands that a person sends by hand.
5. The user is the one of [2026-11-users-and-roles](2026-11-users-and-roles.md): every request that changes something carries the header `svt_userId`, and the agent checks the role of that user.
6. The agent refuses a command that cannot run in the current state, with a clear reason: for example every machine command before the prober is initialized.

## How it is built

- **Side by side.** A new app, `WPAgentNext/`, with new topics. WPAgent, its topics and its clients do not change. Only one of the two agents drives a machine at a time.
- **NestJS**, with the layout, the lint rules, the tests and the image build of `DbAgentNext/`.
- **One agent instance per WP machine**, named by `WaferProbeMachine.name`, as WPAgent since #387. The broker makes sure that only one instance per name acts.
- **The tool does the machine work.** The agent starts `wptool serve` and is its only caller. The tool stays stateless; the agent holds the live view in memory and rebuilds it after a restart from the DB and from SENTIO.
- **One DB, through the DB agent.** Two new tables: the sessions and the wafer alignment. The setup (loaded wafer, probe card, orientations) stays on the machine record.
- **The DB is the truth for the machine's address.** The agent reads the record before every connect and never keeps the address from its start; a changed address needs no restart.
- **A mock agent** ([#441](https://github.com/SVT-WP2/SVTSW/issues/441)): the same app started with a simulated machine and its data in memory, with no Python, no DB agent and no prober. The UI, and later the Supervisor, are built against it while the real agent grows.
- **The UI talks to the agent through the BFF**: requests over Kafka, and the agent's state events as a live stream to the browser.

```mermaid
flowchart LR
  UI["Operator UI<br/>WP machine page"] -- "HTTP + event stream" --> BFF["BFF<br/>epic-measure-api"]
  BFF -- "svt.wp-agent-next.request" --> AG
  AG -. "svt.wp-agent-next.state<br/>on change, every 5 s" .-> BFF
  subgraph AG["WPAgentNext, one per machine"]
    PIPE["checks: user, role, session, state"]
    VIEW["live view in memory"]
  end
  AG -- "JSON lines" --> TOOL["wptool serve<br/>child process"]
  TOOL -- TCP --> SEN["SENTIO"]
  AG -- "svt.db-agent.request" --> DBA["DbAgentNext"]
  DBA --> DB[("DB: machine record, setup,<br/>sessions, alignment, users")]
  OLD["WPAgent (old)"] -. "svt.wp-agent.* unchanged" .- SEN
```

## Decisions

All tickets of this plan follow these. A ticket that needs to differ says so on the ticket and in `progress.md`.

| # | Decision | Reason |
|---|---|---|
| A1 | The new agent is the app `WPAgentNext/` at the top level: NestJS 11 on Node 22, the image `svt-wp-agent-next`. It follows `DbAgentNext/` in layout, config, lint, tests, Dockerfile and workflows; class prefix `SvtWpAgentNext`, files `svt-wp-agent-next-<thing>.<role>.ts`. It imports nothing from `WPAgent/`. | One way to build a service in this repository; its owner reads TypeScript, not Python. |
| A2 | One instance per WP machine. Its only identity is `SVT_WP_AGENT_NEXT_MACHINE_NAME`, a `WaferProbeMachine.name`. Everything else about the machine comes from the DB at run time. A second instance with the same name on the same broker gets no request and waits (standby): the request topic has one partition, and the consumer group of a machine is fixed. | As WPAgent since #387: a fault or a deploy touches one machine. Two instances that both acted would run every command twice. |
| A3 | **The address is never kept.** The agent reads the machine record through the DB agent before every connect, and again with every periodic state event. A record that changed while the agent is connected is shown (`connection.addressChanged`) and not applied: a person reconnects. A missing record is a state (`machine: null`), not a crash. | The DB is the source of truth and can change at any time; a change must not need a restart of the agent. |
| A4 | The tool is a child process: `wptool serve`, one per agent, started at the agent's start and started again when it ends. The agent is its only caller and sends one request at a time. The Node client follows the rules of the Python client (`WPTool/wptool/client.py`). | [Tool contract](../Tools/tool-contract.md); the rules of the client were found in review and are easy to get wrong. |
| A5 | Kafka topics: `svt.wp-agent-next.request`, `svt.wp-agent-next.request.reply`, `svt.wp-agent-next.state`. The envelope and the headers are those of [SvtKafkaConventions](../Kafka/SvtKafkaConventions.md). The contract is `Documentation/Kafka/svt.wp-agent-next.kafka.yaml`, with its types in `Shared/svt-ts-types`. | A new interface, as D22 of the tool plan said; the old agent and its clients keep working. |
| A6 | The agent reads its request topic with a **plain kafkajs consumer**, not with `@MessagePattern`. Three rules follow. Only the instance of the named machine answers; the others stay silent. A command runs outside the consumer loop, so a command of minutes never blocks it. A request runs **at most once**: never twice (the group never commits an offset, so no record is read again, and a request whose correlation id was seen is dropped: a sender's producer may write one request twice), never after a restart of the agent (with no stored offset a consumer starts at the end of the topic), and never when it is older than 30 s by the broker's clock. | NestJS answers every request of a pattern, also with an empty reply, and waits for the handler inside the consumer loop. With several instances the first empty reply would end the caller's wait; a long command would drop the consumer from its group, and the request would be delivered again. A move must never repeat by itself. |
| A7 | Eight message types: `GetState`, `GetCommands`, `ExecuteCommand`, `OpenSession`, `CloseSession`, `TakeOverSession`, `SetLoadedWafer`, `SetInstalledProbeCard`. The machine commands are not message types: `ExecuteCommand` carries the name and the parameters of a raw command, and `GetCommands` lists the commands with their parameters, taken from `wptool describe` at run time. **Since #462** (the owner, 2026-12-11) the agent also has **functions**, each its own message type, also when it is one command of the tool: `Connect`, `Disconnect`, `MoveChuckToSeparation`, `MoveChuckToOffAxis`, `MoveChuckToSafePosition`, `AlignLoadedWafer`, `MoveChuckToProbingArea`, `MoveToDie`, `Contact`. A function is a request in the terms of the work: the caller gives what a person must decide, and the agent takes the rest from the DB and its state. Their table (level, `requires`, hints, the open project) is `EPIC_WP_AGENT_FUNCTIONS` of `Shared/svt-ts-types`. There is no function to read the machine: `GetState` and the state events are enough. | A new command of the tool reaches the agent and the UI with no change of the contract. The functions are what the page offers to a `User` and an `Expert`, and what the planned Supervisor calls; `ExecuteCommand` stays for developers. |
| A8 | **The agent refuses only on what it owns:** the user and the role, the session, whether the tool runs, whether it is connected, whether a command is running, and what the DB says (a wafer is loaded, the wafer is aligned). The checks of the machine (the chuck is in separation, contact only in the probing area, the parameters) stay in the tool, which asks SENTIO at that moment. The agent's copy of the machine facts gives the UI **hints** only. **One exception since #462** (the owner, 2026-12-11: no chuck move without an open project): before a function that moves the chuck with the heights of the project, the agent reads the machine **at that moment** (one `ShowStatus`) and refuses the move while SENTIO has no project open, or, on the aligned wafer, another project than that of the recorded alignment. It decides on that read, never on the copy, so the reason of this decision holds. The tool does not check the open project; a check in the tool, for raw commands and scripts too, would be a ticket of the tool. | "Show from the copy, decide from the machine" ([2026-11-wp-state](2026-11-wp-state.md)). A copy can be stale; a refusal by a stale copy would be wrong in both directions. |
| A9 | Users and roles: a request that changes something needs the header `svt_userId`. The agent reads the user through the DB agent (`GetAllUsers` by id, kept for 30 s), refuses a user that is switched off, and checks the role against the level of the command (`User` < `Expert` < `Developer` < `Admin`). It passes the header on in its own requests to the DB agent. A request never carries a role. **The owner's role model of 2026-12-11** (#462): a `User` connects and disconnects, records the wafer and the probe card, and moves the chuck away to load or unload by hand; an `Expert` also aligns the wafer and moves the chuck on it; a `Developer` can do everything. The functions follow it since #462. **Raw commands (the owner's decision of 2026-12-11, #464):** `ExecuteCommand` is for raw commands of the tool only, and a raw command needs at least `Expert`, for now: the agent raises the level of every tool command of the list to `Expert` at least; each raw command goes up to `Developer` later, when a function replaces it. `SetInstalledProbeCard` needs `User` (#464). | [2026-11-users-and-roles](2026-11-users-and-roles.md); ticket #391. |
| A10 | **A session holds the machine**, and it lives in the DB (table `WpAgentSession`). One open session per machine, with an owner (a user and a process name) and no time limit. A command that changes the machine or its setup needs the open session of its sender. A session of the process `Manual` is shared by all the clients of its owner; a session of any other process is exclusive, and a request for it carries its id (`sessionId`, #459). The owner closes it; the owner takes it from their own program, and a user with the role `Expert` or higher takes another user's over, never in the middle of a command. A stop or a restart of the agent closes it. A session is not the connection: opening or closing one connects and disconnects nothing. | Ticket #391 with its answers. Decided on 2026-11-29: sessions are in the DB from the start. Exclusive sessions by id: the owner's review of 2026-12-10 (#459). |
| A11 | **Setup changes go through the agent.** `SetLoadedWafer` and `SetInstalledProbeCard` write the machine record with the existing DB agent messages, with the id of the session. The DB agent refuses a setup or alignment write for a machine with an open session unless the request carries that session's id. The physical load is done by hand at the machine; the agent only records it. | State decisions 4, 5 and 7. Kafka has no authentication; this is what stops a stray writer during a session. |
| A12 | **The alignment is recorded in the DB** (table `WpAgentWaferAlignment`): one row when an alignment succeeds, pointing to the load row (`WaferLoadedInMachine.id`) it was made for. A new load leaves it behind with no write. The agent refuses a move to a die while the loaded wafer has no alignment. | State decision 4; SENTIO cannot report an alignment. Decided on 2026-11-29: it is part of the PoC. |
| A13 | The agent adds the orientations of the recorded wafer and probe card to `OpenProject` and `InitProbing` itself, so that the tool's orientation check runs with the values of the DB. A caller does not send them. | The orientation is setup data; the tool checks only what a request carries. |
| A14 | **State events.** The agent publishes its whole state document on `svt.wp-agent-next.state` after every change and every 5 s. The periodic event carries the last copy of the machine facts with its read time. The agent reads the machine fresh (`ShowStatus`) only while a session holds the machine, when the copy is older than 5 s and no command runs, and once when a session opens. Without a session it only checks that the connection is alive, which sends nothing to SENTIO ([#426](https://github.com/SVT-WP2/SVTSW/issues/426)). | State decision 8: without a session a person may be working at the SENTIO screen, and every read puts SENTIO into remote mode for a moment. |
| A15 | **Nothing stops the agent.** An error of a command is a reply. A tool that ends is started again, and the machine counts as not connected. A lost machine is a state, found by the tool, and a person connects again: the agent never connects or reconnects by itself. The DB agent or Kafka being away is a state too. | Acceptance criterion 2. An automatic reconnect would open a connection to SENTIO every few seconds, and could act on a machine that somebody is repairing. |
| A16 | `Connect` (`Initialize` until #464), and every command or function that changes the machine, is refused while a listener of the old WPAgent for the same machine sends heartbeats on the same broker (`svt.wp-agent.heartbeat`). | D20 of the tool plan: two programs must not drive one machine. The tool cannot see the old agent; the new agent is on Kafka and can. |
| A17 | One Docker image with Node 22 and Python 3.12 that holds the agent, `WPTool/` and `Shared/svt-wp-core`, built from the repository root, with an init process as PID 1. One compose service per machine, `svt-wp-agent-next-<machine>`. With `SVT_WP_AGENT_NEXT_TOOL_MOCK=true` the tool runs on its simulator. Every agent container of a host shares one folder for the tool's lock. | Decided on 2026-11-29. One artifact with both runtimes in step; the tool leaves zombies without an init process. |
| A18 | The BFF gets a module for the agent. A command is answered directly when the agent replies within 20 s, else with `202 Accepted`, and its result arrives with the state. The state reaches the browser as Server-Sent Events; while the stream is down, the page asks for the state every 2 s. | A command can take minutes, and nginx ends a silent request after 60 s. NestJS and the browser have Server-Sent Events built in; no new library. |
| A19 | The UI gets one page per WP machine, `/wp-machines/details/:wpMachineId`, built from what the agent says: the state document and the command list. It has no knowledge of single commands. | The page stays right when the tool gets a command. |
| A20 | A change of `wptool` that the agent needs is its own ticket, with its own branch and pull request into `405-wp-tool`. The branch of this plan is then rebased onto `405-wp-tool`. | Rule of 2026-11-29: the tool stays one clean line of work, and is tested on the machine by itself. |
| A21 | The old paths stay as they are: WPAgent, its topics, and the "set loaded wafer" selects of today's WP machines page, which write to the DB agent directly. The guard of A11 refuses such a write while a session holds the machine. | Side by side; nothing that works today breaks. |
| A22 | **A mock agent.** The app has a second entry point that answers the whole contract with a simulated machine, sessions, setup and users in memory ([#441](https://github.com/SVT-WP2/SVTSW/issues/441)). It is started like the agent, one process per machine name, and must not serve the same name as a real agent on one broker. The contract is written whole first ([#428](https://github.com/SVT-WP2/SVTSW/issues/428)), and a ticket that changes the contract changes the mock with it. | The parts that depend on the agent (the BFF, the page, later the Supervisor) can be built and tried on a laptop before the real agent is finished, and without Python, the DB agent or a prober, as `UI/apps/epic-db-agent` does for the DB agent. |

## The Kafka contract

The authority is `Documentation/Kafka/svt.wp-agent-next.kafka.yaml`, written whole by [#428](https://github.com/SVT-WP2/SVTSW/issues/428) from this section. Where the two differ after [#428](https://github.com/SVT-WP2/SVTSW/issues/428), the contract file wins.

### Topics

| Topic | What | Key |
|---|---|---|
| `svt.wp-agent-next.request` | requests to the agents | none |
| `svt.wp-agent-next.request.reply` | the reply topic that a NestJS client names (`<request topic>.reply`); the agent replies to whatever `kafka_replyTopic` says | none |
| `svt.wp-agent-next.state` | the state events of every agent | the machine name |

The names have no environment suffix: dev and prod are different brokers. The agent creates the topics when they are missing, each with one partition: the request topic with `message.timestamp.type=LogAppendTime` (the age of a request is measured with the broker's clock), the state topic with `retention.ms` of one hour and `segment.ms` of ten minutes.

### Envelope

Request: `{ "type": "<MessageType>", "data": { "wpMachineName": "<name>", ... } }`.

Reply: `{ "type": "<MessageType>Reply", "status": "<status>", "data": <object or null>, "error": { "code": <number>, "message": "<text>" } }`, the four keys always present, in this order. A `Success` has `error: { "code": 0, "message": "" }`. Any other status has `data: null`.

| Status | `error.code` | When |
|---|---|---|
| `Success` | 0 | |
| `BadRequest` | 400 | the request, a parameter or an orientation is wrong (also from the tool) |
| `Unauthorized` | 401 | no `svt_userId`, a header that is not a user id, an unknown user |
| `Forbidden` | 403 | the user is switched off, or the role is below the level of the command |
| `NotFound` | 404 | an unknown command (also the tool's "not in the WP tool yet"), or the machine has no record in the DB |
| `Conflict` | 409 | a command is running; a state rule of the agent (no wafer loaded, not aligned, an old WPAgent runs); a refusal of the tool (not in separation, contact outside the probing area, another tool holds the machine) |
| `Locked` | 423 | the machine is held by another session, or the command needs a session and the sender has none |
| `UnexpectedError` | 500 | the command failed on the machine, in the tool or in the agent |
| `Unavailable` | 503 | the tool is not running, the machine is not connected or not reachable, the DB agent does not answer |

The codes of the tool pass through unchanged (400, 404, 409, 500, 503); 401, 403 and 423 come only from the agent. `Success`, `BadRequest`, `NotFound` and `UnexpectedError` are the statuses of the DB agent too; the other five are new.

### Headers

| Header | From | Meaning |
|---|---|---|
| `kafka_correlationId` | requester | copied into the reply |
| `kafka_replyTopic`, `kafka_replyPartition` | requester | where the reply goes; a request without `kafka_replyTopic` gets no reply |
| `svt_userId` | requester | the user, as a decimal text ([SvtKafkaConventions](../Kafka/SvtKafkaConventions.md)) |
| `kafka_nest-is-disposed` | agent, on a reply | one zero byte, so that a NestJS `ClientKafka` ends its wait after the one reply |

### Routing

Every active instance reads every request (a second instance of the same machine is standby, A2). An instance acts only on a request whose `data.wpMachineName` names its machine (compared without case, trimmed); it ignores every other request and sends no reply for it. A request that cannot be read (not JSON, no text `type`, no text `data.wpMachineName`) is logged and ignored. So a request for a machine with no running agent gets no reply, and its sender must use a timeout. A sender never uses a correlation id, or a `requestId`, twice: the agent drops a request whose id it has seen in the last 10 minutes.

### Messages

`U` = needs a user (`svt_userId`). The role is the lowest role that may send it.

| Type | `data` (besides `wpMachineName`) | Reply `data` | U, role | Notes |
|---|---|---|---|---|
| `GetState` | none | `{ state }` | no | The state document of this moment. It reads nothing from the machine. |
| `GetCommands` | none | `{ toolVersion, commands: [...] }` | no | The command list (below). While the tool's `describe` has not worked, only the agent command `RestartTool`. |
| `ExecuteCommand` | `command` (text), `params` (object, optional), `requestId` (text of 1 to 64 characters, optional), `sessionId` (integer, optional: the id of an exclusive session, #459) | `{ requestId, command, result, warnings }` | U, the level of the command: at least `Expert` (#464) | A raw command of the tool, or the agent's `RestartTool`. `result` is the `data` of the tool's reply, or the agent's own for `RestartTool`. `warnings` is a list of texts, empty when there are none. Without `requestId` the agent makes one. |
| `OpenSession` | `process` (text of 1 to 50 characters, default `Manual`) | `{ session }` | U, `User` | The sender's own `Manual` session is returned as it is for a `Manual` request; the sender's session in any other case is 423 (#459). |
| `CloseSession` | `sessionId` (as above) | `{ session }` (closed) | U, the owner, the request for that session | |
| `TakeOverSession` | `process` (as above) | `{ session }` | U, `User`; `Expert` for another user's session (#459) | Not while a command runs (409). With no session open it opens one. The sender's own `Manual` session for a `Manual` request is returned; the sender's session in any other case is taken over: a new session with a new id. |
| `SetLoadedWafer` | `waferId` (number or null), `orientation` (text or null), `sessionId` (as above) | `{ setup, alignment }` | U, `User`, session | null unloads. The orientation is required with a wafer. |
| `SetInstalledProbeCard` | `probeCardId` (number or null), `orientation` (text or null), `sessionId` (as above) | `{ setup }` | U, `User` (`Expert` until #464), session | null removes. |
| a function (#462): `Connect`, `Disconnect`, `MoveChuckToSeparation`, `MoveChuckToOffAxis`, `MoveChuckToSafePosition`, `AlignLoadedWafer`, `MoveChuckToProbingArea`, `MoveToDie`, `Contact` | its keys (`Connect`: `force`; `AlignLoadedWafer`: `wpProjectId`; `MoveToDie`: `col` and `row`, or `label`), `requestId` and `sessionId` (as for `ExecuteCommand`) | `{ requestId, result, warnings }` | U, `User` for `Connect`, `Disconnect` and the three moves away; `Expert` for the others; session | The table of the functions, `EPIC_WP_AGENT_FUNCTIONS` of `Shared/svt-ts-types`; `WPAgentNext/docs/messages.md` §9. |

State event, on `svt.wp-agent-next.state`: `{ "type": "WpMachineState", "data": { "state": { ... } } }`, with the machine name as the key of the record.

### The command list

`GetCommands` returns one entry per command that `ExecuteCommand` takes:

```jsonc
{
  "name": "MoveChuckXY",
  "origin": "tool",               // "tool": from wptool describe; "agent": RestartTool (#464)
  "group": "XY moves",            // for the layout of the page; from one table in the agent; "Other" for a command it does not know
  "summary": "Move the chuck in X and Y",
  "level": "Developer",           // Expert or Developer for a raw command (#464); the type keeps User
  "changesMachine": true,
  "movesChuck": true,
  "long": false,
  "needsConnection": true,
  "params": {                     // as wptool describe gives them
    "x": { "type": "number", "required": true },
    "position": { "type": "string", "required": true, "choices": ["Zero", "Relative", "Center"] }
  },
  "requires": ["user", "role", "session", "toolRunning", "idle", "noOldAgent", "connected"],   // enforced by the agent, in this order
  "hints": ["separation"]         // checked by the tool at the machine; the agent only shows them
}
```

A parameter has `type` (`string`, `number`, `integer`, `boolean`, `object`) and `required`, and may have `default`, `choices`, `ignoreCase`, `minimum`, `maximum`, `description`.

- The tool commands are those of `wptool describe`, without `Shutdown` (the agent owns the life of the tool), and without the tool's `Initialize` and `Disconnect`, which the functions `Connect` and `Disconnect` send (#462, #464).
- **The level of a tool command** is the higher of the level that `describe` gives and `Expert` (the owner's decision of 2026-12-11, #464): a raw command needs at least `Expert`. One constant of the agent holds the floor; a table next to it raises single commands to `Developer` when a function replaces them. The levels inside the tool are for a person at the command line.
- The agent command: `RestartTool` (level `Developer`; no parameters; ends the tool process and starts it again, also while a command runs: the way out when the tool hangs). `Initialize` and `Disconnect` were agent commands until #464; `ExecuteCommand` answers them `404 Unknown command`.
- `ShowStatus` stays a tool command: it is the "read the machine now" of the page.
- `OpenProject` and `InitProbing` are listed without `waferOrientation` and `probeCardOrientation` (A13).

### Requirements

What the agent checks before a request runs, in this order. The first one that is not met is the reply.

| Key | Met when | Else | Applies to |
|---|---|---|---|
| `user` | `svt_userId` is the id of a user | 401 | everything but `GetState`, `GetCommands` |
| `role` | the user is switched on, and its role is at least the level | 403 | the same |
| `session` | the sender owns the open session of the machine, and the request is for it: no `sessionId` for a `Manual` session, or its id (#459) | 423 | every command with `changesMachine: true`, `SetLoadedWafer`, `SetInstalledProbeCard`, every function (#462) |
| `toolRunning` | the tool process runs and has sent `ready` | 503 | `ExecuteCommand`, but not `RestartTool` |
| `idle` | the operation slot is free; this check takes it | 409 | `ExecuteCommand` (but not `RestartTool`), `CloseSession`, `TakeOverSession`, `SetLoadedWafer`, `SetInstalledProbeCard` |
| `machineRecord` | the DB has the record of the machine | 404, or 503 when the DB agent does not answer | the function `Connect` (the agent command `Initialize` until #464) |
| `noOldAgent` | no heartbeat of the old WPAgent for this machine in the last 10 s, and the agent has listened for at least 6 s | 409, or 503 while it cannot tell yet | every command with `changesMachine: true`, every function |
| `connected` | the tool is connected to the machine | 503 | every tool command that `describe` lists with `needsConnection: true` ([#426](https://github.com/SVT-WP2/SVTSW/issues/426)) |
| `waferLoaded` | the machine record has a loaded wafer with a load record (`setup.wafer.loadId`) | 409 | `InitProbing`, `AlignWafer`, `MoveChuckRowColumn`, `MoveChuckContact` |
| `aligned` | the loaded wafer has an alignment for its current load | 409 | `MoveChuckRowColumn` |

A command that only reads (`ShowStatus`, `GetChuckPosition`, `GetChuckXY`) needs a user but no session.

Hints, never enforced by the agent: `separation` on every command with `movesChuck: true` (the tool refuses unless the chuck is in separation), `probingArea` on `MoveChuckContact`.

Which commands need `waferLoaded` and `aligned` is one table in one file of the agent, so that a rule is changed in one place. The run on the machine ([#438](https://github.com/SVT-WP2/SVTSW/issues/438)) may change it.

### The state document

The answer to `GetState`, and the body of every state event. The values are examples; the address is a documentation address.

```jsonc
{
  "wpMachineName": "WPMIT",
  "seq": 1042,                      // grows by one with every event of this run of the agent
  "sentAt": "2026-12-02T14:02:31.120Z",
  "agent":  { "version": "0.1.0", "startedAt": "2026-12-02T08:00:00.000Z", "mock": false },
  "db":     { "ok": true, "lastError": null, "checkedAt": "2026-12-02T14:02:30.000Z" },
  "machine": { "id": 1, "address": "192.0.2.10", "port": 35555 },     // the record of the DB now; null: no record with this name
  "oldAgent": { "active": false, "seenAt": null },                     // a heartbeat of the old WPAgent for this machine
  "tool":   { "running": true, "version": "0.1.0", "startedAt": "2026-12-02T08:00:01.000Z", "restarts": 1,
              "lastExit": { "code": null, "signal": "SIGKILL", "at": "2026-12-02T07:59:58.000Z" } },   // lastExit: null while the tool never ended
  "connection": { "connected": true, "address": "192.0.2.10", "port": 35555, "since": "2026-12-02T13:55:00.000Z",
                  "addressChanged": false, "lastError": null },
  "session": { "id": 88, "userId": 12, "userName": "Ada Example", "process": "Manual",
               "openedAt": "2026-12-02T13:54:10.000Z" },               // or null
  "operation": { "requestId": "6f1c...", "command": "RunPTPA", "userId": 12,
                 "startedAt": "2026-12-02T14:02:20.000Z", "progress": null },   // or null; progress: { step, of, what }
  "lastResult": { "requestId": "a41b...", "command": "MoveChuckWide", "userId": 12, "status": "Success",
                  "code": 0, "message": "Moved chuck to the probing area", "warnings": [],
                  "finishedAt": "2026-12-02T14:02:12.000Z" },          // or null
  "setup": { "wafer": { "id": 24, "orientation": "West", "loadId": 612 },      // null: nothing loaded; loadId null: a wafer with no load record
             "probeCard": { "id": 3, "orientation": "West" } },                // null: none. setup is null while the DB was never read
  "alignment": { "loadId": 612, "alignedAt": "2026-12-02T13:58:40.000Z", "projectName": "ER2_example_NotchW_ArrowW",
                 "alignmentProject": "ER2_example_align", "die": { "col": -1, "row": 1 }, "userId": 12 },   // or null
  "facts": { "readAt": "2026-12-02T14:02:12.000Z", "after": "MoveChuckWide", "x": 0.0, "y": 0.0, "z": 9800.0,
             "chuckZPositionState": "In Separation", "currentWorkingArea": "Probing",
             "cameraMountPoint": "Probing", "waferMapDiePosition": { "colIndex": 3, "rowIndex": 2 },
             "dieIndex": 46, "totalDiesNumber": 180, "projectName": "ER2_example_NotchW_ArrowW", "errors": [] },   // or null: never read
  "unmet": ["idle"],                // of toolRunning, connected, idle, waferLoaded, aligned: what is not met for anybody now
  "hints": []                       // "separation": the copy says the chuck is not in separation; "probingArea": it is not in the probing area
}
```

The example of [2026-11-wp-state](2026-11-wp-state.md) showed the idea; this is the contract of the PoC. It has no `position` in business terms (wafer, ASIC): that is not in the PoC.

The session and the alignment of the DB ([#427](https://github.com/SVT-WP2/SVTSW/issues/427)) map to the state like this: `session { id, userId, process, openedAt }` from the row, and `userName` from the user; `alignment { loadId: waferLoadId, alignedAt, projectName, alignmentProject, die: { col: alignDieCol, row: alignDieRow }, userId: alignedByUserId }`. The `{ session }`, `{ setup }` and `{ alignment }` of the replies have the shapes of the state.

## How a command runs

1. The consumer reads the request, checks the routing, drops an id it has seen, checks the age (older than 30 s: `503 The request is too old`), and hands it to the pipeline without waiting for it.
2. The pipeline checks the requirements of the table above, in its order. The check `idle` takes the one operation slot, in one step; a check after it that fails frees the slot again.
3. The agent marks the operation (`operation` in the state, an event). When a read that the agent made by itself waits for the tool, the command waits for it, at most until that read is 30 s old; after that the command is refused (503) and never sent.
4. The agent sends the command to the tool. For `OpenProject` and `InitProbing` it adds the orientations (A13). A `progress` event of the tool updates `operation.progress`.
5. After a `Success`: the facts of the reply become the copy (`facts`, with `readAt` and `after`), and an alignment is recorded when the command was one (A12).
6. The slot is freed, `operation` is cleared, `lastResult` is set (with the warnings), an event goes out.
7. The tool's reply becomes the agent's reply, with the same code and message.
8. After an `Error` with the code 409, 500 or 503 of a command that needs the connection: the reply carried no facts, so the agent reads them once (`ShowStatus`), as a read of its own. The reply does not wait for it.

A command is never retried, by nobody, at no level. A second command while one runs is refused (409), not queued. The session and setup messages hold the same slot while they write to the DB.

**Reads of the agent's own** (the read after a failed command, the check of the connection, the read during a session) do not hold the slot, and start only while it is free. One that has no reply after 30 s shows in the state: `The machine does not answer since <time>`.

## What can go wrong, and what the agent does

| What happens | What the agent does |
|---|---|
| A command fails on the machine or in the tool | The reply has the tool's code and message. The agent reads the facts once, without making the reply wait. The next command runs. |
| The tool process ends by itself (crash, kill) | A command in flight is answered `503 The tool ended during <command>: the machine may have carried it out. Read the state (GetState) before you send it again.` `tool.running` and `connection.connected` are false, the exit is in `tool.lastExit`; when the tool was connected, the state says that SENTIO may be left in remote mode. The agent starts the tool again after 1 s, 2 s, 5 s, 10 s, then every 30 s. The session stays. Nobody is connected until a person sends `Initialize`. |
| The tool hangs | A person with the role `Developer` sends `RestartTool`: the same as above, on purpose. |
| The machine is switched off, or its network goes | The tool finds the dead connection with the next command, the next read during a session, or the next check of the connection without a session (every 5 s; it sends nothing to SENTIO). It closes it and says so ([#426](https://github.com/SVT-WP2/SVTSW/issues/426)). A request that waits for a machine that vanished ends after 30 s at most ([#426](https://github.com/SVT-WP2/SVTSW/issues/426)). The agent shows `connected: false` with the reason. No retry. `Connect` answers `503 ... is not reachable` until the machine is back. |
| SENTIO does not answer a command | The tool gives up after 900 s, closes the connection and answers 503. Until then the agent is busy (409 for other commands); `RestartTool` ends it earlier. |
| SENTIO does not answer a read of the agent's own | After 30 s the state says `The machine does not answer since <time>`, and commands are refused with that reason. `RestartTool` ends it. |
| The machine is restarted | As "switched off"; after it, `Connect` connects. The alignment record stays in the DB; the page shows it with its time, and a person decides whether to align again (state decision 9). |
| The DB agent does not answer | `db.ok` is false. What needs the DB answers 503: sessions, setup, `Connect`, a user that is not known yet. A user that was read before keeps its last role. Machine commands inside an open session keep running in the agent. (The BFF checks the logged-in user through the DB agent too, so after about 30 s the page cannot send anything until the DB agent is back.) |
| Kafka goes away | kafkajs reconnects. A reply that cannot be sent is logged. A command that runs finishes. |
| The agent is stopped or restarted (deploy, crash) | It never runs an old request (A6). On a clean stop it closes the open session (`AgentRestart`) and lets the tool give the machine back (`Shutdown`). After a crash, the next start closes the session that was left open. It starts the tool and waits. |
| A second agent with the same machine name | It gets no request, does nothing (standby), and says so in its log. When the first one ends, it takes over within about 10 s, as after a restart. |
| The address of the machine changes in the DB | The next `Connect` uses it. While connected, `connection.addressChanged` is true and the page says "the address changed: connect again". |
| The old WPAgent runs for the same machine | `Connect` and every command or function that changes the machine are refused (A16). |

## Sessions

- **Manual and exclusive sessions** (#459): a session of the process `Manual` is shared by every client of its owner, which sends no id. A session of any other process is exclusive: a request for it carries its `sessionId` (the id of the reply of `OpenSession`), and a request without one is a manual request, refused in it. The id is not a secret; it keeps a program and a person of the same user apart.
- `OpenSession`: no session is open: the DB opens one for the sender. The sender's own `Manual` session, for a `Manual` request: it is returned. The sender's session in any other case: `423 ...: wait until that session is closed, or take it over (TakeOverSession)`. Another user's: `423 The machine is held by <name> (<process>) since <time>`.
- `TakeOverSession`: the sender's own `Manual` session, for a `Manual` request: it is returned. The sender's session in any other case (role `User`), or another user's (role `Expert` or higher): the DB closes the old session (`TakenOver`) and opens a new one in one step. Refused while a command runs (409): the command ends first, and the old owner's next command gets `423 The machine is held by <name> (<process>) since <time>` (another user), or `423 Session <id> is not the open session: ...` (the same user, with the old id).
- `CloseSession`: only the owner, and the request for that session (an exclusive one with its id). Somebody else takes it over first.
- Opening a session reads the machine fresh when it is connected (A14).
- A stop or a restart of the agent closes the session (`AgentRestart`).
- The page of the UI opens a session when a person sends the first command, shows who holds the machine, and has "Release".

## Setup and alignment

- `SetLoadedWafer` and `SetInstalledProbeCard` send `UpdateWpMachineLoadedWafer` and `UpdateWpMachineInstalledProbeCard` to the DB agent, with the session id and the user's header, and then read the machine's data again. They send nothing to the machine.
- The alignment is recorded after a successful `InitProbing` (with its `projectName`, `alignmentProject` and die), and after a successful `FindHome` that follows a successful `AlignWafer` for the same load (the project that SENTIO reported after `AlignWafer` is the alignment project, the one it reports after `FindHome` the work project, and the die is that of `AlignWafer`). When the write to the DB fails, the command stays a `Success`, the reply and `lastResult` have a warning, and the state shows what the DB has.
- A new load, or an unload, leaves the alignment behind: the state shows `alignment: null`.
- "Aligned" means: an alignment was recorded for this load. It does not mean that SENTIO is aligned now (state decision 9).

## Changes in the DB agent ([#427](https://github.com/SVT-WP2/SVTSW/issues/427))

Proposed first as a change of [database-schema.md](../../DbAgentNext/docs/database-schema.md). The names replace the working names of [2026-11-wp-state](2026-11-wp-state.md).

| Table | Columns | Notes |
|---|---|---|
| `WpAgentSession` | `id`, `machineId` (FK), `userId` (FK to `SvtUser`), `process` varchar(50), `openedAt`, `closedAt` (null while open), `closeReason` (enum `wpAgentSessionCloseReason`: `Closed`, `TakenOver`, `AgentRestart`; null while open), `closedByUserId` (FK, nullable) | At most one row per machine with `closedAt` null (a partial unique index). Rows are never deleted. |
| `WpAgentWaferAlignment` | `id`, `waferLoadId` (FK to `WaferLoadedInMachine.id`), `machineId` (FK), `projectName`, `alignmentProject`, `alignDieCol`, `alignDieRow`, `alignedAt`, `alignedByUserId` (FK, nullable) | Rows are only added. The alignment of a machine is the latest row whose `waferLoadId` is the machine's current load. |

**The current load** of a machine: the newest row of `WaferLoadedInMachine` of the machine, when it is a `Loaded` row of the wafer on the machine record; else none.

| Message | `data` | Reply `data` | Rules |
|---|---|---|---|
| `GetWpMachineOperatingData` | `wpMachineName` | `{ entity: { machine, loadedWaferLoadId, session, alignment } }` | By name, without case. `NotFound` without a record. `loadedWaferLoadId` is the current load, or null. `session` is the open one or null; `alignment` is the one of the current load or null. |
| `OpenWpAgentSession` | `wpMachineId`, `process`, `takeOver` (optional) | `{ entity: session }` | Needs `svt_userId` (the owner). An open session without `takeOver`: `BadRequest`. With it: the old one is closed (`TakenOver`) and the new one opened in one transaction. |
| `CloseWpAgentSession` | `wpMachineId`, `sessionId`, `reason` (`Closed` or `AgentRestart`) | `{ entity: session }` | `BadRequest` when that session is not the open one of the machine. |
| `AddWpAgentWaferAlignment` | `wpMachineId`, `sessionId`, `projectName`, `alignmentProject`, `alignDieCol`, `alignDieRow` | `{ entity: alignment }` | `BadRequest` when no wafer is loaded, or the load has no history row. |
| `UpdateWpMachineLoadedWafer`, `UpdateWpMachineInstalledProbeCard` (existing) | a new optional `sessionId` | unchanged | |

**The guard:** the three writes (`UpdateWpMachineLoadedWafer`, `UpdateWpMachineInstalledProbeCard`, `AddWpAgentWaferAlignment`) are refused with `BadRequest` when the machine has an open session and the request's `sessionId` is missing or another one, and when a `sessionId` is given that is not the open session. Without an open session and without `sessionId` the two setup writes work as today, so the old WPAgent and today's page keep working; the alignment always needs its session. The writes of one machine are put in order by a lock in the DB.

## The BFF and the page ([#435](https://github.com/SVT-WP2/SVTSW/issues/435), [#436](https://github.com/SVT-WP2/SVTSW/issues/436), [#437](https://github.com/SVT-WP2/SVTSW/issues/437))

| Route of the BFF | Does |
|---|---|
| `GET /api/wp-agent/machines/:wpMachineName/state` | `{ online, receivedAt, state }`: the last state event of the machine. `online` is false when none came in the last 15 s and the agent does not answer `GetState` within 3 s. |
| `GET /api/wp-agent/machines/:wpMachineName/events` | Server-Sent Events: the state now, then every state event |
| `GET /api/wp-agent/machines/:wpMachineName/commands` | `GetCommands` |
| `POST /api/wp-agent/machines/:wpMachineName/commands` | `ExecuteCommand`: `200` with the reply within 20 s, else `202 { requestId }`; `503` at once when the agent is not online |
| `POST`, `DELETE /api/wp-agent/machines/:wpMachineName/session` | `OpenSession` (or `TakeOverSession` with `{ takeOver: true }`), `CloseSession` |
| `PUT /api/wp-agent/machines/:wpMachineName/loaded-wafer`, `.../installed-probe-card` | `SetLoadedWafer`, `SetInstalledProbeCard` |

Every route needs a logged-in user; the BFF puts the user's id into `svt_userId`. The agent checks the role; the BFF adds no role rule of its own. A status of the agent becomes the HTTP status of its code, except `Unauthorized`, which becomes 403 (the UI sends every 401 to the log-in page).

The page `/wp-machines/details/:wpMachineId`, reached from the card of the machine:

- **Header:** the machine, "agent online" or not, connected or not with the reason, `Connect` and `Disconnect`.
- **Session:** free, or held by whom, with which process, since when; "Take control", "Release", "Take over" (for `Expert` and higher).
- **State:** the machine facts with the age of the copy ("read 12 s ago") and "Read now" (`ShowStatus`); the loaded wafer and the probe card with their orientations and "Change"; the alignment with its time, or "not aligned".
- **Commands:** in groups, each with a form made from its parameters. A command that cannot run is disabled with the reason (from `requires`, the state and the user's role); a hint is a warning, not a block.
- **Activity:** the command in progress with its progress, and the results of this visit.

## Changes in the tool ([#426](https://github.com/SVT-WP2/SVTSW/issues/426))

Into `405-wp-tool` (A20), before the agent work:

1. **A lost connection is found and said.** After a request that failed, and in `ShowStatus`, the tool checks its connection (a check that sends nothing); a dead one is closed, the lock released, and a `status` event sent with `proberConnected: false`. Today the tool says "connected" until `Disconnect` or the 900 s timeout.
2. **A machine that vanishes is found within 30 s.** After a power cut or a pulled cable a request waits today until the 900 s timeout; a socket option of Linux ends it after 30 s.
3. **`ShowStatus` can check the connection without reading the machine** (`facts: false`), so that the agent can find a lost machine also while nobody holds it.
4. **The log file can be switched off** (`--no-log-file`): a service collects the error output, and a file in a container grows without limit.
5. **`describe` gives `needsConnection`** for each command.
6. **A test command to drive the simulator from outside** (only with `WPTOOL_TESTING=1`): drop the connection, fail the next call of a method, delay a method, bring it back. A host cannot reach the simulator's hooks in a child process.

## Tickets and order

Each ticket is one pull request and one session. The branch of this plan is `425-wp-agent-next`, cut from `405-wp-tool`, with the docs of this plan as its first commit. [#426](https://github.com/SVT-WP2/SVTSW/issues/426) goes into `405-wp-tool`; after it, `425-wp-agent-next` is rebased onto `405-wp-tool`. Every other ticket goes into `425-wp-agent-next`, in the order of the table. After [#441](https://github.com/SVT-WP2/SVTSW/issues/441), two lines can run side by side: the agent ([#429](https://github.com/SVT-WP2/SVTSW/issues/429) to [#434](https://github.com/SVT-WP2/SVTSW/issues/434)) and the UI ([#435](https://github.com/SVT-WP2/SVTSW/issues/435) to [#437](https://github.com/SVT-WP2/SVTSW/issues/437)), which is built against the mock. A ticket's pull request goes into `425-wp-agent-next`. After its independent review and the fixes of the findings, it is squash-merged, so that `425-wp-agent-next` has one commit per ticket (subject `#<issue> :: <title>`). `425-wp-agent-next` itself is merged by the owner only, after the PoC run.

| # | Ticket | Adds | Needs |
|---|---|---|---|
| [#426](https://github.com/SVT-WP2/SVTSW/issues/426) | W1: WP Tool :: CLI :: Host Support | the six changes above | `405-wp-tool` |
| [#427](https://github.com/SVT-WP2/SVTSW/issues/427) | D1: DB :: WPAgentNext :: Sessions and Wafer Alignment | two tables, four messages, the guard | the docs |
| [#428](https://github.com/SVT-WP2/SVTSW/issues/428) | N1: WPAgentNext :: App, Kafka Layer and Contract | the app, its config, the consumer and the replies, active and standby, the contract file and its types, `GetState`, the periodic state event, health, CI | [#427](https://github.com/SVT-WP2/SVTSW/issues/427) (`GetWpMachineOperatingData`) |
| [#441](https://github.com/SVT-WP2/SVTSW/issues/441) | M1: WPAgentNext :: Mock Agent | the app started with a simulated machine and its data in memory: the whole contract, no Python, no DB agent, no prober; the builder of the command list | [#428](https://github.com/SVT-WP2/SVTSW/issues/428), [#426](https://github.com/SVT-WP2/SVTSW/issues/426) |
| [#429](https://github.com/SVT-WP2/SVTSW/issues/429) | N2: WPAgentNext :: Tool Process and Command List | starting, watching and stopping `wptool serve`; the client of the JSON lines; `GetCommands` | [#428](https://github.com/SVT-WP2/SVTSW/issues/428), [#426](https://github.com/SVT-WP2/SVTSW/issues/426) |
| [#430](https://github.com/SVT-WP2/SVTSW/issues/430) | N3: WPAgentNext :: Commands and Live View | `ExecuteCommand`, the operation slot, `Initialize`, `Disconnect` and `RestartTool`, the live view, the reads of the agent's own, what the agent does when things go wrong | [#429](https://github.com/SVT-WP2/SVTSW/issues/429) |
| [#431](https://github.com/SVT-WP2/SVTSW/issues/431) | N4: WPAgentNext :: Old WPAgent Guard | the heartbeat of the old agent, the check `noOldAgent` | [#430](https://github.com/SVT-WP2/SVTSW/issues/430) |
| [#432](https://github.com/SVT-WP2/SVTSW/issues/432) | N5: WPAgentNext :: Users, Roles and Sessions | the header, the role check, the three session messages, the close on stop, the read during a session | [#431](https://github.com/SVT-WP2/SVTSW/issues/431) |
| [#433](https://github.com/SVT-WP2/SVTSW/issues/433) | N6: WPAgentNext :: Setup and Alignment | `SetLoadedWafer`, `SetInstalledProbeCard`, the orientations, the alignment record, the two state rules | [#432](https://github.com/SVT-WP2/SVTSW/issues/432) |
| [#434](https://github.com/SVT-WP2/SVTSW/issues/434) | N7: WPAgentNext :: Image and Deployment | the Docker image, the compose services, the workflows, the local stack with the simulator and with a real machine | [#433](https://github.com/SVT-WP2/SVTSW/issues/433) |
| [#435](https://github.com/SVT-WP2/SVTSW/issues/435) | U1: UI :: WPAgentNext :: BFF Module | the routes above, the state stream; built against the mock | [#441](https://github.com/SVT-WP2/SVTSW/issues/441) |
| [#436](https://github.com/SVT-WP2/SVTSW/issues/436) | U2: UI :: WPAgentNext :: Machine Page, State and Session | the page, the live state, connect, the session | [#435](https://github.com/SVT-WP2/SVTSW/issues/435) |
| [#437](https://github.com/SVT-WP2/SVTSW/issues/437) | U3: UI :: WPAgentNext :: Machine Page, Commands and Setup | the command forms, the activity, the wafer and probe card dialogs | [#436](https://github.com/SVT-WP2/SVTSW/issues/436) |
| [#438](https://github.com/SVT-WP2/SVTSW/issues/438) | P1: WPAgentNext :: PoC Run | the checklist of "Done when", on the local stack with the simulator and with the real machine; done by a person | all |

## Done when

- [ ] The mock agent runs on a laptop with no Python, no DB agent and no prober, and the page works against it.
- [ ] The local stack starts an agent on the simulator, and the page of that machine shows its state.
- [ ] On that page a person takes control, connects, opens a project, aligns (`InitProbing`), moves to a die, runs PTPA, goes to contact and back, and releases the machine. Every step shows in the state within a second.
- [ ] A second user sees who holds the machine, cannot send a command, and can take over when the role allows it.
- [ ] A user with the role `User` cannot run a `Developer` command; the page says why.
- [ ] Before `Initialize`, every command that needs the connection is disabled with "not connected"; a move to a die is disabled until the wafer is aligned.
- [ ] A new wafer recorded on the page shows "not aligned" at once.
- [ ] Killing the tool process, a command that fails, and a simulated loss of the machine each leave the agent running, show in the state, and are recovered with `Initialize`.
- [ ] A stop or a restart of the agent closes the session, runs no old request, and comes back with the right setup and alignment.
- [ ] A changed address in the machine record is used by the next `Initialize`, with no restart.
- [ ] On the real prober (WPMIT), from the local stack on a computer that reaches it, with every WPAgent listener of WPMIT stopped: the same steps as on the simulator, after the run of the tool alone (#405).
- [ ] WPAgent and its clients work as before: no file of `WPAgent/` changed.

## Not in the proof of concept

- Business commands such as "go to ASIC 123": the DB has no die label for an ASIC and no project to align with yet. In the PoC a person types the project names into the forms.
- The Supervisor and the test agents as clients of the new agent.
- The history of commands in the DB.
- Stopping a command that runs (the tool cannot yet).
- Running the chain on the dev or prod server: those run `master`. The PoC runs on the local stack ([#438](https://github.com/SVT-WP2/SVTSW/issues/438)); the dev server gets only an agent on the simulator after the merge ([#434](https://github.com/SVT-WP2/SVTSW/issues/434)).
- An end-to-end test of the UI against a real agent in CI.
- Removing WPAgent, or moving its clients (the ITS3 script, the sequencer) to the new agent.
