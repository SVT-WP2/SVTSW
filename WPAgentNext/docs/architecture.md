# WPAgentNext: architecture

How the agent works inside, today. The plan is [2026-11-wp-agent-next-poc](../../Documentation/decisions/2026-11-wp-agent-next-poc.md);
the Kafka interface is [svt.wp-agent-next.kafka.yaml](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml); what the
agent does for each message is [messages.md](messages.md).

## The modules

```mermaid
flowchart LR
  subgraph kafka["modules/kafka"]
    TOP["topics"]
    CON["request consumer<br/>(plain kafkajs)"]
    INS["instance:<br/>joining, active, standby"]
    PRO["producer"]
    RW["reply writer"]
  end
  DIS["modules/dispatch<br/>dispatcher"]
  H["modules/handlers<br/>GetState, GetCommands,<br/>ExecuteCommand, sessions, setup,<br/>functions"]
  FN["modules/functions<br/>the nine functions"]
  CP["modules/commands/pipeline<br/>checks, slot, run,<br/>reads of its own, alignments"]
  SE["modules/sessions<br/>OpenSession, CloseSession,<br/>TakeOverSession"]
  SU["modules/setup<br/>SetLoadedWafer,<br/>SetInstalledProbeCard"]
  US["modules/users<br/>users, kept 30 s"]
  ST["modules/state<br/>state service + publisher"]
  DB["modules/db<br/>DB client + reader"]
  TO["modules/tool<br/>tool process + client,<br/>command list"]
  WT["wptool serve<br/>child process"]
  HE["modules/health"]
  OA["modules/old-agent<br/>heartbeat consumer,<br/>guard (noOldAgent)"]
  LC["app/lifecycle<br/>start and stop"]

  CON -- "GROUP_JOIN" --> INS
  CON -- "hand over, not awaited" --> DIS
  DIS --> H
  H --> ST
  CON -- "reply" --> RW --> PRO
  ST -- "event" --> PRO
  ST -- "tick" --> DB
  INS -- "active" --> DB
  INS -- "active" --> ST
  DB -- "update(change)" --> ST
  H -- "the list" --> TO
  H -- "ExecuteCommand" --> CP
  H -- "functions" --> FN
  FN -- "a prepared run" --> CP
  FN -- "the project, the wafer" --> DB
  H -- "sessions" --> SE
  SE -- "checks, slot, read at the start" --> CP
  SE -- "writes, view of the session" --> DB
  H -- "setup" --> SU
  SU -- "checks, slot, forget AlignWafer" --> CP
  SU -- "the 503s of the DB" --> SE
  SU -- "writes, read after" --> DB
  CP -- "AddWpAgentWaferAlignment" --> DB
  CP -- "user, role" --> US
  US -- "GetAllUsers" --> DB
  CP -- "requests" --> TO
  CP -- "update(change)" --> ST
  CP -- "machineRecord" --> DB
  TO -- "JSON lines" --> WT
  TO -- "update(change)" --> ST
  ST -- "tick" --> TO
  INS -- "active, release" --> OA
  OA -- "update(change)" --> ST
  OA -- "register noOldAgent" --> CP
  LC --> TOP & PRO & CON & ST & DB & TO & OA & SE
```

