# WPAgentNext PoC: progress notes

What each ticket of [#425](https://github.com/SVT-WP2/SVTSW/issues/425) did, what it found, and what the next ones must know. Every pull request of a ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Pull request | Note |
|---|---|---|---|
| [#426](https://github.com/SVT-WP2/SVTSW/issues/426) W1 | done | [#440](https://github.com/SVT-WP2/SVTSW/pull/440), squash-merged into `405-wp-tool` as `6baaffcb` | its notes are in `Documentation/Tools/wp-tool/progress.md` |
| [#427](https://github.com/SVT-WP2/SVTSW/issues/427) D1 | done | [#442](https://github.com/SVT-WP2/SVTSW/pull/442), squash-merged into `425-wp-agent-next` as `e282f693` | migration 7, the four messages, the guard |
| [#428](https://github.com/SVT-WP2/SVTSW/issues/428) N1 | done | [#444](https://github.com/SVT-WP2/SVTSW/pull/444), squash-merged into `425-wp-agent-next` as `e63acf40` | the app, the Kafka layer, `GetState`, the state and its events, the read of the DB, the whole contract and its types, CI |
| [#441](https://github.com/SVT-WP2/SVTSW/issues/441) M1 | done | [#445](https://github.com/SVT-WP2/SVTSW/pull/445), squash-merged into `425-wp-agent-next` as `21230862` | the mock agent (`npm run start:mock`), the builder of the command list, `_Mock`, the shapes of the contract for the specs |
| [#429](https://github.com/SVT-WP2/SVTSW/issues/429) N2 | done | [#447](https://github.com/SVT-WP2/SVTSW/pull/447), squash-merged into `425-wp-agent-next` as `4e1eb931` | the tool process `wptool serve` and its client of the JSON lines, the restarts and the stop, `GetCommands` from `describe`, the fake tool, the tool spec, Python in CI |
| [#430](https://github.com/SVT-WP2/SVTSW/issues/430) N3 | done | [#448](https://github.com/SVT-WP2/SVTSW/pull/448), squash-merged into `425-wp-agent-next` as `e706abbf` | `ExecuteCommand`, the requirement checks and the operation slot, `Initialize`, `Disconnect`, `RestartTool`, the reads of the agent's own, the live view (`facts`, `hints`, `addressChanged`, `operation`, `lastResult`) |
| [#431](https://github.com/SVT-WP2/SVTSW/issues/431) N4 | in review | [#449](https://github.com/SVT-WP2/SVTSW/pull/449) | the consumer of the old WPAgent's heartbeats, `oldAgent` of the state, the check `noOldAgent`; the connection kept across a restart of the consumer of requests (the owner, 2026-12-01) |
| [#432](https://github.com/SVT-WP2/SVTSW/issues/432) N5 | in review | [#452](https://github.com/SVT-WP2/SVTSW/pull/452) | the checks `user` (401 without the header), `role`, `session`; `OpenSession`, `CloseSession`, `TakeOverSession` in the DB; the close at the stop and after a crash (`AgentRestart`); the read during a session (`SVT_WP_AGENT_NEXT_MACHINE_READ_MS`) |
| [#433](https://github.com/SVT-WP2/SVTSW/issues/433) N6 | in review | [#454](https://github.com/SVT-WP2/SVTSW/pull/454) | `SetLoadedWafer`, `SetInstalledProbeCard`; the checks `waferLoaded`, `aligned` (every key has a check now); the orientations of `OpenProject` and `InitProbing`; the alignment record and its warnings |
| [#434](https://github.com/SVT-WP2/SVTSW/issues/434) N7 | in review | [#456](https://github.com/SVT-WP2/SVTSW/pull/456) | the image (Node 22, Python 3.12, the tool, `tini`), the compose services of dev (`svt-wp-agent-next-wpsim`) and prod (none on), the shared lock folder of the tool, the three workflows, the local stack with the simulator, the mock and a real machine |
| [#435](https://github.com/SVT-WP2/SVTSW/issues/435) U1 | in review | [#450](https://github.com/SVT-WP2/SVTSW/pull/450) | the BFF module `wp-agent`: the eight routes, the state consumer, the stream (SSE), the general send helper, the connect check per reply topic, the topics, nginx |
| [#436](https://github.com/SVT-WP2/SVTSW/issues/436) U2 | in review | [#453](https://github.com/SVT-WP2/SVTSW/pull/453) | the page `/wp-machines/details/:wpMachineId`: the clients of the routes and of the stream (with the watch of silence), their mock twins, the page-scoped facade, the header, the session panel, the state panel, the take-over dialog, the Details link of the card |
| [#437](https://github.com/SVT-WP2/SVTSW/issues/437) U3 | in review | [#455](https://github.com/SVT-WP2/SVTSW/pull/455) | the commands panel built from the command list (groups, reasons, hints, marks, the form of each command), the confirm dialog, the activity panel, the setup dialog (wafer, probe card), `recordSetup`, the mock twin's commands and rules |
| [#459](https://github.com/SVT-WP2/SVTSW/issues/459) | in review | [#460](https://github.com/SVT-WP2/SVTSW/pull/460) | `sessionId` in four requests; the check `session` by manual and exclusive sessions; the new tables of `OpenSession`, `TakeOverSession` (`Expert` only for another user's session) and `CloseSession`; the same in the mock agent, the page and its mock twin |
| [#461](https://github.com/SVT-WP2/SVTSW/issues/461) | built | not opened yet (branch `461-db-wp-project-alignment`) | `WaferProbeProject.alignmentProjectName` (migration 8); the die rule `col,row` of `svt-ts-types`; `UpdateWaferProbeProject`; `PUT /api/wp-projects/:id` (Expert); the field, the column and the Edit action of the projects page |
| [#462](https://github.com/SVT-WP2/SVTSW/issues/462) | built | not opened yet (branch `462-wp-agent-next-functions`, on `461-db-wp-project-alignment`) | the nine functions, each its own message type; their table in `svt-ts-types`; the second way into the pipeline (`runPrepared`); the read of the open project before a move; `AlignLoadedWafer` from a WP project of the DB; the hint `openProject`; the same in the mock agent (its WP projects, `_Mock closeProject`) |
| [#463](https://github.com/SVT-WP2/SVTSW/issues/463) | built | not opened yet (branch `463-ui-wp-agent-next-functions`, on `462-wp-agent-next-functions`) | the nine routes of the functions in the BFF (`POST .../functions/<route>`), their types and DTOs; the header's Connect, Reconnect and Disconnect as the functions; the functions panel with the warning of the open project; the dialog of the alignment; the functions of the UI's mock twin (`_CloseProject`) |
| [#464](https://github.com/SVT-WP2/SVTSW/issues/464) | built | not opened yet (branch `464-wp-agent-next-raw-commands`, on `463-ui-wp-agent-next-functions`) | `ExecuteCommand` for raw commands only: every raw command at least `Expert` (one floor constant, one table to raise a command), `Initialize` and `Disconnect` out of the list (404), `SetInstalledProbeCard` `User`, the texts of `connected` and `aligned` name the functions; the same in the mock agent, the page (no commands panel for a `User`) and its mock twin |
| [#438](https://github.com/SVT-WP2/SVTSW/issues/438) P1 | not started | | a run by a person |

## Changes to the tickets

What a ticket did differently from its text, and why. Later tickets build on what was done, not on the text.

**#427 (D1).** The tables, the messages, the texts and the guard are as the ticket says. Small additions and fixes:

- `GetWpMachineOperatingData`: `wpMachineName` must be 1 to 50 characters after trimming (the length of the column;
  the ticket said "not empty"). A name that two machines have in different cases (the unique constraint of `name`
  is case-sensitive, so they can exist) is a `BadRequest`: `Wafer probe machine '<name>' names <n> machines
  (<names>): give each machine a name that differs in more than case`. The ticket did not cover it; the agent must not
  pick one of two records, because the address comes from the record.
- `CloseWpAgentSession` of an unknown machine answers `NotFound`, `Wafer probe machine <id> not found`, as the other
  three messages do (the ticket named it for `OpenWpAgentSession` and `AddWpAgentWaferAlignment` only).
- `AddWpAgentWaferAlignment`: `alignDieCol` and `alignDieRow` must be in the range of a PostgreSQL `integer`
  (`... must not be greater than 2147483647`), else the insert would end in `UnexpectedError`.
- `OpenWpAgentSession` checks the header before `data`, in the order of the ticket. `takeOver: null` is no take-over.
- The handlers check that the machine exists before the repository takes the lock: the lock takes the id as a
  PostgreSQL `integer`, and an id out of that range would fail there.
- The two existing setup writes read the machine again after the lock (`refresh: true`); without a race nothing
  changes.
- `closedByUserId` of a close is the user of the request, also for `AgentRestart` when a header is sent (the column
  note of the ticket, "null for `AgentRestart`", describes the agent's own close, which sends no header).
- `SVT_DB_WP_WAFER_LOADED` and `SVT_DB_WP_WAFER_UNLOADED` moved from `svt-db-wp-machines.repository.ts` to the load
  entity file (same barrel), so that the two WP repositories do not import each other. The trim of the user DTOs is
  now the shared `trimmedText` of `modules/dispatch`.
- The UI enums spec changed in two lines, not one: the title said "four more".
- `npm run db:schema:update:dump` compares an index by its name only (MikroORM 7.2.8): a changed column or `WHERE`
  of `WpAgentSession_machineId_open_idx` would not show. The e2e spec tests both rules of `WpAgentSession` on the
  database (`database-schema.md` §9 says so).
- The review (#443), on the owner's answer: `openedAt`, `closedAt` and `alignedAt` are stamped with
  `now() AT TIME ZONE 'utc'`, not `CURRENT_TIMESTAMP` as the ticket said ("as `SvtUser.createdAt`"), so that they are
  UTC whatever the `TimeZone` of the database. The columns stay `timestamp without time zone`.

**#428 (N1).** The app, the Kafka layer, the contract and the types are as the ticket says. Additions and fixes:

- **The partition stays with its holder.** kafkajs's own assigner gives the one partition of the request topic to the
  first member id in sorted order, and the broker makes member ids at random: a second instance with the same machine
  name would take the partition from the active one in half of the cases (A2 says the second one waits). The request
  consumer uses its own assigner, `svtWpAgentNextHolderAssigner` (`src/modules/kafka/`): each member says in its join
  what it holds, and the leader leaves it there; a partition that nobody holds goes round robin, as before. The Kafka
  spec checks that the first instance stays active and the second is standby, and that the standby one takes over when
  the active one stops.
- **The group of the DB client has an instance id**: `svt-wp-agent-next.<machine>.<8 hex of the run>-client` (the
  ticket: `svt-wp-agent-next.<machine>-client`; the client id is as the ticket says). The reply topic of the DB agent has
  one partition and a `ClientKafka` can send only while its consumer holds it: with one group for the active and the
  standby instance, one of the two clients would never be ready, and an instance that becomes active could be left
  without one. The client never commits (`run: { autoCommit: false }`), so the broker forgets the group of a run that
  ended, and a new client starts at the end of the reply topic.
- **Three parts, not two**: `joining` (the consumer is no member of its group: the start, a crash, the stop) besides
  `active` and `standby`. `joining` acts as standby; the "this one waits" line is logged only in `standby`.
- **A change of `db.checkedAt` alone is no real change**: it makes no event (the next one carries it). Else every
  read of the DB would make a second event every 5 s.
- **An event when the instance becomes active**, so that the BFF sees the state at once.
- **One event at a time.** A change while an event is on its way makes one more event after it, with the document of
  that moment (never a queue: at most one waits). An event that goes out cancels the event that a change had planned for
  the same turn.
- `GetState` gives `sentAt` now, and `seq` of the last event (0 before the first one).
- A record without `kafka_correlationId` is run (nothing to drop it by); a request without `kafka_replyTopic` is run
  and gets no reply, as the ticket says.
- The config: the machine name is 1 to 50 characters after trimming (the column of the DB); the broker is `host:port`
  with a port 1 to 65535; `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS` is 100 to 60000 (the ticket gave no range).
- `SvtWpAgentNextDbClient` has `start()` and `stop()` besides `request()` (empty ones in the abstract class): the
  lifecycle starts and stops the real client in its order. "Ever read" is `SvtWpAgentNextStateService.dbEverRead`; a
  `NotFound` counts as read.
- The start and the stop are one class, `SvtWpAgentNextLifecycle` (`src/app/`), not in the layout of the ticket.
- kafkajs logs a normal rebalance ("The group is rebalancing, so a rejoin is needed") as an error: the agent writes it
  at debug level.
- The whole app is `strict` (DbAgentNext is strict in `src/db` only).
- The Kafka spec has three cases more than the ticket: the reply headers and partition, an unknown type, and the
  handover to the standby instance.
- `UI/tsconfig.base.json` did not change: the new folders are reached through the existing barrels.

**#441 (M1).** The mock agent is as the ticket says. Additions and fixes:

- **The flow of the broker spec has `MoveChuckWide` before `MoveChuckContact`**: a die move ends in the off-axis area
  (the tool moves there first), and the tool's contact check refuses contact outside the probing area. The spec checks
  that `409` too. (#430's flow has the same order.)
- `InitProbing` takes the steps of the tool: 7 of 1 s, and 9 when the alignment project is another one (the ticket: 7).
- `hangNext`: the next tool command waits `seconds` before it runs, then takes its own time; `seconds` is not times the
  speed (an explicit wait, for the `202` path of the BFF). `failNext` and `hangNext` apply to the next command that
  passes the tool's own checks, `Initialize` and `Disconnect` included (the agent sends them to the tool).
- `_Mock`: `origin: 'agent'`, `requires: ['user', 'role']` (not `toolRunning`, `idle`: it works during a command and while
  the tool is down); it sets neither `operation` nor `lastResult`. Its parameters: `action`; `on` (true) for `oldAgent`
  and `dbDown`; `code` (500) and `message` for `failNext`; `seconds` (30, at most 3600) for `hangNext`; `address`,
  `port` for `setAddress`. `toolCrash` while the tool is down: `409 The tool is not running: it starts again by itself`.
- The machine keeps its state across a crash of the tool, as a prober does (the tool's simulator would start over).
- The text of `toolRunning` with a `lastExit` (#430 says only "with `tool.lastExit` when there is one"):
  `The tool is not running (it ended: signal SIGKILL at <time>): wait until it runs again`. `<exit>` of #429's texts is
  `signal <name>` or `exit code <n>`.
- Texts that the tickets do not give, made here: `command must be the name of a command: a text that is not empty`,
  `params must be an object`, `requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID
  fits)`, `process must be a text of 1 to 50
  characters`, `waferId must be an integer, or null` (also `probeCardId`), `orientation is required with a wafer:
  North, East, South or West`, `orientation must be a text (North, East, South or West), or null`, and for a die label
  `The mock agent has no die maps: give col and row instead of the label '<label>'`.
- `requestId` is 1 to 64 characters of `A-Z a-z 0-9 . _ -`, the rule of #430 that this ticket asked the mock to follow
  (the review of #445 made it so; the pull request had accepted any text of 1 to 64 characters). The contract file says
  it too now (`pattern` of `ExecuteCommandMessage.requestId`), so that the BFF (#435) checks the same set; a UUID fits.
- The order of the checks of a message: its data (400) first, then `requires` in their order (as #430 says for
  `ExecuteCommand`). For `ExecuteCommand`: the data, a `requestId` taken before (409), an unknown command (404), an
  orientation sent by the caller (400), `requires`, then the parameters of an agent command (the tool checks its own
  after the agent's checks).
- The contract file got a section "The mock agent" in its description, and `agent.mock` says that it is true for the
  mock too. No shape changed. The comment of `EpicWpAgentStateAgent.mock` in `Shared/svt-ts-types` was left as it is (a
  change there runs the CI of the UI for a comment).
- **The check of every reply against the shared types** is `src/modules/contract/`: shapes typed with the types they
  mirror (so a key added to or removed from a type fails `npm run typecheck`, which CI runs; the specs are not
  type-checked in CI), used by the specs of the mock for every reply and every state event.
- Build: `webpack.config.js` (the `webpackConfigPath` of `nest-cli.json`) makes `dist/main.js` and `dist/main.mock.js`
  in one run; `start:mock` is `nest start --watch --entryFile main.mock`. The agent's bundle has nothing of the mock.
- The mock's app module is in a file of its own (`svt-wp-agent-next-mock-app.module.ts`): `ConfigModule.forRoot` reads
  and checks the environment as soon as its file is imported, which a unit spec must not do.
- `docs/mock-users.example.json`: the users of the UI's mock DB agent, for a mock next to it. `.github/workflows` did
  not change: the job `ci` builds both bundles and runs `test-e2e/mock/` with the Kafka spec.

**#429 (N2).** The tool process, its client, the restarts, the stop and the command list are as the ticket says.
Additions and fixes:

- **The `status` event and `Disconnect`.** The ticket: "when `connected` turns false and no `Disconnect` was the request
  in flight". The tool writes the event after the reply line, when no request is in flight any more; the client gives
  each `status` event the command whose reply came just before it (`onStatus(status, after)`), and `Disconnect` is
  checked there.
- **The connection after it ends**: `address`, `port`, `since` are `null` and `addressChanged` false (the contract: "null
  while not connected"), after a `status` event that says not connected and after the end of the tool. A new connection
  clears `lastError`; `Disconnect` keeps the one that was there.
- **A start that failed** (no process, no `ready` within 30 s, an end before `ready`) counts as an end that the agent did
  not ask for (the schedule of the restarts); its `connection.lastError` is `The tool did not start: <reason>` (a text the
  ticket does not give; the mock never fails a start). `tool.restarts` grows at each start after the first, also one
  that fails.
- **`describe` runs at the start of the agent and after every *later* start of the tool** (`start > 1` of
  `onReady`), so that the first start does not run it twice; and at every tick while it never worked. A later run that
  fails keeps the last list.
- **The handlers are one module per group** (`handlers/state/`, `handlers/commands/`), imported by
  `SvtWpAgentNextHandlersModule`. The mock imported that module and answers `GetCommands` itself: two handlers of one type
  end the start. The mock's app module and its test harness import `handlers/state` only.
- **The lifecycle takes the tool and the command list as `@Optional()`**: the mock uses the same lifecycle with no tool
  module, and skips the steps of the tool. The mock's bundle has the tool's code (not run).
- **The stop**: consumer → the run of `describe` that goes on → the tool → `SvtWpAgentNextRequestConsumer.settle(5000)`
  (the reply of the request that was in flight) → `SvtWpAgentNextStatePublisher.last(wasActive)` (one last event) → the
  DB client → the producer. `last` sends although the instance is no more active: the consumer leaves its group first, and
  the publisher sends nothing for an instance that is not active.
- **The error output of the tool** goes to the log at the level of the tool's log line (`WARNING` → warn, `ERROR` and
  `CRITICAL` → error, `DEBUG` → debug, else log), with the prefix `[wptool]`.
- **The variables**: `SVT_WP_AGENT_NEXT_TOOL_COMMAND` blank is the default; its JSON form must be a list of texts whose first
  is not empty. `SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL` is one of `DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL` (any case).
- **The tool spec needs the broker too** (`SVT_WP_AGENT_NEXT_E2E_KAFKA=1`): it runs real agents through the harness of
  #428. `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another program than `python -m wptool` (a venv). It also checks that
  the mock's copy of `describe` equals the tool's (the ask of the #441 review).
- **The Kafka spec runs the fake tool**: the broker harness gives every agent `test/fake-tool/fake-tool.mjs` unless a spec
  names another tool; it got a case `GetCommands` over Kafka.
- **Windows**: steps 3 and 4 of the stop are one, `taskkill /pid <pid> /T /F`, after the 20 s (as the ticket says).
- Smaller: `SvtWpAgentNextStateService.current` (the document, to read a part); the times of the tool are the token
  `SVT_WP_AGENT_NEXT_TOOL_SETTINGS` (a spec gives shorter ones); `SvtWpAgentNextToolProcess.createClient` is the seam of the
  spec of the schedule (fake timers); the CI job got `timeout-minutes: 30`.

**#430 (N3).** `ExecuteCommand`, the checks, the slot, the agent commands, the reads of the agent's own and the live view
are as the ticket says. Additions and fixes:

- **The pipeline is `src/modules/commands/pipeline/`**, a folder with its own barrel and module
  (`SvtWpAgentNextCommandPipelineModule`), not in the barrel of `modules/commands`: the tool module imports that barrel
  (the list), and the services of the pipeline import the tool, so one barrel would make a cycle of imports (a class
  `undefined` in the metadata of Nest's injection).
- **`user` (the owner's answer on #448, 2026-11-30: "make nullable, but when it is not null check that the user
  exists; the permissions come later").** `operation.userId` and `lastResult.userId` are `number | null` now (the
  contract and `Shared/svt-ts-types`): `null` for a request without `svt_userId`, which `ExecuteCommand` runs until the
  permissions of #432. A header that is there must be a user id (401 `The header svt_userId must be a positive
  integer`) of a user that the DB agent has (401 `Unknown user: <id>`; 503 `The DB agent does not answer: the user <id>
  cannot be checked`, the texts of the mock). The user is read by `SvtWpAgentNextUsers` (`src/modules/users/`,
  `GetAllUsers` with the filter `ids`, kept 30 s; a user read before counts as it was while the DB agent does not answer;
  an unknown user is not kept), a part of A9 that #432 builds on. The ticket said "a key without a check passes". The
  mock still refuses a request without the header (401, the rule of #432): it is ahead of the agent there, as for roles
  and sessions.
- **`hints` and `connection.addressChanged` follow from the document in the state service** (`withDerived` in
  `svt-wp-agent-next-state.models.ts`), as `unmet` did: not "set by whoever sets `facts`" (#428's note) and not only
  "with every read from the DB". So the tool process, the reader, the pipeline and the mock leave them right whoever
  changes `facts`, `connection` or `machine`. `SvtWpAgentNextStateChange` has no `hints` any more; the mock's `update` no
  longer works them out. `addressChanged` is false without a record.
- **`unmet` has `idle` while the slot is held** (`SvtWpAgentNextStateService.setSlotHeld`, called by the slot), also
  during the checks after `idle` (the read of `machineRecord`) and, from #432, while a session or setup message writes;
  and still while `operation` is set (the mock sets no slot flag).
- **`machineRecord`**: the read is `SvtWpAgentNextDbReader.readNow()` (also while standby or while a periodic read is
  pending); its answer changes the state as the periodic read does. Texts the ticket does not give: another status of
  the DB agent is 503 `The DB agent answered <status>: <message>` (the text of `db.lastError`), data that cannot be read
  503 `The DB agent sent data that the agent cannot read`.
- **Before the list is known** every name but the three agent commands gets the 503 (an unknown name cannot be told
  from a tool command then), except `Shutdown`, which the list always leaves out: 404.
- **A `requestId` is taken** once the data passed its checks, also when the request is refused later (as the mock);
  the agent's own UUIDs are not kept. The store is `SvtWpAgentNextSeenRequests` of `modules/kafka` (10 minutes, at most
  1000).
- **The parameters of the agent commands** are checked after the requirement checks (the mock's order; the slot is
  freed on a refusal), with the tool's texts: `Unknown parameter '<name>' for <command>`, `Invalid type for 'force':
  expected boolean`. `force` takes what the tool takes (a boolean, `true`/`false`, `1`/`0`, `yes`/`no`); `user` and
  `waferAgentName` are ignored, as the tool ignores them.
- **`Initialize`** does not set `connection.address`/`port` before it sends (#429's note suggested it): the state says
  what was sent at the reply (`null` while not connected, as the contract says), and when the tool's `status` event
  comes first in the same chunk, the reply overwrites `mock:0` in the same turn (one event). `since` is kept when the tool
  was connected to the same address and port without `force` (the tool's "Already connected"), as the mock. A failed
  `Initialize` while connected changes nothing (the tool keeps a live connection).
- **A failed `Initialize` keeps the warning that SENTIO may be left in remote mode** (#429's open point, "#430 decides
  with the owner"): the owner agreed on #448 (2026-11-30). The warning is still true after a failed `Initialize` (no
  connection was made, so SENTIO was not given back), the reply of `Initialize` and `lastResult.message` carry the reason,
  and one rule holds: the warning goes only with a new connection. Without the warning, the message of a failed
  `Initialize` is `connection.lastError`. The mock does the same now (`svt-wp-agent-next-mock-agent.service.ts`, a case in
  its actions spec).
- **`Disconnect`** sets not connected at its reply (`lastError` kept), without waiting for the `status` event.
- **`RestartTool`**: its 503 text is `The tool did not start again within 30 s: the agent keeps starting it, and its log
  says why` (the ticket gives none). It sets `lastResult` (success or 503) and no `operation`. Two at once share one
  restart. A parameter is 400.
- **Step 2**: when the tool ended while the command waited for a read of the agent's own, the command gets the 503 of
  `toolRunning` and was never sent.
- **A read of the agent's own without a reply after 30 s**: when its reply comes, `connection.lastError` gets back the
  text that the "does not answer" text replaced (only if it is still there). The check of the connection also waits
  while the tool does not run or another read waits; it is not gated on the instance being active.
- **Standby**: `Disconnect` goes through `request()` of the tool process, which queues it after the command in flight;
  it holds no slot and sets no `lastResult`. It also happens at the stop of the agent (the consumer leaves first): the
  tool then ends after `Disconnect` instead of `Shutdown`, and the machine is given back either way.
- **Tests that differ from the text**: `_Sim delay` cannot delay `ShowStatus { facts: false }` (it calls `is_alive()`,
  not a method of the simulator), so the hanging read is the read of the facts after a failed command, with
  `get_current_index` (the first query of the facts) delayed by 60 s. The flow moves to the die `col 0, row -1`. The fake
  tool's `describe.json` got `_Wait { ms }` for the Kafka spec's command of 40 s (the counts of the tool's list spec
  changed with it).
- `Shared/svt-ts-types`: `userId` of `EpicWpAgentStateOperation` and `EpicWpAgentStateLastResult` is `number | null`;
  the comments of `requestId` and `EpicWpAgentStateAgent.mock` follow the contract now (the #441 review's note).

**#431 (N4).** The consumer of heartbeats, `oldAgent` and the check `noOldAgent` are as the ticket says. Additions and
fixes:

- **The owner's decision of 2026-12-01 (from the review of #430): the connection is kept across a restart of the
  consumer of requests.** Before, a crash of that consumer (kafkajs starts it again, for example after a restart of the
  broker) made the instance `joining`, and the agent sent `Disconnect` at once: a person had to send `Initialize`
  again, even in a session. Now the instance keeps its machine for 30 s (`SvtWpAgentNextInstanceService.keepsMachine`,
  `SVT_WP_AGENT_NEXT_KEEP_MACHINE_MS`): it runs nothing meanwhile (a command whose checks end then, or that waited for a
  read of its own, is `503 This agent instance does not serve <name> at this moment: send the command again in a few
  seconds` and never sent; no read of its own), and sends no state event. Active again within 30 s, it goes on. It gives
  the machine up (`onRelease`, which replaced `onInactive`; the pipeline sends `Disconnect` when connected) when it
  becomes standby, when the agent stops (`stop()`, called by the stop of the consumer of requests), and when it is not
  active again within 30 s. The contract, `messages.md` and `architecture.md` say it; the mock did not send the
  standby `Disconnect` before and does not now (`mock.md`).
- **The consumer of heartbeats runs while the instance keeps its machine**, from its activation until it gives the
  machine up, also during the 30 s above (the ticket: "only an active agent runs it"). So a short restart of the consumer
  of requests does not cost the 6 s of "cannot tell yet", and a listener of the old agent that starts meanwhile is seen.
- **`oldAgent.seenAt` is the time the agent got the heartbeat**, by its own clock, not the `timestamp` of the heartbeat
  (the clock of the old agent's host). A new group starts at the end of the topic, so a heartbeat that it reads is new.
- **A change of `oldAgent.seenAt` alone makes no event**, as `db.checkedAt` (the state service compares without both):
  else every heartbeat would be an event every 2 s. An event comes when `active` changes, as the ticket says.
- **The group is new for each consumer** that the agent builds (also the one after a crash that kafkajs did not start
  again), not only at each start of the agent: `svt-wp-agent-next.<machine>.old-agent.<8 hex>`.
- **kafkajs 2.2.4: `allowAutoTopicCreation` is an option of `kafka.consumer()`** (and of `producer()`), not of the client
  (`new Kafka`) as the ticket says; the consumer has it. Its look for the topic is `listTopics` of an admin client, whose
  metadata requests never create a topic. While the broker does not answer that look, it tries again every 5 s (the
  ticket gives the 30 s of a missing topic only).
- **"In its group for less than 6 s"** counts from the consumer's last `GROUP_JOIN`: a rejoin after a crash starts the 6 s
  again. `<n>` of the 503 is the rest of the 6 s rounded up, or 6 while the consumer is no member of its group (also
  before the agent looked for the topic).
- The name of a heartbeat is trimmed too (`WPAgent/utilities/WPMachineName.py` does so); `wpMachineId` counts only as a
  number equal to `machine.id` (no record read yet: the name only).
- The command list already had `noOldAgent` in `requires` (#441, #429): nothing changed there. The check comes after
  `machineRecord` for `Initialize` and before `connected` for a tool command, so a move while not connected gets the
  409 first.
- **The broker spec** (`test-e2e/old-agent/`) has two cases: the topic missing (the agent does not create it, and
  `Initialize` runs), then the topic created before the start of a second agent (it subscribes at once), heartbeats every
  2 s (409 for `Initialize` and `MoveChuckXY`; the fake tool has no `MoveChuckWide`), and `Initialize` again 10 s after
  the last one. The look every 30 s for a topic that appears later is in the unit spec, so the broker spec does not wait
  30 s. It deletes the topic before and after it runs.

**#435 (U1).** The BFF module `UI/apps/epic-measure-api/src/modules/wp-agent/`, its routes, the consumer of the state
events and the stream are as the ticket says. Additions and fixes:

- **The general send helper** is `sendEpicKafkaRequest(client, topic, message)` (with `toEpicKafkaRecord` and
  `EpicKafkaRecord`) in `src/common/kafka/epic-kafka-request.models.ts`. `sendEpicDbAgentRequest` and
  `toEpicDbAgentKafkaRecord` call it; their callers and their spec did not change.
- **The connect check** reads the reply topics of each client from NestJS's protected `responsePatterns`
  (`epicKafkaClientReplyTopics`): a client is ready when it holds a partition of each of them (a client with none is
  ready). Its unit spec got the reply topic on its fake clients, and two cases, and a case with a real `ClientKafka`
  that fails when NestJS renames or drops `responsePatterns` (an upgrade would otherwise make every client "ready" at
  once). The owner's answer (2026-12-01, the question of #450): keep `responsePatterns` with that guard, rather than a
  list of reply topics kept by each module.
- **The topics** are `EPIC_MEASURE_API_KAFKA_TOPICS` (the BFF) and `E2E_KAFKA_TOPICS` (the harness), the WP agent's from
  `SvtWpAgentNextKafka.TOPIC_SETTINGS`. The unit spec of `ensureEpicMeasureApiKafkaTopics` got the WP topics in the
  lists of the broker of its two cases, and a third case.
- **The waits are a provider** (`EpicWpAgentSettings`, token `EpicWpAgentSvc.SETTINGS`, the values of the ticket in
  `EPIC_WP_AGENT_SETTINGS`), so that the e2e spec sets short ones. `TestSetup.init(customize)` takes a change of the
  testing module; `TestSetup.provider(token)` and `TestSetup.url` are new. **`TestSetup.close()` stops the consumer of
  the state events together with the Kafka clients**: else its stop (kafkajs waits for the fetch in flight) came after
  theirs, and every spec file closed in 9.4 s instead of 4.8 s.
- **The machine name** is trimmed, and the BFF sends the trimmed name. Its rule (`EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH`,
  100) and the rule of a `requestId` (`EPIC_WP_AGENT_REQUEST_ID_PATTERN`) are in `svt-ts-types`, `wp-agent/rules/`.
- **The BFF checks only the shape of a body** (with `TransformKeepPlainValue` on every member): a text `process`, a
  boolean `takeOver`, an integer or `null` for `waferId` and `probeCardId` (the key is required), a text or `null` for
  `orientation`, an object `params`. The values (the process of 1 to 50 characters after trimming, the orientations, the
  command and its parameters) are the agent's to check, with its texts.
- **The types**: `EpicWpAgentExecuteCommandRequest`, `EpicWpAgentOpenSessionRequest`, `EpicWpAgentSetLoadedWaferRequest`,
  `EpicWpAgentSetInstalledProbeCardRequest`; `EpicWpAgentMachineState` (`GET state` and the data of the stream),
  `EpicWpAgentCommandList`, `EpicWpAgentExecuteCommandResponse` (`...Done | ...Pending`), `EpicWpAgentSessionResponse`,
  `EpicWpAgentSetLoadedWaferResponse`, `EpicWpAgentSetInstalledProbeCardResponse`, `EPIC_WP_AGENT_EVENTS_PING`. The
  answer DTOs exist for Swagger only (the state as `object`); the BFF answers the keys of the type, never extra keys of
  a reply. The state document is passed on as the agent sent it.
- **A reply of `GetState` that an event overtook is not kept**: a state of the same run (`agent.startedAt`) with a
  lower `seq` than the one kept, or (the review) the same `seq` with an earlier `sentAt`: an event that came after the
  reply of `GetState` made after it. `GET state` then answers what is kept.
- **Texts the ticket does not give**: `The WP agent of <name> is not online: it sent no state in the last 15 s. Check
  that it runs, then send the command again` (503 of `POST commands`); `The WP agent of <name> sent a reply that the BFF
  cannot read` (500: no envelope, a `Success` without data, a `GetState` without a readable state); `The WP agent of
  <name> answered <status>` (a refusal without a message); `wpMachineName must be the name of a machine: 1 to 100
  characters after trimming` (400); the text of a wrong `requestId` is the mock's.
- **The consumer of the state events** tries again every 5 s after a start that failed or a crash that kafkajs does not
  restart, and says so once; kafkajs's own log is off for it. It ends the streams when the module stops (`stopped$`),
  so that the HTTP server can close.
- **nginx**: a `location` of its own for the events route (a regular expression, so it wins over `/api/`).
- The title of the Routes spec did not change; no test of the existing routes changed.

**#432 (N5).** The users, the roles, the sessions and the read during a session are as the ticket says. Additions and
fixes:

- **Names.** The users service is #430's `SvtWpAgentNextUsers.find(id)` (the ticket: `SvtWpAgentNextUsersService.getUser`),
  with `nameOf(id)` for the name of the owner. The sessions are `SvtWpAgentNextSessions` (`src/modules/sessions/`), the
  handlers `src/modules/handlers/sessions/`. The levels of the messages that are not commands are one table,
  `SVT_WP_AGENT_NEXT_MESSAGE_LEVELS` of `modules/commands` (the mock uses it too).
- **The 503s of the session messages come right after `user` and `role`** (and `idle` for `TakeOverSession`), before
  their tables, in this order: the session of the last run is being closed; the machine was never read, or the last
  read failed (`db.ok` false: "the DB agent is away"), with the text of that read (`The DB agent does not answer:
  <reason>`, or `The DB agent answered <status>: <message>`); then 404 without a record (not for `CloseSession`). So
  `OpenSession` of another user answers 503 while the DB agent is away ("Done when"), not the 423 of the table, and so
  do the sender's own session and `CloseSession` (the ticket names 503 for all three). The mock does the same now (A22):
  `requireSessionDb`.
- **A refusal of the DB agent**: `OpenSession`/`TakeOverSession` read the DB again and answer by the table once more; a
  second refusal is 503 `The DB agent answered <status>: <message>` (a text of #430). `CloseSession` refused (the
  session was closed in the DB meanwhile) reads again and answers 409 or 423 by what the DB says.
- **A read that crossed a write is left out.** A periodic read that was sent before a write of a session was answered,
  and answered after it was sent, could bring back the session that the write ended (commands of the new owner would
  get 423 for one period). The sessions service calls `SvtWpAgentNextDbReader.invalidateReadsInFlight()` when it sends a
  write and when the answer comes; such a read puts only `db` and `machine` into the state. The ticket did not cover it.
- **The view of the session**: `SvtWpAgentNextDbReader.viewSessionsWith(view)`; the sessions service shows the session of
  a read with the name of the owner (`users.nameOf`; a user never read is read in the background and the name comes with
  a later change), or none while the session of the last run is being closed. `stateOfOperatingData` takes the view.
- **`TakeOverSession` frees the slot when the DB part is done** (the write, and the read of the DB after a new session),
  before the read of the machine: a read of the agent's own never starts while the slot is held. `CloseSession` checks
  the session, then takes the slot with `SvtWpAgentNextRequirements.takeIdle(type)` (no `await` in between).
- **The session of the last run** is checked at the first activation, and also when the instance is active again after
  it gave the machine up (standby, or not active again within 30 s); not after a return within 30 s (#431). A session
  that this run opened is never closed that way. On such a later activation the state drops the session that it had
  (another instance may have closed it since) until the first read is answered, and the three messages answer 503 as
  before the first read (the review).
- **The stop** waits for a session message that writes (within the 3 s), then closes the session of the state, or the
  one of the last run that is still being closed. Only an instance that kept the machine (`keepsMachine` as the stop
  began) closes anything.
- **The read during a session**: a read that failed is tried again after `SVT_WP_AGENT_NEXT_MACHINE_READ_MS`, not every
  second (the agent counts from the last full read that it sent, as from `facts.readAt`). The read when a session opens
  waits first for a read of the agent's own that is on its way (within the 5 s). `facts` takes the facts of every full
  `ShowStatus` of the agent's own (`after: ShowStatus`).
- **`operation.userId` and `lastResult.userId` stay `number | null`** in `Shared/svt-ts-types` and the contract (the
  owner's answer of #430); since #432 they are always the sender. The contract says so; the types did not change
  (Question 1 of the pull request).
- **Tests that differ from the text**: users kept 30 s are tested with a fake `Date`; the pipeline harness now holds the
  session 88 of user 12 by default (`holdSession`, `endSession`), and its specs of the reads of the agent's own that
  used the check of the connection use the read during a session (`harness.second()`) or end the session first. The
  broker specs of #430 and #431 open a session (`SvtWpAgentNextTestAgent.openSession()`).

**#436 (U2).** The page `/wp-machines/details/:wpMachineId`, its clients, the facade, the header, the session panel
and the state panel are as the ticket says. Additions and fixes:

- **The stream client is `EpicWpAgentEventsClient`** in `epic-ui/api` (`wp-agent/services/`), with the token
  `EPIC_WP_AGENT_EVENT_SOURCE_FACTORY` that makes the `EventSource` (a spec gives a fake one). Its values are
  `{ kind: 'status', status: 'open' | 'down' }` and `{ kind: 'state', machineState }` (`EpicWpAgentEvents`). Data that
  is not an `EpicWpAgentMachineState` is dropped. The `EventSource` runs outside the Angular zone, the values are given
  inside it.
- **A stream that gives no event for 30 s counts as dead**: the client says `down`, closes the `EventSource` and opens
  a new one at once (`EpicWpAgentEvents.SILENCE_MS`). Found by hand: after a stop of the BFF behind the dev server of
  `npm run start::ui`, the browser kept the old request of the stream open with nothing coming and no error, so the page
  never noticed, and the stream did not come back when the BFF did (a "Done when" of the ticket). The keep-alive of the
  BFF has no data, so the browser does not dispatch it and the page cannot tell a dead stream from a quiet one: while
  the agent is offline, the page opens the stream again every 30 s (one request; its first event is the state now).
  The ticket's client had only the 5 s after the browser gave up. A question on the pull request. (Changed in #437:
  the ping has data now, and counts as a sign of life.)
- **The facade drops a state older than the one it shows** (same `agent.startedAt`, lower `seq`, or the same `seq`
  sent earlier), as the BFF does: a `GET state` that a state of the stream overtook. The ticket did not say.
- **The polling starts 2 s after the stream was opened and is not open yet**, as well as after a break: the facade
  starts with the stream `down`. `polling` (a signal) is true from the first ask until the stream is open; the header
  shows "No live stream: the page reads the state every 2 s" only then, so that the mark does not blink at every load.
- **The calls of the facade never reject**: they resolve to `CallResult` (`{ ok: true, value }` or `{ ok: false,
  message }`). zone.js reports a promise that rejects at once (a mock answer, `throwError`) as unhandled before a
  native `await` takes it; a call that resolves to its error has no such case.
- **A `202` entry ends as "result not known" only with a newer state document than the one the page had at the
  `202`**: a state that the page already had when the answer came does not end it (the request may still be in the
  agent's checks). The ticket says "a state that shows neither"; this waits for the next one (at most 5 s while the
  agent is online). A `200` entry takes the message of the `lastResult` of its `requestId` when a state brings it (the
  answer of `POST commands` has none).
- **`requestId`** is `crypto.randomUUID()`, or a UUID made from `crypto.getRandomValues` where `randomUUID` is missing:
  `randomUUID` exists only in a secure context (HTTPS or `localhost`), and the dev and prod UI are served over plain
  HTTP from a host name.
- **Connect** while not connected; **Reconnect** and **Disconnect** while connected (the ticket listed the three with
  Reconnect "when connected"; Disconnect while not connected sends nothing useful). Their reasons come from the
  command list: while the list is not read, every button that sends a command says "The command list of the agent is
  being read" or "could not be read"; the page has no knowledge of single commands (A19).
- **Texts the ticket does not give**: `The command list of the agent could not be read: the page tries again with the
  next state`, `... is being read`, `The agent has no command <name>`, `A command is running` (`idle` unmet with no
  `operation`: a session message holds the slot), `Your last command: <command>: <outcome>` (the header), `checking`
  (the agent before the first answer), `no wafer recorded`, `none recorded`, `not known: the agent has not read the DB
  yet` (`setup: null`), `no command runs`, `no command ended in this run of the agent`, the take-over dialog.
- **The notice of a lost session** is shown in the session panel until it is dismissed (**OK**), and once as a toast.
- **`busy`** is an `operation` or `idle` in `unmet` (a session message holds the slot too).
- **The mock twins** are one small agent per machine name (`EpicWpAgentMockAgents`, shared by the two clients):
  `CERN WP` free, `Prague WP` held by "Mock Operator" (user 99, no mock log-in) with a wafer and an alignment, so that
  "held by another user" and "Take over" can be tried with no backend. `RunPTPA` is the command of five seconds. It
  uses the address of the mock record (`getMockEpicWpMachinesList`).
- **`EpicWpAgentMock.newState(change)`** (`epic-ui/api/__mock__`) is a whole state document for the specs and the mock.
- The take-over dialog is a component of its own (`EpicWpMachineTakeOverDialogComponent`): the shared confirm dialog
  renders its message as HTML, so a user name must not go there (as the users page, #396).
- No e2e spec: the ticket asks for Vitest specs only, and the BFF did not change (`npm run e2e::api` was not run).

**#433 (N6).** The setup messages, the two checks, the orientations and the alignment record are as the ticket says.
Additions and fixes:

- **Where the parts are.** `src/modules/setup/` has the two messages (`SvtWpAgentNextSetup`) and
  `src/modules/handlers/setup/` their handlers, as the ticket says. The checks `waferLoaded` and `aligned` are registered
  by `SvtWpAgentNextRequirements` itself (they read the state only, as `connected`), and the record of the alignments is
  `SvtWpAgentNextAlignments` in `src/modules/commands/pipeline/`: the pipeline awaits it before `finish`, and a service in
  `modules/setup/` would need the pipeline module while the pipeline needs it (a cycle of modules). The setup service calls
  its `forget()` after a `SetLoadedWafer`.
- **"Remove the not enforced yet path"**: a key of a `requires` list without a check never passes now: `check()` throws
  an `Error` (the dispatcher answers 500 `Unexpected error while processing <type>`), and `onApplicationBootstrap` logs
  an error that names it (`missing`). The agent still starts (A15). The test: with the guard of #431, every key of every
  `requires` of the command list (from the real `describe`) and of the messages has a check, and `missing` is empty
  (`svt-wp-agent-next-requirements.spec.ts`).
- **The order of the checks of the setup messages**: the data (400) first, then `user`, `role`, `session`, `idle`, then
  the 503s and the 404 of the DB, which are those of the session messages (`SvtWpAgentNextSessions.refuseWhileDbUnknown`
  and `refuseWithoutRecord`, public now: one rule), then the 503 of an instance that is not active. So "not read yet"
  (503) and "no record" (404) come after the 423 of `session`, and in practice the 423 answers them (a state without a
  read has no session). The mock's order is the same.
- **Texts the ticket does not give** (the mock's, #441): `waferId must be an integer, or null` (also `probeCardId`; also a
  missing key), `orientation must be a text (North, East, South or West), or null`, `orientation is required with a
  wafer: North, East, South or West` (also for a blank text); another status of the DB agent for a setup write is 500
  `The DB agent answered <status>: <message>`; `NotFound` is 404 with the DB agent's text. A refusal of the alignment
  write: the DB agent's text for `BadRequest` and `NotFound`, else `The DB agent answered <status>: <message>`; no
  answer: the client's text (`The DB agent did not answer within <n> ms`, `The DB client is not ready`). A trailing
  period of a reason is not doubled. A reply of `InitProbing` without `projectName`, `alignmentProject` or `alignDie` (the
  tool always sends them) is `The alignment was not recorded: the reply of InitProbing has no projectName,
  alignmentProject or alignDie.`
- **`SetInstalledProbeCard` whose read after the write fails**: the probe card of the write's reply, the wafer of the
  state (with its load id), the alignment as it was (the ticket said it for `SetLoadedWafer` only).
- **The key `orientation` is required in both setup messages** (the review): its value may be `null` (for the probe
  card also with a probe card: "optional, as in the DB agent"), but a missing key is 400 `orientation must be a text
  (North, East, South or West), or null`, as the schema of the contract, the types of `Shared/` and the BFF have it.
  The pull request had taken a missing key as `null`, and so had the mock since #441; both refuse it now.
- **The `AlignWafer` is forgotten also when the tool ends during it** (it failed). The mock did not do so; it does now
  (A22, with a case in its spec). Its die is taken from the parameters as integers (an integer text too, as the tool
  takes it); other values remember nothing. **The review added two cases to the ticket's list**: it is forgotten after
  an `InitProbing` whatever its outcome (it aligns again with its own die and project; without this, a `FindHome` after
  it recorded the die and the alignment project of the older `AlignWafer` as the newest alignment of the load), and
  when the write of a `SetLoadedWafer` gets no answer (the DB agent may have written the load). The mock does the first
  too (it has no write without an answer). A successful `FindHome` does not forget it: a second `FindHome` records one
  more row (the ticket's list; Question 1 of the pull request).
- **The reads of the DB that cross a setup write or an alignment write are left out** (`invalidateReadsInFlight`, as the
  sessions of #432 do): else a periodic read sent before the write would bring the old setup or alignment back for one
  period.
- **The warning of the orientation** takes its reason from what the agent sent (the setup at that moment, which nobody
  can change while the command holds the slot).
- **Tests that differ from the text**: the pipeline harness now has a setup by default (the wafer 24 with the load 612
  and the probe card 3, both `West`, aligned; `recordSetup(aligned)` sets it in the fake DB and in the state with the
  record) and registers a `noOldAgent` that passes (the guard is not built there); `setRecord` keeps the setup. The
  sessions harness starts without a setup (as before). The case "marks the operation, shows its progress ..." of the
  pipeline spec runs `RunPTPA` instead of `InitProbing` (an `InitProbing` records an alignment now). The commands broker
  spec records the wafer 24 and the probe card 3 in its fake DB. Step 9 of the broker spec of the setup aligns again
  before the restart: after step 8 the new load has no alignment that could come back.
- **Not changed**: `Shared/svt-ts-types` (the types of the two messages, their replies, the warnings and the keys were
  right), `DbAgentNext/`, `WPTool/`, `WPAgent/`, `UI/`.

**#437 (U3).** The commands panel, the activity panel, the setup dialogs and the mock twin are as the ticket says.
Additions and fixes:

- **One setup dialog for both** (`EpicWpMachineSetupDialogComponent` with `kind: 'wafer' | 'probeCard'`, opened by
  `EpicWpMachineSetupDialogService`), not two: the two differ only in their list, their texts and whether the orientation
  is required. It sends through a callback of its data (`record`, the facade's `recordSetup(kind, { id, orientation })`),
  so that a dialog opened by a root service needs no page-scoped facade; `disabledReason` is a signal of the page.
- **The forms are not `BaseFormWithFactoryComponent`s** (Recipe 5): the form of a command is made at run time from its
  `params` by pure functions (`EpicWpMachineCommandForm`), and the panel keeps one form group per command (made again
  when its `params` change) so the values stay while the page is open. The setup dialog has two `FormControl`s.
- **Run** of a command with parameters opens its form ("Run …"); the form has **Run <command>** and **Close**. A command
  without parameters is sent at once (`ShowStatus` has one, `facts`, so it opens a form; **Read now** sends it bare).
- **The activity**: an entry has `userId`, `sentHere` and `code` now (the HTTP status of a refusal, mapped back to the
  agent's status by `EpicWpMachineAgent.statusOfCode`). The `lastResult` of the first state of the visit is not added
  (it ended before the page was opened; the state panel shows it). **A `202` entry that ended as "result not known"
  takes its `lastResult` when it comes later** (the "Left" of the #436 review). The header's "Your last command" is the
  last entry of this page (`lastActivity` skips the others).
- **The setup is disabled also while `setup` is `null`** ("The setup is not known: the agent has not read the DB yet"),
  after the reasons of the ticket, in the agent's order (`user`, `role`, `session`, `idle`, then the DB): the agent
  answers that case with its 503. A failed setup call is shown in the dialog only, not as a toast too.
- **A hint key that the page does not know** gets a general warning ("The machine may refuse the command (<key>)").
  A **required boolean** whose default is `true` starts checked (the only field that is filled in: a checkbox has no
  empty state). An optional select has a "default" entry; the probe card's orientation has "none".
- **The confirm dialog** is a component of its own (`EpicWpMachineCommandConfirmDialogComponent`), as the take-over
  dialog: the shared one renders its message as HTML.
- **The mock twin** (`EpicWpAgentMock.getCommands()`, 15 commands): `_Wait` answers `202` after 2 s, not 20 s (it is a
  demo); `Echo` (group `Other`) has an `object` parameter and one of the type `array`, which no command of the tool has
  today, so that the page's JSON fields can be tried. It now checks the parameters with the tool's texts, the contact
  check of `MoveChuckContact`, `waferLoaded`, `aligned` and the orientation of a wafer, and works out `hints` by the
  agent's rule (`In Default` at the off-axis camera counts as separation; `probingArea` outside `Probing`).
  `RestartTool` holds no slot, as in the agent.
- **Found by hand**: the activity panel is sticky beside the long commands panel (the list of the tool has 31 commands),
  and the **Change** buttons sit at the right end of the setup rows, so that the values stay in the column of the facts.
- **The keep-alive of the stream has data** (the owner's decision of 2026-12-01, question 1 of #453, added by the
  review of #455): the BFF's `ping` every 15 s is `event: ping` with `data: {"at":"<ISO time>"}`
  (`EpicWpAgentEventsPing` in `Shared/svt-ts-types`), which a browser dispatches. `EpicWpAgentEventsClient` listens to
  it and counts it as a sign of life for its 30 s rule, and gives the page nothing for it: a stream that is only quiet
  while the agent is offline stays open, and only a dead one is opened again. The mock twin needs nothing (it never
  goes quiet).

**#434 (N7).** The image, the compose services, the lock folder, the workflows and the local stack are as the ticket
says. Additions and choices:

- **The image** (`WPAgentNext/Dockerfile`): the runtime stage is `python:3.12-slim-bookworm` with `/usr/local/bin/node`
  copied from `node:22-bookworm-slim` (both Debian 12, so `node` finds its C library; both versions fixed by the
  tags). No `npm` in the runtime: the production `node_modules` come from the build stage. `tini` and `procps` from
  Debian (`pkill`, `ps`); the user `svt`, uid and gid 10001; `/tmp/wptool` with mode `1777`. The health check is
  `node -e` with `fetch` every 10 s, start period 30 s. About 465 MB.
- **`WPAgentNext/package.json` got the five version scripts** (`next-major-version` ... `next-snapshot-version`, as
  `DbAgentNext`): `wp-agent-next-release.yml` runs them. No code of the agent changed.
- **The service lists are the compose files.** The ticket asked for two lists, one per environment, each in one place;
  the dev list is needed by `wp-agent-next.yml` and `wp-agent-next-manual.yml`. The deploy jobs read the services from
  the compose file of the environment (the keys `svt-wp-agent-next-*` that are not commented out, with `sed`), so the
  compose file is the one list, and a list can never name a service that is commented out. Dev: `svt-wp-agent-next-wpsim`;
  prod: none (its deploy fails with a message while none is on; the option is hidden anyway).
- **The lock folder**: on the servers the host folder `/opt/docker/svtsw/wptool-lock` (`type: bind`,
  `create_host_path: false`), made once per host by an admin with `sudo install -d -m 1777 ...`; a missing folder stops
  only the agent's container (`bind source path does not exist`). On the local stack the named volume
  `svt-wptool-lock--local`, which compose makes and which takes the `1777` of the image's folder.
- **The local stack** (`Dev/docker-compose.swtsw.yml`): `svt-db-agent-next` (built from `DbAgentNext/Dockerfile`, with
  `DB_SCHEMA` in `Dev/.env.example`) replaces the C++ `svt-db-agent`. The mock (`svt-wp-agent-next-mock`, machine
  `WPMIT` record 1 of the example data by default) and a third service that the ticket did not name,
  `svt-wp-agent-next-machine` (a real machine, `SVT_WP_AGENT_NEXT_TOOL_MOCK=false`, the name from `WP_AGENT_NEXT_MACHINE`,
  default `WPMIT`), are behind the compose profiles `mock` and `real-machine`: a plain `up` does not start them, naming
  the service does. So a mock and a real agent of one name are never started together by accident (A22). The three
  share the image `svt-wp-agent-next:local`.
- **`wp-agent.yml`**: the tag filter got `'!svt-wp-agent-next-*'`, and the `if` of `docker-registry-create--release` and
  of the commented `deploy-dev--release` got `&& !startsWith(github.ref, 'refs/tags/svt-wp-agent-next-')`. Nothing else.
- **The block of WPMIT** names one more condition than the ticket: the old WPAgent of WPMIT is stopped (A16).
- **`Environment/deploy-service.sh` did not change.** Checked: the service `svt-wp-agent-next-wpsim` gives
  `SVT_WP_AGENT_NEXT_WPSIM_VERSION` and the container `svt.wp-agent-next-wpsim--dev` (the name of its block); the
  retired service `svt-wp-agent` is matched by its exact name, so its clean-up never touches the new services; the
  template line is added to `versions.env` at the first deploy; the agent answers `/health` within seconds, far below
  the 180 s of `--wait`.
- **Left**: the `sessionTimeout` of the DB client's consumer (the nit of the #428 review: 30 s by kafkajs's default, so
  after a broker restart the DB client can send again only after about 38 s). The deployment does not need it; it is a
  change of the agent's code for a ticket of its own.
- **Not changed**: the code of the agent, the contract and the mock (no behaviour changed), `WPTool/`, `WPAgent/`,
  `Environment/deploy-service.sh`.

**#459.** Manual and exclusive sessions are as the ticket says. Decision 6: the owner's role model of 2026-12-11 says
that a `User` may take over the own session that is not manual, and an `Expert` any session; so `TakeOverSession` needs
`Expert` only for the session of another user. Two cases that the owner did not name are built as the ticket proposed,
with the role `User`: `TakeOverSession` with no session open, and a take-over of the sender's own manual session with
another process (a program of the user takes the machine from the page). Additions and choices:

- **One file of rules for the agent and the mock agent**: `src/modules/commands/svt-wp-agent-next-session-rules.ts`
  (`svtWpAgentNextSessionIdOf`, `svtWpAgentNextCheckSession`, `svtWpAgentNextOpenOutcome`,
  `svtWpAgentNextTakeOverLevel`, `SVT_WP_AGENT_NEXT_MANUAL_PROCESS`, `SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL`), with its
  own spec. Each keeps its texts; the agent's are `svtWpAgentNextSessionRefusal` of the requirements (exported, also
  `svtWpAgentNextOwnerName`).
- **The role of `TakeOverSession` depends on the state**: `SVT_WP_AGENT_NEXT_MESSAGE_LEVELS` has `User` for it, and the
  check input got an optional `levelOf(state, userId)`, which the check `role` uses in the same step as `idle`. The
  command list's levels did not change.
- **The setup service**: `beforeWrite` returns `{ machineId, openSessionId }`, the id of the session of the state that
  `session` let the request in with; the writes send that id, never the request's.
- **The e2e of #432** (`test-e2e/sessions/`): its session `Probing` is exclusive now, so its requests carry the id; the
  `403` of `TakeOverSession` for a `User` is for another user's session, as before.
- **The page**: `isMySession` is a session of my user with the process `SESSION_PROCESS`; a session of my user with
  another process is `isMyOtherProcess`, the kind `myProcess` of `sessionOf` (text `Your process <process> holds the
  machine since <time>`, no **Release**, **Take over** for every role), and the reason `Held by your process <process>`
  (`heldText`) of commands and setup. `heldByOther` of the facade is true for it too: the page cannot send into it.
  `canTakeOver(me, session)` takes the session. The take-over dialog has `myProcess` in its data. `sessionNoticeOf`
  speaks only of a manual session of mine: a session of my process that ends is not the page's.
- **The UI's mock twin**: `openSession` follows the tables (with the process of the request), and the 423 of a manual
  request in an exclusive session (`needsSessionId`) and of `OpenSession` on one's own session (`ownSessionHeld`), with
  the agent's texts. It cannot send a `sessionId`: an exclusive session there comes only from `openSession` with
  another process.
- **The check by hand** of the ticket was done in the review of #460 (2026-12-11), with the mock agent as `CERN WP`,
  the UI's mock DB agent, the BFF and the page on the local broker, logged in as `user` (role `User`). The requests of
  the "program" went from a kafkajs script, as the Kafka UI sends them, with the header `svt_userId` 4. Two tabs ran
  commands in one manual session. `OpenSession { "process": "Measurement 1" }` made the page say `Your process
  Measurement 1 holds the machine since ...`, with **Take over** and no **Release**, and every command and setup change
  of the role `User` that needs a session disabled with `Held by your process Measurement 1`. **Take over** (the dialog
  names the process) gave a new manual session; `ExecuteCommand` and `CloseSession` with the old `sessionId` got 423
  `Session 2 is not the open session: ...`, and a manual command passed. A `TakeOverSession { "process": "Measurement
  2" }` of the same user then showed `Your process Measurement 2 took over the machine` in both tabs.
- **The review of #460** added two specs of the sessions service: the role of `TakeOverSession` comes from the session
  of the state in the step of `idle` (a `User` gets 403 for another user's session, not the 409 of a running command nor
  the 503 of a DB agent that does not answer; no spec failed when `levelOf` was left out), and the take-over of a
  measurement by hand with a held-back reply of the DB agent (the measurement's requests with its id get 409, then 423).
- **Not changed**: the BFF, `DbAgentNext/`, `WPTool/`, `WPAgent/`, the state document, `GetCommands`.

**#461 (DB :: WP Project :: alignment).** Built as the ticket says, with its proposed decisions 3 to 6 as written. Where
the text left a choice:

- **An empty or blank `alignmentProjectName` in `UpdateWaferProbeProject` is a `BadRequest`** (`data.update:
  alignmentProjectName must be 1 to 100 characters long`): the table of the update says "1 to 100 characters after
  trimming, or `null`". The create stores it as `NULL`, as its text says. The form sends `null` for an empty field.
- **The order of the checks of the update**: the id, the validation of `data.update`, the die, the enums, the JSON of
  the map, then `NotFound` (the write looks the row up). An unknown id with a wrong body gets the `BadRequest`.
- **The unique name of the update** answers the general text of the agent, `Failed entry creation: an entry with the same
  unique value already exists`, also for an update (`DbAgentNext/docs/messages.md` §1.4).
- **The die rule**: spaces only (no tab) around the comma and the text; leading zeros and `-0` are dies, written as
  `0,7`.
- **The BFF drops `wpMachineId` and `waferTypeId`** of the body of `PUT /api/wp-projects/:id` (the `ValidationPipe` with
  `whitelist`): through HTTP they are ignored (`200`, the machine stays). The DB agent refuses them as unknown keys.
- **The shared rule is tested in `DbAgentNext`** (`svt-db-agent-next-wp-die.spec.ts`): `svt-ts-types` has no specs.
- **The mocks**: the mock twin of the API client has a fourth project with the die `1.1` and no alignment project (the
  mark of the grid), and its third project is `Project #3` (two were `Project #1`). The mock DB agent has dies `col,row`
  only. Both refuse as the BFF and the DB agent do, in their order (a blank alignment project in an update is a `400`
  there too).
- **The Details dialog stays** read-only for every role; Edit is its own action.
- **The check by hand** of "Done when" (a laptop with the DB agent, the BFF and the UI: an Expert changes a project and
  a `User` cannot) was not done: it is left to a person (the review of the pull request, or #438). The e2e of the BFF
  covers the routes (`200` for an Expert, `403` for a `User`), and the Vitest specs the form, the grid and the store.

**#462 (WPAgentNext :: Function Messages).** Built as the ticket says, with its proposed decisions 6 to 9 as written.
Where the code differs from the text, or the text left a choice:

- **`Disconnect` has `noOldAgent`** in its `requires` (`user`, `role`, `session`, `toolRunning`, `idle`, `noOldAgent`).
  The ticket's table left it out, but the agent command `Disconnect` has it (A16: it changes the machine, so the
  command list gives it `noOldAgent`), the ticket asks for one implementation of both, and a `Disconnect` of this tool
  while an old WPAgent drives the machine gives SENTIO back under the old agent. The safer and smaller choice; a question
  for the owner. A spec checks that `Connect` and `Disconnect` have the `requires` of `Initialize` and `Disconnect`.
- **The table has `params`** (the keys of each function besides the frame), so that the agent, the mock and the page
  read the keys from one place. The rest of the row is as the ticket says (`level`, `requires` with `user` and `role`
  first, `hints`, `openProject`, `movesChuck`, `long`, `summary`). `movesChuck` means "it moves the chuck" here
  (`AlignLoadedWafer`, `MoveChuckToSeparation` and `Contact` too), not "the tool's separation check runs", which is what
  `movesChuck` of a command entry means; the hint `separation` shows where the tool checks it.
- **The run of `AlignLoadedWafer`**: `operation` is set when the checks have passed, then the two reads of the DB agent
  (the project, then the wafer; both before the table), so a refusal of the table or of the DB agent ends the operation
  with `lastResult`, as a refusal of the open project does. Texts the ticket does not give: data of the DB agent that
  cannot be read is 503 `The DB agent sent data that the agent cannot read`; a missing orientation shows as `none` in
  the orientation text; an `alignmentDie` of `null` as `("")`. The orientations are compared exactly after trimming
  (both are values of the enum `waferMapOrientation`).
- **The read of the open project** comes after the wait for a read of the agent's own and the checks that the instance
  is active and the tool runs, and these two are looked at again after it. A failed read: the reason is the error of the
  tool's reply, the text of the end of the tool, the error of the query `get_project` in `facts.errors` (or the first
  error there: after a timeout the tool asks nothing more), `SENTIO did not report it`, or `the reply of ShowStatus has
  no facts`. A trailing period of the reason is not doubled.
- **The hint `openProject`** is set for an empty `projectName` only; `null` (the query failed) says nothing.
- **`MoveToDie`**: a key that is there counts as given, also with `null` (`{ col: null, row: null }` is 400); a blank
  label is no label. The label is sent as it came.
- **The frame**: the keys of the frame are `wpMachineName`, `requestId` and `sessionId`; `user` and `waferAgentName`,
  which the tool and the agent commands ignore, are unknown keys of a function. The `requestId` store is the one of
  `ExecuteCommand`: an id taken by one is taken for the other.
- **The record of the alignments** (`SvtWpAgentNextAlignments`) gets the tool command that was sent and its parameters
  (`afterSuccess(request.command, request.params, ...)`); before, it got the name of the entry and the caller's
  parameters, which are the same for every raw command.
- **The e2e** (`test-e2e/functions/`) runs the three moves after the alignment: the simulator has no project open before
  it, so a move before it is the 409 (the spec shows it, with nothing but the read sent to the tool).
- **The mock**: two more projects than the ticket lists, one that aligns on itself (7 steps of `InitProbing`) and one of
  another machine, so that every refusal of the table but one can be seen. `The loaded wafer <id> is not in the DB`
  cannot happen in the mock: every wafer that can be recorded is in its "DB". `_Mock failNext` also fails the read of the
  open project (the read is a tool command of the mock's machine), which shows the 503.
- **Not changed**: `ExecuteCommand`, `GetCommands`, the command list and every level (#464); the BFF and the page
  (#463); `DbAgentNext/`, `WPTool/`, `WPAgent/`.
- **The checks by hand** of "Done when" (the mock agent with the Kafka UI) were not done in this run: they are left to
  a person. The mock's spec (`svt-wp-agent-next-mock-functions.spec.ts`) sends the same requests through the
  dispatcher.

**#463 (UI :: WPAgentNext :: Function Routes and Machine Page).** Built as the ticket says. Where the code differs from
the text, or the text left a choice:

- **The BFF e2e plays the agent with the fake of #435** (`E2eFakeWpAgent`), not with the mock agent of #441: the ticket
  says "against the mock agent as the specs of #435 do", and the specs of #435 use the fake (the mock needs its own app,
  `test-e2e/README.md`). The fake answers `AlignLoadedWafer` by the project id (`answeringByProjectId`: 1 a success, 3 a
  refusal with a text of the agent): the spec checks what the BFF sends and passes on, not the agent's rule of a fit.
- **The route names** are one map in `svt-ts-types`, `EPIC_WP_AGENT_FUNCTION_ROUTES` (`connect`, `disconnect`,
  `move-chuck-to-separation`, `move-chuck-to-off-axis`, `move-chuck-to-safe-position`, `align-loaded-wafer`,
  `move-chuck-to-probing-area`, `move-to-die`, `contact`), used by the controller and the API client. The bodies are
  `EpicWpAgentFunctionRequest` (`requestId?`), `EpicWpAgentConnectRequest`, `EpicWpAgentAlignLoadedWaferRequest` and
  `EpicWpAgentMoveToDieRequest` (`col?`, `row?`, `label?`: a union does not fit a DTO class; the agent checks that the
  body is one of the two), with `EpicWpAgentFunctionRequestOf<F>`; the answer is `EpicWpAgentFunctionResponse`
  (`EpicWpAgentFunctionDone | EpicWpAgentExecuteCommandPending`).
- **The BFF sends the keys of the function that the body has** (the table's `params`), never with `null`: the DTOs
  answer `400` for `force`, `col`, `row` or `label` with `null` (the contract has no `null` for them; changed by the
  review). A `sessionId` of a body is dropped by the global pipe (the DTO has none).
- **The header's buttons need no command list any more**: they are the functions `Connect` and `Disconnect`, known from
  the table, so "The command list of the agent is being read" is no longer a reason for them. What they show and the
  other reasons are as before (`connectionButtonsOf(agent, me)`; the header lost its inputs `commands` and
  `commandsLoading`).
- **The texts of the reasons are those of the commands** (one rule, `whyCommandCannotRun`, with the function's row): the
  reason of `aligned` is still `The wafer is not aligned: run InitProbing`, as the agent's own text still names
  `InitProbing` (#464 changes both).
- **The panel shows marks** (the level, "moves the chuck", "takes long") as the commands panel does, and an empty panel
  says `Your role has no function of the machine` (no user). **To a die** has a toggle "Column and row" / "Label" and
  **Move**; a label is sent as it was typed.
- **The dialog of the alignment closes when Align is pressed**, before the answer: the answer is usually the `202` after
  20 s, and a refusal comes as a toast and in the activity panel, as for every function. It reads the projects and the
  loaded wafer itself (`fetchWpMachineProjects`, `GET /api/wafers/:id`). A wafer with no orientation fits no project; the
  dialog says so. A project with a problem says `Missing: a valid alignment die ("1.1"), an alignment project. Correct the
  project on the projects page`.
- **The state panel's alignment** reads `aligned at <time> for the project <projectName> (alignment project
  <alignmentProject>), die (<col>, <row>)` (it named only the alignment project before).
- **The mock twin**: the "DB" of its `AlignLoadedWafer` is the projects client and the wafers client of the mode with no
  backend (taken through the injector when an alignment asks), so a project corrected on the projects page counts at
  once (a read that fails is the agent's `503`); `_CloseProject` (group `Testing`, level `Expert`) is the way to have no
  open project (as `_Mock closeProject`); `Initialize` keeps
  the open project of the machine now (it reset the facts before); a label of `MoveToDie` is refused as by the agent's
  mock (no die maps). The UI's mock projects did not change: `CERN WP` has `Project #1` (North) and `#2` (South), so a
  wafer recorded `North` there lists one project and picks it; `Prague WP` has `#3` (South, aligns on itself) and `#4`
  (East, old die `1.1`, no alignment project), which shows a row that cannot be picked.
- **Not changed**: the agent and its contract (`WPAgentNext/`), the raw commands on the page (#464), the projects pages,
  `DbAgentNext/`, `WPTool/`, `WPAgent/`.
- **The checks by hand** of "Done when" (the mock agent, the BFF and the page on a laptop) were not done in this run: they
  are left to a person. Note for them: on the mock agent a machine has no open project after `Connect` (`""`), so a
  `User`'s move to the safe position is refused (`409 No project is open ...`) until an alignment (or the raw
  `OpenProject`) opens one: align first as an `Expert`, then try the `User`'s moves.

**#464 (WPAgentNext :: ExecuteCommand for Raw Commands Only).** Built as the ticket says, with the three proposed
decisions as written (no comment of the owner on the issue). Where the code differs from the text, or the text left a
choice:

- **The rule of the level**: `svtWpAgentNextRawCommandLevel(name, toolLevel, raised?)` in
  `src/modules/commands/svt-wp-agent-next-command-rules.ts` gives the highest of the tool's level, the floor
  `SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR` (`Expert`) and the level of the command in `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS`
  (empty: a later ticket adds `MoveChuckContact: SvtUserRole.Developer`, one line). `raised` is only for a spec.
  `svtWpAgentNextToolCommandEntry` uses it, so the agent and the mock agent build the list with the same code.
- **The agent command**: the enum `SvtWpAgentNextAgentCommand` has `RestartTool` only. The pipeline sends the tool's
  `Initialize` and `Disconnect` (for `Connect`, `Disconnect`, and the give-back of an instance) by the names of
  `SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS`. `RestartTool` takes no parameter (`Unknown parameter '<name>' for
  RestartTool`, as before). `machineRecord` is in no `requires` of the command list now: only `Connect` has it.
- **`Initialize` and `Disconnect` of `ExecuteCommand`** are `404 Unknown command: <name>` also while the list of the
  tool is not known yet (they are in `SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT`), as `Shutdown`.
- **One more text** names the function: the warning `The alignment was not recorded: SENTIO did not report the open
  project. Align the wafer again (AlignLoadedWafer).` (it said `Run InitProbing.`), in the agent, the mock agent, the
  contract and `messages.md` (the ticket asks to look for other texts that name `Initialize` or `InitProbing`). The UI
  has no copy of it. The tool's own text in the mock machine (`SVT_WP_AGENT_NEXT_MOCK_NOT_CONNECTED`) is unchanged.
- **`ShowStatus` in two texts** (the review, decided by the orchestrator): the tool ended or was restarted during a
  request now ends with `Read the state (GetState) before you send it again.` (it named `ShowStatus`, which a `User`
  cannot send now; every role may send `GetState`), in the agent, the mock agent, the contract, `messages.md` and the
  plan. The UI's mock twin has no copy of it. `wait, or send RestartTool` stays (a `Developer`'s way out).
- **The refusal of `role`** (the review) says what to do next: `<what> needs the role <level>; user <id> has the role
  <role>: ask a user with the role <level> or higher`, in the agent, the mock agent, the UI's mock twin, the contract
  and `messages.md`.
- **`_Mock`** (the mock's test command) stays at `User`: it is not a raw command of the tool, and a tester with the
  role `User` must be able to put the mock into a state. The page does not show it to a `User` (no commands panel).
- **The page**: the commands panel is in `@if ('Expert' | epicHasRole)` in the template of the page (the rule of
  `UI/CLAUDE.md`); the component did not change. **Read now** (`ShowStatus`) of the state panel is hidden below
  `Expert` too (the review: decision 5 of the ticket): the state panel has the input `showReadNow`, which the page sets
  with `'Expert' | epicHasRole`.
- **The UI's mock twin**: its list has no `Initialize` and `Disconnect`; every tool command is at least `Expert` (also
  the mock-only `Echo` and `_Wait`); it has `OpenProject` now (`Expert`), so that an `Expert` can open a project and the
  spec "an `Expert` runs `OpenProject`" has something to run. `SetInstalledProbeCard` checks `User`.
- **The BFF**: no change of code. Its specs used `Initialize` only as an example name of a raw command; they use
  `ShowStatus` or `OpenProject` now (none of them was about connecting).
- **The specs** that connected with `ExecuteCommand { command: 'Initialize' }` connect with `Connect`: the pipeline
  harness `fn('Connect')`, the mock harness `send('Connect', {}, user)`, the e2e helpers `fn(...)` or
  `request('Connect', ...)`. The specs of the pipeline that showed the connect code (the address of the record, `force`,
  `addressChanged`, a failed connect, no record, `Disconnect`) run through `Connect` and `Disconnect` now, and the
  functions spec no longer compares the two ways. The spec "runs no command while not active" holds a raw command at the
  read of its user (`holdBack('GetAllUsers')`) instead of at `machineRecord`.
- **Not changed**: the functions, the tool and its levels (`wptool describe`), `DbAgentNext/`, `WPAgent/`, the routes of
  the BFF.
- **The checks by hand** of "Done when" (the mock agent, the BFF and the page; a `User` and an `Expert`; a raw
  `Initialize` through the Kafka UI) were not done in this run: they are left to a person. The e2e of the agent sends a
  raw `Initialize` and `Disconnect` through Kafka and gets the 404 (`test-e2e/kafka`, `test-e2e/mock`).

## Notes for later tickets

What a ticket learned that a later one needs: a name that was chosen, a helper that exists, a trap.

- **Known when the plan was written (29 Nov 2026).** The tickets were written from the code of `405-wp-tool` at `95a857c5`. At that commit `ShowStatus` needs no connection, and the tool connects for `call` only when a command needs it. The run of the tool on the real prober had not happened yet.
- **The record of WPMIT.** Its `hostName` on the servers holds only a part of the host name, because the old system service adds a prefix. The new agent uses a record as it is. So the PoC run uses a record in the local database of the local stack, and the records of the servers stay as they are ([#434](https://github.com/SVT-WP2/SVTSW/issues/434), [#438](https://github.com/SVT-WP2/SVTSW/issues/438)).
- **`Dev/docker-compose.swtsw.yml`** still built the old C++ DB agent when the plan was written ([#434](https://github.com/SVT-WP2/SVTSW/issues/434)). (Done in #434: it builds `svt-db-agent-next` now.)
- **#427: the DB agent's messages for the WP agent.** The behaviour is `DbAgentNext/docs/messages.md` §3.19, the
  contract the tag *WP Agent* of `Documentation/Kafka/svt.db-agent-next.kafka.yaml`.
  - Types: `SvtDbAgentKafkaWpAgent` in `svt-ts-types/kafka` (`MessageType`, the message and reply classes,
    `CloseReason`); the shapes `EpicWpAgentSession`, `EpicWpAgentWaferAlignment`, `EpicWpMachineOperatingData` in
    `svt-ts-types`. `sessionId?: number | null` is on the Kafka types `EpicWpMachineUpdateLoadedWafer` and
    `EpicWpMachineUpdateInstalledProbeCard` only, not on the HTTP `...Request` types.
  - `GetWpMachineOperatingData { wpMachineName }` gives `{ machine, loadedWaferLoadId, session, alignment }` in one
    snapshot. The agent reads its machine by the name of its config, so its `wpMachineId` comes from this reply.
  - `OpenWpAgentSession { wpMachineId, process, takeOver? }` needs the header `svt_userId` (the owner). The DB agent
    checks no role: the role rule of a take-over is the WP agent's (#432).
  - `CloseWpAgentSession { wpMachineId, sessionId, reason }`, `reason` `Closed` or `AgentRestart`. Without the header
    `closedByUserId` is `null`: the agent's own close after a restart. A session that the agent finds open at its
    start (`session` of `GetWpMachineOperatingData`) is its own from before the stop: close it with `AgentRestart`.
  - `AddWpAgentWaferAlignment` needs the current load. A wafer that is on the record without a load row (recorded
    before the history existed) gets `Wafer probe machine <id> has no loaded wafer with a load record: record the
    wafer again`: the agent should tell the user to set the loaded wafer again.
  - The refusals, all `BadRequest` (`NotFound` for an unknown machine), with these exact texts: `Wafer probe machine
    <id> is held by session <n>` (open without take-over); `Wafer probe machine <id> is held by session <n>: the
    change must carry its sessionId` (a guarded write without `sessionId`); `Session <n> is not the open session of
    wafer probe machine <id>` (a wrong, closed or unknown session, or any `sessionId` while none is open). After a
    take-over by another user, the old owner's writes get the third text.
  - The five writes of a machine run one at a time (`pg_advisory_xact_lock(427, machineId)`). The times are stamped by
    the database in UTC (`now() AT TIME ZONE 'utc'`), whatever its `TimeZone` (#427 review, below).
  - `GetAllEnums` returns the new type `wpAgentSessionCloseReason`. A new enum type must also be added to the list of
    `UI/apps/epic-measure-api/test-e2e/enums/enums.e2e-spec.ts`, else the BFF e2e fails. `EpicEnumName` of the UI does
    not list it.
  - The mock DB agent of the UI (`UI/apps/epic-db-agent`) does not serve the four messages: the BFF sends none of
    them. A ticket whose BFF sends one adds it there.
  - e2e: `inOrderBehindLock` in `DbAgentNext/test-e2e/wp-agent/wp-agent.e2e-spec.ts` puts two requests in a known
    order behind a table lock, to test what the lock of the machine does. To keep a branch's migrations out of the
    e2e databases that other worktrees share, put `SVT_DB_AGENT_DB_NAME=<name>_e2e_test` in `DbAgentNext/.env.test.local`
    and `EPIC_API_E2E_DB_NAME=<name>_e2e_test` in `UI/apps/epic-measure-api/.env.test.local` (both git-ignored; the BFF
    harness creates its database, the agent's must exist).
- **#427 review.** No must-fix; the review added tests and doc fixes in
  [#443](https://github.com/SVT-WP2/SVTSW/pull/443), a pull request into the branch of
  [#442](https://github.com/SVT-WP2/SVTSW/pull/442), with the findings.
  - The race tests now cover all five writes of a machine: each fails when its `lockWpMachine` is removed. A new write
    of a machine's session, setup or alignment takes `lockWpMachine` first, then `checkWpMachineSession` as its last
    check, and gets a race test with `inOrderBehindLock`.
  - The session and alignment replies give the user ids only (`userId`, `closedByUserId`, `alignedByUserId`), not the
    names that history rows and tests give. The WP agent reads a name with the users messages when it shows one
    (#432).
  - **The time zone of the time stamps (answered by the owner: "Yes, UTC now").** `CURRENT_TIMESTAMP` written into
    `timestamp without time zone` stores the wall time of the session's `TimeZone`, and the DB agent sends every such
    value as UTC (`…Z`): under `Europe/Zurich`, `current_timestamp::timestamp` gives 13:51 when UTC is 12:51. So
    `openedAt`, `closedAt` and `alignedAt` now take `now() AT TIME ZONE 'utc'` (`SVT_DB_UTC_NOW_SQL`: the defaults of
    migration 7 and the close), and `test-e2e/wp-agent/wp-agent-time-zone.e2e-spec.ts` checks them with the agent's
    connections in `Europe/Zurich` (`PGOPTIONS='-c TimeZone=Europe/Zurich'`, which `pg` reads for every new
    connection). A new time stamp that the database sets uses `SVT_DB_UTC_NOW_SQL` too.
  - **Still open, for a ticket of its own:** the older stamps `SvtUser.createdAt` and `SvtTestList.createdAt` still
    take `CURRENT_TIMESTAMP`, so they hold UTC only while the database's `TimeZone` is UTC. Prod uses a PostgreSQL on
    its host, whose zone the review could not see. They were not changed here.
  - A database that ran migration 7 before this change (the private e2e databases of the #427 worktrees) keeps the old
    defaults, and `npm run db:schema:update:dump` then shows them: recreate such a database.

- **#428: the app.** Where things are: [WPAgentNext/README.md](../../README.md), [architecture.md](../architecture.md),
  [messages.md](../messages.md), the contract `Documentation/Kafka/svt.wp-agent-next.kafka.yaml` (written whole; each
  ticket takes the "Not answered by the real agent before #…" note of its messages out).
  - **A new message**: a class with `@SvtWpAgentNextHandlers()` and `getHandlerDefinitions()` in
    `src/modules/handlers/<group>/`, added to `SvtWpAgentNextHandlersModule`. A handler gets `(data, { userId,
    correlationId, receivedAt })`; `userId` is the raw text of `svt_userId` (`undefined` without the header, `null` for a
    header without text). It returns the `data` of a `Success` and throws `SvtWpAgentNextRequestError(status, message)`
    for a refusal; the dispatcher writes the code of the status (`EPIC_WP_AGENT_REPLY_CODE`).
  - **The state**: `SvtWpAgentNextStateService.update(change)` with whole top-level values (`{ tool: {...} }`, not a
    part of `tool`); `unmet` follows from `tool.running`, `connection.connected`, `operation`, `setup.wafer.loadId` and
    `alignment`, so a ticket sets those and `unmet` is right. `hints` is set by whoever sets `facts` (#430).
  - **The read of the DB replaces `machine`, `setup`, `alignment` and `session` every 5 s** (`stateOfOperatingData`
    in `src/modules/db/`), with `session.userName: null`. #432 must fill the name there (or the name is lost at the next
    read), and #430 sets `connection.addressChanged` by comparing `machine` with `connection` after each read.
  - **Start and stop steps** go into `SvtWpAgentNextLifecycle` (`src/app/`), in the order of the plan. **Steps of an
    active agent** go into the listeners of `SvtWpAgentNextInstanceService.onActive` (with `{ first }`: the first
    activation of the process, for #432's close of the session of the last run; a later one is a return after a crash or
    a change of the group, when the open session is this run's own) and `onInactive` (#430: let the tool give the
    machine back).
  - **Tests**: the fake DB client is `SvtWpAgentNextFakeDbClient` in `src/modules/db/testing/` (`setMachine`, `answer`,
    `hang`, `ready`, `requests`, and builders of rows). The broker harness is `SvtWpAgentNextTestAgent.start(name, db)`
    in `test-e2e/utils/`: a real app in the process, with its own configuration (it overrides `ConfigService`), so several
    agents run side by side. The Kafka spec takes 50 s; every case waits until the agent answers `GetState` first.
  - **For the mock agent (#441)**: the Kafka layer (`modules/kafka`), the dispatcher and the state service know nothing
    of the tool or the DB agent. A mock registers handlers for all eight types and uses the fake DB client or none.
  - **For the BFF (#435)**: create the three topics with `SvtWpAgentNextKafka.TOPIC_SETTINGS` (one partition,
    `LogAppendTime` on the request topic; the agent warns otherwise). NestJS's `KafkaRequestSerializer` sends a class
    instance as `[object Object]` (it JSON-encodes plain objects and arrays only): send `{ type, data }` objects, or
    `{ value: JSON.stringify(message) }` as `toEpicDbAgentKafkaRecord` does. A request for a machine with no agent gets no
    reply: always a timeout. The reply codes are those of the status (400, 409, ...), not `-1` as the DB agent's.
  - **A request can be lost, never doubled**: the consumer starts at the end of the topic after every change of its
    group (a second instance joining or leaving, a restart). The spec of a sender must wait until the agent answers.
  - **Windows**: `kill` of a Git Bash background job does not end its `node.exe`; end a local agent with
    `Stop-Process` (PowerShell). The pre-commit hook of a worktree lints nothing (#427): run `npm run lint` here by hand.
    **Done on 2026-12-05**: the hook lints the worktree being committed
    ([UI/README.md](../../../UI/README.md#git-hook-pre-commit)).
- **#428 review.** No must-fix; the fixes are on the branch of [#444](https://github.com/SVT-WP2/SVTSW/pull/444), with
  the findings in its "Review" section.
  - **The DB client is often not ready when the instance becomes active.** At the start the consumer of requests and
    the `ClientKafka` of the DB client join their groups at the same time; a local run showed the read of the
    activation failing with `The DB client is not ready`, and the next read came 5 s later. Now
    `SvtWpAgentNextDbClient` has `isReady` and `onReady(listener)`, and the reader reads again as soon as the client is
    ready. **#432's close of the session of the last run on the first activation must do the same**: check `isReady`,
    else wait for `onReady` (and still while active).
  - **The DB client recovers from a dead consumer**: a crash makes it not ready until its consumer joins again; when
    kafkajs does not start the consumer again (`restart: false`), the client is closed and a new one connects after 5 s.
    `SvtWpAgentNextKafkaDbClient` builds its `ClientKafka` in `createClient` (a test gives a fake there); the client is a
    subclass that hears the join (`setConsumerAssignments`) and the crash (`registerConsumerEventListeners`).
  - The fake DB client: `ready` is a setter now; setting it back to `true` calls the listeners of `onReady`, as the real
    client does.
  - The broker harness: `SvtWpAgentNextTestAgent.start(name, null, env)` starts an agent with the **real** client of the
    DB agent (and variables of `.env.test` overridden); `agent.state` is its state service. The Kafka spec plays the DB
    agent for one machine (`answerAsDbAgent`): a later spec of the DB path can copy it. It also checks the settings of
    the three topics.
  - **A request whose copy comes late can run twice across a restart.** The correlation ids live in the memory of a
    run: a second copy of a request (a sender's producer that sent again) that reaches the topic only after a restart of
    the agent, or after a handover to another instance, is run there. Inherent to ids in memory; written into the
    contract ("At most once") and `messages.md` ("Known limits").
  - **The holder assigner**: a member that the broker dropped for silence and that rejoins still claims the partition;
    with the new holder also claiming it, the first in sorted order gets it, so it can move back. Never to two members in
    one generation. Two instances of one name across a broker restart on the e2e broker: the active one crashed with
    `restart: true`, served again about 20 s later, the other one stayed standby.
  - `tsc -p tsconfig.spec.json` is not part of CI (as in `DbAgentNext`) and still reports type errors in some specs of
    #428 (`any` of log lines, the `KafkaMessage` of the record helper); the holder assigner spec was fixed.

- **#441: the mock agent.** Where things are: [docs/mock.md](../mock.md), `src/main.mock.ts`, `src/modules/mock/`,
  `src/modules/commands/`, `src/modules/contract/`.
  - **#429: the command list is built.** `buildSvtWpAgentNextCommandList(describe, extra?)` of `src/modules/commands/`;
    feed it `readSvtWpAgentNextToolDescribe(<the parsed output of describe>)` (it names a wrong key), or `null` while
    `describe` has not worked (the three agent commands, `toolVersion: null`). The rules are tables in
    `svt-wp-agent-next-command-rules.ts` (`SVT_WP_AGENT_NEXT_COMMAND_GROUPS`, `..._TOOL_COMMANDS_LEFT_OUT`,
    `..._PARAMS_FROM_SETUP`, `..._NEEDS_WAFER`, `..._NEEDS_ALIGNMENT`, `..._TO_CONTACT`, `svtWpAgentNextRequiresOf`,
    `svtWpAgentNextHintsOf`); `Other` sorts after `Heights` and before `Testing`. The summaries of the three agent
    commands are written there. Its spec runs on the mock's copy of `describe`; #429 adds a `describe` that fails.
  - **#430**: `svtWpAgentNextStateHints(facts, connected)` (same file) gives `hints` of the state by the rule of #430.
  - **#429 to #433: the mock is the reference of the texts and of the order of the checks.** They are in `TEXT` and
    `check()` of `svt-wp-agent-next-mock-agent.service.ts`, word for word from the tickets. A ticket that answers a
    message with another text or in another order changes the mock and its specs in the same pull request (A22); the
    specs of the mock name each text.
  - **The shapes of the contract** (`src/modules/contract/`): `svtWpAgentNextReplyProblems(type, reply)`,
    `shapeOfStateEvent`, `shapeOfState`, `shapeOfCommand`. A ticket that changes a type of `svt-ts-types` changes its
    shape (`npm run typecheck` fails until then). The real agent's specs can check their replies with them too.
  - **Tests**: `SvtWpAgentNextMockHarness` (`src/modules/mock/testing/`) is the mock in the process with no broker and a
    fake producer; every reply and state event is checked against the shapes (`problems`). `SvtWpAgentNextTestMockAgent`
    (`test-e2e/utils/`) starts the mock app on the e2e broker; `test-e2e/mock/mock.e2e-spec.ts` drives it with a NestJS
    `ClientKafka`, sending `{ value: JSON.stringify({ type, data }), headers: { svt_userId } }`.
  - **For the BFF (#435) and the page (#436, #437)**: run the mock next to the UI's mock DB agent with
    `SVT_WP_AGENT_NEXT_MACHINE_NAME="CERN WP" SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=1
    SVT_WP_AGENT_NEXT_MOCK_USERS=docs/mock-users.example.json` (its users and machine id are the mock DB agent's).
    `_Mock hangNext` with `seconds: 25` tries the `202` path; `dropConnection`, `toolCrash`, `failNext`, `oldAgent`,
    `dbDown`, `setAddress` give the states of the page; `restore` ends them. Two mocks on one laptop need two HTTP
    ports (`SVT_WP_AGENT_NEXT_HTTP_PORT`).
  - **When the tool changes**, make `src/modules/mock/data/wptool-describe.json` again (`python -m wptool describe` in
    `WPTool/`, without `WPTOOL_TESTING`; docs/mock.md). This copy was made from `405-wp-tool` after #426 (`6baaffcb`),
    tool 0.1.0, 32 commands, with Python 3.15 in a venv outside the repository (`pip install -r requirements.txt` writes
    nothing into the checkout).
  - **What the mock does not simulate** (docs/mock.md): the physics and timing of the prober, die maps and labels, a tool
    process and its `describe`, a machine that does not answer, the 6 s of the old-agent check after a start, the DB
    agent (no record missing, no wafer without a load record), a session of the last run.
  - Windows: a heredoc with quotes inside a Bash tool call failed again ("unexpected EOF"); a script in a file works.
- **#441 review.** No must-fix; the fixes are on the branch of [#445](https://github.com/SVT-WP2/SVTSW/pull/445), with the
  findings in its "Review" section.
  - `RestartTool` with a wrong parameter answered `500 Unexpected error while processing ExecuteCommand`; now the 400 of
    the parameter check. A refusal of the mock is a `SvtWpAgentNextRequestError`: an error of another class reaches the
    dispatcher as an unexpected one (500).
  - **`requestId`** of `ExecuteCommand` is 1 to 64 characters of `A-Z a-z 0-9 . _ -` in the mock and in the contract
    (`pattern`), as #430 and #441 say. **#435**: the BFF checks the same set (a UUID fits). **#430**: the comment of
    `requestId` in `SvtWpAgentNextKafka` (`Shared/svt-ts-types`) still says only "1 to 64 characters"; align it when the
    types change, with the comment of `EpicWpAgentStateAgent.mock` ("the tool runs on its simulator": it is true for the
    mock agent too, as the contract says). (Done in #430.)
  - **A lint rule keeps the mock out of the agent**: outside `src/main.mock.ts`, `src/modules/mock/` and the specs,
    `npm run lint` refuses an import whose path has a `mock` folder. #429 works in `src/modules/commands/` next to
    `mock/data/`: its code reads `describe` from the tool, never from the mock's copy (its specs may use the copy).
  - The mock imports `SvtWpAgentNextLifecycle` from its file, not from the barrel `src/app`: the barrel's `AppModule`
    runs the agent's `ConfigModule.forRoot` when it is imported. `dist/main.mock.js` has no `AppModule` now.
  - **#429**: once CI has Python, add a spec that compares `src/modules/mock/data/wptool-describe.json` with
    `wptool describe` of the checkout, so that the copy cannot fall behind the tool unseen. The review made the copy
    again from `405-wp-tool` at `6baaffcb` (Python 3.15 in a venv outside the checkout): the same JSON.
  - Windows PowerShell 5.1: `>` of a native program writes UTF-16, so `python -m wptool describe > file` there gives a
    file that is not the tool's JSON; `cmd /c "python -m wptool describe > file"` keeps the bytes (docs/mock.md).

- **#429: the tool.** Where things are: [architecture.md](../architecture.md#the-tool), [messages.md](../messages.md)
  (`GetCommands`, the texts of `connection.lastError`), `src/modules/tool/`.
  - **#430: send to the tool with `SvtWpAgentNextToolProcess.request(command, params, { onProgress })`.** It resolves with
    the reply (`{ status: 'Success', data }` or `{ status: 'Error', error: { code, message } }`) and rejects only with
    `SvtWpAgentNextToolEndedError` (`command`, `exit` or null): the tool is not running, it ended before the reply, or the
    agent stops. `running`, `busyWith`, `pid`, `startCount`, `onReady(ready, start)`, `onStatus(status, after)`.
  - **#430: `RestartTool` is `terminate()` then `start()`.** `terminate()` asks for the end (no automatic start after
    it); the request in flight and the waiting ones are rejected when the tool ends.
  - **#430: `Initialize`** sets `connection.address` and `port` (from the DB) before it sends the tool's `Initialize`: the
    `status` event takes them from the tool only while they are null (the simulator says `mock:0`). The event sets
    `connected` and `since` and clears `lastError`; a failed `Initialize` is #430's to write into `lastError`.
  - **#430: the requests of the agent's own** (`ShowStatus { facts: false }` and the others) go through the same
    `request()`: one request at a time is the client's rule, whoever sends.
  - **#434: the image.** The default command `python3 -m wptool` fits an image whose `python3` has the tool. The tool
    leads a process group of its own (`detached`); A17's init process reaps it. The stop can take the consumer's leave
    (about 4 s locally) plus up to 20 + 10 s of the tool: give the service a `stop_grace_period` of about 45 s (Docker's
    default is 10 s, then `SIGKILL`, and SENTIO may be left in remote mode).
  - **Tests**: the fake tool `test/fake-tool/fake-tool.mjs` (its commands and variables are at its top) and its `describe`
    (`describe.json`: a part of the real one, `FlyToTheMoon` and `_Echo`); `src/modules/tool/testing` has its path and a
    logger that records. `test-e2e/tool/` is the spec with the real tool.
- **#429 review.** One must-fix, fixed; the fixes are on the branch of [#447](https://github.com/SVT-WP2/SVTSW/pull/447),
  with the findings in its "Review" section.
  - **CI was red on Linux**, so `npm run build` and the tool spec had never run there: the client spec "1 MB of error
    output" expected every line of the error output in the log when the reply came, but the two pipes have no order (in
    CI 105 of 4333 lines had come). The fake tool now writes a reply after a log line in the callback of that write (a
    host that leaves the error output unread never gets the reply), and the specs wait for the lines. CI on Linux now
    runs every unit case (none skipped) and the tool spec with Python 3.12 (9 cases), and they pass.
  - **What is left of the tool's process group is killed at its end (Linux).** A process that the tool started and that
    still runs when the end of the tool is counted (`close`, or 2 s after `exit` while it holds the output) gets
    `SIGKILL`, with a warning in the log: else each restart could leave one more process behind, holding the old output
    (and maybe the machine). The Python client waits for the whole group in its stop for the same reason.
    `svtWpAgentNextToolGroupAlive` is in `svt-wp-agent-next-tool-spawn.ts`.
  - **Specs that passed with the feature broken**, now checked: that SIGTERM and the kill reach *everything the tool
    started* (the fake tool's `_Orphan { stay: true }`: a child that holds the output; the end must come at once, not
    after the 2 s rule); that two calls of `refresh()` run one `describe` (counted with `FAKE_TOOL_START`, which
    `describe` of the fake tool writes too); that `onReady` gets the number of the start (`describe` runs again on
    `start > 1`).
  - `The tool did not start: <reason>` stays, with plain reasons: `the program <program> was not found: check
    SVT_WP_AGENT_NEXT_TOOL_COMMAND` (not `spawn python3 ENOENT`), `it ended before it was ready (<exit>): its lines in
    the log of the agent ([wptool]) say why`, `it sent no ready event within 30 s`.
  - The command list runs no `describe` after its `stop()` (a tick or a restart of the tool could start one during the
    stop of the agent). The line splitter keeps the pieces of a long line and joins them once at its end (it copied the
    whole pending line at each chunk).
  - Left as it is: the mock's bundle has the code of the tool (not run: the lifecycle's constructor names the classes).
  - **The warning about remote mode stays until a new connection** (a rule changed by the owner's answer on #447,
    2026-11-30; the ticket had a later end replace it). Once `connection.lastError` is `The tool ended while connected
    (<exit>): SENTIO may be left in remote mode. ...`, a later end of the tool or a start that fails does not replace
    it; only a new connection clears it. Their texts go to the log; `tool.running`, `tool.lastExit` and `tool.restarts`
    show them. The agent (`svtWpAgentNextIsRemoteModeWarning`, `SvtWpAgentNextToolProcess.ended`) and the mock
    (`endTool`) do the same, the contract and `messages.md` say it.
  - **#430**: a failed `Initialize` puts `connection.address` and `port` back to `null` (#430 sets them before it sends
    `Initialize`; the contract says `null` while not connected). The mock writes the message of a failed `Initialize`
    into `lastError`, which replaces the warning about remote mode; by the owner's rule above the warning stays until a
    new connection, so #430 decides with the owner whether a failed `Initialize` keeps it (its reply carries the
    reason anyway), and changes the mock with it. **Done in #430**: it keeps it, agent and mock (the owner, on #448).
  - **#435**: the last state event of an instance that stops goes out after the stop of its tool (up to about 35 s
    after the stop began). A standby instance of the same name may have taken over and sent its own events by then, so
    for up to one period the BFF can show the old instance's last state.

- **#430: the commands.** Where things are: [messages.md §6](../messages.md#6-executecommand),
  [architecture.md](../architecture.md#the-run-of-a-command), `src/modules/commands/pipeline/`.
  - **A check of a later ticket** is `SvtWpAgentNextRequirements.register(key, check)` from the `onModuleInit` of its
    service (the log of the keys that are not enforced runs at `onApplicationBootstrap`, after it). A check gets
    `(input, state, found)` and returns `null` or a `SvtWpAgentNextRequestError`; only a check that returns a promise is
    awaited, so `session` must be synchronous (`user` reads the DB agent, before it). `found.userId` is the sender, or
    `null` without the header; `found.user` the user as the DB agent has it (`isActive`, `role` for #432's `role`).
  - **#431**: register `noOldAgent` (409, or 503 while it cannot tell yet). Nothing else of the pipeline changes.
  - **#432**: `user` of #430 (`checkUser` in `svt-wp-agent-next-requirements.service.ts`) already reads the user through
    `SvtWpAgentNextUsers` (`src/modules/users/`, kept 30 s); it lets a request without the header pass with `userId: null`
    (the owner's answer on #448). #432 adds the permissions: `role` (switched off: 403; the level), what a request without
    the header may do, and `session`; the texts of the mock are the reference. The session messages take the slot with
    `requirements.check({ type, what: type, command: null, level, context }, [User, Role, Idle])` and free it with
    `slot.free(checked.slot)` in a `finally`; `unmet` shows `idle` meanwhile. The read during a session is a third kind of
    `SvtWpAgentNextOwnReads` (its `checkConnection` already skips while `state.session` is not null); `waitFor` and the
    30 s text then cover it too.
  - **#433**: register `waferLoaded` and `aligned`; add the orientations in `toolRequestOf` of the pipeline (A13); record
    the alignment in `run` before `finish` (which takes the `warnings`, and they go to the reply too). The mock refuses an
    orientation that the caller sends (400 `<param> comes from the machine record: do not send it`); the agent passes it
    on to the tool until #433 does the same.
  - **#435 (the BFF), #436, #437 (the page)**: `operation.userId` and `lastResult.userId` can be `null` (a request without
    `svt_userId`). A header that is there must name a user that the DB agent has (401 `Unknown user: <id>`). The BFF always
    sends it. A command of minutes holds its reply; `operation` and `lastResult` of the state show it.
  - **Tests**: `SvtWpAgentNextPipelineHarness` (`src/modules/commands/pipeline/testing/`) is the pipeline in memory with
    `SvtWpAgentNextFakeToolProcess` (`src/modules/tool/testing/`): `answer` answers a request at once, else
    `tool.waiting[0].reply(...)`, `progress(...)`, `end()`, `ready()`; `harness.tick()` is a tick of the state timer;
    `harness.events` the state events. `test-e2e/commands/` runs the real tool (with the broker, as the tool spec); its
    case of `WPTOOL_TEST_MACHINE=sim-over-tcp` sets the variable in `process.env` before it starts its agent (the tool
    gets the agent's environment).
- **#430 review.** No must-fix; the fixes are on the branch of [#448](https://github.com/SVT-WP2/SVTSW/pull/448), with
  the findings in its "Review" section.
  - **The machine is given back also after a command that connected only after the instance stopped being active.** An
    `Initialize` that was still in its checks (the read of the user or of the record) when the instance lost its
    partition found the tool not connected at `onInactive`, then connected: a standby instance held the machine. Now the
    pipeline looks again at the end of every command while the instance is not active (`finish`), and sends
    `Disconnect`, one at a time.
  - **`RestartTool` starts nothing once the stop of the agent began**: `SvtWpAgentNextToolProcess.stopping` (set by
    `stop()`, cleared by `start()`). The reply is then `503 The agent stops: the tool is not started again`. Before, a
    `RestartTool` whose `terminate()` ended during the stop started a new run of the tool that outlived the stop
    (`start()` also cleared `stopped`). No standby `Disconnect` is sent once the stop began either: the stop of the
    tool gives the machine back.
  - **The mock's `Disconnect` keeps `connection.lastError`**, as the agent does: while not connected it cleared the
    warning about remote mode, which stays until a new connection (the owner's rule).
  - **A command refused because a read of the agent's own hangs finds the state saying so.** Two timers of 30 s ran
    from the same moment: the read's own (it writes `The machine does not answer since <time>`) and the command's wait.
    When the wait came first, the command was refused while `connection.lastError` was still empty (a broker spec of
    the commands failed so once on Windows). Now the wait writes the text itself when it gives up, once.
  - **One rule for the form of the header `svt_userId`**: `svtWpAgentNextUserIdOf` of `modules/dispatch`, used by the
    request log, the check `user` and the mock (there were three copies, two exported with that name).
  - **A crash of the consumer of requests gives the machine back**: kafkajs starts the consumer again, but meanwhile the
    instance is `joining`, so it stops being active and sends `Disconnect`; after a broker restart a person connects
    again. Left as it is; a question for the owner on #448. (Changed in #431: the owner decided on 2026-12-01 to keep
    the connection while the consumer is back within 30 s.)
  - The two questions of the pull request were answered by the owner on #448 while the review ran (`90136433`,
    `9711c8cd`, above); the review checked those two commits too.

- **#431: the old WPAgent, and keeping the machine.** Where things are: [architecture.md](../architecture.md#the-old-wpagent)
  and [Active and standby](../architecture.md#active-and-standby), [messages.md](../messages.md) (`noOldAgent`, "While
  the instance is not active"), `src/modules/old-agent/`, `SvtWpAgentNextInstanceService` (`keepsMachine`, `onRelease`,
  `stop()`).
  - **`onInactive` is gone**: a step that an instance gives up goes into `onRelease(why)` (`standby`, `stop`, `not active
    again`), which runs when it becomes standby, when the agent stops, and 30 s after it lost the partition without
    getting it back. **#432**: do not close or forget the session in such a moment, and `onActive` with `first: false`
    is also a return within those 30 s (the open session is this run's own). The read during a session is a read of the
    agent's own: `SvtWpAgentNextOwnReads` already starts none while the instance is not active.
  - **#432, #433: the session and setup messages** come from the consumer only while the instance is active, but their
    checks await the DB agent: before they write, refuse with `SVT_WP_AGENT_NEXT_COMMAND_TEXT.notActive(<name>)` (503)
    when the instance is not active any more, as the pipeline does.
  - **A spec on a broker that has `svt.wp-agent.heartbeat`** gets the 503 of `noOldAgent` for `Initialize` and the moves
    for about 6 s after the start of its agent (the e2e broker has no such topic; the spec of #431 deletes it before and
    after it runs). The local broker (`Dev/docker-compose.kafka-local.yml`) has it once an old WPAgent ran there.
  - **#434**: the guard sees an old listener on the same broker only. A listener of the old agent for the machine on
    another broker (the production broker, seen from the dev stack or a laptop) is not seen: write the rule for people
    into `runtime-and-deployment.md`. A new agent on the dev broker of a machine whose old agent runs there refuses to
    connect, as it must.
  - **#436 (the page)**: `oldAgent.active` is the flag to show (with `seenAt`), and the 409 text says what to do. For the
    first 6 s after a start the commands that change the machine get `503 The agent cannot tell yet whether an old WPAgent
    runs: try again in <n> s`. While the instance has lost its partition (up to 30 s) the agent sends no state event: the
    BFF may count it offline after 15 s, and its commands get the 503 of "does not serve ... at this moment".
  - **Tests**: `SvtWpAgentNextOldAgentGuard` takes the consumer as a port (`topic`, `listeningSince`, `start`, `stop`,
    `onHeartbeat`): its spec uses a fake and `SvtWpAgentNextPipelineHarness` to run the check through `ExecuteCommand`.
    The pipeline spec plays a restart of the consumer with `harness.instance.left()` and `assigned([0])`, standby with
    `assigned([])`, the stop with `stop()`; it fakes only `setTimeout` for the 30 s, so that `flush` still runs.

- **#431 review.** No must-fix; the fixes are on the branch of [#449](https://github.com/SVT-WP2/SVTSW/pull/449), with
  the findings in its "Review" section. The guard, the owner's rule and the choices of the pull request were found
  right; what changed:
  - **Tests of the owner's rule** for the paths that had none: a second loss of the partition after a return starts
    the 30 s again (they count from the last loss), a second `left()` while joining does not, and the shutdown clears
    the timer; a command that is in the tool when the consumer leaves is answered, and gives nothing back when the
    instance is active again within 30 s; when it is not, one `Disconnect` goes after that command.
  - **A rejection that is not an `Error` has a readable text** (`errorText` of `modules/kafka`). The NestJS client of
    the DB agent rejects with the error of a reply, an object (`{ status: 'error', message }` from a NestJS server),
    which was written `[object Object]`: `The DB agent does not answer: [object Object]` (seen by the pull request on
    the local broker). Now its `message`, else the object as JSON. Left: such a reply still reads "does not answer"
    (the DB agent did answer); another text would change the contract's texts of `machineRecord`.
  - **Two instances of one name and a crash of the active one's consumer**: the consumer that comes back claims no
    partition (#428 clears what it holds at a crash), so the partition may go to the other instance, and the first one
    then gives the machine up as standby. A mistake of configuration (A2); written in architecture.md, not changed.
  - Docs: the contract's empty lines, long lines of README.md and architecture.md, and `noOldAgent` in messages.md (it
    reads the consumer's `topic` and join time too, not only the state).

- **#435: the BFF.** Where things are: [UI/docs/ARCHITECTURE.md §11](../../../UI/docs/ARCHITECTURE.md#11-the-wp-agent)
  (the routes, the statuses, "online", the stream and its format, nginx, the DB agent away),
  `UI/apps/epic-measure-api/src/modules/wp-agent/`, the types in `Shared/svt-ts-types/main/src/wp-agent/`
  (`requests/`, `responses/`, `rules/`), the DTOs in `UI/libs/epic/entities/src/wp-agent/`, the recipe "A route that
  talks to the WP agent" (Recipe 7 of `UI/docs/RECIPES.md`).
  - **#436: the routes** take the `name` of the machine record, URL-encoded (`encodeURIComponent`); the page
    `/wp-machines/details/:wpMachineId` reads the record first. Every answer type is in `svt-ts-types` (`EpicWpAgent*`);
    Angular code never imports `svt-ts-types/kafka`.
  - **#436: the stream** is `new EventSource('/api/wp-agent/machines/<name>/events')` (same origin: the cookie goes with
    it). A state is the `onmessage` event (no type), its data the JSON of `EpicWpAgentMachineState`
    (`{ online, receivedAt, state }`, `state` may be `null`). The `ping` events have no data, so an `EventSource`
    dispatches nothing for them (until #437: since then a `ping` has its time as data, and the page listens to it). The first event is the state that the BFF has now; `online: false` comes once after
    15 s without a state. An answer that is not a stream (a `401` without a session, the `502` of nginx while the BFF is
    down) ends the `EventSource` (`readyState` `CLOSED`, the browser does not try again): then ask `GET .../state`
    every 2 s (A18), and open the stream again later. After a dropped connection the `EventSource` connects again by
    itself, and the first event is again the state now (the BFF ignores `Last-Event-ID`).
    The interceptor of the UI does not see the stream: a `401` of it must be handled by the page.
  - **#437: `POST commands`** answers `200` with the reply or `202 { requestId, pending: true }` after 20 s; `pending`
    tells them apart without the status. The result of a pending command arrives in `lastResult` of the state with the
    same `requestId` (and `operation.requestId` while it runs). The page may send its own `requestId`
    (`crypto.randomUUID()`) to match it before the answer comes. While the agent is not online (no state in 15 s),
    `503` at once and nothing is sent.
  - **The statuses of the agent are HTTP statuses** with the agent's text as `message`; `Unauthorized` is `403`, never
    `401`. No reply: `503 The WP agent of <name> does not answer` (3 s for the reads, 10 s for the session and the
    setup).
  - **When the DB agent is away** every route of the BFF answers `503` after the 30 s of the guard's cache, these too;
    an open stream stays open and its states keep coming: **the owner's decision (2026-12-01, #450): keep the stream
    alive while the DB agent is down.** Opening it, or opening it again after it dropped, still needs the DB agent once
    the guard's cache is over; changing that is a change of the guard, a ticket of its own. A stream open when the
    session ends stays open.
  - **Try it** with the mock agent next to the mock DB agent ([mock.md](../mock.md)): `npm run start::db-agent` and
    `npm run start::api` in `UI/`, `npm run start:mock` in `WPAgentNext/` with `CERN WP`, id 1 and
    `docs/mock-users.example.json`; log in as `admin` / `admin`. `_Mock hangNext` with `seconds: 30`, then any tool
    command, gives the `202`. Two BFFs on one broker share the fixed reply groups (`epic-ui.*-client`): run one.
  - **Tests**: the unit specs build the services by hand with a fake `ClientKafka` (`FakeWpAgentClient` in
    `epic-wp-agent.service.spec.ts`) and fake timers; `src/modules/wp-agent/testing/` has a whole state document and a
    reply. The e2e spec `test-e2e/wp-agent/` has a fake agent (`E2eFakeWpAgent`: a kafkajs consumer and producer)
    and short waits through `TestSetup.init(customize)`.
  - The last state event of an agent instance that stops can still come after a standby instance took over (#429);
    the BFF keeps the newest state of the same run only (by `seq`, then `sentAt`), and takes a state of another run as
    it comes.
  - **Windows, a worktree: the pre-commit hook runs the main checkout's.** The `config.worktree` of a worktree can set
    `core.hooksPath` to the main checkout's `UI/.husky/_`; lint-staged then runs in the main checkout against the
    worktree's index, fails with new files ("Unstaged changes could not be restored due to a merge conflict"), blocks the
    commit and leaves empty folders there. What worked: `npm ci` in the worktree's `UI/`, stage, `git checkout --` the
    staged paths (the working files in CRLF, as the index gives them), then `git -c core.hooksPath=UI/.husky/_ commit`:
    the same hook, on the worktree. **Done on 2026-12-05**: the main checkout's copy of the hook hands over to the
    worktree's own, which lints the worktree; it needs `npm ci` in the folders whose `.ts` files it commits
    ([UI/README.md](../../../UI/README.md#git-hook-pre-commit)).
- **#435 review.** No must-fix and no should-fix; the fixes are on the branch of
  [#450](https://github.com/SVT-WP2/SVTSW/pull/450), with the findings in its "Review" section.
  - **A stream never goes back to an older state**: an event with the `seq` of a kept reply of `GetState`, which the
    agent made after that event (the reply has the `seq` of the last event and `sentAt` of its own moment), is not
    kept any more (`isOlderEpicWpAgentState`: a lower `seq`, or the same `seq` with an earlier `sentAt`, of the same
    run). Before, it replaced the reply, and the stream showed the older document until the next event.
  - **Many streams at once** have a unit case: three streams on two machines, each with the states of its machine and
    its own pings; the end of one leaves the others, and the last one leaves no timer and no subscription.
  - The two questions of the pull request were answered by the owner on 2026-12-01 while the review ran (`36d17e24`,
    above): `responsePatterns` stays, with its case on a real `ClientKafka`; an open stream stays alive while the DB
    agent is away. The review checked that commit too.
  - The deviations of the implementer were judged right: the waits as a provider and `TestSetup.init(customize)`; the
    changed unit spec of the Kafka setup (its old cases keep their meaning); not keeping an overtaken reply of
    `GetState` (now with the `sentAt` rule above); the BFF checking the shape of a body only; the four texts.
  - Left: `E2E_KAFKA_TOPICS` of the harness is a second list of the topics of `EPIC_MEASURE_API_KAFKA_TOPICS` (the
    global setup does not import the app). A consumed topic missing from the harness ends the boot of the suite on the
    fresh broker of CI; a topic that the BFF only sends to would be created by the broker on the first send, without
    the agent's settings.
  - **For the agent's tickets**: the job `ci` of WPAgent Next (it runs for a change of `Shared/`) failed once on
    `36d17e24`, in `WPAgentNext/test-e2e/kafka/kafka.e2e-spec.ts` before its first case: "This server does not host this
    topic-partition" while its harness created the topics on the fresh broker of CI. The same code passed on the commit
    before; nothing of `WPAgentNext/` changed in #450.

- **#432: the users, the roles and the sessions.** Where things are: [messages.md §7](../messages.md#7-the-sessions),
  [architecture.md](../architecture.md#the-sessions), `src/modules/sessions/`, `src/modules/users/`, the checks in
  `svt-wp-agent-next-requirements.service.ts`.
  - **Every request but `GetState` and `GetCommands` needs `svt_userId`** (401 `<type> needs a user: send the header
    svt_userId`). `found.userId` of the checks is always a number after `user`.
  - **#433: the setup messages** check with `requirements.check({ type, what: type, command: null, level:
    SVT_WP_AGENT_NEXT_MESSAGE_LEVELS[type], context }, [User, Role, Session, Idle])` and free the slot in a `finally`;
    before they write: `TEXT.notActive` when the instance is not active. Their writes carry the user's header (`{ userId }`
    of `SvtWpAgentNextDbClient.request`) and `sessionId` (`state.session.id`). **Call
    `SvtWpAgentNextDbReader.invalidateReadsInFlight()` when a write is sent and when it is answered** (as
    `SvtWpAgentNextSessions.write` does), then `readNow()`: else a periodic read that crossed the write brings back the old
    setup for one period. The 503s of the DB in the sessions (`refuseWhileDbUnknown`) fit the setup messages too.
  - **#433: `waferLoaded` and `aligned`** are the only keys left without a check (the log line at the start says so).
  - **#433: the read during a session** runs once a second; a command waits behind it. Its facts are `after:
    ShowStatus`.
  - **#435, #436 (the BFF and the page)**: the three session messages are answered by the real agent now, with the texts
    of the mock. The session of the state has `userName` (`null` while the agent cannot read it). While the DB agent is
    away the three answer 503, and the commands inside an open session keep running. After a restart of the agent no
    session is open (`AgentRestart`): a person takes control again. A command of a user whose session was taken over
    gets 423 `The machine is held by <name> (<process>) since <time>`.
  - **Tests**: `SvtWpAgentNextSessionsHarness` (`modules/sessions/testing`): the pipeline harness with no session and the
    sessions on the same dispatcher, users 12 (Developer), 13 (User), 14 (Expert), 15 (Admin), 16 (User); `request(type,
    data, userId)`, `readDb()` (the periodic read), `dbRequests(...types)`. The fake DB client follows the session
    rules of #427 (`sessions`, `openSession(name)`, `machine(name)`), and `holdBack(type)`/`release(type)` keep its
    answers back for the races. `test-e2e/sessions/` drives a real agent with the real tool through a NestJS `ClientKafka`.

- **#432 review.** No must-fix; the fixes are on the branch of [#452](https://github.com/SVT-WP2/SVTSW/pull/452), with
  the findings in its "Review" section.
  - **An instance that is active again after it gave the machine up** (standby, or not active again within 30 s) kept
    the session of its state until its first read of the DB was answered: the `session` check let the old owner's
    commands through in that time (an `Initialize` could connect for a user whose session another instance had closed),
    and a `TakeOverSession` closed the other instance's session as `TakenOver`. Now that activation drops the session
    from the state, and the three messages answer 503 `The DB agent does not answer: the machine was not read from the
    DB yet` until a read is answered; that read closes a session of the last run, or brings this run's own back.
  - **Tests**: the case "GetState and GetCommands ignore the header" sent only `GetState`; `TakeOverSession` had no
    case for "not read yet" (503) and "no record" (404); the read after a new session was checked for the setup, not
    the alignment. All added.
  - The deviations of the implementer were judged right (the names, the 503s before the tables, the second refusal, the
    crossed read, the slot of `TakeOverSession`, the stop, the retry after the period). Left: the 503 `The DB agent
    answered <status>: <message>` after two refused opens says what the DB agent said, not what to do next (#430's text
    of `machineRecord`).
  - The two questions of the pull request: `operation.userId` and `lastResult.userId` stay `number | null` (never null
    from the agent since #432; a change of `Shared/` that the BFF and the page use is the owner's call); the 423 of
    `OpenSession` in the seconds before a read finds the DB agent away is accepted (it is true then: the machine is
    held; the ticket decides on the session of the state).

- **#436: the page.** Where things are: [UI/docs/ARCHITECTURE.md §11 "The page of a
  machine"](../../../UI/docs/ARCHITECTURE.md#the-page-of-a-machine), Pattern D of §6, the page
  `UI/apps/epic-measure-ui/src/modules/wp-machines/pages/wp-machine-details/`, the facade, the models and the
  components in `UI/libs/epic-ui/shared/wp/main/src/`, the clients in `UI/libs/epic-ui/api/main/src/wp-agent/` and
  their mock twins in `UI/libs/epic-ui/api/__mock__/src/wp-agent/`.
  - **#437: send a command with `facade.execute(command, params)`.** It takes control first when the command needs a
    session and nobody holds the machine, stops with "Held by <name>" when another user does, and resolves to
    `CallResult<Activity>` (it never rejects; a failure is also a toast). `facade.activity()` is the list of the commands
    of this visit (oldest first), each with `requestId`, `command`, `startedAt`, `outcome` (`running`, `pending`,
    `done`, `failed`, `unknown`), `status`, `message`, `warnings`, `result`, `finishedAt`. The header shows only the
    last one (`lastActivity`); the activity list of #437 shows them all.
  - **#437: why a command cannot run** is `facade.whyCannotRun(name)` (the list, the state and my user), or
    `EpicWpMachineAgent.whyCommandCannotRun(command, agent, me)` for an entry of the list. Hints are not reasons
    (`command.hints` and `state.hints`): show them as warnings. The commands are `facade.commands()?.commands`,
    `null` while the list was never read (`commandsLoading`, `commandsError`).
  - **#437: the setup.** `EpicWpAgentApiClient.setLoadedWafer` and `setInstalledProbeCard` exist (PUT, the bodies of
    `svt-ts-types`); the facade has no method for them yet, and the state panel shows the setup read-only. A setup
    change needs the sender's session: take control first, as `execute` does. The facade reads the wafer and the probe
    card of the state by id (`facade.wafer()`, `facade.probeCard()`).
  - **#437: the components get their data as inputs from the page**, and the rules live in `models/`
    (`EpicWpMachineAgentView`, `EpicWpMachineAgent`), each with a spec. The page is the only thing that injects the
    facade.
  - **Try it**: "Use Mock Data" (`localStorage['epic.mockSettings'] = {"useMockData":true}`), `/app/wp-machines/list`,
    the arrow of `CERN WP` or `Prague WP`; log in as `user` or `expert`. With the mock agent of #441: the stack of the
    #435 note, the page of `CERN WP` (id 1 of the mock DB agent).
  - **Two users in one browser**: the cookie of the session is per host, so `http://localhost:7755/app` and
    `http://[::1]:7755/app` are two sessions side by side (the dev server listens on `localhost`, which is `::1` on
    Windows 11: `127.0.0.1:7755` does not answer).
  - **#437: the dev server and the stream**: after a stop of the BFF, the page finds the dead stream within 30 s
    (above). Through the nginx of the image this was not tried by #436.
  - The real agent fills `session.userName` (#432); the page says `user <id>` only while the agent cannot read the name.
  - **#437: the page reads `:wpMachineId` once**, when it is made. Angular keeps the component when only the parameter
    of the route changes, so a link from the page of one machine to the page of another would keep the first
    machine's facade. No such link exists; a ticket that adds one starts the facade again for the new id.

- **#436 review.** No must-fix; the fixes are on the branch of [#453](https://github.com/SVT-WP2/SVTSW/pull/453), with
  the findings in its "Review" section.
  - **Why a command cannot run follows the agent's order now**: `toolRunning` and `idle` before `noOldAgent` (the
    contract, "Requirements": `session`, `toolRunning`, `idle`, `machineRecord`, `noOldAgent`, `connected`,
    `waferLoaded`, `aligned`). The ticket's table had `noOldAgent` before them, so with an old WPAgent active while the
    tool was down or a command ran, the page gave another reason than the agent.
  - **`connection.lastError` is shown while connected too**: the agent writes `The machine does not answer since
    <time>` there while connected (#430); the page showed the last error only while not connected.
  - Nits: the note of a command list that cannot be read repeated its own sentence when the BFF gave no text (it is
    `EpicWpMachineAgentView.commandsErrorOf` now, with a spec); `db.ok: false` before the agent's first read
    (`checkedAt: null`) says "The agent has not read the DB yet", not "The DB agent does not answer".
  - The deviations of the implementer were judged right: the watch of silence, dropping an older state, the polling
    after 2 s, the calls that never reject, the end of a `202` with a newer document only, `getRandomValues`, Connect
    and Reconnect/Disconnect by the connection, the mock's `Prague WP` held by another user, the dialog of its own.
  - Left: a `202` entry that ended as "result not known" does not take a `lastResult` with its `requestId` that comes
    later (the ticket: it ends; the state panel shows the last result anyway). (Done in #437.)
  - Open for the owner (question 1 of #453): a keep-alive of the BFF with data, which the browser would dispatch, so
    that the page reopens only a dead stream. Until then the page opens the stream again every 30 s while the agent is
    offline (one request; the BFF writes the state now as its first event). (Decided by the owner on 2026-12-01: yes,
    done in #437.)

- **#433: the setup and the alignment.** Where things are: [messages.md §8](../messages.md#8-the-setup-and-the-alignment),
  [architecture.md](../architecture.md#the-setup-and-the-alignment), `src/modules/setup/`, `src/modules/handlers/setup/`,
  `SvtWpAgentNextAlignments` and the checks in `src/modules/commands/pipeline/`.
  - **The agent answers all eight messages of the contract now**, with the mock's texts; it is complete for the PoC.
  - **#434 (the image)**: nothing new in the configuration. The DB agent of the deployment must have #427 (migration 7,
    `AddWpAgentWaferAlignment`, the guard): the agent writes the setup with `sessionId`, which an older DB agent ignores,
    and an older one has no `AddWpAgentWaferAlignment` (every alignment would get the warnings).
  - **#437 (the page)**: `SetLoadedWafer` and `SetInstalledProbeCard` reply `{ setup, alignment }` and `{ setup }`;
    `alignment` is `null` at once after a new load. `OpenProject` and `InitProbing` have no orientation parameters in
    the list (a caller that sends one gets 400). The `warnings` of a command are in `lastResult` too, also for a command
    that the BFF answered with `202`: show them. `unmet` has `waferLoaded` and `aligned`: "record a wafer" and "not
    aligned" can be shown before a command is sent. A wafer on the record without a load row needs "record it again".
  - **#438 (the PoC run)**: check on the prober that `facts.projectName` after `AlignWafer` is the alignment project and
    after `FindHome` the work project (the `AlignWafer` path of the record relies on it), how long `AddWpAgentWaferAlignment`
    takes after `InitProbing`, and whether the table of open point 1 fits the work.
  - **Tests**: `SvtWpAgentNextSetupHarness` (`modules/setup/testing`): the sessions harness with the setup service on
    the same dispatcher. The fake DB client follows the rules of #427 for the setup and the alignments: a new load id for
    every load (from 700), `loads`, `alignments` (ids from 50), the guard of the open session with its texts,
    `missingWafers`, `missingProbeCards`; `answerByRules(type)` takes back an `answer(type, ...)`. The pipeline harness
    has `recordSetup(aligned)`, `SVT_WP_AGENT_NEXT_HARNESS_SETUP` and `alignments`. `test-e2e/setup/` drives the whole
    path of a wafer with the real tool through Kafka.
  - **Windows**: Python's `open()` without `encoding` reads and writes `cp1252` there: a script that edits a source file
    must open it with `encoding='utf-8'` (a `§` came out as one byte and the file was no UTF-8 any more). `sed -i` of Git
    Bash writes the file with LF line ends.

- **#433 review.** No must-fix; the fixes are on the branch of [#454](https://github.com/SVT-WP2/SVTSW/pull/454), with
  the findings in its "Review" section.
  - **A `FindHome` after an `InitProbing` recorded the older `AlignWafer`**: the remembered `AlignWafer` was kept after
    an `InitProbing`, so `AlignWafer`, `InitProbing`, `FindHome` wrote a second row with the die and the alignment
    project of the `AlignWafer`, as the newest alignment of the load, although SENTIO had aligned on those of the
    `InitProbing`. Now any `InitProbing` forgets it (agent and mock, A22).
  - **The key `orientation`**: the agent and the mock took a missing key as `null`, while the contract, the types and the
    BFF require it (its value may be `null`). Both refuse it now (400), as a missing `waferId` or `probeCardId`.
  - Nit: a `SetLoadedWafer` whose write got no answer kept the remembered `AlignWafer`, although the DB agent may have
    written the new load; it is forgotten now.
  - **Tests**: the agent had no case for its own deviation (the `AlignWafer` forgotten when the tool ends during it); the
    cases above are added. Each new case was checked to fail without its fix.
  - The other deviations of the implementer were judged right (where the parts are, the 500 of a key without a check,
    the order of the checks of the setup messages, the texts, the probe card whose read fails, the crossed reads).
  - The three questions of the pull request: 1. a second `FindHome` after the same `AlignWafer` still records one more
    row (the ticket's list; the owner may want the `AlignWafer` forgotten after a `FindHome` that recorded it);
    2. a key without a check: the agent starts and refuses with 500 (A15; the spec fails first); 3. the code follows
    the contract (above): the schema and `Shared/` were right.
  - **The owner's answers of 2026-12-01 on [#454](https://github.com/SVT-WP2/SVTSW/pull/454)**: (1) a second
    `FindHome` after the same `AlignWafer` records one more alignment row: kept as it is; (2) any `InitProbing` forgets
    the remembered `AlignWafer` (the review's rule): accepted.

- **#434: the image and the deployment.** Where things are:
  [runtime-and-deployment.md](../runtime-and-deployment.md) (the image, the variables, the services, the stop, the
  health check, the workflows, the lock folder, one agent per real machine), `WPAgentNext/Dockerfile`,
  `Environment/README.md` ("WPAgentNext: one service per WP machine"), `Dev/README.md` ("The WP agent on the
  simulator", "The WP agent with a real machine").
  - **#438: how a person starts the local stack.** All from `Dev/`, after `Copy-Item .env.example .env` and a
    `SVT_UI_AUTH_SECRET` of their own: `docker compose -f docker-compose.kafka-local.yml up -d`, then
    `docker compose -f docker-compose.postgres.yml up -d`; `npm ci` and `npm run db:restore` in `DbAgentNext/` (it
    replaces the database `svt_sw_db`); `docker compose -f docker-compose.swtsw.yml up -d --build svt-db-agent-next`;
    the first Admin by hand (`npm run auth:hash-password` in `UI/`, then the `INSERT` in
    `docker exec -it postgres-db--local psql -U postgres -d svt_sw_db`); `up -d --build svt-wp-agent-next-wpsim`
    (the simulator) and `up -d --build svt-ui`; <http://localhost:7575/app>, log in, make the users of the roles
    `User`, `Expert`, `Developer` and the record `WPSIM` (host `simulator`, port `35555`) on the admin pages; the page of
    `WPSIM`. **With the mock** instead of the simulator: `up -d --build svt-wp-agent-next-mock` (serves `WPMIT`, record 1
    of the example data). **With the real machine**: every other agent of the machine stopped (the old WPAgent's
    service and listeners, the mock of the same name), the record of the local database with the real host name and
    port (typed into the local UI only), the checks of `Test-NetConnection` and from inside the container, then
    `up -d --build svt-wp-agent-next-machine` (name from `WP_AGENT_NEXT_MACHINE`, default `WPMIT`), or `npm start` in
    `WPAgentNext/` with `SVT_WP_AGENT_NEXT_MACHINE_NAME` and `SVT_WP_AGENT_NEXT_TOOL_MOCK=false` when the container
    does not reach the machine. Step 8 of `Dev/README.md` has the values that work on the simulator.
  - **#438: the page or messages.** #437 is merged into the feature branch (this branch was rebased onto it in the
    review): the page has the setup dialogs and the command forms, so the values of step 8 go through the page. The
    same steps also go as messages on `svt.wp-agent-next.request` (the Kafka UI of the local stack can send them, with
    the header `svt_userId`).
  - **#438: the stop gives the machine back.** `docker compose -f docker-compose.swtsw.yml stop <service>` gives the
    agent 45 s; `docker stop` without `-t 45` gives 10 s (enough on the simulator, not for a tool that hangs).
  - **The roll-out on the servers after the merge into `master`** (the owner's): the admin makes the lock folder
    (`sudo install -d -m 1777 /opt/docker/svtsw/wptool-lock`) before the first deploy; an Admin creates the record
    `WPSIM` in the dev database; the package `ghcr.io/svt-wp2/svt-wp-agent-next` is private like the others (the
    pull login of the host covers it). The first deploy adds `SVT_WP_AGENT_NEXT_WPSIM_VERSION=dev` to `versions.env`.
    Open point 3 (a service for the real machine) is unchanged: its block is commented out in both environments.
  - **What else is wrong in `Dev/`** (found here, not changed): the old `wp-agent` service starts a mock listener
    (`MOCK_LOCAL`) with every plain `up`; `Dev/db-example/README.md` does not list `backup-prod-2026-11-22.dump`, the
    dump that `npm run db:restore` uses; the services of `docker-compose.swtsw.yml` have no restart policy, so a DB
    agent that starts before a new broker is ready ends (`This server does not host this topic-partition`) and must be
    started again; the example data's record `WPMIT` holds a part of a host name (the old system service's form), so
    the real-machine run changes it in the local database.
  - **Tests**: no new spec. The image was checked by hand (the commands and outputs are in the pull request); CI's
    `docker-build` runs `wptool --version` and `describe` in it.

- **#434 review.** No must-fix; the fixes are on the branch of [#456](https://github.com/SVT-WP2/SVTSW/pull/456), with
  the findings in its "Review" section.
  - **The build context of the image is an allow-list** for `WPTool/` and `Shared/svt-wp-core/` (`pyproject.toml`,
    `README.md`, the package folder), and `*.log` and the tool's `config-*` files are left out everywhere: before, a
    developer's `WPTool/wptool.log` or `WPTool/config-WPMIT.yaml` (which can hold the real address of the prober; both
    are ignored by git, not by Docker) and a venv went into the context and into the `COPY WPTool/` layer of a local
    image. Images of CI come from a clean checkout and were not affected. Checked with decoy files.
  - **`wptool` by hand in the container needs `--no-log-file`**: `/app` is not writable by `svt`, and the tool stops
    with `config: log: cannot open wptool.log: Permission denied` (exit 2). The agent passes it already.
  - **The stop takes up to about 40 s**, not 35 s: the consumer leaves (about 5 s), the session closes (at most 3 s),
    then the tool gets 20 s and 10 s; the tool has ended at the latest about 38 s after the signal, inside the 45 s.
    The comments of the compose files, the Dockerfile and the docs of this ticket say so now; the "about 35 s" of the
    last state event in the notes of #435 and `UI/docs/ARCHITECTURE.md` was left as it is.
  - **A new machine service starts** with the next deploy of the agent or with `Environment :: Apply` (the docs said
    only "the workflows need no change").
  - **The implementer's two questions**: the service lists read from the compose files meet "one list per environment,
    in one place" (each compose file is that place, and a list can never name a service that is off); the host folder
    for the lock is right (it fails only the agent's container while missing, survives a reboot, and `flock` works
    across containers on one host folder). Both kept.
  - **Checked again by the review** on a private stack (own broker, DB `review434_svt_sw_db`, the DB agent and the agents
    in containers): the image checks; the values of step 8 on `WPSIM` (all `Success`, the `NotchE_ArrowE` project
    refused with `400`); `docker stop -t 45` with a session open and the tool connected (`AgentRestart`, `The tool
    ended (exit code 0)`, about 4 s); `pkill -KILL` of the tool (started again after 1 s, no zombie); the lock test
    with a host folder made with mode `1777` (`LOCKB` `409 ... is used by another wptool`, `Success` after the stop of
    `LOCKA`); `docker compose` with `create_host_path: false` and a missing folder refuses the container and creates
    nothing; a named volume takes the `1777` of the image's folder.

- **#437: the commands, the activity and the setup.** Where things are: [UI/docs/ARCHITECTURE.md §11 "The page of a
  machine"](../../../UI/docs/ARCHITECTURE.md#the-page-of-a-machine); in `UI/libs/epic-ui/shared/wp/main/src/`: the
  rules `models/epic-wp-machine-commands.models.ts`, `models/forms/epic-wp-machine-command-form.models.ts`,
  `models/epic-wp-machine-activity-view.models.ts`, `EpicWpMachineAgent.whySetupCannotRun`; the components
  `wp-machine-agent-commands`, `wp-machine-agent-command-form`, `wp-machine-agent-activity`; the dialogs
  `wp-machine-setup`, `wp-machine-command-confirm` and their services; `recordSetup` and `sending` of the facade.
  - **The page knows no single command**: the panel shows what `GetCommands` lists and decides from `requires`, `hints`,
    `level`, the state and the role. A new command of the tool, a new group or a new parameter needs no change of the
    UI; a new type of parameter gets a text field of JSON. A new requirement key is ignored by the page (the agent still
    checks it): add it to `whyCommandCannotRun` in the agent's order.
  - **What asks first** (`EpicWpMachineCommands.needsConfirmation`): `movesChuck` or `changesMachine` at the level
    `Developer`, and `RestartTool`. In the list of the tool today that is `AlignWafer`, `FindHome`, `MoveChuckXY`,
    `MoveChuckXYPrecise`, `MoveChuckZ`, the other `Developer` moves, and `LocalMode` (it changes the machine). The
    `Developer` commands that only read (`GetChuckPosition`, `GetChuckXY`) run at once.
  - **#438 (the run)**: the page's form sends what a person types, with the types of the schema; whether a value makes
    sense is the tool's check (for example `MoveChuckRowColumn` with `col` and no `row`: `400 col and row come together:
    give both, or a label`). The texts come from the tool and the agent as they are.
  - **The mock twin is a demo**: `../WPAgentNext/docs/mock.md` stays the reference. Its `_Wait` and `Echo` exist only
    in the UI's mock.
  - **Tests**: the rules have their own specs; the components and the dialogs are rendered with `TestBed`
    (`epic-wp-machine-agent-commands.components.spec.ts`, `dialogs/epic-wp-machine-setup-dialogs.spec.ts`; a dialog with
    `epic-mat-dialog-header` needs `provideTranslateService()`). The page's own wiring (what asks first, what the setup
    dialog gets) has `epic-wp-machine-details-page.component.spec.ts` (the review): the template is left out, the facade
    and the dialog services are fakes. Angular CDK 21 opens the panel of a `mat-select` as a
    native popover next to the select, not in `.cdk-overlay-container` (which exists only while a dialog is open): a
    script that picks an option looks for `.mat-mdc-select-panel mat-option`.
  - **#438 (the run)**: the wafer dialog lists every wafer of the DB in its select (the pattern of the wafer-test form):
    the UI's mock DB agent has 10 000 and the select still opened in under a second; the text filter finds one by
    serial number. "Record as unloaded" needs a recorded wafer (the DB agent refuses to unload nothing).

- **#437 review.** No must-fix; the fixes are on the branch of [#455](https://github.com/SVT-WP2/SVTSW/pull/455), with
  the findings in its "Review" section.
  - **The page's own wiring had no test**: a page that sent a `Developer` move or `RestartTool` without asking, or that
    recorded the probe card as a wafer, passed every spec. `epic-wp-machine-details-page.component.spec.ts` now checks
    what asks first, Cancel, the parameters after **Run**, and what the setup dialog gets.
  - Nits: **Record as unloaded** / **Record as removed** are disabled while nothing is recorded (the DB agent answers an
    unload with no wafer with `No wafer is loaded in wafer probe machine <id>`); the UI's mock twin refuses a wrong
    parameter at once, also of a long command (it ran its steps of progress first), and refuses a setup body without the
    key `orientation` as the agent does since #433; "What asks first" names `LocalMode`.
  - **The keep-alive with data** (the owner's decision of 2026-12-01, above under "Changes to the tickets") was added
    by the review, in a commit of its own.
  - The deviations of the implementer were judged right: one setup dialog with a `kind`, the forms made at run time,
    **Run** opening the form of a command with parameters, no entry for the `lastResult` of the first state, an
    "unknown" `202` entry that takes a later `lastResult`, the setup disabled while `setup` is `null` and its errors in
    the dialog only, the general warning of an unknown hint key, a required boolean with the default `true` checked, the
    confirm dialog of its own, the mock twin's `_Wait`, `Echo` and checks.

- **#459: manual and exclusive sessions.** The rules: `WPAgentNext/docs/messages.md` §7, the contract's "Sessions".
  - **A client that drives the machine by itself** (a measurement, the planned Supervisor) opens its session with a
    process of its own (not `Manual`) and sends the `id` of the reply as `sessionId` in every `ExecuteCommand`,
    `SetLoadedWafer`, `SetInstalledProbeCard` and `CloseSession`. Without it, its requests are manual and are refused
    in its own session. A process `Manual` (or none) gives a shared session and no protection.
  - **A lost reply of `OpenSession`**: a second `OpenSession` does not give the id again (423). The client takes its own
    session over (`TakeOverSession` with the same process): a new session and a new id.
  - **The BFF and the page send no `sessionId`**: the page is a manual client. A route with `sessionId` is a later
    ticket's, if a client of HTTP ever needs an exclusive session.
  - **Still open** (the ticket's "Not in this ticket"): a read-only command of another client (`ShowStatus`) takes the
    operation slot for a moment during an exclusive session, and the program's command meanwhile gets the 409 of
    `idle`.
  - **The check by hand of #459** was done with the mock agent (see "Changes to the tickets"). The run of #438 can
    repeat it with the agent on the page of `WPSIM`: two tabs of one user work in one manual session; an
    `OpenSession { "process": "Measurement 1" }` sent through the Kafka UI with the header `svt_userId` of the user of
    the page makes the page say `Your process Measurement 1 holds the machine`, with every command that needs a session
    disabled and no **Release**; **Take over** gives a manual session, and an `ExecuteCommand` with the old `sessionId`
    gets 423 `Session <id> is not the open session: ...`.
  - **Tests**: `holdSession(userId, id, process)` of the pipeline harness opens a session of any process; the sessions
    spec has a describe `manual and exclusive sessions (#459)`, and the setup spec `sessionId (#459)`. The commands of a
    test inside a session see a `ShowStatus` first (the read at the start of a session): filter the tool's commands by
    name.
  - **The pre-commit hook can break the typecheck**: its `eslint --fix` (`no-unnecessary-type-assertion`) removed the
    cast of `new ConfigService(...) as ConfigService<SvtWpAgentNextConfig, true>` in the pipeline harness, which `tsc`
    needs. The harness now passes the type arguments (`new ConfigService<SvtWpAgentNextConfig, true>(...)`), which the
    rule leaves alone. After a commit that the hook changed, run `npm run typecheck` again.

- **#461: the alignment fields of a WP project.** Where things are: `DbAgentNext/docs/messages.md` §3.8, the schema
  §4.6, the contract's "Wafer Probe Projects" (`UpdateWaferProbeProject`, `WaferProbeProjectDie`).
  - **The die rule** is `Shared/svt-ts-types/main/src/wp/rules/epic-wp-die.models.ts`: `EPIC_WP_DIE_PATTERN`,
    `parseEpicWpDie(text)` (`{ col, row }` or `null`), `formatEpicWpDie(die)` (`col,row`, no spaces), `isEpicWpDie`,
    `EPIC_WP_DIE_HINT` and `EPIC_WP_DIE_RULE_TEXT` (the end of the refusal text). The DB agent, the BFF, the form and
    both mocks use it; #462 reads the die of a project with `parseEpicWpDie`.
  - **#462 (the WP agent aligns with a project)**: an item of `GetAllWaferProbeProjects` has `alignmentProjectName:
    string | null`. A row written before migration 8 keeps its `alignmentDie` as it was: it can be another text (`1.1`)
    or `NULL` (`EpicWpProject.alignmentDie` is `string | null` since the review of #461). The agent must refuse to align
    with a project whose die does not parse or whose `alignmentProjectName` is `null` (decision 3 of the ticket), and say
    what to do: "correct the project on the projects page (an Expert)". A project that aligns on itself has its own
    `name` there.
  - **Migration 8** is `Migration20261211000008_wp_project_alignment` (adds the nullable column only). The DB agent
    registers 60 message types.
  - **The BFF**: `PUT /api/wp-projects/:id`, `@EpicRoles(SvtUserRole.Expert)`, body `EpicWpProjectUpdateDto` (every key
    required, `alignmentProjectName` may be `null`). The e2e `TestSetup` has `put(path, body)` now.
  - **The UI**: `EpicWpProjectAdminUpdateForm.FormMode` (`Create`, `Details`, `Edit`) and `applyFormMode`; the dialog
    takes `isEdit`; the list takes `canEdit` from the page (`'Expert' | epicHasRole`, its first use in a template) and
    emits `edit$`. The grid marks a die that is not a die (`NOT_A_DIE_CLASS`, `(not a die)`, `(not set)`); in Edit the
    die is touched at once, so the error shows and Save stays disabled until it is corrected.
  - **Not done**: the check by hand (see "Changes to the tickets"); the run of #438 can do it: on the projects page an
    Expert edits a project with the die `1.1`, enters `-1,1` and an alignment project, saves, reloads; a `User` sees no
    Edit, and `PUT` answers `403`.
- **#461 review.** No must-fix. The fixes: both mocks refuse a blank alignment project in an update and check in the
  order of the BFF and the DB agent; `EpicWpProject.alignmentDie` and the contract's reply say `null` is possible; the
  contract has no `maxLength` for `alignmentProjectName` (the limit is after trimming); new specs: the role of Edit on
  the page (`epic-admin-wp-projects-list-page.component.spec.ts`, the real `epicHasRole` in the page's template), the
  update path of the dialog service, the real client's `PUT`, the mock DB agent's create and update, the grid's
  tooltip; the no-op of migration 8 compares every value.
- **#462: the functions.** The behaviour: `WPAgentNext/docs/messages.md` §9, the contract's "Functions" and its nine
  operations (tag `Functions`).
  - **The table** is `EPIC_WP_AGENT_FUNCTIONS` of `svt-ts-types` (`main/src/wp-agent/rules/epic-wp-agent-functions.models.ts`),
    with `EpicWpAgentFunction` (the names), `EpicWpAgentFunctionProject` (`any`, `alignment`), `epicWpAgentFunctionRule(name)`
    and, per row, `params` (the keys besides `wpMachineName`, `requestId`, `sessionId`). The hint is
    `EpicWpAgentHint.OpenProject` (`openProject`); the UI's `EpicWpMachineCommands.TEXT.hints` has no text for it yet
    (it falls back to `otherHint`), and its mock twin knows no function: #463. (Done in #463.)
  - **Kafka**: `SvtWpAgentNextKafka.MessageType.<Function>` and `<Function>Reply`, `FUNCTION_TYPES` (the nine, in the order
    of the table), `FunctionMessageType`, `FunctionRequestData`, `FunctionReplyMessageData` (`{ requestId, result,
    warnings }`), `<Function>Message` and `<Function>ReplyMessage`. `REQUEST_TYPES` has 17 types.
  - **The agent**: `src/modules/functions/` (`SvtWpAgentNextFunctions`, one builder per function) and
    `src/modules/handlers/functions/`. The pipeline's second way in is `SvtWpAgentNextCommandPipeline.runPrepared(data,
    run, context)` with a `SvtWpAgentNextPreparedRun`; what goes to the tool is a `SvtWpAgentNextRunTool` (`connect`,
    `disconnect`, or a tool command). #464, which takes `Initialize` and `Disconnect` out of `ExecuteCommand`, keeps
    `connect` and `disconnect`: they are the code of the functions `Connect` and `Disconnect`.
  - **The shared rules** (agent and mock): `src/modules/commands/svt-wp-agent-next-function-rules.ts`
    (`SVT_WP_AGENT_NEXT_FUNCTION_TEXT`, `SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS`, `SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL`,
    `svtWpAgentNextSameProject`, `svtWpAgentNextForceOf`, `svtWpAgentNextFunctionParamsOf`,
    `svtWpAgentNextOpenProjectRefusal`, `svtWpAgentNextAlignmentFit`). The mock's machine uses `svtWpAgentNextSameProject`
    for its project check too.
  - **`facts.after`** of a function's reply is the name of the function (`Contact`), as `operation.command` and
    `lastResult.command`; the read of the open project writes `after: ShowStatus`.
  - **Texts that still name raw commands**: `Not connected to the machine: run Initialize first` and `The loaded wafer is
    not aligned: run InitProbing first` (the checks `connected` and `aligned`) also answer the functions; #464 changes them.
  - **Tests**: the pipeline harness has `functions` and `fn(type, data, header)`; the fake DB client has `projects` (a
    map by id), `waferTypes` (a wafer not there has the wafer type 1) and the fixtures `fakeWpProject` and `fakeWafer`.
    The mock harness sends a function with `send('<Function>', data, user)`. The mock's projects are
    `svtWpAgentNextMockProjects(machineId)` (`mock.md`).
  - **The e2e with the real tool** also runs where `python` is not on the path: `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND`
    names `["python3", "-m", "wptool"]`, and `PYTHONPATH` names the folder `WPTool/` when the tool is not installed
    with pip (the tool process inherits the environment of the agent).
  - **Not done**: the checks by hand with the mock agent and the Kafka UI (each function answers; the three refusals of
    the open project and each refusal of `AlignLoadedWafer` with the projects of the mock, `mock.md` "The functions").
- **#462 review.** One must-fix: the commit failed `npm run typecheck` (TS18046 in
  `svt-wp-agent-next-contract-shapes.ts`) although the checks had passed on the working tree: the pre-commit hook's
  `eslint --fix` applied the fix of the warning `no-unnecessary-type-assertion` and removed the needed `as` of
  `Object.entries(fields)`. Fixed with `Object.entries<SvtWpAgentNextShape<unknown>>(fields)`, which the rule leaves
  alone; `WPAgentNext/CLAUDE.md` has the trap (run the checks again after the commit). The other fixes: a spec writes out
  the ticket's table (levels, `requires`, open project, hints, tool commands, keys), so that a change of the shared table
  fails it; specs for an instance that is not active after the checks of a function and during the read of the open
  project, and for a tool that ended during that read (each fails when its check is taken out); the mock's spec checks
  that a refused `AlignLoadedWafer` reaches its machine with nothing; the e2e shows that the read was sent, and its test
  of the exclusive session opens a project itself (it runs alone); the contract lists the 503 of data that cannot be read
  and names the `requires` rows without "the same" twice; a record of the machine that a read of the DB took away between
  the checks and the reads of `AlignLoadedWafer` has its own 404 text (it named a missing wafer before).
- **#463: the routes of the functions and the page.** Where things are: `UI/docs/ARCHITECTURE.md` §11 ("The routes",
  "The functions panel"), the controller and `EpicWpAgentService.runFunction` (one `sendCommand` for commands and
  functions) in `UI/apps/epic-measure-api/src/modules/wp-agent/`, the types in `Shared/svt-ts-types/main/src/wp-agent/`
  (`requests/epic-wp-agent-function-requests.models.ts`, `EPIC_WP_AGENT_FUNCTION_ROUTES` next to the table), the DTOs
  `EpicWpAgent{Function,Connect,AlignLoadedWafer,MoveToDie}RequestDto` and `EpicWpAgentFunctionDoneDto`.
  - **The page**: `facade.runFunction(fn, body)` (as `execute`: takes control first, the activity by `requestId` with the
    name of the function) and `facade.whyFunctionCannotRun(fn)`; the rules `EpicWpMachineAgent.whyFunctionCannotRun`,
    `EpicWpMachineFunctions` (`GROUPS`, `groupRowsOf`, `dieRequestOf`, `confirmReasonsOf`) and `EpicWpMachineAlignDialog`
    (`rowsOf`, `fits`, `initialPickOf`, `emptyReasonOf`, `canAlign`); the component `epic-wp-machine-agent-functions`, the
    dialog `EpicWpMachineAlignDialogComponent` and its service. The API client has `runFunction(name, fn, body)`.
  - **#464 (the raw commands by role)**: the header no longer sends `Initialize` or `Disconnect` of `ExecuteCommand`, and
    nothing of the page needs the command list but the commands panel and **Read now** (`ShowStatus`). Change the texts
    of `whyCommandCannotRun` for `aligned` (`run InitProbing`) with the agent's. The hint `openProject` has its text in
    `EpicWpMachineCommands.TEXT.hints` now. (Done in #464.)
  - **The UI's mock twin**: `EpicWpAgentMockAgent.runFunction` and `EpicWpAgentMock.functionParamsRefusal`,
    `alignmentOf`, `isSameProject` copy the agent's rules and texts (the UI cannot import `WPAgentNext/`); a change of the
    agent's texts of the functions changes them there too. `EpicWpAgentMockDb` is its "DB" (`EPIC_WP_AGENT_MOCK_DB` for a
    spec: the mock projects, wafer type 1).
  - **Tests**: `epic-wp-machine-functions.models.spec.ts` walks every function through every reason in the agent's order
    (a cause it does not check passes to the next); `dialogs/epic-wp-machine-align-dialog.spec.ts`;
    `components/epic-wp-machine-agent-functions.component.spec.ts`; the facade's `runFunction (#463)`; the mock twin's
    `the functions (#463)`; the BFF's `POST functions/<route> (#463)` and the e2e cases of the functions.
  - **Not done**: the checks by hand (see "Changes to the tickets", with the order the mock agent needs).
- **#463 review.** No must-fix in the code: the reviewer's must-fix was the checks by hand, which stay the owner's in this
  run (the pull request text gives the order: an `Expert` aligns first). The fixes:
  - **Sent once**: the facade keeps the requests of the page from the click to their answer (`inFlight`, by
    `Agent.inFlightKey(kind, name)`), so a function is busy also while the page takes control first, and a second
    request of the same one meanwhile is not sent (`<name> is on its way: it is sent once`). Before, a double click with
    no session open sent the function twice. `facade.sending()` (commands) and `facade.sendingFunctions()` are apart, so
    the function `Disconnect` no longer makes the raw `Disconnect` row busy; the activity marks an entry sent as a
    function (`Activity.isFunction`). The header's buttons are busy while their function is on its way (input
    `sending`). **Align** of the dialog sends once (`sent`).
  - **No `null` to Kafka**: `force`, `col`, `row`, `label` with `null` are `400` in the DTOs (`ValidateIf` "when given"),
    and the service never sends a key with `null`; a spec of the four DTOs (`epic-wp-agent-function-request.dtos.spec.ts`).
  - The `503` of a function says "send the function again" (`notOnlineMessage(name, ms, what)`).
  - The e2e stub is named for what it is (`answeringByProjectId`), and its test for what it checks.
  - The mock twin: `_CloseProject` is `Expert` (a raw command needs at least `Expert`; #464 sets the levels of the list);
    a failed read of its "DB" is the agent's `503 The DB agent does not answer: <reason>`; the hint `openProject` trims
    the name as the agent does; the read of the open project is one pure function (`EpicWpAgentMock.openProjectRefusal`)
    with a spec of its three refusals and of the `.trex` rule.
  - Left: `EPIC_WP_AGENT_FUNCTION_ROUTES` stays next to the table of the functions (a `Record` of the function names: a
    new function fails the compile there).
- **#464: raw commands only for an `Expert`.** The behaviour: `WPAgentNext/docs/messages.md` §3 (the level of a raw
  command), §6, §9 (`Connect` and `Disconnect`); the contract's `GetCommands`, `ExecuteCommand` and "Requirements".
  - **To raise a raw command to `Developer`** (when its function exists): one line in
    `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS` (`src/modules/commands/svt-wp-agent-next-command-rules.ts`). The UI's mock
    twin has its levels written by hand (`EpicWpAgentMock.getCommands` in `UI/libs/epic-ui/api/__mock__/`): change it
    there too, and the contract's `GetCommands`.
  - **The levels**: every command of the tool is `Expert` or `Developer` in the list; `RestartTool` `Developer`; the
    mock's `_Mock` `User`. `SVT_WP_AGENT_NEXT_MESSAGE_LEVELS` has `SetInstalledProbeCard: User`; the page's
    `SETUP_LEVELS` and both mocks follow.
  - **`Initialize` and `Disconnect`** are not commands of the list any more. `SvtWpAgentNextAgentCommand` is
    `RestartTool` only; the tool's names come from `SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS`. To connect in a spec:
    `harness.fn('Connect')` (pipeline harness), `h.send('Connect', {}, user)` (mock harness), `request('Connect', ...)`
    or the `fn` helpers of the e2e specs. `harness.connect()` still only sets the state.
  - **The texts** of `connected` and `aligned` are `Not connected to the machine: connect first (Connect)` and `The
    loaded wafer is not aligned: align it first (AlignLoadedWafer)` in the agent, the mock agent and the UI's mock twin;
    the page's short reason is `The wafer is not aligned: align it first`.
  - **The page**: the commands panel and **Read now** (`ShowStatus`) are shown to `Expert` and higher only
    (`epicHasRole` in the page's template; `showReadNow` of the state panel). A `User` reads the machine through the
    state events.
  - **The texts of the review**: `Read the state (GetState) before you send it again.` ends the 503 of a tool that ended
    or was restarted during a request; the refusal of `role` ends with `: ask a user with the role <level> or higher`.
  - **The level rule runs once**, in `svtWpAgentNextToolCommandEntry` (tool commands only); `entry()` takes the level as
    it is. A spec puts one line into `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS` for a moment and checks the list.
  - **Not done**: the checks by hand (see "Changes to the tickets").
- **A line of the tool has a limit, 16 MiB** (`SVT_WP_AGENT_NEXT_MAX_LINE_BYTES` in
  `src/modules/tool/svt-wp-agent-next-line-splitter.ts`; found in the review of
  [#482](https://github.com/SVT-WP2/SVTSW/pull/482), where TestProcessingAgent got the same fix). The line splitter kept
  an unfinished line without a limit: a tool that writes `\r` progress or bytes without `\n` grew the memory of the
  agent until it died. Now a longer line is dropped up to its `\n` and logged with its length and its first 300 bytes
  (an error for the output, a warning for the error output). The limit is the agent's own: neither the tool contract
  nor `WPTool/wptool/client.py` has one.

## Facts

What was learned on the machine, or from a library, that the simulator or the plan had wrong or did not know.

- **NestJS 11.0.12 `ClientKafka`** (#428, read in `@nestjs/microservices`): it pairs a reply with its request by
  `kafka_correlationId` (`routingMap`); a reply with the header `kafka_nest-is-disposed` (any value) gives its value to
  the caller and completes the observable; `kafka_nest-err` makes it an error; without either it waits for more values.
  It puts the lowest partition that its consumer holds of `<topic>.reply` into `kafka_replyPartition` and refuses to send
  (`InvalidKafkaClientTopicException`) before its consumer holds one. Its parser turns a value or header that starts with
  `{` or `[` into JSON, and keeps one that starts with a zero byte as a `Buffer`. A failed `connect()` stays failed.
- **kafkajs 2.2.4** (#428, read in `src/consumer`): with `autoCommit: false` the runner never commits; `setDefaultOffset`
  (after `OFFSET_OUT_OF_RANGE` only) commits the marker `-1`, which is no offset, so a group of the agent never gets a
  stored offset. Every sync of the group makes a new offset manager, so after every rebalance a group without offsets
  starts at the end of the topic (`fromBeginning: false`). On a crash kafkajs disconnects the consumer itself, then
  emits `consumer.crash` with `restart` true when the error can be retried (`KafkaJSNumberOfRetriesExceeded` or a
  retriable cause), and starts it again after `retryTime`. `GROUP_JOIN` carries `memberAssignment`, `{}` for a member
  without a partition. Its own assigner sorts the member ids (random, made by the broker).
- **Measured on the local broker** (#428): a consumer of a new group joins in about 3 s (the broker's
  `group.initial.rebalance.delay.ms`; 0 on the e2e broker); the state events of a local run came every 5.00 s (±10 ms),
  also while the DB agent was stopped.
- **Nest CLI 11.0.24** (#441, read in `@nestjs/cli`): `nest start --entryFile <name>` runs `dist/<name>.js`;
  `nest build` takes no entry file. A `webpack.config.js` (default name, or `webpackConfigPath`) that exports a function
  gets the CLI's options; with `entry` an object and `output.filename: '[name].js'` one build makes several bundles.
- **`@nestjs/config` 4.0.2** (#441): `ConfigModule.forRoot` is `async`, and reads and validates the environment when the
  file that calls it is imported (a wrong environment is a rejected promise there).
- **class-transformer 0.5.1** (#441): `@Type(() => Number)` converts before `@Transform` runs; a transform that must see
  the raw text (a blank variable) reads `obj[key]`.
- **Node 22 on Windows** (#429): a child started with `windowsHide: true` and three pipes gets `CREATE_NO_WINDOW` (libuv):
  a console of its own (a `conhost.exe` child of the tool was seen), so Ctrl+C of the agent's console does not reach the
  tool, and no signal can be sent to it. A process ended with `Stop-Process -Force` shows exit code 4294967295 in Node's
  `exit` event. The kill of a venv's `python.exe` (a launcher) ends the real Python behind it too.
- **The WP tool on its simulator** (#429, `wptool serve --mock` with no config): `Initialize` with no parameters connects
  to `mock:0`; after `_Sim dropConnection`, `ShowStatus` answers `Success` with `proberConnected: false` and a `status`
  event follows with `machine` kept (`mock:0`); `_Wait { seconds: 2 }` answers `Waited 2.0 s`. Its start until `ready`
  took about 0.5 s on Windows (Python 3.15 in a venv).
- **The stop on the local broker** (#429, `node dist/main.js` and Ctrl+C): the consumer of requests took about 4 s to
  leave its group; then `Shutdown`, and the tool ended with exit code 0 within 50 ms.
- **`npm start` on Windows and Ctrl+C** (#429 review, Nest CLI 11.0.24): the agent stops as cleanly as under `node`:
  the consumer leaves (about 5 s), `Shutdown`, `The tool ended (exit code 0)`, no tool process left. `cmd` then asks
  `Terminate batch job (Y/N)?`.
- **The two pipes of a child have no order** (#429 review, CI on Linux): a reply that the fake tool wrote to its output
  after 1 MB of error output reached the agent when 105 of the 4333 lines of the error output had; Node queues the
  writes of a child to a pipe. A spec that needs a log line of the tool before a reply waits for it.

- **The WP tool and its own reads** (#430, read in `WPTool/wptool/` and run on the simulator): `ShowStatus { facts:
  false }` calls only `is_alive()` of the connection, which `_Sim delay` cannot delay (it is no method of the simulator);
  a full `ShowStatus` reads the facts, `get_current_index` first. With `get_current_index` delayed by 60 s the read after
  a failed command hung, a command 2 s later was refused after 30.0 s, and `RestartTool` ended it (Windows,
  `taskkill`): the new run was ready within about 1 s. `_Sim dropConnection` while idle: the check of the connection
  found it at the next tick (period 1 s in the specs).
- **On the simulator** (#430): `InitProbing` of a project that aligns on itself sends 7 `progress` events
  `{ step, of: 7, what }`; `Initialize` of any address with `--mock` replies `Initialized mock:0` with `data.machine`
  `mock:0`; after `_Sim dropConnection`, `Initialize` answers `503 The machine at mock:0 is not reachable`. With
  `WPTOOL_TEST_MACHINE=sim-over-tcp` and a listener of the test on `127.0.0.1`, `Initialize` replies with the address and
  port that it was sent.

- **NestJS 11.0.12 `@Sse`** (#435, read in `@nestjs/core/router/sse-stream.js` and `router-response-controller.js`): the
  response gets `Content-Type: text/event-stream`, `Connection: keep-alive`, `Cache-Control: private, no-cache,
  no-store, must-revalidate, max-age=0, no-transform`, `Pragma: no-cache`, `Expire: 0`, `X-Accel-Buffering: no`, and a
  first `\n`. Each event is `event: <type>` (only with a type), then `id: <n>` (a counter per stream when the event has
  none), then `data:` lines only when `data` is truthy (an object as JSON), then a blank line: a `ping` with `data: ''`
  is `event: ping\nid: <n>\n\n`. `request.on('close')` unsubscribes the Observable; an error becomes `event: error`
  and ends the response. No comment line can be written.
- **`EventSource`** (the HTML standard): an event whose data is empty is not dispatched; an answer that is not `200`
  with `text/event-stream` ends it (`CLOSED`, no retry); a dropped connection is opened again.
- **kafkajs 2.2.4** (#435): `consumer.disconnect()` waits for the fetch in flight (up to `maxWaitTimeInMs`, 5 s): two
  consumers stopped one after the other take twice as long as two stopped together.
- **ClientKafka** (NestJS 11.0.12): the reply topics of a client are in the protected `responsePatterns` (one entry per
  `subscribeToResponseOf`, repeated when services share a client); the teardown of `send` removes the pending request
  from `routingMap`, so the rxjs `timeout` drops it and a later reply finds nothing.
- **nginx** (1.30.8 in the image): a `location ~` (regular expression) wins over the prefix `location /api/`, which has
  no `^~`. `proxy_pass` without a URI in it passes the request URI unchanged (`CERN%20WP`). nginx takes
  `X-Accel-Buffering` from the upstream and does not pass it to the browser.
- **Measured on a laptop** (#435, the mock agent, the local broker): the stream through the nginx of the image for
  150 s: 31 states 5 s apart and 9 pings, each state 40 to 43 ms after `receivedAt` (the clock of the container), none in
  blocks; through the dev proxy of `npm run start::ui` for 130 s: 27 states and 8 pings, at most 1 ms after
  `receivedAt`. `GET state` of a stopped agent: `online: false` in 3.02 s; `POST commands` then `503` in 85 ms. A BFF on a
  new broker with no agent created the five topics and answered after 8 s.

- **zone.js 0.16.3 and native `async`/`await`** (#436): a promise that rejects inside its executor (a `firstValueFrom` of
  an Observable that errors at once, such as `throwError` of a mock client) is reported by zone.js as an unhandled
  rejection (`api.onUnhandledError`, a `console.error`) before a native `await` attaches its handler, although the
  code handles it. A real `HttpClient` call errors later and is not affected. The facade of the page resolves its
  calls to their error instead of rejecting.
- **The dev server of `npm run start::ui` and Server-Sent Events** (#436, Angular 21, the proxy of `proxy.conf.json`):
  when the BFF behind it stops, the browser's request of the stream stays open (`200`, nothing comes, no error). Once
  the client dropped it, each new request got `500` from the dev server while the BFF was down, then `200` again.
- **Measured on a laptop** (#436, the mock agent, the local broker, the dev server): a change of the session reached the
  page of the other user within 1 s; the agent stopped: `agent offline` 14.5 s later (15 s after its last state); the
  agent started again: online again 6 s after its log said "This instance serves CERN WP now", with no reload (the
  first state of the new run came with the next period); the BFF stopped: the stream found dead after 30 s, then a
  `GET state` every 2 s; the BFF back: the stream open again within 10 s; `Initialize` held 25 s by `_Mock hangNext`:
  `202` after 20 s, the result from `lastResult` 25.5 s after the click.
- **`crypto.randomUUID`** (#436) exists only in a secure context (HTTPS, `localhost`); a page served over plain HTTP from
  a host name, as the UI of the servers is, has `crypto.getRandomValues` only.

- **The WP tool on its simulator** (#433): `InitProbing` with `waferOrientation` and `probeCardOrientation` `West` and the
  project `..._NotchW_ArrowW` answers `orientationChecked: true`; with `..._NotchE_ArrowE` it answers 400 `Wafer
  orientation mismatch: Project '<name>' requires wafer in East orientation, but wafer is loaded in West orientation.
  Please reload wafer with correct orientation.` before any machine call (its precheck), so the agent reads nothing after
  it. Its `data` has `projectName`, `alignmentProject` and `alignDie { col, row }` (the defaults -1 and 1).
- **With the real DB agent** (#433, a laptop: DbAgentNext of the branch on the e2e broker, a private copy of the example
  dump `Dev/db-example/backup-prod-2026-11-22.dump` with migration 7, a made-up user and machine record; the agent with
  the tool on its simulator, through Kafka): the path of a wafer of the ticket gave one `Loaded` row of
  `WaferLoadedInMachine` per `SetLoadedWafer` (the user of the header in `userId`), one `WpAgentWaferAlignment` row per
  successful `InitProbing` with the load of that moment, the die -1/1 and `alignedByUserId`; an `UpdateWpMachineLoadedWafer`
  without `sessionId` while the session was open got `BadRequest`, `Wafer probe machine <id> is held by session <n>: the
  change must carry its sessionId`; after a stop and a start the setup and the alignment came back from the DB, and the
  session was closed `AgentRestart`. The steps took 12 s in all.

- **The image on a laptop** (#434, Docker Desktop 27.3, compose 2.29): Python 3.12.16, Node 22.23.5, 465 MB.
  `python3 -m wptool --version` gives `wp-tool 0.1.0 (tool contract 0.1)`; `describe` 32 commands, the same JSON as
  the mock's copy; a `run` file `Initialize`, `MoveChuckSeparation`, `OpenProject` of `ER2_MOSAIX_Vertical_V0_NotchW_ArrowW`
  (West, West), `MoveChuckRowColumn label=SEG1` moved to col 0, row 1 (the die maps of the shared package are found).
- **Measured with the agent in its container** (#434, the simulator, the DB agent of the branch, a private broker):
  the container was `healthy` within 15 s of its start; the steps of step 8 of `Dev/README.md` took 5 to 61 ms each;
  `pkill -KILL` of the tool: a new run of the tool after 1 s, no zombie; `docker compose stop` with a session open and
  the tool connected: 10 s from `SIGTERM` to the end (the consumer left in about 5 s, then the session closed
  `AgentRestart` and `The tool ended (exit code 0)`), exit code 143; a standby instance served from the second in
  which the active one left. The first start of the agent on a broker that was still starting: it said so, tried again
  every 5 s and came up by itself (A15).
- **Exit code 143** of a clean stop (#434): NestJS's shutdown hook ends the process with the signal again after the
  hooks ran, so `node` and `tini` end with 128 + 15. A `SIGKILL` after the grace time would be 137.
- **`create_host_path: false`** (#434, compose 2.29): `docker compose config` prints it as `bind: {}`; the daemon then
  refuses a missing source with `invalid mount config for type "bind": bind source path does not exist`, and creates
  nothing.
- **Compose profiles and `down`** (#434, compose 2.29): a plain `docker compose down` leaves the stopped container of a
  service behind a profile (the mock); `--profile mock --profile real-machine down` removes it (`Dev/README.md`).
- **The tool on its simulator takes no lock** (`wptool run --help`: "--mock: no TCP connection, no lock"); the lock
  folder matters for a real machine, or for `WPTOOL_TEST_MACHINE=sim-over-tcp`.
- **Windows, Git Bash and Docker** (#434): Git Bash turns an argument `/opt/...` into `C:\Program Files\Git\opt\...`
  (`docker run -v /opt:...` then fails with `mkdir C:\Program Files\Git\opt: Access is denied`): set
  `MSYS_NO_PATHCONV=1`, or use PowerShell. A KRaft `CLUSTER_ID` must be 22 characters of base64url (16 bytes); one of
  23 characters made the broker of a copy of the local stack restart without end, with no error in its log.

## Open points

Decisions that the plan left open on purpose. The run of [#438](https://github.com/SVT-WP2/SVTSW/issues/438) gives what is needed to decide them.

1. Which commands need a recorded wafer, and which need an alignment. Today: `InitProbing`, `AlignWafer`, `MoveChuckRowColumn` and `MoveChuckContact` need a wafer; `MoveChuckRowColumn` needs an alignment.
2. The period of the read during a session (5 s).
3. Whether a service of the new agent is switched on for the real machine, in which environment, and what then happens to the old listener of WPMIT and to the `hostName` of its record.
4. The order of the merges into `master`: the users and roles, the tool, then this branch.

Known limits, not decisions: the tool cannot stop a command that runs (the agent's way out of a tool that hangs is `RestartTool`); a session that a crashed agent left open stays open until that agent starts again, or until somebody closes it in the DB agent by hand (`WPAgentNext/docs/messages.md`).

## The PoC run

Filled by [#438](https://github.com/SVT-WP2/SVTSW/issues/438).
