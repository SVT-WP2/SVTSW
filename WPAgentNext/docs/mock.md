# WPAgentNext: the mock agent

A second way to start this app: `npm run start:mock`. It speaks the whole Kafka contract of the agent
([`svt.wp-agent-next.kafka.yaml`](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml)) with a **simulated machine
in memory**, and needs no Python, no tool, no DB agent, no PostgreSQL and no prober. So the BFF and the page of the UI
([#435](https://github.com/SVT-WP2/SVTSW/issues/435) to [#437](https://github.com/SVT-WP2/SVTSW/issues/437)), and later
the Supervisor, can be built and tried on a laptop while the real agent is not finished, and without the chain behind
it. It plays the part that [`UI/apps/epic-db-agent`](../../UI/apps/epic-db-agent) plays for the DB agent. Decision A22 of
[the plan](../../Documentation/decisions/2026-11-wp-agent-next-poc.md); ticket
[#441](https://github.com/SVT-WP2/SVTSW/issues/441).

## What it is, and what it is not

**It is** the app of the agent with its Kafka layer, its dispatcher, its state and its publisher, `GetState` and
`GET /health`, all of [#428](https://github.com/SVT-WP2/SVTSW/issues/428) as they are, and in place of the tool, the DB
agent and the prober, `src/modules/mock/`:

- It answers all eight messages and the nine functions in the shapes and with the texts of the contract and of the
  tickets that build them for the real agent ([#429](https://github.com/SVT-WP2/SVTSW/issues/429) to
  [#433](https://github.com/SVT-WP2/SVTSW/issues/433), [#462](https://github.com/SVT-WP2/SVTSW/issues/462)): the users
  and the roles, the session, the tool, the operation slot, the old agent, the connection, the setup and the alignment,
  the open project and the WP projects of its "DB" ([below](#the-functions)), in the order of the plan's requirements.
- It sends a state event after every change and every period, with `agent.mock: true` (the page shows "SIMULATOR").
- It keeps sessions, the setup (each load with a new load id), the alignment and the users in memory. All is lost at a
  restart, as the real agent closes its session at a restart.
- Its machine (`SvtWpAgentNextMockMachine`) imitates the tool with its simulator closely enough to drive the page: moves
  change the position and the area, long commands take time and report progress, refusals have the tool's texts.
- `GetCommands` gives the list that the real agent gives, from a copy of `wptool describe`
  (`src/modules/mock/data/wptool-describe.json`), built by `src/modules/commands/`, which the real agent feeds with the
  `describe` of its tool at run time ([#429](https://github.com/SVT-WP2/SVTSW/issues/429)), plus the mock's test
  command `_Mock`. As in the agent (#464), every raw command of the tool needs at least `Expert` (the seven commands
  that `describe` gives `User` are `Expert` in the list), `RestartTool` is the one agent command, and `Initialize` and
  `Disconnect` are not in the list: `ExecuteCommand` answers them `404 Unknown command: <name>`; a `User` connects and
  disconnects with the functions `Connect` and `Disconnect`. `SetInstalledProbeCard` needs `User`.

**It is not** the agent. It decides nothing about real machines, and it does not simulate what the plan leaves to the
machine ([below](#what-it-does-not-simulate)).

## Start it

From `WPAgentNext/`, after `npm ci`, with Kafka on `localhost:9085` (`../Dev/docker-compose.kafka-local.yml`):

| Command | Does |
|---|---|
| `npm run start:mock` | watch build and run of `src/main.mock.ts` (`.env.development` for the broker; the machine name of the environment) |
| `npm run build`, then `npm run start:mock:prod` | the built file `dist/main.mock.js` (every build makes `dist/main.js` and `dist/main.mock.js`) |

The log says at the start, in one line, that this is the mock and not the agent.

**One process is the mock of one machine**, as one agent is. To mock two machines, start it twice, with two names and two
HTTP ports. The Kafka layer is that of the agent (the same topics, the fixed consumer group per machine name, active and
standby): **a mock and a real agent must not serve the same machine name on one broker.** With different names they work
side by side.

### Next to the UI's mock DB agent

The UI's mock DB agent knows the WP machines `CERN WP` (id 1) and `Prague WP` (id 2), and the users 1 `admin`
(Admin), 2 `developer` (Developer), 3 `expert` (Expert) and 4 `user` (User). A mock of `CERN WP` with those users
([`docs/mock-users.example.json`](mock-users.example.json)):

```bash
SVT_WP_AGENT_NEXT_MACHINE_NAME="CERN WP" SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=1 \
SVT_WP_AGENT_NEXT_MOCK_USERS=docs/mock-users.example.json npm run start:mock
```

```powershell
$env:SVT_WP_AGENT_NEXT_MACHINE_NAME = 'CERN WP'; $env:SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID = '1'; $env:SVT_WP_AGENT_NEXT_MOCK_USERS = 'docs/mock-users.example.json'; npm run start:mock
```

The machine record of the mock is its own (`192.0.2.10:35555`); the page of the UI shows the record of the mock DB agent
where it reads the DB, and the mock's in the state of the agent.

### Next to your own database

A mock named after a machine of your local database (the stack of `../Dev`, the DB agent and the BFF running), with the
id of its record (`<id>`), and every user id an active `Developer` (no users file):

```bash
SVT_WP_AGENT_NEXT_MACHINE_NAME=WPSIM SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID=<id> npm run start:mock
```

```powershell
$env:SVT_WP_AGENT_NEXT_MACHINE_NAME = 'WPSIM'; $env:SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID = '<id>'; npm run start:mock
```

The mock reads and writes nothing in that database: its sessions, setup and alignment are in its memory. Do not run a
real agent of the same machine name on the same broker.

## Configuration

The variables of the agent (the [README](../README.md#configuration): `SVT_WP_AGENT_NEXT_MACHINE_NAME`,
`SVT_WP_AGENT_NEXT_KAFKA_BROKER`, `SVT_WP_AGENT_NEXT_HTTP_PORT`, `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS`,
`SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY`; `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS` only gives the text of `dbDown`), and three
of its own. Their defaults are in the mock's config class (`svt-wp-agent-next-mock-config.ts`); `.env.development`
stays the real agent's. `SVT_WP_AGENT_NEXT_TOOL_MOCK` is ignored: `agent.mock` is always `true`.

| Variable | Default | Meaning |
|---|---|---|
| `SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID` | `9001` | the id of the machine record that the mock pretends the DB has |
| `SVT_WP_AGENT_NEXT_MOCK_USERS` | none | the path of a users file (JSON, relative to the working directory). Without it, every user id is an active user named `User <id>` with the role `Developer` |
| `SVT_WP_AGENT_NEXT_MOCK_SPEED` | `1` | a factor for every simulated duration, 0.01 to 100 (`0.1` makes the mock ten times faster, for tests) |

### The users file

```json
{
    "1": { "name": "Mock Admin", "role": "Admin", "isActive": true },
    "2": { "name": "Mock Developer", "role": "Developer" },
    "3": { "name": "Mock Expert", "role": "Expert" },
    "4": { "name": "Mock User", "role": "User" },
    "5": { "name": "Mock Switched Off", "role": "User", "isActive": false }
}
```

The key is the user id (`svt_userId`), the role one of `User`, `Expert`, `Developer`, `Admin`; `isActive` may be left
out (true). An id that is not in the file is an unknown user (`401 Unknown user: <id>`). A wrong file ends the start
with a message that names the entry. Use made-up names: the repository is public.

## The simulated machine

`SvtWpAgentNextMockMachine` (`src/modules/mock/`), after the tool's simulator (`WPTool/wptool/simulator.py`):

- **Start:** not connected. After `Connect` (the tool's `Initialize`): x, y = 1000, −2000; the area `OffAxisCamera`
  (`currentWorkingArea` `OffAxis`); the Z hint `In Default`; contact height 10000, separation gap 200, so z = 9800; no project (`""`); the die
  (0, 0), index 46 of 180; PTPA off. The machine keeps its state while connections come and go (also across a crash of
  the tool), as a prober does.
- **Facts:** every command that succeeds returns `facts` with the eleven keys of the state document; `Disconnect`,
  `GetChuckPosition`, `GetChuckXY` and every error return none, as in the tool.
- **Moves:** the area after a move (off-axis → `OffAxisCamera`; wide, center, home → `Probing`; a die move starts on the
  off-axis side), the Z hint (contact, separation, `In Default` after `MoveChuckZ`), a die at home + (col × 3000,
  row × 2500), PTPA and `FindHome` shifting the position a little, the XY moves and the corners. A tool command that the
  mock does not know succeeds and changes nothing.
- **Refusals, with the tool's texts:** not connected (503); the separation check (409); the contact check (409); the
  orientation check of `OpenProject` and `InitProbing` (400, with the orientations of the setup, which the mock adds
  as the agent does); a die outside columns −6..3 or rows −4..13 (500); the parameters against the tool's schema (400:
  unknown, missing, wrong type, not one of the choices, out of the limits).
- **Durations:** a command takes 0.3 s; one with `long: true` 5 s; `InitProbing` 1 s per step with a `progress` of each
  (7 steps, 9 when the alignment project is another one); all times `SVT_WP_AGENT_NEXT_MOCK_SPEED`.
- **Reads:** as the real agent: the facts change with a command, with the read during a session (every period of the
  state while a session is open, the tool connected and nothing runs; the mock does not read
  `SVT_WP_AGENT_NEXT_MACHINE_READ_MS`, whose default is that period), with the read after a command that failed with
  409, 500 or 503, and with "Read now" (`ShowStatus`).

## The test command `_Mock`

`_Mock` is in the command list of the mock only (group `Testing`, level `User`, `changesMachine: false`; a test command
of the mock, not a raw command of the tool, so the floor `Expert` of #464 does not apply). It needs a user and nothing
else, so it works while a command runs; it sets neither `operation` nor `lastResult`. The real agent does not
know it: it answers `404 Unknown command: _Mock` ([#430](https://github.com/SVT-WP2/SVTSW/issues/430)), and nothing
of the mock is in its bundle (`npm run lint` refuses an import of `modules/mock/` outside the mock). Its parameter
`action`:

| `action` | Other parameters | Does |
|---|---|---|
| `dropConnection` | | The machine is lost: `connection.connected` false with `The connection to the machine was lost`; `Connect` answers `503 The machine at <address>:<port> is not reachable` until `restore`, and writes that text into `connection.lastError` (a warning about remote mode stays there, as with the agent). |
| `toolCrash` | | The tool "ends": `tool.running` false with `lastExit` (`SIGKILL`), a command in flight gets `503 The tool ended during <command>: ...`, the connection is gone (`lastError`: the warning about remote mode when it was connected, which a later end does not replace until a new connection); after 3 s (times the speed) the tool runs again, `tool.restarts` + 1, not connected. |
| `failNext` | `code` (400, 404, 409, 500 or 503; 500), `message` | The next tool command (also the `Initialize` and `Disconnect` of the functions `Connect` and `Disconnect`) fails with that code and message, after the checks of the tool. |
| `hangNext` | `seconds` (0 to 3600; 30) | The next tool command waits that long (not times the speed) before it runs: a command that runs, and the `202` path of the BFF (it waits 20 s). |
| `oldAgent` | `on` (true) | `on`: `oldAgent.active` true (a heartbeat every 2 s: `seenAt` follows, and as in the agent only a change of `active` makes an event), and `Connect` and every command or function that changes the machine get `409 An old WPAgent listener runs for <name> ...`; `on: false`: back. |
| `dbDown` | `on` (true) | `on`: `db.ok` false; the session and setup messages, `Connect` and a user that the mock never checked answer `503 The DB agent does not answer: ...`; an alignment is not recorded (a warning); commands inside an open session keep running. `on: false`: back. |
| `setAddress` | `address`, `port` | Changes the machine record: `connection.addressChanged` turns true while connected; the next `Connect` uses it. An empty address makes `Connect` answer `409 The record of <name> has no address`. |
| `closeProject` | | SENTIO has no project open any more, as when a person closes it on its own screen (#462): a function that needs an open project gets `409 No project is open on the machine, ...` until `AlignLoadedWafer` (or the raw `OpenProject` of an `Expert`) opens one. The copy of the facts shows it with the next read. |
| `restore` | | Ends `dropConnection`, `oldAgent` and `dbDown`, and clears a pending `failNext` or `hangNext`. |

For example, with the ClientKafka of the BFF or a script: `{ "type": "ExecuteCommand", "data": { "wpMachineName":
"CERN WP", "command": "_Mock", "params": { "action": "hangNext", "seconds": 25 } } }` with the header `svt_userId`.

## The functions

The mock answers the nine functions of #462 ([messages.md §9](messages.md#9-the-functions)) by the table of
`Shared/svt-ts-types` (`EPIC_WP_AGENT_FUNCTIONS`) and the rules of `src/modules/commands/svt-wp-agent-next-function-rules.ts`
that the agent uses, with the same texts. A function that needs an open project reads the machine first (`ShowStatus`;
`_Mock failNext` fails that read, and the function gets `503 The open project could not be read from the machine: ...`).
The machine of the mock has an open project: none at the start (`""`), the one that `InitProbing` (so
`AlignLoadedWafer`) and `OpenProject` open, none again after `_Mock closeProject`.

**Its "DB"** has one wafer type for all its wafers (1), and these made-up WP projects, of the machine of the mock unless
said, each `West`, with the alignment die `-1,1` and the alignment project `MOCK_Align_NotchW_ArrowW` unless said. With
a wafer recorded `West`, `AlignLoadedWafer { "wpProjectId": <id> }` answers:

| `wpProjectId` | Project | `AlignLoadedWafer` |
|---|---|---|
| 1 | `MOCK_Fit_NotchW_ArrowW` | fits: `InitProbing` with 9 steps (the alignment project is another one) |
| 2 | `MOCK_Self_NotchW_ArrowW`, die `0,1`, aligns on itself | fits: `InitProbing` with 7 steps |
| 3 | `MOCK_OtherWaferType_NotchW_ArrowW`, wafer type 2 | `409 ... is for another wafer type than the loaded wafer ...` |
| 4 | `MOCK_North_NotchN_ArrowN`, `North` | `409 ... is for the orientation North; the loaded wafer is recorded with West ...` |
| 5 | `MOCK_NoAlignmentProject_NotchW_ArrowW`, no alignment project | `409 ... has no alignment project: set it in the project` |
| 6 | `MOCK_BadDie_NotchW_ArrowW`, die `1.1` | `409 ... has no valid alignment die ("1.1") ...` |
| 7 | `MOCK_OtherMachine_NotchW_ArrowW`, of another machine | `409 ... is of another machine: pick a project of <name>` |
| any other | | `404 The DB has no WP project <id>` |

`_Mock dbDown` makes it `503 The DB agent does not answer: ...`. Every wafer that can be recorded is in the "DB", so `409
The loaded wafer <id> is not in the DB` does not happen in the mock.

**To try the refusals of the open project** (with the Kafka UI, the header `svt_userId` of an `Expert`, in a session):
`Connect`, then `MoveChuckToOffAxis` (`409 No project is open ...`); record a wafer and a probe card `West`;
`AlignLoadedWafer { "wpProjectId": 2 }`; the raw `OpenProject { "projectName": "MOCK_Fit_NotchW_ArrowW" }`, then
`Contact` (`409 The machine has the project MOCK_Fit_NotchW_ArrowW open, not MOCK_Self_NotchW_ArrowW ...`); `_Mock
failNext` with `code: 503`, then `MoveChuckToSeparation` (`503 The open project could not be read ...`); `_Mock
closeProject`, then `MoveChuckToSeparation` (`409 No project is open ...`).

## An exclusive session

The sessions of the mock follow the rules of #459 ([messages.md §7](messages.md#7-the-sessions)), from the same file as
the agent (`svt-wp-agent-next-session-rules.ts`). To see what a program's session does to the page, send through the
Kafka UI (or a script), with the header `svt_userId` of the user who is logged in to the page:

1. `{ "type": "OpenSession", "data": { "wpMachineName": "CERN WP", "process": "Measurement 1" } }`: the reply has the
   session and its `id`; the page says "Your process Measurement 1 holds the machine" and offers Take over.
2. `{ "type": "Connect", "data": { "wpMachineName": "CERN WP", "sessionId": <id> } }`
   runs; the same without `sessionId` (also from the page) gets `423 ... a request for that session carries its
   sessionId. To work by hand, take it over (TakeOverSession)`.
3. Take over on the page (any role: it is the user's own session): a new manual session; the program's next request with
   the old id gets `423 Session <id> is not the open session: ...`.
4. `{ "type": "CloseSession", "data": { "wpMachineName": "CERN WP", "sessionId": <id> } }` ends an exclusive session
   that was not taken over.

## What it does not simulate

- The physics of the prober, the timing of the real machine, the die maps and the die labels (`MoveChuckRowColumn` with
  a `label` answers `400 The mock agent has no die maps: give col and row instead of the label '<label>'`).
- A tool process, its `describe` at run time (the list comes from the copy), its restart schedule (a crash is back after
  3 s), and the 30 s of the start of a tool.
- A machine that does not answer: no read of the agent's own hangs (`The machine does not answer since <time>`), and the
  check of the connection without a session is not needed (a lost machine shows at once).
- The 6 s after a start during which the real agent cannot tell whether an old WPAgent runs (`503`): the mock always can.
- The DB agent: no `GetWpMachineOperatingData` is sent, the read of every period is the mock's memory, and there is no
  machine without a record and no wafer without a load record. The guard of the session (#427) holds because the mock
  checks the session before it writes.
- A session of the last run: the mock starts with none; nothing is closed with `AgentRestart`, and the 503 `The agent is
  closing the session of its last run: try again` never comes. An instance that is active again after it gave the
  machine up keeps the session of its memory (its memory is its DB), where the agent shows none until it read the DB.
- Two instances of one machine name work as the real agent's (active and standby), each with its own memory. An instance
  that gives its machine up (it becomes standby, or is not active again within 30 s) keeps its simulated connection (the
  real agent sends `Disconnect`, #430, #431): no other instance shares its machine. A command that reaches the mock is
  run: the refusal of the real agent while it is not active (`This agent instance does not serve <name> at this moment`)
  does not happen in the mock, whose requests come only while it is active.

## Keeping it true to the contract

The mock is useful only while it behaves like the contract (A22):

- **A ticket that changes the contract changes the mock in the same pull request** ([#429](https://github.com/SVT-WP2/SVTSW/issues/429)
  to [#433](https://github.com/SVT-WP2/SVTSW/issues/433), and any later one): the shapes, the texts, the order of the
  checks.
- The specs of the mock check every reply and every state event against the types of `Shared/svt-ts-types`, with the
  shapes of `src/modules/contract/` (the keys and the types of their values). Those shapes are typed with the types they
  mirror, so a key that is added to or removed from a type fails `npm run typecheck` until the shape follows, and a value
  that the mock sends in another shape fails a spec.
- **When the tool changes** (a command, a parameter, a text): make the copy of `describe` again, from `WPTool/` of
  `405-wp-tool` (Python 3.12 or newer):

  ```bash
  cd WPTool
  python -m pip install -r requirements.txt
  python -m wptool describe > ../WPAgentNext/src/modules/mock/data/wptool-describe.json
  ```

  In Windows PowerShell, let `cmd` write the file: PowerShell's own `>` writes UTF-16, which is not the JSON that the
  tool wrote (its UTF-8 bytes, with `µ` in some summaries).

  ```powershell
  cmd /c "python -m wptool describe > ..\WPAgentNext\src\modules\mock\data\wptool-describe.json"
  ```

  (without `WPTOOL_TESTING=1`: the test commands of the tool are not the mock's). Then run `npm test`: the specs of the
  command list say what changed. The tool spec (`test-e2e/tool/`, in CI) fails while the copy differs from the
  `describe` of `WPTool/` of the checkout, so the copy cannot fall behind the tool unseen. A new command of the tool needs nothing more (it succeeds and changes nothing);
  `SvtWpAgentNextMockMachine` gets its effect when the page needs one.

## Tests

- Unit (`npm test`): the command list (`src/modules/commands/`), the machine, the users and the config, every message
  with its checks and texts, sessions, setup and alignment, each `_Mock` action and `RestartTool`, the functions with its
  projects and the refusals of the open project (`svt-wp-agent-next-mock-functions.spec.ts`)
  (`src/modules/mock/*.spec.ts`, with `SvtWpAgentNextMockHarness` of `src/modules/mock/testing/`: the mock in the
  process with a fake producer), and the shapes (`src/modules/contract/`).
- With a broker (`SVT_WP_AGENT_NEXT_E2E_KAFKA=1 npm run e2e`): `test-e2e/mock/mock.e2e-spec.ts` drives the mock with a
  NestJS `ClientKafka` at `SVT_WP_AGENT_NEXT_MOCK_SPEED=0.05` through the flow of the ticket and the `_Mock` actions,
  and checks that a state event arrives after each step.