| Module | What it holds |
|---|---|
| `config/` | The environment class (`class-validator`) and the typed configuration. A wrong value ends the start. |
| `modules/kafka/` | `SvtWpAgentNextKafkaTopics` (creates the topics), `SvtWpAgentNextKafkaProducer` (the one producer), `SvtWpAgentNextRequestConsumer` (the consumer of requests, the routing and the checks), the reply writer, `SvtWpAgentNextInstanceService` (active or standby, and whether it keeps the machine), the partition assigner, the health indicator. |
| `modules/dispatch/` | `SvtWpAgentNextDispatcher`: finds the handlers by their decorator and turns every outcome into a reply envelope. Free of Kafka. |
| `modules/handlers/` | One folder and module per group of messages: `state/` (`GetState`), `commands/` (`GetCommands`, `ExecuteCommand`), `sessions/` (`OpenSession`, `CloseSession`, `TakeOverSession`), `setup/` (`SetLoadedWafer`, `SetInstalledProbeCard`), `functions/` (one handler per function, #462). `SvtWpAgentNextHandlersModule` imports them all; the mock imports `state/` only. |
| `modules/functions/` | `SvtWpAgentNextFunctions` (#462, [below](#the-functions)): the nine functions. It checks the keys of a function and hands the pipeline a prepared run: the row of the table of `svt-ts-types`, the tool command, and for `AlignLoadedWafer` the reads of the project and the wafer from the DB agent. |
| `modules/state/` | `SvtWpAgentNextStateService` (the one state document) and `SvtWpAgentNextStatePublisher` (the events and the timer). |
| `modules/db/` | `SvtWpAgentNextDbClient` (the DI token; the real `SvtWpAgentNextKafkaDbClient`, a fake in `testing/` whose sessions, setup, loads, alignments and guard follow the rules of #427) and `SvtWpAgentNextDbReader` (the periodic read of the machine's data; the session of a read goes into the state as the sessions service shows it, and a read that crossed a write of a session is left out). |
| `modules/health/` | `GET /health` with one indicator, `kafka`. |
| `modules/users/` | `SvtWpAgentNextUsers` (#430, #432): one user by its id through the DB agent (`GetAllUsers`, filter `ids`, no header), kept 30 s; while the DB agent does not answer, a user read before counts as it was, however old (A9). The checks `user` and `role` use it, and the session in the state the name of the owner (`nameOf`). It never logs a name or a login. |
| `modules/sessions/` | `SvtWpAgentNextSessions` (#432, [below](#the-sessions)): `OpenSession`, `CloseSession`, `TakeOverSession`, the session in the state, its close at the stop and after a crash. `testing/` has `SvtWpAgentNextSessionsHarness`. |
| `modules/setup/` | `SvtWpAgentNextSetup` (#433, [below](#the-setup-and-the-alignment)): `SetLoadedWafer` and `SetInstalledProbeCard`, which write the machine record through the DB agent inside the session. `testing/` has `SvtWpAgentNextSetupHarness`. |
| `modules/tool/` | The tool (#429, [below](#the-tool)): `SvtWpAgentNextToolProcess` (starts `wptool serve`, keeps it running, gives it the requests, stops it; the state's `tool` and `connection`), `SvtWpAgentNextToolClient` (one run of the tool and its JSON lines), `runSvtWpAgentNextToolDescribe` and `SvtWpAgentNextToolCommands` (the command list of `GetCommands`), and in `testing/` the path of the fake tool of the specs (`test/fake-tool/fake-tool.mjs`). |
| `modules/commands/` | The command list (#441; the agent feeds it the `describe` of its tool since #429): `buildSvtWpAgentNextCommandList(describe, extra?)` turns a `wptool describe` document into the entries of `GetCommands`, with the rules of the plan each in one table (`svt-wp-agent-next-command-rules.ts`: the groups, `requires`, `hints`, the commands that need a wafer or an alignment, the parameters that come from the setup, the `hints` of the state). `readSvtWpAgentNextToolDescribe` reads a `describe` document. The rules of the functions that the agent and the mock share (#462, `svt-wp-agent-next-function-rules.ts`: the keys, the tool command of each function, the rule of two project names, the read of the open project, the fit of a project) and those of the sessions (#459) are pure functions here too. Its folder `pipeline/` is the run of a command (#430, [below](#the-run-of-a-command)): the operation slot, the requirement checks, the reads of the agent's own, the record of the alignments (#433) and `ExecuteCommand`. |
| `modules/contract/` | The types of the contract checked at run time (`shapeOfState`, `shapeOfCommand`, `svtWpAgentNextReplyProblems`), for the specs. Typed with the types they mirror: a key added to or removed from a type fails `npm run typecheck` until the shape follows. |
| `modules/old-agent/` | The guard against the old WPAgent (#431, [below](#the-old-wpagent)): `SvtWpAgentNextHeartbeatConsumer` (the second consumer: the heartbeats on `svt.wp-agent.heartbeat`) and `SvtWpAgentNextOldAgentGuard` (`oldAgent` of the state and the check `noOldAgent`). The mock does not use it. |
| `modules/mock/` | The mock agent (#441, [mock.md](mock.md)): the second entry point's module, its machine, its memory and its handlers. Not part of the agent's bundle. |
| `app/` | The app module and `SvtWpAgentNextLifecycle`: the start and the stop, in their order. |

## Two entry points

The app has two entry points, and every build makes both (`webpack.config.js`, the `webpackConfigPath` of
`nest-cli.json`):

- `src/main.ts` → `dist/main.js`: the agent (`AppModule`), started with `npm start` / `npm run start:prod`.
- `src/main.mock.ts` → `dist/main.mock.js`: the mock agent (`SvtWpAgentNextMockAppModule`), started with
  `npm run start:mock` / `npm run start:mock:prod`. It has the Kafka layer, the dispatcher, the state and its
  publisher, `GetState`, the health check and `SvtWpAgentNextLifecycle` of the agent as they are; in place of
  `modules/db/` and of the agent's later modules it has `modules/mock/`, whose stand-in client of the DB agent sends
  nothing. See [mock.md](mock.md).

The agent imports nothing of `modules/mock/`; its bundle has none of it.

## How a request flows

1. kafkajs gives a record of `svt.wp-agent-next.request` to `eachMessage` of the consumer.
2. The consumer reads it (`readRequestRecord`): the value must be JSON with a text `type` and a text
   `data.wpMachineName`; else one log line, no reply.
3. A request for another machine (trimmed, compared without case) is ignored: no reply, no log above debug.
4. A correlation id that the agent took in the last 10 minutes is dropped (`SvtWpAgentNextSeenRequests`): no run, no
   reply.
5. A record older than 30 s by the broker's time stamp, or as much in the future, is answered `Unavailable`.
6. Else the request goes to the dispatcher, **without waiting** for it: `eachMessage` returns at once, and the next
   record is read meanwhile. The promise ends in a `catch` that logs.
7. The dispatcher finds the handler; an unknown type, `data` that is not an object, a refusal and an error each become
   a reply envelope.
8. The consumer logs one line (`<type> → <status> in <n> ms user=<id or -> [<correlation id>]`) and, when the request
   named `kafka_replyTopic`, the reply writer builds the reply record (the partition of `kafka_replyPartition`,
   `kafka_correlationId`, `kafka_nest-is-disposed`, the envelope in key order), and the producer sends it. A reply that
   cannot be sent is logged.

## Active and standby

The request topic has one partition, and the consumer group is the same for every instance of one machine. The broker
gives the partition to one member: that instance is **active** (`SvtWpAgentNextInstanceService`, told by the kafkajs
event `GROUP_JOIN`). Another member gets nothing and is **standby**: it sends no state event, reads nothing from the DB,
and logs `Another agent instance serves <machine>: this one waits` once a minute. Before its consumer has joined (the
start, a crash, the stop) an instance is **joining**, and acts as standby.

- The partition stays with the member that holds it: the assigner `svtWpAgentNextHolderAssigner` has each member say
  in its join what it holds, and the leader keeps it there. kafkajs's own assigner would give it to the first member id
  in sorted order, and the broker makes member ids at random, so a second instance would take it over half of the time.
  A member that holds nothing (all of them at a common start, or after a crash, which clears the claim) gets it round
  robin. Two claims of one partition (a member that the broker dropped for silence, and rejoins still claiming it) go
  to the first in sorted order. Within one generation of the group the partition goes to one member only.
- A broker restart (tried on the e2e broker with two instances of one name): the active one crashed with
  `restart: true` and served again about 20 s later; the other one stayed standby; at no moment did both serve.
- When an instance becomes active, the listeners of `onActive` run (today: the first read from the DB, a state event,
  and the start of the consumer of heartbeats of #431).
- **Keeping the machine** (the owner's decision of 2026-12-01). An active instance whose consumer leaves its group
  without another instance taking the partition (a crash, which kafkajs may start again) is `joining`: it runs nothing
  (no command, no read of its own), sends no state event and reads nothing from the DB, but `keepsMachine` stays true
  for 30 s (`SVT_WP_AGENT_NEXT_KEEP_MACHINE_MS`). Active again within that time, it goes on where it was: the
  connection and the session stay. Else, and at once when it becomes standby or the agent stops (`stop()`, called by
  the stop of the consumer of requests), it **gives the machine up**: the listeners of `onRelease` run, with why
  (`standby`, `stop`, `not active again`). The pipeline of the commands then sends `Disconnect` when the tool is
  connected (#430), after the command in flight, so that the machine is given back; a command that was in the tool then
  and connected after it (the `Initialize` of a `Connect`) is followed by `Disconnect` at its end. The consumer of heartbeats stops.
  With a second instance of the same name (a mistake of configuration), the consumer that comes back claims no
  partition (it holds none after its crash), so the partition may go to the other instance: this one is then standby
  and gives the machine up.
- A clean stop of the active instance leaves the group at once, and the standby one gets the partition. After a crash
  the broker waits for the session timeout of the consumer, 10 s.
- After every change of the group the active consumer starts at the end of the topic (the group has no stored
  offset): a request produced in that moment can be lost.

## A crash of the consumer

kafkajs starts a consumer again by itself when its error can be retried (`consumer.crash` with `restart: true`): the
agent does nothing. When it does not (`restart: false`), the agent disconnects that consumer, waits 5 s, and builds one
new consumer with the same group. The events of an old consumer are ignored; there is never more than one. Either way
the instance is `joining` until the consumer joins again: it runs nothing meanwhile, but keeps the machine for 30 s
([above](#active-and-standby)). When it is active again within that time (a broker restart: about 20 s on the e2e
broker), nothing was given back and a person goes on; else the pipeline of the commands sends `Disconnect` (#430), and
a person connects again once the instance serves.

## The state

`SvtWpAgentNextStateService` holds the one state document of the contract (`WpAgentState`), with every key from the
start. It changes only through `update(change)`: a change gives the keys that change, each with its whole new value;
`unmet`, `hints` and `connection.addressChanged` follow from the rest (`withDerived` of the state models; #430), and
`unmet` has `idle` while the operation slot is held (`setSlotHeld`, which the slot calls). So the tool process, the
read of the DB, the pipeline and the mock never set them by hand: `hints` are those of the copy of the facts while
connected (`svtWpAgentNextStateHints` of `modules/commands`), `addressChanged` is true while connected and the record
of the last read has another address (trimmed) or port. `update` compares before and after; a real change tells the
publisher, which sends one event for all the changes of one turn of the event loop. A change of `db.checkedAt` alone is
no real change, nor is a change of `oldAgent.seenAt` alone (#431: a heartbeat every 2 s).

`SvtWpAgentNextStatePublisher`:

- sends the document on `svt.wp-agent-next.state` (key: the machine name; value `{ type: 'WpMachineState', data: { state } }`)
  after a real change, when the instance becomes active, and every `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS`;
- gives every event the next `seq` and `sentAt` now; `GetState` gives the current `seq` without an event;
- sends one event at a time: a change while one is on its way makes one more event after it, with the document of that
  moment, so events never overtake each other; an event that cannot be sent is dropped (and said once in the log);
- calls the listeners of the tick (the read from the DB) without waiting for them: the timer is on time.

## The data of the DB

`SvtWpAgentNextDbReader` sends `GetWpMachineOperatingData { wpMachineName }` at every tick when no read is pending,
once when the instance becomes active, and once when the client of the DB agent becomes ready (`onReady`): at the
start the consumer of requests and the client join their groups at the same time, and the read of the activation often
finds the client not ready. A standby instance reads nothing. The answer is a normal change of the
state (`stateOfOperatingData`): `Success` gives `db.ok`, `machine`, `setup`, `alignment` and `session`; `NotFound` gives
`db.ok` and nulls; any other status, or no reply, gives `db.ok: false` with the reason, and the rest stays.
`SvtWpAgentNextStateService.dbEverRead` says whether the DB agent ever answered since the start.

`SvtWpAgentNextKafkaDbClient` is a NestJS `ClientKafka` on `svt.db-agent.request`. It connects in the background, tries
again every 5 s, and can send once its consumer holds its partition of `svt.db-agent.request.reply` (`isReady`; it
tells the listeners of `onReady` then); a request before that rejects with `The DB client is not ready`. Its consumer
group is `svt-wp-agent-next.<machine>.<instance id>-client`: one group per run of the agent, so that two instances of
one machine never fight over the one partition of the reply topic, and it never commits, so the broker forgets the
group of a run that ended. A crash of its consumer makes it not ready until the consumer joins again; when kafkajs does
not start the consumer again (`restart: false`), the client is closed and a new one connects after 5 s. (The
`ClientKafka` is a small subclass that reports the join and the crash of its consumer: `setConsumerAssignments` and
`registerConsumerEventListeners`.)

## The sessions

A session holds the machine (A10, #432): one open session per machine, a row of `WpAgentSession` in the DB, written
through the DB agent (`OpenWpAgentSession`, `CloseWpAgentSession` of #427). `SvtWpAgentNextSessions`
(`src/modules/sessions/`) is the one place that writes them; what each message answers is in
[messages.md](messages.md#7-the-sessions).

- **The session in the state is what the DB says**: the last read, or the agent's own last write. The reader asks the
  sessions service how to show the session of each read (`viewSessionsWith`): with the `name` of the owner from
  `SvtWpAgentNextUsers.nameOf` (a user that was never read is read in the background, and the name comes with a later
  change), or not at all while the session of the last run is being closed. Around each write the service calls
  `SvtWpAgentNextDbReader.invalidateReadsInFlight()`, when it sends and when the answer comes: a read that was on its
  way then (sent before, answered after) puts only `db` and `machine` into the state, so that it never brings back a
  session that the write ended, or hides one that it opened. A write changes the state at once (one event).
- **Manual and exclusive sessions (#459)**: the rules are pure functions of
  `modules/commands/svt-wp-agent-next-session-rules.ts`, one file for the agent and the mock agent:
  `svtWpAgentNextSessionIdOf` (the form of `sessionId`), `svtWpAgentNextCheckSession` (the table of the check
  `session`: the session of the state, the sender, the request's id), `svtWpAgentNextOpenOutcome` (the table of
  `OpenSession` and `TakeOverSession`) and `svtWpAgentNextTakeOverLevel` (the role of a take-over). The texts are
  `svtWpAgentNextSessionRefusal` of the requirements. A `Manual` session is shared by its owner's clients; any other
  process is exclusive, and its requests carry its id.
- **The checks**: the messages use the requirement checks of the commands (`user`, `role`, and for `TakeOverSession`
  `idle`) with the levels of `SVT_WP_AGENT_NEXT_MESSAGE_LEVELS` (`modules/commands`, one table for the agent and the
  mock); the level of `TakeOverSession` comes from the session of the state (`levelOf` of the check input, in the same
  step as `idle`), and `openFor` checks it again when the second look after a refusal of the DB agent finds another
  user's session. `CloseSession` checks the session first (the table of `session`, with its `sessionId`) and then
  takes the slot (`SvtWpAgentNextRequirements.takeIdle`) with no `await` in between. `CloseSession` and
  `TakeOverSession` hold the slot until the DB agent has answered (and, for a new session, the read of the DB after
  it); they set no `operation`.
- **A new session** (`OpenSession`, or `TakeOverSession`): after the DB agent opened it, the state has it at once; then
  one `GetWpMachineOperatingData` (`readNow`) puts the session, the setup and the alignment of its first moment into
  the state; then, with the slot free, `SvtWpAgentNextOwnReads.readAtSessionStart()` reads the machine when the tool is
  connected, at most 5 s; then the reply. A refusal of the DB agent (a session opened in the same moment) makes the
  service read the DB once more and answer by its table again.
- **The read during a session** is a third kind of read of the agent's own (`SvtWpAgentNextOwnReads`, kind `session`):
  a timer looks once a second (`readDuringSession`), and reads (`ShowStatus`) when a session is open, the tool is
  connected, no command runs, and the copy of the facts, and the last read that was sent, are older than
  `SVT_WP_AGENT_NEXT_MACHINE_READ_MS`. The check of the connection skips while a session is open. Like every read of
  the agent's own it holds no slot, a command waits behind it, and one that hangs shows in the state after 30 s.
- **The session of the last run**: when the instance becomes active (`onActive` with `first`, or after it gave the
  machine up), the first read that is answered says whether a session is open that this run did not open. If so, the
  service closes it (`CloseWpAgentSession { reason: 'AgentRestart' }`, no header), again with every read until it
  worked; meanwhile the state shows no session and the three messages answer 503. On an activation after the machine
  was given up, the state drops the session it had (another instance may have closed it, or opened its own) until that
  first read is answered, and the three messages answer 503 as before the first read. A return within 30 s (the consumer
  of requests restarted, #431) checks nothing: the session is this run's own. A standby instance reads nothing and
  closes nothing.
- **The stop**: `closeAtStop(keptMachine)`, called by the lifecycle (below): when the instance kept the machine, the
  session messages that write end first, then the open session (or the one of the last run) is closed with
  `AgentRestart` and no header; at most 3 s in all, and a failure is logged.
- **Tests**: `SvtWpAgentNextSessionsHarness` (`modules/sessions/testing`) is the pipeline harness with no session and
  the sessions service on the same dispatcher, and five users. The fake DB client follows the rules of #427 for the
  sessions, and `holdBack(type)`/`release(type)` keep its answers back to test the races. `test-e2e/sessions/` runs the
  real tool through Kafka.

## The tool

The agent starts the WP tool as a child process (A4) and is its only caller. The tool connects to nothing by itself, and
the agent sends it no `Initialize` by itself (A15): after every start it is not connected.

**The process** (`SvtWpAgentNextToolProcess`):

- It runs `<SVT_WP_AGENT_NEXT_TOOL_COMMAND> serve [--mock] --no-log-file --log-level <level>` (no `--config`: the tool
  gets the address with each `Initialize`, A3), with no shell, in the temporary folder of the system, with pipes for
  the three streams and the environment of the agent (plus `WPTOOL_TESTING=1` when `SVT_WP_AGENT_NEXT_TOOL_TESTING` is
  true). On Linux the tool leads a process group of its own (`detached`): a signal to the group reaches all it started,
  and Ctrl+C of the agent's terminal does not reach it. On Windows `windowsHide`: no window, and a console of its own.
- `ready` sets `tool.running`, `tool.version`, `tool.startedAt`; `tool.restarts` counts the starts after the first.
- A `status` event sets `connection.connected` (and `since` when it turns true). `address` and `port` come from the
  event only while they are null: they say what the agent asked for (the function `Connect` sets them, #430, #464); the simulator
  reports `mock:0`. When the connection turns false and the event did not follow the reply of `Disconnect`,
  `lastError` is `The connection to the machine was lost` (the texts: [messages.md](messages.md#4-the-state-event)).
- **An end that the agent did not ask for** (any exit code, any signal; also a start that failed): the request in
  flight and the waiting ones are rejected, the state says `tool.running: false`, `tool.lastExit`, not connected, and
  why (`connection.lastError`; a warning that SENTIO may be left in remote mode stays there until a new connection,
  through later ends and failed starts); then the tool is started again after 1 s, 2 s, 5 s, 10 s, then every 30 s. A
  run of 60 s starts the schedule again.
- `request(command, params, { onProgress })` gives a request to the tool; it rejects with
  `SvtWpAgentNextToolEndedError` while the tool does not run. `onReady` and `onStatus` tell the rest of the agent.

**The client** (`SvtWpAgentNextToolClient`, one per run of the tool) follows the rules of the Python client
(`WPTool/wptool/client.py`):

- The output is split into whole lines at `\n` (a trailing `\r` dropped, empty lines skipped; a chunk that ends in a
  line or in a character of several bytes waits for the rest). A line that is not a JSON object is logged and dropped.
  A line with `event` is an event; else one with `status` `Success` or `Error` is a reply.
- The error output is always read, line by line, into the log of the agent with the prefix `[wptool]`, at the level of
  the tool's log line (`WARNING` → warn, `ERROR` and `CRITICAL` → error, `DEBUG` → debug, else log). Every stream and
  the process have an `error` listener.
- A line of the output or of the error output longer than 16 MiB (`SVT_WP_AGENT_NEXT_MAX_LINE_BYTES`: `\r` progress, or
  bytes without `\n`) is not kept: it is dropped up to its `\n` and logged with its length and its first 300 bytes (an
  error for the output, a warning for the error output), so that the memory of the agent stays bounded. A reply that is
  dropped so is never read: its request waits until the tool ends. The Python client has no such limit.
- The start waits for `ready` at most 30 s; else the process is killed and the start counts as failed.
- **One request in flight**: a request is written when every earlier one was answered; the others wait in order. A
  reply with the id of the request in flight, or without an id (the tool could not read the line), is its reply; one
  with another id is logged and dropped. A `progress` event with its id goes to `onProgress`. An `Error` reply is a
  value. No time limit for a reply (the tool answers every request, at worst after its own 900 s), no retry.
- **The end of the tool** is the end of its output (`close`), or 2 s after the `exit` event when the output does not end
  (a child of the tool holds it). Only then is the request in flight rejected: the reply of `Shutdown`, and of the
  last command after the input was closed, come just before the exit, and the `exit` event can come before them. A
  write to a broken pipe is logged; the end of the tool answers its request. On Linux, what still runs of the tool's
  process group at its end (a process that the tool started) is killed, with a warning in the log: nothing of a run
  lives on beside the next one.

**The stop of the tool** (`stop()`, in the stop of the agent): the requests that wait are rejected (the one in flight
is not) and later ones refused; while a request runs, only the input of the tool is closed (it ends after that
request); else `Shutdown` (the tool gives the machine back) and the end of the input. After 20 s, `terminate()`: on
Linux `SIGTERM` to the process group (the tool cuts its command and gives the machine back) and 10 s, then `SIGKILL` to
the group with a warning that SENTIO may be left in remote mode; on Windows `taskkill /pid <pid> /T /F` at once (no
signal reaches a tool with a console of its own). `terminate()` is the way of `RestartTool` (#430), followed by
`start()`: an end that the agent asked for starts nothing by itself.

**The command list** (`SvtWpAgentNextToolCommands`): `<SVT_WP_AGENT_NEXT_TOOL_COMMAND> describe` as a short process of
its own, at most 10 s, at the start, after every later start of the tool, and at every tick of the state timer while
it has never worked; one run at a time. `buildSvtWpAgentNextCommandList` of `modules/commands` makes the list
([messages.md](messages.md#3-getcommands)): the raw commands of the tool, each at least at the level `Expert`
(`svtWpAgentNextRawCommandLevel` with the floor `SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR` and the table
`SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS`, #464), and the agent's `RestartTool`.

## The run of a command

`ExecuteCommand` (#430) and the functions (#462) run in `src/modules/commands/pipeline/`
(`SvtWpAgentNextCommandPipelineModule`); what they answer, word for word, is in
[messages.md](messages.md#6-executecommand) and [messages.md](messages.md#9-the-functions). The folder is apart from the pure parts of
`modules/commands` (the list and its rules), which the tool module and the mock import: its services import the tool,
the DB and the state, and in the barrel of `modules/commands` they would make a cycle of imports with the tool.

```mermaid
flowchart LR
  H["handlers/commands<br/>ExecuteCommand"] -- "execute" --> P["SvtWpAgentNextCommandPipeline"]
  HF["handlers/functions"] --> F["SvtWpAgentNextFunctions"] -- "runPrepared" --> P
  P -- "the open project: ShowStatus" --> T
  P -- "1. data, requestId, the list" --> L["SvtWpAgentNextToolCommands"]
  P -- "2. requires" --> R["SvtWpAgentNextRequirements<br/>(the checks)"]
  R -- "idle" --> S["SvtWpAgentNextOperationSlot"]
  R -- "machineRecord" --> DB["SvtWpAgentNextDbReader.readNow"]
  P -- "3. wait for a read of its own" --> O["SvtWpAgentNextOwnReads"]
  P -- "4. request (with the orientations), progress" --> T["SvtWpAgentNextToolProcess"]
  O -- "ShowStatus" --> T
  P -- "5. after an alignment" --> A["SvtWpAgentNextAlignments"]
  A -- "AddWpAgentWaferAlignment" --> DBC["SvtWpAgentNextDbClient"]
  P & O & S --> ST["SvtWpAgentNextStateService"]
```

- **`SvtWpAgentNextOperationSlot`**: the one slot. `take(what)` tests and takes it in one step and returns the holder
  (`{ what, since }`), or `null` when it is held; `free(holder)` frees it only for that holder. It tells the state
  (`setSlotHeld`), so that `unmet` has `idle` while it is held, also before `operation` is set. The session messages
  (#432) and the setup messages (#433) take the same slot (the module exports it).
- **`SvtWpAgentNextRequirements`**: a registry of checks, one per key of `requires` (`register(key, check)`; a later
  ticket replaces or adds one). A check is a function of the request (`SvtWpAgentNextCheckInput`), the state of this
  moment, and what the checks before it found (`SvtWpAgentNextChecked`: the sender's id, the slot, the record); it
  returns `null` or the refusal (`SvtWpAgentNextRequestError`). `check(input, requires)` runs them in order and awaits
  only a check that returns a promise, so nothing changes between `session`, `toolRunning` and `idle`. The input
  carries the request's `sessionId` (checked for its form before, `null` for none) and may carry `levelOf`, a level
  that depends on the state (`TakeOverSession`, #459). When one fails
  after `idle`, the slot is freed. Every key of the contract has a check (#433): a key without one never passes (`check`
  throws an `Error`, so the request is 500), and `onApplicationBootstrap` logs an error that names it (`missing`). It
  registers `user` (the header names a user that exists, read by `SvtWpAgentNextUsers`), `role` (switched on, and the
  level by `isSvtUserRoleAtLeast`), `session` (the sender owns the session of the state, and the request's
  `sessionId` fits it, #459; no read), `toolRunning`, `idle`, `machineRecord`, `connected`, `waferLoaded` and
  `aligned` (the `setup` and the `alignment` of the state; no read; #433); #431 adds `noOldAgent`. `found.user` is the user as the DB agent has it.
- **`SvtWpAgentNextOwnReads`**: the requests that the agent sends the tool by itself, `ShowStatus` after a failed
  command, `ShowStatus { facts: false }` at every tick of the state timer while connected and no session is open, and
  the read during a session (#432, [above](#the-sessions)).
  One at a time; never while the slot is held, the tool does not run, or the instance is not active. `waitFor()` lets
  a command wait for one, at most until it is 30 s old; a read without a reply after 30 s puts `The machine does not
  answer since <time>` into `connection.lastError` until its reply.
- **Two ways in.** `execute(data, context)` is `ExecuteCommand`: a name of the command list, a raw command of the tool or
  `RestartTool` (#464: `Initialize` and `Disconnect` are not in the list, so they are 404). `runPrepared(data, run,
  context)` (#462) takes a run that a caller prepared (`SvtWpAgentNextPreparedRun`): what it is called, its level and
  `requires`, what goes to the tool (`connect`, `disconnect` or a tool command, `SvtWpAgentNextRunTool`), an optional
  step with the slot held and `operation` set (`prepare`, the reads of `AlignLoadedWafer`; its refusal ends the
  operation), and the project that must be open (`openProject`: one `ShowStatus` before the move, whose facts go into the
  state and whose `projectName` decides). It checks `sessionId` and takes the `requestId` in the same store as
  `execute`. From the checks on both are one run (`run`): the slot, `operation`, the wait for a read of its own, the
  request, the facts, the record of an alignment by the tool command that was sent, `finish`, the read after a failure.
  `connect` and `disconnect` are the code of the functions `Connect` and `Disconnect` (the agent commands `Initialize`
  and `Disconnect` shared it until #464); they send the tool's `Initialize` and `Disconnect`.
- **`SvtWpAgentNextCommandPipeline`**: `execute(data, context)`: the data, the `requestId` (`SvtWpAgentNextSeenRequests`
  of `modules/kafka`, the rule of the correlation ids), the entry of the list, the checks, then the run (`operation`,
  the wait, the request with its `progress`, the facts, `finish`: the slot freed, `operation` null and `lastResult` in
  one change, the reply, the read after a 409, 500 or 503 of a command with `needsConnection`). Before the checks it
  refuses an orientation that the caller sends; `OpenProject` and `InitProbing` go to the tool with the orientations of
  the `setup` of the state, and their warning follows `orientationChecked` of the result (#433). Before `finish` it awaits
  `SvtWpAgentNextAlignments.afterSuccess` (the record of an alignment), whose warnings go into the reply and
  `lastResult` and whose alignment into the change of `finish`. `Connect` takes the
  record that `machineRecord` read and keeps it only for that request (A3). `RestartTool` is `terminate()` and
  `start()` of the tool process, without the slot; a command cut by it gets its own text (the pipeline keeps the
  numbers of the starts of the tool that `RestartTool` ended). Once the stop of the agent began (`stopping` of the tool
  process, set by its `stop()`), it starts nothing. While the instance is not active it runs nothing: a command whose
  checks end then, or that waited for a read of its own, is refused (503) and never sent. It listens to `onRelease` of
  the instance, and looks again at the end of every command once the instance gave the machine up: one that is
  connected sends `Disconnect`, one at a time, and none once the stop of the tool began.
- The times (30 s for a read of its own and for the `ready` after `RestartTool`; the period of the read during a
  session, from `SVT_WP_AGENT_NEXT_MACHINE_READ_MS`, the check of it once a second, the 5 s of the read at a session's
  start) are the token `SVT_WP_AGENT_NEXT_COMMAND_SETTINGS`; a spec gives shorter ones.
- **`SvtWpAgentNextAlignments`** (#433, [below](#the-setup-and-the-alignment)): the record of the alignments and the
  `AlignWafer` that a `FindHome` completes.
- **Tests**: `testing/` has `SvtWpAgentNextPipelineHarness`: the real state, slot, checks, reads, publisher, alignments,
  pipeline and functions (`fn(type, data)` sends a function) with `SvtWpAgentNextFakeToolProcess` (`modules/tool/testing`: the members of the tool process that the
  pipeline uses, requests that a spec answers, `end()`, `ready()`) and the fake client of the DB agent; the wafer 24
  (load 612) and the probe card 3 are recorded, both `West`, and aligned (`recordSetup`), and `noOldAgent` passes (the
  guard of #431 is not built there). `test-e2e/commands/` runs the real tool.

## The setup and the alignment

What is on the machine and whether the wafer is aligned (A11 to A13, #433); what each message answers is in
[messages.md](messages.md#8-the-setup-and-the-alignment).

- **`SvtWpAgentNextSetup`** (`src/modules/setup/`, its handlers `handlers/setup/`): `SetLoadedWafer` and
  `SetInstalledProbeCard`. The data, then the requirement checks `user`, `role`, `session`, `idle` (the level of
  `SVT_WP_AGENT_NEXT_MESSAGE_LEVELS`), then the 503s and the 404 of the DB of the sessions
  (`SvtWpAgentNextSessions.refuseWhileDbUnknown`, `refuseWithoutRecord`: one rule for both), then the write
  (`UpdateWpMachineLoadedWafer` or `UpdateWpMachineInstalledProbeCard` of the DB agent, with the user's header and the
  id of the session of the state), then `SvtWpAgentNextDbReader.readNow()`. Around the write it calls
  `invalidateReadsInFlight()`, as the sessions do, so that a periodic read that crossed it never brings the old setup
  back. The slot is held until the read is answered. When the read fails, the setup of the write's reply goes into the
  state (a wafer without its load id), and the next periodic read completes it.
- **The checks `waferLoaded` and `aligned`** are checks of `SvtWpAgentNextRequirements` on the state (no read): a wafer
  with a load record (`setup.wafer.loadId`), an alignment (`alignment`). The commands that need them are one table of
  `svt-wp-agent-next-command-rules.ts`. `unmet` follows the same rules (`unmetOf` of the state models).
- **The orientations** (A13): the pipeline adds `waferOrientation` and `probeCardOrientation` of the `setup` of the
  state to `OpenProject` and `InitProbing` (`SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP`, the table that also takes them out of
  the command list), and refuses them from a caller. The state is right because during a session only the agent writes
  the setup (the guard of #427), it reads the DB when a session opens, and its own writes update the state at once.
- **`SvtWpAgentNextAlignments`** (`commands/pipeline/`): after a successful `InitProbing` (from its reply), and after a
  successful `FindHome` that follows a successful `AlignWafer` of the same load (the remembered `AlignWafer`: its load,
  its die, `facts.projectName`; in memory only), `AddWpAgentWaferAlignment` with the user's header and the id of the
  session, again with `invalidateReadsInFlight()` around it. It never throws: a write that fails is a warning, and the
  alignment of the state stays. It forgets the `AlignWafer` on `forget()` (the setup calls it after a `SetLoadedWafer`
  that was written or got no answer), when an `AlignWafer` fails, and after any `InitProbing` (`afterSuccess`,
  `afterFailure`); a `FindHome` of another load id records nothing. The pipeline awaits it before
  `finish`, so the write is part of the operation: the slot stays held, and no setup write comes between an alignment
  and its record.
- **"Aligned"** is what the DB recorded for the load (state decision 9): the agent never asks SENTIO.
- **Tests**: `SvtWpAgentNextSetupHarness` (`modules/setup/testing`) is the sessions harness with the setup service on
  the same dispatcher. The fake DB client follows the rules of #427 for the setup and the alignments (a new load id for
  every load, `loads`, `alignments`, the guard of the open session, `missingWafers`, `missingProbeCards`), and
  `answerByRules(type)` takes back an answer that a spec set. `test-e2e/setup/` runs the whole path of a wafer with the
  real tool through Kafka.

## The functions

The functions (#462; what each answers is in [messages.md](messages.md#9-the-functions)):

- **The table** is `EPIC_WP_AGENT_FUNCTIONS` of `Shared/svt-ts-types` (`main/src/wp-agent/rules/`): level, keys,
  `requires`, hints, the open project, whether it moves the chuck and takes long, a summary. The agent, the mock agent
  and the page read it; the names are an enum (`EpicWpAgentFunction`), and `SvtWpAgentNextKafka.MessageType` has each
  name and its `...Reply`.
- **`SvtWpAgentNextFunctions`** (`src/modules/functions/`) has one builder per function (a spec checks them against the
  table, and the handlers are made from them): the keys (`svtWpAgentNextFunctionParamsOf`), then `runPrepared` of the
  pipeline with the row of the table and what goes to the tool. `Connect` and `Disconnect` are `connect` and
  `disconnect`; the moves and `Contact` one tool command; `MoveToDie` `MoveChuckRowColumn` with `projectName` of the
  alignment; `AlignLoadedWafer` reads the project and the wafer from the DB agent in `prepare` and gives `InitProbing`
  (`svtWpAgentNextAlignmentFit`). It reads nothing that it keeps.
- **The handlers** (`handlers/functions/`, `SvtWpAgentNextFunctionsHandlers`): one definition per function of the
  service, `<Function>` with the reply `<Function>Reply`.
- **The rules that the mock shares** are pure functions of `modules/commands/svt-wp-agent-next-function-rules.ts`, with
  their texts (`SVT_WP_AGENT_NEXT_FUNCTION_TEXT`).

## The old WPAgent

Two programs must never drive one machine (A16 of the plan). The tool cannot see the old WPAgent, but the agent reads its
heartbeats: every listener of the old agent sends `{ timestamp, status, waferAgentName, wpMachineId, proberConnected,
proberInitialized, appVersion }` on `svt.wp-agent.heartbeat` every 2 s (`WPAgent/services/WPHeartbeat.py`).
`modules/old-agent/` (#431):

- **`SvtWpAgentNextHeartbeatConsumer`**, the second consumer of the agent: a plain kafkajs consumer whose group is new
  for each consumer (`svt-wp-agent-next.<machine>.old-agent.<8 hex>`), at the end of the topic (`fromBeginning:
  false`), never committing (`autoCommit: false`), with its own kafkajs client (`-old-agent`). **It never creates the
  topic**: kafkajs would create it at `subscribe`, so the consumer has `allowAutoTopicCreation: false`, and before it
  subscribes it asks an admin client whether the topic is there (`listTopics`). While it is not, it looks again every
  30 s; while the broker does not answer, every 5 s. A crash follows the rule of the consumer of requests (`restart:
  true`: nothing; else one new consumer after 5 s, after a new look for the topic). It knows `topic` (`unknown`,
  `missing`, `present`) and `listeningSince` (the time of its last join, `null` while it is no member of its group).
- **`SvtWpAgentNextOldAgentGuard`**: a heartbeat is for this machine when its `wpMachineId` is `machine.id` of the
  state, or its `waferAgentName` (trimmed, without case) is the machine name or the name followed by `_DEV`
  (`WPAgent/utilities/WPMachineName.py`); a record that cannot be read is skipped. Such a heartbeat sets
  `oldAgent.seenAt` (when the agent got it) and `oldAgent.active`; a timer of 10 s after the last one sets `active`
  false. The state service makes no event for a change of `seenAt` alone, so an event comes only when `active`
  changes. It registers the check `noOldAgent` (it reads the state and the consumer's `topic` and `listeningSince`
  only; [messages.md](messages.md#6-executecommand)). It starts the consumer in `onActive` and stops it in `onRelease`:
  the consumer runs while the instance keeps its machine, also during the 30 s of a restart of the consumer of requests.
- It sees an old listener on the same broker only.

## Start and stop

`SvtWpAgentNextLifecycle` (`src/app/`), called by `main.ts` after `app.init()` (which registers the handlers):

1. the topics: created when missing; while the broker does not answer, again every 5 s, said in the log;
2. the producer;
3. the client of the DB agent, in the background;
4. the consumer of requests (it joins its group; the first read from the DB, and the start of the consumer of
   heartbeats of #431, come when it becomes active);
5. the timer of the state;
6. the tool: `wptool serve` (it runs on its own from here, restarts included) and `describe` for the command list. A
   standby instance runs its tool too;
7. `main.ts` listens on the HTTP port.

The stop (`enableShutdownHooks`, `beforeApplicationShutdown`), in this order:

1. the consumer of requests, so that no new command arrives (the instance gives the machine up at once: when the tool
   is connected, the pipeline of the commands sends `Disconnect` then, #430, and the tool ends after it in step 4);
   then the consumer of heartbeats of #431 leaves its group;
2. the open session is closed (`AgentRestart`, no header, at most 3 s; #432), when the instance kept the machine as the
   stop began: whoever held the machine takes control again after the restart;
3. a run of `describe` that is still going ends, and none starts after it;
4. the tool ([above](#the-tool)): the waiting requests rejected, `Shutdown` or the end of its input, 20 s, the signals;
5. the reply of the request that was in flight (`SvtWpAgentNextRequestConsumer.settle`, at most 5 s), and one last state
   event when the instance was active as the stop began (`SvtWpAgentNextStatePublisher.last`, which also ends the
   timer);
6. the client of the DB agent, the producer.

The mock (#441) uses the same lifecycle with no tool module and no sessions module: step 6 of the start and steps 2, 3
and 4 of the stop are skipped. `main.ts` also logs an unhandled rejection instead of letting it end the process.
