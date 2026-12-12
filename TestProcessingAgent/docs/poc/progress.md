# TestProcessingAgent PoC: progress notes

What each ticket of [#469](https://github.com/SVT-WP2/SVTSW/issues/469) did, what it found, and what the next ones must
know. Every ticket updates this page. Add to it; do not rewrite what an earlier ticket wrote, except to mark a point as
done. Keep each entry short and concrete: a file, a name, a value.

Where this page and a ticket differ, this page wins: it is newer.

## Status

| Ticket | Status | Note |
|---|---|---|
| [#481](https://github.com/SVT-WP2/SVTSW/issues/481) A0 | done | the option `--abort-at-end-of-input` of `serve` in the tool kit; its notes are in `Documentation/Tools/test-tools/progress.md` |
| [#473](https://github.com/SVT-WP2/SVTSW/issues/473) A1 | done, commit `0c3d936` on `469-test-processing-agent` | migration 9: `SvtTestType.family`, `familyTestType`, `SvtTestList.resultMessage`; `GetSvtTestProcessingData`; the filter `testStates` |
| [#474](https://github.com/SVT-WP2/SVTSW/issues/474) A2 | done, commit `78e3c4d` on `469-test-processing-agent` | the frame copied from WPAgentNext, the contract of the three messages and the state, the shared types, `GetState`, the read of the setup, CI |
| [#475](https://github.com/SVT-WP2/SVTSW/issues/475) A3 | done, commit `5a10d20` on `469-test-processing-agent` | the tools and their `describe`, `StartTest`, `AbortTest`, one tool process per test, the outcome and the record, the stop, the release and the start with `current.json`; the fake test tool, the e2e specs with the Dummy tool, CI |
| [#476](https://github.com/SVT-WP2/SVTSW/issues/476) A4 | built (branch `476-agent-image`) | the image with the Dummy tool, the compose services (local stack: two Dummy setups; dev server: one, optional; prod: a commented block), the three workflows, `seed-dummy.mjs` and `run-test.mjs`, the runtime page, the pages of the system; the "Done when" of #469 shown on the local stack |

## #473 (A1): DB :: SVT Tests :: Family of a Test Type, Result Message and Processing Data

#473 had no progress page of its own; its notes are here (status: done, commit `0c3d936` on `469-test-processing-agent`).

### What #473 built

- Migration `Migration20261212000009_svt_test_processing`: `SvtTestType.family` and `familyTestType` (`varchar(100)`,
  nullable, the check `SvtTestType_family_check`: both NULL or both set), `SvtTestList.resultMessage` (`text`, nullable).
  Existing rows get NULL; the previous release keeps working.
- `CreateSvtTestType` / `UpdateSvtTestType` take `family` and `familyTestType` (Kafka only; the HTTP routes of the BFF do
  not take them yet: phase 3). `UpdateSvtTestFinish` takes `resultMessage`. `GetAllSvtTests` has the filter `testStates`.
- The new read `GetSvtTestProcessingData`.

### What #474 and #475 must know

- **Message:** `GetSvtTestProcessingData`, reply `GetSvtTestProcessingDataReply`, on the topic `svt.db-agent.request`.
  - Namespace `SvtDbAgentKafkaSvtTests` in `Shared/svt-ts-types/kafka/src/db-agent/kafka-messages/svt-db-agent-kafka-svt-tests.ts`;
    classes `GetSvtTestProcessingDataMessage` and `GetSvtTestProcessingDataReplyMessage`.
  - Request `data`: `GetSvtTestProcessingDataMessageData = { id: number }` (other keys are ignored).
  - Reply `data`: `GetSvtTestProcessingDataReplyMessageData = { entity: EpicSvtTestProcessingData }`.
  - No `svt_userId` header is needed; nothing is written.
  - Errors: `NotFound`, `Test <id> not found`; `BadRequest`, `data.id must be an integer`.
  - One read-only transaction at `REPEATABLE READ` (one snapshot), proven by the e2e spec.
- **Reply type:** `Shared/svt-ts-types/main/src/svt-tests/responses/epic-svt-test-processing-data.models.ts`.
  `{ test, testTypeConfig, testType, testSetupConfig, testSetup, dut }`:

  | Part | Type | Notes |
  |---|---|---|
  | `test` | `Omit<EpicSvtTest, 'status'>` | as `EpicSvtTestEntity` of the Kafka types; has `resultMessage` |
  | `testTypeConfig` | `EpicSvtTestTypeConfigWithBody` | has `configBody` |
  | `testType` | `EpicSvtTestType` | has `family` and `familyTestType` (`string | null`); both null: no agent can run it |
  | `testSetupConfig` | `EpicSvtTestSetupConfigWithBody` | has `configBody` |
  | `testSetup` | `EpicSvtTestSetup` | its `id` is the setup of the test (through its setup configuration): compare it with the instance's `testSetupId` (D2) |
  | `dut` | `EpicSvtTestProcessingDut` | `{ entityName, id, serialNumber, type }`, all nullable |

  - `configBody` is the stored text, JSON or JSON5, byte for byte. Never parse it (D8).
  - `dut.type` is the DUT type: the family type of an ASIC, the family type of the ASIC of a chip, the block type of a
    chip block (for example `MOSAIX`). A device that is not found gives `serialNumber` and `type` null (still a
    `Success`); a test with missing device rows gives four nulls.
- **The finish:** `EpicSvtTestFinishUpdate.resultMessage?: string | null` in
  `Shared/svt-ts-types/kafka/src/db-agent/models/epic-svt-test.models.ts`. At most 2000 characters, stored as sent (not
  trimmed). A finish writes all four of its columns: absent or null leaves the column NULL, also on a second finish.
  **Always send the key.** `UpdateSvtTestStart` is unchanged. Neither message records a user.
- **The state of a test:** `EpicSvtTestState` in `Shared/svt-ts-types/main/src/svt-tests/enums/epic-svt-test-state.models.ts`:
  `PENDING`, `RUNNING`, `SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE`, `ERROR`, `CANCELLED`. The filter is
  `GetAllSvtTestsFilter.testStates`. `RUNNING`: a start time and no result status, so from `UpdateSvtTestStart` until
  `UpdateSvtTestFinish`.
- **Contract file:** `Documentation/Kafka/svt.db-agent-next.kafka.yaml`, path `/svt.db-agent.request/GetSvtTestProcessingData`;
  schemas `SvtTestProcessingDataDto`, `SvtTestProcessingDutDto`, `SvtTestTypeConfigWithBodyDto`,
  `SvtTestSetupConfigWithBodyDto`, `SvtTestState`.
- **For migration 10, whoever adds it:** add its undo steps to `UNDO` in
  `DbAgentNext/test-e2e/migrations/migrations.e2e-spec.ts`, or the migration specs fail.
- **For #476:** the image of the DB agent must be rebuilt: it applies migration 9 at its start.
  `Documentation/glossary.md` already has the rows "Test family", "Result message" and "Test state" (#473): do not add
  "Test family" twice.

### What #473 did differently from its text

- A second finish without `resultMessage` (or with null) writes NULL: a finish writes all four of its columns (the
  orchestrator kept it; documented in `DbAgentNext/docs/messages.md` and the contract).
- `dutTypes: null` on an update counts as absent (null means absent for an optional field); `family` and
  `familyTestType` are the one exception (two nulls clear them).
- The e2e specs of migration 8 use a helper (`forgetFrom` with an `UNDO` table) that takes the database back to before a
  migration and every later one.
- `GetSvtTestProcessingData` checks `data` as `UpdateSvtTestStart` does (an object with an integer id).
- `Documentation/glossary.md` got three rows (not in the ticket's list).
- The mock DB agent of `UI/` ignores `testStates` and does not serve `GetSvtTestProcessingData` (as the ticket allows).

### Checks of #473 (Linux; Windows not checked, nothing Windows-specific)

DbAgentNext pre-pull-request 95 passed / 3 skipped; DbAgentNext e2e 327 passed / 6 skipped (the Kafka spec, which needs
`SVT_DB_AGENT_E2E_KAFKA=1`); UI pre-pull-request 742 passed; WPAgentNext pre-pull-request 618 passed.

## #474 (A2): TestProcessingAgent :: Frame, Contract and State

### What #474 built

- `TestProcessingAgent/`: the generic parts of `WPAgentNext/` under new names (class prefix `SvtTestProcessingAgent`,
  files `svt-test-processing-agent-*`, variables `SVT_TEST_PROCESSING_AGENT_*`), the specs of what was copied, adapted,
  and new specs. `WPAgentNext/` did not change.
- The contract `Documentation/Kafka/svt.test-processing-agent.kafka.yaml`: the three topics, the envelope, the nine
  statuses, the users, `GetState`, `StartTest` and `AbortTest` (both described in full and marked "served from A3"), the
  state event and the state document.
- The shared types: `SvtTestProcessingAgentKafka` (`Shared/svt-ts-types/kafka/src/test-processing-agent/`) and
  `Shared/svt-ts-types/main/src/test-processing/` (`EpicTestProcessingState` and its parts, `EpicTestProcessingPhase`,
  `EpicTestProcessingReplyStatus`, `EPIC_TEST_PROCESSING_REPLY_CODE`), exported by the two barrels.
- The read of the record of the setup (`SvtTestProcessingAgentSetupReader`), `GetState`, the state events, the access
  service `require(context, minimumRole)`, `.github/workflows/test-processing-agent.yml` (the `ci` job), the lint-staged
  of the folder in `UI/.husky/pre-commit`, and the docs of the folder.

### What #474 did differently from its text

- **No `webpack.config.js`.** With one entry point (D17) Nest CLI's own webpack config makes `dist/main.js`; the file
  of WPAgentNext only added the second entry point. `nest-cli.json` has no `webpackConfigPath`.
- **The context of a handler has the request's `type`** (`SvtTestProcessingAgentRequestContext = Omit<Request, 'data'>`;
  the dispatcher passes it). So `require(context, minimumRole)` keeps the signature of the ticket and its texts still
  name the message, as WPAgentNext's do (`StartTest needs a user: send the header svt_userId`).
- **`require` resolves with the user** (`SvtUser`): #475 needs the id for `current.userId`.
- **The reader of the setup has its own timer** (`start()`, `stop()`, called by the lifecycle) at
  `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS`; WPAgentNext's reader runs on the tick of the state. On the activation it
  reads only when the client of the DB agent is ready, else at `onReady`, as the ticket says ("when it becomes active and
  the DB client is ready"): so a start does not show a failed first read. A read that is still on its way when the
  instance gives its setup up, or when the reader stops, changes nothing and logs nothing (a generation that
  `onRelease` and `stop()` raise; review of #474). The publisher has no listeners of its tick (`onTick` of WPAgentNext
  is not copied: nothing listens).
- **A setup without a name or a location is found**: the DB allows `NULL` in both columns of `SvtTestSetup`
  (`DbAgentNext/docs/database-schema.md` §5.4), and the DB agent sends the null. `setup.name` and
  `setup.generalLocation` are then `null` with `found: true` (review of #474). `EpicSvtTestSetup` of the shared types
  still types both as texts; the fake DB client takes the null (`SvtTestProcessingAgentFakeTestSetup`).
- **"No setup in the DB" is logged about once a minute**: again at the first read at least 60 s minus half a period
  after the last time (45 to 75 s with the default period), because the first read is not on the beat of the timer.
- **`db.reachable` is false also when the DB agent answers another status, or data that the agent cannot read** (as
  `db.ok` of WPAgentNext), with the reason in `db.lastError`. `checkedAt` is set on every read; `readAt` on every
  answered read only. A setup that is not in the DB is `found: false` with `reachable: true`.
- **The keep of 30 s is kept**, renamed: `keepsSetup`, `SVT_TEST_PROCESSING_AGENT_KEEP_SETUP_MS`, `onRelease` with
  `standby`, `stop`, `not active again`. Nothing listens to `onRelease` today.
- **Left out of the copy, because nothing here uses them:** `nameOf` of the users service; `holdBack`, `release` and
  the machine, session, setup and alignment data of the fake DB client; `withDerived`, `setSlotHeld`, `dbEverRead` of
  the state service (`setup.readAt === null` says that the DB agent never answered).
- **Named parts of the state type**: `EpicTestProcessingStateAgent`, `EpicTestProcessingStateDb`,
  `EpicTestProcessingStateSetup`, `EpicTestProcessingToolTestType`, `EpicTestProcessingProgress`, with the shapes of the
  ticket's inline types. `EpicTestProcessingPhase` is in `enums/`, not in the state file (the barrel exports both). Times
  are `EpicDateTimeString` (a `string`). `SvtTestProcessingAgentKafka` also has `MAX_ID` (2147483647) and
  `REQUEST_TYPES`.
- **The contract has the order of the steps of `StartTest` and `AbortTest` of #475's ticket** (`StartTest` steps 1 to
  12, `AbortTest` steps 1 to 4; the statuses only, #475 writes the texts), still marked "served from A3": three points
  give 503 for `StartTest` (the user, the read of the test after the setup was taken, the record of the start), and a
  409 for an output folder that exists. When #475 does otherwise, it changes the contract.
- **`.env.test`** has the HTTP port 7697 and reads the setup every second (`SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS=1000`).
- **The e2e spec of the age of a request** pauses the consumer of the agent for 32 s, with
  `SvtTestProcessingAgentRequestConsumer.pauseFetchingForSpecs()` and `resumeFetchingForSpecs()` (for the specs only):
  the request topic keeps the broker's time stamps (`LogAppendTime`), so a record is old only when it waited in the
  topic. kafkajs keeps the member in its group while it is paused (an empty fetch still sends a heartbeat). The spec
  has more cases than the ticket names: the real client of the DB agent (the spec plays the DB agent), a restart, the
  hand-over to the standby instance.
- Two copied specs build `new ConfigService<SvtTestProcessingAgentConfig, true>(config)` instead of `new
  ConfigService(config) as ...`: the hook's `eslint --fix` removes that `as` (the gotcha of WPAgentNext's CLAUDE.md).
- The READMEs of `Shared/svt-ts-types` name the new folders.
- The unit specs of the publisher and of the reader of the setup check their events and states against the shapes of
  the contract too (review of #474); the docs say which specs check what.

### What #475 must know

- **A handler group**: a folder in `src/modules/handlers/` with a provider marked `@SvtTestProcessingAgentHandlers()`,
  its module added to `SvtTestProcessingAgentHandlersModule`. It imports `SvtTestProcessingAgentAccessModule` and calls
  `access.require(context, SvtUserRole.User)` (D16); the refusals and their texts are in `docs/architecture.md`, "Who
  may send a message". Then change the specs that expect `StartTest` and `AbortTest` as unknown types: the dispatcher
  spec, the consumer spec and the e2e case `answers StartTest and AbortTest as types it does not know`.
- **The types are there**: `SvtTestProcessingAgentKafka.StartTestMessageData` (`{ testSetupId, testId }`),
  `StartTestReplyMessageData` (`{ testId, acceptedAt }`), `AbortTestMessageData`, `AbortTestReplyMessageData`
  (`{ testId, phase }`), and the state parts `EpicTestProcessingTool`, `EpicTestProcessingCurrentTest`,
  `EpicTestProcessingLastTest`, `EpicTestProcessingProgress`. The shapes of `src/modules/contract/` check them already
  (a reply of `StartTest` and `AbortTest`, `tools`, `current`, `last`); the e2e helpers check every reply and state event.
- **The state**: `state.update({ tools })`, `state.update({ current })`, `state.update({ last })`. `last` only after the
  finish is in the DB. Every change of `current.progress` is a real change: one event per turn of the event loop.
- **The setup of the instance**: `state.current.setup.found` (`false`: the 503 of step 3 of `StartTest`); a setup with a
  `null` name or location is found. `setup.readAt === null` means that the DB agent never answered;
  `SvtTestProcessingAgentSetupReader.read()` reads now and returns `found`, `none` or `failed` (a read that ends after
  the instance gave its setup up returns its answer, but changes nothing in the state).
- **The order of the steps** of `StartTest` and `AbortTest` is in the contract, as your ticket gives it: write the
  texts, keep the order, and change the contract in the same change when you do otherwise.
- **The DB agent**: `db.request(type, data, { userId })` sets the header `svt_userId`; without `userId` there is none.
  `GetSvtTestProcessingData`, `UpdateSvtTestStart`, `UpdateSvtTestFinish` (always send `resultMessage`, see #473). The
  fake DB client answers any type with `answer(type, fn)`, `hang(type)` and `ready`.
- **The lifecycle** (`src/app/svt-test-processing-agent-lifecycle.service.ts`) has the steps of #474 only: the tools go
  after the timers, and their stop before the settle of the replies. `onRelease` of the instance (standby, stop, not
  active again within 30 s) is where a running test learns that the instance gives the setup up: #475 decides what
  happens then (D14: a test does not outlive its agent).
- **The configuration**: the tool commands go into `SvtTestProcessingAgentEnvVars`, the config type, the factory and its
  spec, the three `.env` files and the table of `README.md`.
- **CI**: when the e2e specs run the Dummy tool, add Python 3.12 and its install to the job `ci` of
  `.github/workflows/test-processing-agent.yml` (as `wp-agent-next.yml` installs `wptool`), and `TestTools/**` and
  `Shared/svt-tool-kit/**` to its paths.
- **The e2e harness**: `SvtTestProcessingAgentTestAgent.start(testSetupId, db, env)` (`test-e2e/utils/`); use new setup
  ids per run, as the Kafka spec does.
- **The DB agent of this branch applies migration 9 (#473) at its start**: a local run of `npm start` here, with the DB
  agent of this branch, works on a database that has it.
- **A spec that needs an old request** pauses the consumer of the agent: `pauseFetchingForSpecs()`,
  `resumeFetchingForSpecs()` of `SvtTestProcessingAgentRequestConsumer`.

### Checks of #474 (Linux; Windows not checked)

- `TestProcessingAgent`: `npm run pre-pull-request` (lint, typecheck, 160 unit tests passed; after the review of #474,
  `tsc -p tsconfig.spec.json` is clean too); `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` (14 passed, on the e2e
  broker); `npm run build` (`dist/main.js`).
- `npm run pre-pull-request` where the shared types compile: `UI` 742 passed (and `lint:shared`), `DbAgentNext` 95
  passed / 3 skipped, `WPAgentNext` 618 passed: the numbers of the tip before #474.
- `npm start` for setup 1 against the local broker and the DB agent of the worktree: the state events with key `1`, the
  setup found, `GET /health` up; a wrong `SVT_TEST_PROCESSING_AGENT_SETUP_ID` ends the start with a message that names it.
- Nothing here is Windows-specific; the stop by a signal was tried on Linux only.

## #475 (A3): TestProcessingAgent :: Tools and the Run of a Test

### What #475 built

- **The configuration** (`src/config/`): `SVT_TEST_PROCESSING_AGENT_TOOLS` (required; a JSON object from a family to the
  command line of its tool as a list of words; `{}` runs no test; config key `tools`, sorted by family),
  `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` (required, absolute; config key `resultsDir`, normalized),
  `SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL` (`DEBUG` to `CRITICAL`, default `INFO`). The three `.env` files and the
  table of `README.md` have them. The check that the results folder can be written is
  `prepareSvtTestProcessingAgentResultsDir` (`src/modules/run/`), called when the run service starts its module.
- **`src/modules/tool/`**: the client of one `serve` run for one test (`SvtTestProcessingAgentToolClient`), the spawn
  (own process group, the kill of the tree; Windows: `taskkill /T /F`), the line splitter, and the waits
  (`SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS`, token `SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS`, values of the
  ticket). Copied from WPAgentNext: one request in flight (a second one is refused, no queue), `abort(id)` writes the
  control line at once, the `ready` event must name `test/0.1`, a `status` event is logged at debug, the error output is
  logged with `[<family>]`.
- **`src/modules/tools/`**: `SvtTestProcessingAgentTools` (`describe` at the start and every `describeRefreshMs`, one run
  shared by two callers, `ensure(family)` asks again a tool that is not `ok`, `tools` of the state) and its own reader
  `readSvtTestProcessingAgentToolDescribe`.
- **`src/modules/run/`**: `SvtTestProcessingAgentRuns` (the slot, `StartTest` steps 3 to 12, `AbortTest` steps 2 to 4,
  the run, the outcome, the record, the release, the stop, the start with `current.json`), `SvtTestProcessingAgentRun`
  (one test in the slot; the outcome is set once), the texts (`-run-texts.ts`), the files of the results folder, the
  outcome and the params of `RunTest`.
- **`src/modules/handlers/tests/`**: `StartTest` and `AbortTest` (step 1, the user, then the run service).
- **The lifecycle**: start: ... the timers, then `tools.start()`. Stop: first `runs.stop()` (while the instance is
  active and sends its state), then the consumer, the timers (`tools.stop()`), the settle, the last event, the DB
  client, the producer.
- **The fake DB client** answers `GetSvtTestProcessingData`, `UpdateSvtTestStart`, `UpdateSvtTestFinish` (`setTest`,
  `test(id)`, `writes`); `fakeProcessingData()`.
- **The fake test tool** `test/fake-test-tool/fake-test-tool.mjs`; the e2e specs `test-e2e/run/` (fake tool) and
  `test-e2e/tool/` (the real Dummy tool), the helper `test-e2e/utils/e2e-kafka.ts`; the harness gives every agent a new
  results folder and takes the waits (`start(id, db, env, settings)`).
- The contract (`StartTest`, `AbortTest` with every text, the outcome table, `tools`, `current`, `last`; "served from
  A3" is gone), `docs/architecture.md`, `docs/messages.md`, `README.md`, `CLAUDE.md`, the CI workflow (Python 3.12, the
  install of the Dummy tool, the paths `Shared/svt-tool-kit/**` and `TestTools/**`).

### What #475 did differently from its text

- **Step 4 of `StartTest` has two 503 before the 423**: `The agent of test setup <id> is stopping: send the test again
  when it runs` (the stop has begun: the agent must not take a test that it would abort at once) and `This instance does
  not serve test setup <id> now: send the test again` (the instance is not active: "it runs nothing new while it is not
  active", #474). Both are checked again just before step 12, so that a release or a stop while steps 5 to 11 run records
  no start. In the contract and the docs.
- **Three more 503 texts**: step 11, the output folder cannot be looked at (`The folder of test <n> cannot be checked:
  ...`); step 12, `current.json` cannot be written (`The agent cannot write <path> (<error>): the test does not run.
  ...`), and the start was not sent because the client of the DB agent cannot send (`The DB agent cannot be reached
  now: ...`, the review, point 2). The
  ticket names only the 409 and the two answers of `UpdateSvtTestStart`. A refused start says `The DB agent refused the
  start of test <n> (<status>: <message>): the test does not run`.
- **Every refusal text of the ticket keeps its words and adds what to do** after them (`Test setup 7 runs test 123: wait
  until it has ended, or abort it`). `The start of test <n> could not be confirmed: the test does not run` is as the
  ticket gives it: it is also the recorded message.
- **`current.json` gets `outcome` (`{ resultStatus, message, finishedAt }`) as soon as the outcome is known.** The ticket
  lists six keys. Without it, a test whose outcome was known but not recorded (the stop, a release, an agent that dies
  while the finish is retried) would be recorded at the next start from `result.json`, or as `The agent stopped ...`,
  which is wrong for a start that was not confirmed (nothing ran), an `Error` reply (no `result.json`) or the timer of an
  abort (the killed tool writes `CANCELLED`). The start records the outcome of the file when it has one, without the wait.
- **After a release, a failed try keeps the test in the slot**, `recording`, until the instance is active again (and its
  DB client ready); then the finish is tried again (`resume`). The ticket says that `current.json` stays "for the next
  start"; an instance that is active again without a restart records it too.
- **A `NotFound` reply to `UpdateSvtTestFinish` ends the tries** (the test was deleted: no retry can write it): logged at
  error level, the slot is freed, `last` does not change. A `BadRequest` is replaced once by an outcome of the agent,
  and ends the tries when that is refused too (the review, point 4). Every other failure is tried again every
  `dbRetryMs`.
- **Steps 6 and 7 of the run go side by side**: the stop of the tool (`Shutdown` and the stop sequence) runs while the
  finish is recorded; the slot is free when both are done. The ticket lists them one after the other.
- **The outcome is set once, by what comes first**; a reply that comes after the timer of the abort is logged (warning)
  and changes nothing (the record says `ERROR`, the tool was ended).
- **The tool's `describe` runs in the temporary folder of the system**; `serve` runs in the output folder (as the ticket
  says). The error of a `describe` that failed names the command line and quotes the last line of its error output:
  `<words> describe ended with exit code 1: <line>`.
- **A relative program of `SVT_TEST_PROCESSING_AGENT_TOOLS` is resolved** against the working directory of the agent at
  its start (the review, point 3); the ticket says nothing of it.
- **`dut.name`**: a serial number of spaces only counts as none; a test whose device rows are missing (entity and id
  null) is `test-<testId>-device` (the ticket names only `<entityName>-<id>`).
- **`resultMessage` is cut to 2000 UTF-16 units** (the `length` that the DB agent's check counts), never in the middle of
  a character of two units.
- **The fake test tool takes its options before its mode** (`--family=`, `--grace=`, `--describe=`, `--describe-from=`,
  `--ready=`, `--ready-delay=`): no behaviour of `serve` before `RunTest` can come from the test configuration (no
  `ready`, a wrong profile), and the environment would leak between the specs.
- **`.env.test` has `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=/tmp/svt-test-processing-agent-e2e`**: `ConfigModule.forRoot`
  validates `process.env` when the app module is loaded, before the harness overrides the configuration. The harness
  gives every agent a new temporary folder.
- **The spec of the age of a request and the other specs of #474** are unchanged; the e2e case "answers StartTest and
  AbortTest as types it does not know" now checks that both need a user (401). The dispatcher spec and the consumer spec
  keep a case of a type without a handler.

### Checks of #475 (Linux; Windows not run)

- `npm run pre-pull-request`: lint, typecheck, **286 unit tests passed**, 0 skipped (266 before the first review, 285 after it). `npx tsc -p tsconfig.spec.json
  --noEmit`: clean. `npm run build`: `dist/main.js`.
- `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` on the e2e broker with the Dummy tool of the venv first in the
  `PATH`: **28 passed**, 0 skipped (`kafka/` 14, `run/` 3, `tool/` 11). The spec of the real tool takes about 45 s (the
  hanging sweep 14 s). After the review also `test-e2e/tool/` alone with `dummytool` not on the `PATH` and
  `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL='["../../../venvs/475-agent-run/bin/dummytool"]'` (a relative path from
  `TestProcessingAgent/`): 11 passed. No `svt-tpa-e2e-*` folder is left after a run.
- After every run: `ps -eo args | grep -E "[d]ummytool|[f]ake-test-tool"` shows no tool process.
- **Windows was not run** (no Windows computer here). A run on Windows must look at: the start of the tool's process tree
  (`windowsHide`, no process group; the `python.exe` or `dummytool.exe` of a venv is a launcher that starts the real
  Python as its child), the control line written while `RunTest` runs, the stop sequence (`Shutdown`, the end of the
  input, then no `SIGTERM` step: `taskkill /pid <pid> /T /F` of the tree at once), that no `python.exe` of the tool is
  left after the hanging sweep and after the kill of the agent, the venv launcher in `SVT_TEST_PROCESSING_AGENT_TOOLS`
  (`["C:\\...\\.venv\\Scripts\\dummytool.exe"]`, a JSON list for a path with spaces), the rename of `current.json.part`
  (a scanner may hold the file: the agent then writes it directly) and the name `current.broken-<time>.json` (no `:`).
  The e2e specs run there with `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL`.

### The "Done when" by hand (Linux)

A database of my own, `svt_sw_db_475_manual` on the PostgreSQL of `localhost:5500`, the DB agent of the worktree on it
and on the e2e broker, the agent of setup 1 with the real `dummytool` of the venv (`node dist/main.js`). Dropped at the
end; every process stopped.

```sh
psql -h localhost -p 5500 -U postgres -c "CREATE DATABASE svt_sw_db_475_manual"
# DbAgentNext: npm ci && npm run build, then (it applies migrations 0 to 9 at its start)
NODE_ENV=development SVT_DB_AGENT_DB_NAME=svt_sw_db_475_manual SVT_DB_AGENT_KAFKA_PORT=9185 SVT_DB_AGENT_HTTP_PORT=7686 node dist/main.js
# a small kafkajs sender (scratch script) on svt.db-agent.request, with the headers of the conventions:
#   CreateUser (operator.example, role User) -> id 1; CreateWaferType + CreateWafer W-475 -> ASIC 1 (MOSAIX);
#   CreateSvtTestSetup "Dummy bench 475" with the body of TestTools/Dummy/examples/setup-config.json5 -> setup 1, config 1;
#   CreateSvtTestType "Dummy voltage sweep", family Dummy, familyTestType VoltageSweep, config body
#   test-config-voltage-sweep.json -> type 1, config 1; CreateSvtTest (Asic 1, configs 1 and 1, svt_userId 1) -> tests 1, 2
# TestProcessingAgent (npm run build), NODE_ENV=development and:
SVT_TEST_PROCESSING_AGENT_SETUP_ID=1 SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER=localhost:9185 SVT_TEST_PROCESSING_AGENT_HTTP_PORT=7699 \
SVT_TEST_PROCESSING_AGENT_TOOLS='{"Dummy": ["<venv>/bin/dummytool"]}' SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=<scratch>/results node dist/main.js
```

1. **A `StartTest` by hand runs the sweep, and the DB has the start, the finish, the status, the message and the path.**
   `StartTest { testSetupId: 1, testId: 1 }` with `svt_userId: 1` →
   `{"type":"StartTestReply","status":"Success","data":{"testId":1,"acceptedAt":"2026-12-12T18:34:50.302Z"},...}`. The
   log: `Test 1 is accepted for user 1: Dummy VoltageSweep, files in <scratch>/results/test-1`, `Test 1: starting the
   tool: <venv>/bin/dummytool serve --no-log-file --log-level INFO --abort-at-end-of-input`, `Test 1 runs: ... process
   2997570`, `Test 1 ended: SUCCESS VoltageSweep SUCCESS: 19 of 19 points`, `The finish of test 1 is in the DB: SUCCESS`.
   `select ... from main."SvtTestList" where id = 1`:
   `1 | 2026-12-12 18:34:50.302 | 2026-12-12 18:34:54.275 | SUCCESS | VoltageSweep SUCCESS: 19 of 19 points | <scratch>/results/test-1`;
   the folder has `instruments.log`, `result.json`, `sweep.csv`. `GetState`: `current: null`, `last` test 1 `SUCCESS`.
2. **An instance that is killed during a sweep leaves no `dummytool` process, and after its restart the test has its
   record.** Test 3 with a second test type configuration (`settleSeconds: 1`, 19 s): `StartTest`, the tool runs
   (`3005545`, its own process group, the agent's node as its parent), 4 s later `kill -9` of the agent's node process.
   0.2 s later `ps -C dummytool` shows none; `result.json` says `CANCELLED`, `VoltageSweep CANCELLED: after step 3 of 19`;
   `instruments.log` ends with `SET 0.000 V` and `OUTPUT OFF`; `current.json` is there (no outcome: the agent died before
   it knew it); the DB has the start of test 3 and no finish. The agent started again: `Test 3 was left by an earlier run
   of the agent: its finish is recorded when this instance serves the setup`, `This instance serves test setup 1 now`,
   `Test 3 was left: the agent waits at most 15 s for <scratch>/results/test-3/result.json`, `Test 3 ended: CANCELLED
   VoltageSweep CANCELLED: after step 3 of 19`, `The finish of test 3 is in the DB: CANCELLED`, within the same second.
   The DB: `3 | 2026-12-12 18:38:38.393 | 2026-12-12 18:38:42.553 | CANCELLED | VoltageSweep CANCELLED: after step 3 of 19
   | <scratch>/results/test-3`; `current.json` is gone; no `dummytool` process.
3. Also tried: `SIGTERM` to the agent during a slow sweep (test 4): `Test 4 is aborted: the tool has 15 s to end it`,
   the tool `CANCELLED: after step 2 of 19`, `Shutdown`, `The finish of test 4 is in the DB: CANCELLED`; the agent ended
   5.2 s after the signal; no tool process. And the start errors: a relative results folder, a folder that cannot be
   written (`EACCES`) and `TOOLS` that is not JSON each end the start with a message that names the variable.

A gotcha met on the way: the first `kill -9` hit the shell script that started the agent, not the agent's `node`
(`ps` showed `node dist/main.js` under another pid): the agent ran on and finished test 2. Kill the process of `node`.

### Faults found in the kit or the Dummy tool

None. What the agent relies on, and saw: the `ready` event with `profiles`, the progress events at most one per 0.5 s
(the last one before a hang at step 3 is step 1), the control line, `--abort-at-end-of-input` (also when the agent is
killed: the tool ends with its clean-up and `result.json`), `Shutdown`, `SIGTERM` that ends a hanging test. The known
limit of #481 stays: a tool that hangs in its test does not end when its agent dies, and the agent of the next start does
not know its process (it waits for `result.json`, then records `ERROR`). That tool must be ended by hand. (Kept so by
the orchestrator after the review: killing a process group that was stored before a restart risks hitting an unrelated
process that reused the id.)

### What #476 (A4) must know

- **The image needs the tools**: Python 3.12 with the kit and the Dummy tool in a virtual environment
  (`pip install -r TestTools/Dummy/requirements.txt`, from that folder: its paths are relative), and
  `SVT_TEST_PROCESSING_AGENT_TOOLS={"Dummy": ["/<venv>/bin/dummytool"]}` (or `["/<venv>/bin/python", "-m",
  "dummytool"]`). The agent runs `describe` at its start: `tools` of the state says at once whether the image works.
- **`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` must be a volume that outlives the container**: `current.json` is how a
  restarted agent finds a test it left (D14), and the output folders are the results (`pathToResult` is the path inside
  the container; mount it at the same path on the host, or say where it is: D11 stays open). One folder per setup: two
  instances must never share one.
- **The stop needs time**: before its consumer leaves, the agent aborts a running test and waits for it: the longest
  `abortGraceSeconds` of its tools (10 s for the Dummy tool) + 5 s + up to 40 s for a tool that does not end (20 s, 10 s
  after `SIGTERM`, 10 s after the kill) + one try of the finish (`SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS`, 5 s; two when
  the DB agent answers the first `BadRequest`). Give
  the service `stop_grace_period: 90s` (Docker's default is 10 s; then `SIGKILL` cuts the clean-up, and the next start
  records the test from `result.json` or as `The agent stopped ...`). The normal stop of a running sweep took 5 s here.
- **A tool that hangs inside its test outlives its agent** (the known limit above). In a container that is no problem
  left: a `docker kill`, or the `SIGKILL` after the stop grace period, ends the container, and the hung tool with it.
- **Run `node dist/main.js` as the process that gets the signal** (the `CMD` of the image, not `npm start` or a shell
  without `exec`): the stop of the agent is what aborts the test. Its tools are its children, in their own process
  groups; node reaps them. `init: true` does no harm.
- **The DB agent image must have migration 9** (#473) for `GetSvtTestProcessingData` and the family columns.
- `.env.production` lists the two new required variables. Two services for two setups: their own `SETUP_ID`,
  `RESULTS_DIR` volume and `HTTP_PORT` on the host.
- The CI job installs Python 3.12 and the Dummy tool; a job that builds the image can check `tools[0].ok` through
  `GetState`, or run `<venv>/bin/dummytool describe` in the image.

### What the UI (phase 3, #470) must know

- **`StartTest` answers when the test is accepted and its start is recorded, not when it ends.** Follow the test in the
  state events (`svt.test-processing-agent.state`, key = the setup id as a text): `current.phase` goes `starting` →
  `running` (with `progress`) → (`aborting`) → `recording`, then `current` is `null` and `last` shows the test. **`last`
  changes only after the finish is in the DB**: when it names the test, its record can be read (`GetAllSvtTests`).
- **One test at a time, no queue**: a second `StartTest` gets 423 `Test setup <id> runs test <n>: ...`. A sender always
  uses a timeout (a setup without an agent never answers). Show `error.message` as it is: every refusal says what to do.
- **Which tests can be started**: tests of this setup (`testSetupConfig.setupId`), never started and without a result
  (`testStates: ["PENDING"]`), whose test type has `family` and `familyTestType`, of a family whose tool is `ok` in
  `tools` and has `familyTestType` among its `testTypes`. A test runs once: to run it again, create a new test.
- **`tools`** of the state: one entry per family, sorted, with `ok`, `error` (show it: it says why the tool cannot run
  tests), `tool`, `version`, `testTypes` (`name` = `familyTestType`, `summary`, `abortGraceSeconds`).
- **`current`**: `testId`, `userId` (who started it), `family`, `testType` (the name inside the tool), `phase`,
  `acceptedAt`, `progress` (`step`, `totalSteps`, `percent` 0 to 100, `message`: each may be `null`; `at`). A test in
  `recording` can also be one whose start could not be confirmed (it gets `ERROR`), or one that an earlier run of the
  agent left.
- **`AbortTest`** answers `{ testId, phase }` at once: `aborting` while the tool ends the test (up to its
  `abortGraceSeconds` + 5 s), `recording` when it was cancelled before the tool was ready. The end is in the state. A
  second abort is a `Success` too; an abort of a test that does not run here is 409.
- **The outcome** (`last.resultStatus`, `last.message` = `SvtTestList.resultMessage`, at most 2000 characters): the
  tool's own message (`VoltageSweep SUCCESS: 19 of 19 points`), or one of the texts of the agent (the outcome table of
  the contract, `StartTest`). A message that ends with `The state of the setup is unknown: a person must look at it`
  asks a person to check the setup: show it as a warning.
- **`pathToResult`** is a path on the computer of the setup (`<results dir>/test-<testId>`), not a link.
- `StartTest` and `AbortTest` need the header `svt_userId` of a user with the role `User` or above (D16).

### The review of #475: what changed

1. **A test stuck in the slot after a release (MUST).** A release, then the instance active again while the one try of
   the finish (or the wait for `result.json` of a left test) was on its way: `onActive` found the test busy, the try
   failed, and nothing looked again: every `StartTest` got 423. Now every place where a task ends with the slot still
   held calls `idle(run)`: when the instance is active and its DB client ready by then, the record (or the wait) goes on
   at once. Specs for both orders, for a run and for a left test.
2. **A start that was not sent** (the DB client is not ready just before step 12, or refuses the request as not ready)
   is no longer recorded as "could not be confirmed" (which burned the test with `ERROR`): `current.json` is removed, the
   slot given back, 503 `The DB agent cannot be reached now: the start of test <n> was not sent, and the test does not
   run. Send it again`. "Could not be confirmed" stays for a start that was sent and got no answer. Contract and docs.
3. **A relative program in `SVT_TEST_PROCESSING_AGENT_TOOLS`** (a first word with a `/` or the separator of the system)
   is resolved at the start against the working directory of the agent (`svtTestProcessingAgentProgramOf`); a bare name
   stays a name found on the `PATH`. The same for `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL`, so the example of the README
   (`["../TestTools/Dummy/.venv/bin/dummytool"]`, from `TestProcessingAgent/`) works.
4. **A finish that the DB can never take is not retried for ever.** A `finishedAt` of the tool that is no real time
   (`2026-02-30T00:00:00Z`: JavaScript reads it as another day, PostgreSQL refuses it) is replaced by now, and every
   `finishedAt` is written in the form of `toISOString`; the message loses NUL and gets U+FFFD for half of a character
   of two units. A `BadRequest` to `UpdateSvtTestFinish` makes the agent record once its own outcome (`ERROR`, `The
   outcome of test <n> could not be stored (<the answer>): its files are in <path>, and a person must look at them. It
   was <status>: <message>`: the second review added the refused outcome);
   refused too, the tries end, the slot is freed, `last` does not change.
5. **Specs for what #475 added beyond the ticket**: the 503 of step 11 (a folder that cannot be looked at), the outcome
   "the folder ... cannot be made", the outcome `The agent failed during test <n> (...)`. While writing the last one:
   the stop of the tool could throw (a `Shutdown` that failed at once) and leave the slot taken; `endTool` now never
   throws.
6. **`Shutdown` and its reply before the end of the input**: the agent waits for the reply of `Shutdown` (within
   `stopWaitMs` in all) before it closes the input, so that the kit never drops it as a request that waited (the fake
   tool has `--busy-after-reply=<ms>` to show it).
7. **The waits of a run**: each clears only its own wake-up (a wait that ended by its timer took the wake-up of a later
   one), and the wait that bounds the first `describe` at the start with `current.json` is cancelled when it is not
   needed (its timer kept the process alive up to 10 s).
8. **The e2e harness removes the results folder it made** at the stop of the agent. The leftovers of earlier runs that
   match its prefix exactly (`/tmp/svt-tpa-e2e-<digits>-XXXXXX`) were deleted: 38 folders. Two folders of my earlier
   unit-spec runs (`/tmp/svt-tpa-runs-XXXXXX`, from 19:09, runs that failed while the specs were written) do not match
   that prefix and were left: they can be removed by hand.
9. **The contract and `docs/messages.md`** have the rows of the outcome table that were missing: an unknown
   `resultStatus`, a fault of the agent, the outcome of a left test from `current.json` or `result.json`, and the finish
   that the DB agent refuses.

### The second review of #475: what changed

1. **The specs run on Windows too, or say why not.** The config spec builds its expected paths with `resolve()` (on
   Windows `/var/lib/...` gets the drive of the working directory, and `../TestTools/...` its separator); the spec of
   the folder that cannot be made (a link to nowhere) is skipped on Windows, where a link needs an administrator or
   Developer Mode.
2. **The docs say exactly which program is relative**: a word with a `/`, or with the separator of the system (`\` on
   Windows), that is not absolute; resolved at the start against the working directory of the agent
   (`docs/architecture.md`, "The tools", and its list of tests; `README.md`; `CLAUDE.md`).
3. **The outcome that replaces a refused one keeps it**: `... and a person must look at them. It was <status>:
   <message>`, the refused outcome cut so that the whole text stays within 2000 characters (the refusal of the DB agent
   is cut to 300). Specs.
4. **"Tried once" says the exception**: after a release, a `BadRequest` to that try is followed by the one try of the
   outcome of the agent, so two writes (the contract, `docs/messages.md`, `docs/architecture.md`).
5. **A start that cannot be sent writes no `current.json`**: `isReady` is checked before the file is written, and again
   just before the send. Spec (the time of the results folder does not change; a spec of the second check).
6. Checks after the second review (Linux): `npm run pre-pull-request` 286 passed, 0 skipped; `npx tsc -p
   tsconfig.spec.json --noEmit` clean; `npm run build` ok; `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` with the
   venv first in the `PATH`: 28 passed, 0 skipped; no tool process and no `svt-tpa-e2e-*` folder left.


## #476 (A4): TestProcessingAgent :: Image, Compose and Docs

### What #476 built

- **The image**: `TestProcessingAgent/Dockerfile` and `Dockerfile.dockerignore`, in the form of WPAgentNext's: the
  build stage (Node 22, `npm ci`, `npm run build` with `Shared/svt-ts-types`), the runtime stage
  `python:3.12-slim-bookworm` with `node` copied in, `pip install "./Shared/svt-tool-kit[json5]" ./TestTools/Dummy`,
  `tini` as PID 1 and `CMD ["node", "main.js"]`, `procps`, the user `svt` (10001), `/var/lib/svt-test-results` owned by
  it (750) and a `VOLUME`, `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` and `SVT_TEST_PROCESSING_AGENT_TOOLS={"Dummy":
  ["dummytool"]}` in the image, `ARG APP_VERSION`, the health check on `/health`. The context is an allow-list (the
  scripts, docs and tests of the agent are out; of the kit and the tool only `pyproject.toml`, `README.md` and the
  package). 457 MB.
- **The compose services**: `Dev/docker-compose.swtsw.yml` has `svt-test-processing-agent-dummy-1` and `-2` (image
  `svt-test-processing-agent:local`, profile `test-processing`, `restart: unless-stopped`, `stop_grace_period: 90s`,
  the volumes `svt-test-results-dummy-1--local` and `-2--local`, the health ports 7701 and 7702 on `127.0.0.1` of the
  host);
  `Dev/.env.example` names `SVT_TEST_SETUP_ID_DUMMY_1`, `_2` and `TEST_PROCESSING_AGENT_LOG_VERBOSITY`.
  `Environment/Dev/docker-compose-svtsw-dev.yml` has `svt-test-processing-agent-dummy` (profile `test-processing`,
  volume `svt-test-results-dummy--dev`), `versions.env.example` the line `SVT_TEST_PROCESSING_AGENT_DUMMY_VERSION=dev`,
  `.env.example` `SVT_TEST_SETUP_ID_DUMMY`, `COMPOSE_PROFILES` and `SVT_TEST_PROCESSING_AGENT_LOG_VERBOSITY` (commented).
  `Environment/Prod/` has a commented block of the form `svt-test-processing-agent-<setup>` and a commented version
  line.
- **The workflows**: `.github/workflows/test-processing-agent.yml` (`ci`, then `docker-build` on a pull request with
  `dummytool describe` and a write into the results folder in the image; `docker-registry-create`, `deploy-dev`;
  `docker-registry-create--release`, `deploy-dev--release` on a tag `svt-test-processing-agent-*`),
  `test-processing-agent-manual.yml` and `test-processing-agent-release.yml`, the twins of WPAgentNext's. The path filter
  was there already (#475).
- **The scripts** (`TestProcessingAgent/scripts/`, plain Node, `kafkajs` of the app and `node:util` only):
  `seed-dummy.mjs` and `run-test.mjs`; their parts in `scripts/lib/` (`arguments.mjs`, `kafka.mjs`, `dummy-family.mjs`,
  `state-lines.mjs`) with four unit specs (`*.spec.mjs`, 31 tests after the review; `kafka.spec.mjs` with a fake
  kafkajs) that `npm test` runs (`vitest.config.ts` includes `scripts/**/*.spec.mjs`).
- **The docs**: `TestProcessingAgent/docs/runtime-and-deployment.md` (new); `README.md`, `CLAUDE.md` and
  `docs/architecture.md` of the agent point to it; `Dev/README.md` (a section "The agents of the test setups", the
  ports, the clean-up with `--profile test-processing`); `Environment/README.md` (a section "TestProcessingAgent: one
  service per test setup", with the steps that switch the Dummy setup on in dev); `Documentation/system-overview.md`,
  `Documentation/flows/run-svt-test.md`, `Documentation/glossary.md`, `Documentation/README.md`.

### What #476 did differently from its text

- **The two services of the local stack are in the profile `test-processing`**, as `svt-wp-agent-next-mock` (`mock`)
  and `-machine` (`real-machine`) are in profiles of their own. Their setup id is `${SVT_TEST_SETUP_ID_DUMMY_n:-}`: an
  empty one ends the start of that agent with a message that names `SVT_TEST_PROCESSING_AGENT_SETUP_ID`. `${...:?}`
  cannot be used: compose interpolates every service of the file, also one of a profile that is off, so a required id
  would stop the whole stack (tried).
- **The service of the dev server is optional through the same profile**: it runs when the server's `.env` has
  `COMPOSE_PROFILES=test-processing` and `SVT_TEST_SETUP_ID_DUMMY` (the ticket names only the id). So `.env.example` of
  `Environment/Dev/` changed too (the ticket lists the compose file and `versions.env.example`). The block is not
  commented out (as the one of WPMIT is) because an admin should switch it on without a change of the repository.
  `COMPOSE_PROFILES` of that `.env` is also read by the Kafka stack of dev, which has no profile: no effect.
- **The deploy jobs ask compose for the services** (`docker compose ... config --services` with the template of
  `versions.env`, the server's `.env` and `versions.env`), not the `sed` of the uncommented keys that the jobs of
  WPAgentNext use: `deploy-service.sh` names the service, and compose starts a service that is named also when its
  profile is off, so the `sed` would start the Dummy service without its id on every push to `master` and fail the
  deploy. The template comes first so that the version line of a new service, which `deploy-service.sh` adds only when
  it runs, does not stop the list. Tried here with a copy of the files (profile off: no service; profile on and a
  `versions.env` without the line: `svt-test-processing-agent-dummy`). `deploy-service.sh` did not change.
- **A container of a profile service is not removed by `--remove-orphans`** when its profile is switched off (tried
  with compose 5.8): `Environment/README.md` says to remove it once by hand.
- **The image sets `SVT_TEST_PROCESSING_AGENT_TOOLS` too** (`{"Dummy": ["dummytool"]}`, the tools of this image), so
  that a plain `docker run` needs only the setup and the broker; the services set it again.
- **The seed makes more than the ticket names**: a ninth configuration, `Slow sweep 10 to 100 V` (`settleSeconds` 1,
  19 s; a text of the script, not an example file), to watch the progress, abort a test or stop an agent in time; and
  the `partial` example as a configuration. Every configuration has a template for the DUT type (`--dut-type`, default
  `MOSAIX`), so that the dialog of the UI offers them all. The configuration names: `Sweep 10 to 100 V`, `Slow sweep 10
  to 100 V`, `Sweep that skips two points`, `Sweep that fails`, `... breaks`, `... hangs`, `... crashes`, `Sweep that
  is refused`, `Self check`; each has a note that says how it ends. The setup is `<--name> <n>` (`Dummy bench 1`), its
  first configuration `<name> <n> configuration` (unique in the DB, so two setups never clash). A found test type with
  another family is not changed; the seed warns.
- **`--create-test <kind>:<id>` is an option of `seed-dummy.mjs`**: one new test of every configuration on each
  setup, with the creator of `--user`. Also `--json` (the ids as one JSON object) and `--timeout`. `run-test.mjs` exits
  0, 1 or 2 (a `Success`, another status or no reply, a wrong command line); `watch` prints one line per event (and the
  setup, the DB agent and the tools when they change), or the whole events with `--json`.
- **The scripts refuse a missing topic and create none** (`allowAutoTopicCreation: false`): a request topic that a
  script created first would lack the settings that the agent gives it (`LogAppendTime`). A reply is taken after the
  first fetch of the consumer of the reply topic, so that a fast reply is not missed. A run of a script takes 2 to 3 s
  (the join of its group).
- The ports of the health check of the local services are fixed (7701, 7702, on `127.0.0.1` only); the e2e specs use
  7697 and `npm start` 7696.
- **No change of `src/`**: no fault of the agent was found.

### The run with the local stack (Linux, 2026-12-12)

The broker `localhost:9085` and PostgreSQL `localhost:5500` of the owner's stack (not touched), a scratch database
`svt_sw_db_476_stack`, and the services of this branch's `Dev/docker-compose.swtsw.yml` in a compose project of their
own. The owner's `Dev/.env` gave the connection; `DB_NAME`, the two setup ids and a throwaway `SVT_UI_AUTH_SECRET`
(only for the interpolation; `svt-ui` was not started) were shell variables:

```sh
docker exec postgres-db--local psql -U postgres -c "CREATE DATABASE svt_sw_db_476_stack"
export DB_NAME=svt_sw_db_476_stack SVT_TEST_SETUP_ID_DUMMY_1=1 SVT_TEST_SETUP_ID_DUMMY_2=2
DC="docker compose -p svt-476-stack --env-file <checkout>/Dev/.env -f <worktree>/Dev/docker-compose.swtsw.yml"
$DC build svt-db-agent-next svt-test-processing-agent-dummy-1
$DC up -d svt-db-agent-next          # applied migrations 0 to 9 at its start
# a scratch script through the DB agent: CreateUser operator.example (User) -> 1; CreateWaferType, CreateWafer W-476 -> ASICs 1, 2
cd TestProcessingAgent
node scripts/seed-dummy.mjs --setups 2 --create-test Asic:1 --user 1
#   setups 1 "Dummy bench 1", 2 "Dummy bench 2" (created); test types 1, 2 with configurations 1 to 9 and templates 1 to 9;
#   tests 1 to 9 on setup 1, 10 to 18 on setup 2
node scripts/seed-dummy.mjs --setups 2   # the second run: everything "found", nothing created
$DC up -d svt-test-processing-agent-dummy-1 svt-test-processing-agent-dummy-2
#   both "healthy" after 20 s; curl localhost:7701/health and 7702: {"status":"ok",...}; the log: "This instance serves
#   test setup 1 now", "Test setup 1 is in the DB", "The tool of family Dummy: dummy-tool 0.1.0, test types SelfCheck, VoltageSweep"
```

1. **Two sweeps at the same time, both `SUCCESS`; a second start on the busy setup is refused.** `run-test.mjs start
   --setup 1 --test 2` and `--setup 2 --test 11` (the slow sweep) started together: both `StartTestReply` `Success`
   (`acceptedAt` 20:07:26.875 and .869). 3 s later `start --setup 1 --test 1`: `"status": "Locked"`, `423`, `Test setup
   1 runs test 2: wait until it has ended, or abort it` (exit code 1). `watch --setup 1` showed `starting`, `running
   1/19 5.3 % "10 V"` ... `19/19 100 % "100 V"`, `recording`, then `free | last: test 2 SUCCESS: VoltageSweep SUCCESS: 19
   of 19 points` (one line per event, about one per second while the sweep ran). The DB:

   ```text
    id | setup |   started    |   finished   | status  |                message                |               path
     2 |     1 | 20:07:26.875 | 20:07:46.040 | SUCCESS | VoltageSweep SUCCESS: 19 of 19 points | /var/lib/svt-test-results/test-2
    11 |     2 | 20:07:26.869 | 20:07:46.022 | SUCCESS | VoltageSweep SUCCESS: 19 of 19 points | /var/lib/svt-test-results/test-11
   ```

   In the container: `test-2/` with `instruments.log`, `result.json`, `sweep.csv`, all of `svt`.
2. **Each switch of the Dummy tool, one after the other on setup 1** (start, then `state` until `last` names the test):

   ```text
     1 | SUCCESS         | VoltageSweep SUCCESS: 19 of 19 points
     3 | PARTIAL_SUCCESS | VoltageSweep PARTIAL_SUCCESS: 17 of 19 points
     4 | FAILURE         | VoltageSweep FAILURE: Simulated: the device failed at step 7
     5 | ERROR           | VoltageSweep ERROR: Simulated: the voltmeter at 192.0.2.20 does not answer
     7 | ERROR           | The tool of family Dummy ended during test 7 without a reply (exit code 3). The state of the setup is unknown: a person must look at it
     8 | ERROR           | 400: testConfig: stopVoltage (500 V) is above the limit of the power supply, setupConfig: powerSupply.maxVoltage (120 V)
     9 | SUCCESS         | SelfCheck SUCCESS: Both instruments answer
   ```

3. **The abort.** Test 6 (hangs at step 3) and, on setup 2, test 29 (slow sweep, of a second `--create-test` run):
   `abort --setup 1 --test 6` answered `{"testId": 6, "phase": "aborting"}`, a second abort the same, and after the end
   `409 Test 6 does not run on test setup 1: it has ended, or it was never started here. See the state of the setup`.

   ```text
     6 | 1 | 20:09:18.653 | 20:09:45.433 | ERROR     | Test 6 did not stop within 15 s after the abort and its tool was ended. The state of the setup is unknown: a person must look at it
    29 | 2 | 20:09:22.093 | 20:09:33.758 | CANCELLED | VoltageSweep CANCELLED: after step 11 of 19
   ```

4. **`docker kill` during a sweep, then the restart.** Test 20 (slow sweep) on setup 1; 6 s later `docker exec
   svt.test-processing-agent-dummy-1 ps` showed `tini`, `node main.js` and `/usr/local/bin/python3.12
   /usr/local/bin/dummytool serve --no-log-file --log-level INFO --abort-at-end-of-input` (its own process group);
   `docker kill svt.test-processing-agent-dummy-1`: `exited`, 137, `restarts=0` (a kill by a person is a manual stop:
   the restart policy does not start it again), no `dummytool` process on the computer, the DB had the start of test 20
   and no finish. `$DC up -d svt-test-processing-agent-dummy-1`: `Test 20 was left by an earlier run of the agent`,
   `the agent waits at most 15 s for .../test-20/result.json`, then

   ```text
    20 | 1 | 20:10:25.927 | 20:10:59.174 | ERROR | The agent stopped during test 20. The state of the setup is unknown: a person must look at it | /var/lib/svt-test-results/test-20
   ```

   and `ps` in the container showed only `tini` and `node main.js`. The tool died with the container (no `result.json`;
   `instruments.log` ends with `SET 40.000 V`: its clean-up did not run, so "unknown" is right).
5. Also tried: **a kill of `node` inside the container** during the hanging test 24 (`docker exec ... kill -KILL 7`):
   the container ended and the restart policy started it again within 0.2 s (`restarts=1`); the hung tool was gone;
   test 24 `ERROR`, `The agent stopped during test 24. ...` 19 s later. **`docker compose stop` of setup 2** during the
   hanging test 33: `Test 33 is aborted: the tool has 15 s to end it`, the finish `ERROR` (`did not stop within 15 s`) in
   the DB 15 s after the signal, the stop took 37.9 s in all (the 20 s of the end of the tool), exit code 143: within
   the 90 s. **`pkill -KILL -f "dummytool serve"`** in the container during test 19: `ERROR`, `The tool of family Dummy
   ended during test 19 without a reply (signal SIGKILL). The state of the setup is unknown: ...`.

At the end: the containers `svt.db-agent-next`, `svt.test-processing-agent-dummy-1` and `-2` removed (`$DC rm -sf`),
the volumes `svt-test-results-dummy-1--local` and `-2--local` removed, the database `svt_sw_db_476_stack` dropped. The
images `svt-test-processing-agent:latest`, `svt-test-processing-agent:local` and `svt-476-stack-svt-db-agent-next`
were kept. The topics `svt.test-processing-agent.*` that the agents created stay on the owner's local broker.

### Checks of #476 (Linux; Windows not checked)

- `docker build -f TestProcessingAgent/Dockerfile -t svt-test-processing-agent .` from the root: built, context 1.4 MB,
  457 MB. In it: `dummytool describe` (`dummy-tool 0.1.0`, family `Dummy`, `test/0.1`, `SelfCheck`, `VoltageSweep`);
  `id` is `uid=10001(svt)`, a file written into `/var/lib/svt-test-results` as `svt`, `/app` not writable; a container
  on the local broker `healthy`, `GET /health` `{"status":"ok",...}`, `ps` shows `tini` as PID 1 and `node main.js`;
  `docker stop -t 90` without a test: 9 s, exit code 143. The checks of the job `docker-build` run by hand: pass.
- `npm run pre-pull-request` in `TestProcessingAgent/`: lint, typecheck, **307 unit tests passed** (286 of the app and
  21 of the scripts), 0 skipped. `npx tsc -p tsconfig.spec.json --noEmit`: clean.
- `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` with the venv `.claude/venvs/476-agent-image` first in the `PATH`:
  **28 passed**, 0 skipped (`kafka/` 14, `run/` 3, `tool/` 11); no tool process and no `svt-tpa-e2e-*` folder left.
- `docker compose -f Dev/docker-compose.swtsw.yml config -q` without the two ids: valid (with `SVT_UI_AUTH_SECRET`,
  which the file needed before); `config --services` lists no agent of a test setup; with `--profile test-processing`
  and an id, both. `Environment/Dev` and `Environment/Prod`: `config -q` valid without the ids; dev lists
  `svt-test-processing-agent-dummy` only with `COMPOSE_PROFILES=test-processing`.
- The three workflow files parse (PyYAML), and every `run:` block passes `bash -n`.
- **Windows was not checked** (no Windows computer here). The image and the compose services are Linux containers;
  Docker Desktop on Windows runs them the same way, but nobody tried. The scripts are plain Node and should run in
  PowerShell (`node scripts\seed-dummy.mjs ...`); not tried. What a Windows run must look at for the agent itself is in
  the notes of #475.

### For the UI (phase 3, #470)

What phase 3 must know, besides the list of #475 above ("What the UI must know"):

- **Which setups have an agent**: there is no list. An active agent sends a state event every 5 s on
  `svt.test-processing-agent.state`, key = the setup id as a text. A setup whose last event is older than about 15 s
  has no agent now. `GetState` to a setup without an agent gets no reply: always a timeout.
- **One consumer of the reply topic for all requests**, as the module `wp-agent` of the BFF does: a client that joins
  a new group for each request (as the scripts do) needs 2 to 3 s per request, and a reply that comes before its first
  fetch is lost.
- **A test type needs `family` and `familyTestType`** to be run. The HTTP routes of the BFF do not take them yet
  (#473: Kafka only); the UI must show and set them (an Expert or Admin), or the seed must have made the test type.
- **The Dummy data of the seed**: the setups `Dummy bench <n>` with the configuration `Dummy bench <n> configuration`;
  the test types `Dummy voltage sweep` and `Dummy self check`; nine configurations with a note each; an enabled template
  for `MOSAIX` per configuration (so the test dialog offers them on an ASIC of the family `MOSAIX`).
- **"Running"**: the status of the BFF comes from the result status alone, so a running test is "Pending" in the list.
  Use the state `RUNNING` of `GetAllSvtTests` (`testStates`) or `current` of the state of its setup.
- **A deploy or a restart of an agent aborts a running test** (`CANCELLED`, or `ERROR` when the tool does not stop),
  and a crash records `ERROR`, `The agent stopped during test <n>. ...` at the next start: show the message of the
  record as it is; a message that ends with `The state of the setup is unknown: a person must look at it` is a warning.
- **`pathToResult` is a path inside the container of the agent** (`/var/lib/svt-test-results/test-<n>`): show it as
  text. The files are not reachable from the UI (D11 stays open).
- **The dev server may have no agent**: its Dummy service runs only after an admin has run the seed against the dev
  database and switched it on (`Environment/README.md`). The UI must work without any agent.
- `StartTest` and `AbortTest` need the header `svt_userId` of a user with the role `User` or above (the BFF sends the
  logged-in user).

### For the owner and later work

- **Before the dev server can run the Dummy agent**: merge into `master`; deploy `svt-db-agent-next` (migration 9); run
  `seed-dummy.mjs` once against the dev broker; set `SVT_TEST_SETUP_ID_DUMMY` and `COMPOSE_PROFILES=test-processing`
  in `/opt/docker/svtsw/dev/.env`; `Environment :: Apply` ([Environment/README.md](../../../Environment/README.md#testprocessingagent-one-service-per-test-setup)).
- The image of the DB agent of every stack must be rebuilt (migration 9 at its start).
- A real setup needs: its tool (an image of its own `FROM` this one, or a line in this Dockerfile: the runtime page,
  "Another family"), a service on the computer next to its hardware, and an answer to D11 (where its files go).
- The scripts are tools for people, not tested against a broker by a spec: the run above is their test, and
  `kafka.spec.mjs` checks their Kafka part with a fake kafkajs. A change of their Kafka part is tried the same way.
- **Stale lines of the DB agent's docs, for a later ticket** (a docs-only change of `DbAgentNext/`, which this ticket may
  not change; found by the review of #476):
  - `DbAgentNext/docs/01-behaviour-decisions.md` §6.8, lines 249 to 252: `UpdateSvtTestStart` and `UpdateSvtTestFinish`
    "have message classes and DTOs, but nothing in this repository sends them yet (TestAgent and SVTSupervisor have no
    reference)" and "TestAgent drives the state machine". Now the agent of a test setup (TestProcessingAgent) sends both,
    in order. `Documentation/flows/run-svt-test.md` cites §6.8 in its step 8.
  - `DbAgentNext/docs/messages.md` line 155: the two messages "record no user: no service sends them with the header
    yet (#391)". The agent of a test setup sends them, without the header; the reason should say so.

### The review of #476: what changed

No MUST, 2 SHOULD, 6 NIT; the reviewer also ran the stack on containers of its own.

1. **`Documentation/domain-model.md` §5.2** said that no service sends a start or a finish, and that the TestAgent is
   expected to send them in order. Now: the agent of the test setup sends them in order; the DB agent still does not
   enforce the order, and whether it should is the open point (the flow page says the same).
2. **Stale lines of `DbAgentNext/docs/`** (§6.8 of `01-behaviour-decisions.md`, line 155 of `messages.md`): not changed
   here (out of scope); named above, under "For the owner and later work".
3. `README.md` of the agent: the row of `npm test` names the specs of the scripts too.
4. **`--timeout` of the scripts covers the start of their consumer** (`scripts/lib/kafka.mjs`). Before, `request()`
   waited for the join of the group and the first fetch before its timer started, and kafkajs 2.2.4 reports a failed
   join as a crash while `run()` resolves: a broker that went away after the check of the topics made the script wait
   for ever. Now the whole request (the start of the consumer, the send, the reply) is bounded by `--timeout`, a crash
   of the consumer before its first fetch ends it at once with the reason, a consumer that cannot connect too, `watch`
   is bounded the same way, the close waits at most 3 s, and the scripts print the error before they close.
   `kafka.spec.mjs` (10 tests) checks it with a fake kafkajs: the headers, no `svt_userId` without a user, a reply, no
   reply, a consumer that never fetches, one that crashes, one that cannot connect, the start counted in the timeout, a
   `watch` that never fetches, the close.
   Tried on the brokers: an agent of my own in a container (`--network host`, setup 2147483001) on the e2e broker
   `localhost:9185`: `state` answered `Success` in 0.33 s; `state --setup 2147483002 --timeout 3` (no agent): `No reply
   to GetState within 3 s: ...`, 3.07 s, exit code 1; `watch` printed an event every 5 s. On the local broker 9085,
   whose group join takes 2 to 3 s: `state --setup 2147483002 --timeout 1` printed `The script could not read
   svt.test-processing-agent.request.reply within 1 s: its consumer did not join its group and fetch. Check the broker
   localhost:9085 (it may have gone away), then try again` after 1 s and ended after 3.05 s, exit code 1; `watch
   --timeout 1` the same for `svt.test-processing-agent.state`. The container was removed after.
5. The example `docker run` of the runtime page has `--stop-timeout 90`, and says why.
6. **The health ports of the local stack are published on `127.0.0.1` only** (`127.0.0.1:7701:7696`,
   `127.0.0.1:7702:7696`); `Dev/README.md` and the runtime page say so. Tried: the service `-dummy-1` alone (a compose
   project of its own on the local broker, a setup id that is in no DB): `docker port` shows `7696/tcp ->
   127.0.0.1:7701`, `curl http://127.0.0.1:7701/health` answers `ok`, the address of the computer on its network does
   not answer; the container and its volume were removed after.
7. `Environment/Prod/.env.example` has commented lines for an agent of a test setup (`SVT_TEST_SETUP_ID_<SETUP>`,
   `COMPOSE_PROFILES`, `SVT_TEST_PROCESSING_AGENT_LOG_VERBOSITY`), as for the WP agent.
8. The runtime page, "How to add an instance", step 3: a real setup may mount a folder of the host; only a named volume
   takes the owner of the image, so a host folder must be writable by uid 10001 first. Tried: a bind mount of a folder
   that uid 10001 cannot write ends the start with `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: the agent cannot write the
   folder /var/lib/svt-test-results (EACCES: permission denied, ...)`.

Checks after the review (Linux): `npm run pre-pull-request` **317 passed** (286 of the app, 31 of the scripts), 0
skipped; `npx tsc -p tsconfig.spec.json --noEmit` clean; `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` with the
venv first in the `PATH`: **28 passed**, 0 skipped (`kafka/` 14, `run/` 3, `tool/` 11), no tool process and no
`svt-tpa-e2e-*` folder left; `docker build -f TestProcessingAgent/Dockerfile -t svt-test-processing-agent .`:
built, 457 MB (the image did not change); `docker compose -f Dev/docker-compose.swtsw.yml config -q`: valid. Only the
ports of the compose services and the Kafka part of the scripts changed, so the run with the local stack was not
repeated: those two were tried (point 4 on the brokers, point 6 with one service).

## The review of the pull request (#482): what changed

No blocking finding; four small ones in the run of a test and two nits, all fixed in the same commit.

1. **`current.json` is on the disk before the start is recorded.** It was written and renamed without `fsync`: a power
   cut within about 30 s of a `StartTest` could lose the note of a test whose start was in the DB, and that test never
   got a finish. Now `writeSvtTestProcessingAgentCurrentFile` forces the side file to the disk before the rename and the
   folder after it; the removal forces the folder too. The `fsync` of a folder is skipped where the system refuses it
   (Windows). Spec: the order `fsync current.json.part`, `rename`, `fsync <folder>`, `rm`, `fsync <folder>`.
2. **A line of the tool has a limit, 16 MiB** (`SVT_TEST_PROCESSING_AGENT_MAX_LINE_BYTES`). The line splitter kept an
   unfinished line without a limit: a tool that writes `\r` progress or bytes without `\n` grew the memory of the agent
   for the whole test. Now a longer line is dropped up to its `\n` and logged with its length and its first 300 bytes
   (error for the output, warning for the error output). The splitter of WPAgentNext has the same gap: not changed
   here (this feature does not change WPAgentNext).
3. **A left test gets the time of its own abort.** `current.json` keeps `abortLimitMs` (the grace of its test type plus
   `abortExtraMs`); the start waits for `result.json` at most that or the longest grace of the tools plus
   `abortExtraMs`, whichever is longer. Before, a `describe` that failed at the restart left 0 + 5 s. A `current.json`
   of an earlier agent has no `abortLimitMs` and is read as before; a wrong one makes the file broken.
4. **The time of an abort is at most 2^31 - 1 ms** (`svtTestProcessingAgentAbortLimitMs`): Node fires a longer timer
   after 1 ms, so a tool that declared a grace of more than about 24.8 days had every abort ended at once.
5. Nit: the comments of `StartTest` and `AbortTest` in `SvtTestProcessingAgentKafka.MessageType` still said "answered
   from #475; until then ... a type it does not know".
6. Nit (DbAgentNext): a `resultMessage` with the character NUL, which PostgreSQL cannot store (`22021`), got
   `UnexpectedError`; now `BadRequest`, `data.update: resultMessage must not contain the character NUL (U+0000)`
   (`HasNoNulCharacter`, the contract and `docs/messages.md`; a case in the e2e spec of the tests). This agent removes
   NUL before it sends. `pathToResult` has the same gap from before this feature: not changed.

The contract of the agent, `docs/architecture.md` and `docs/messages.md` say the new times; the runtime page did not
change (the Dummy tool still waits up to 15 s after a restart).

Checks after these fixes (Linux): TestProcessingAgent `npm run pre-pull-request` **323 passed** (6 new specs),
`npx tsc -p tsconfig.spec.json --noEmit` clean, `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e` with the venv first
in the `PATH` **28 passed**, 0 skipped; DbAgentNext `npm run pre-pull-request` 95 passed, 3 skipped, and
`test-e2e/svt-tests` 31 passed; UI `npm run build::all` built (before the DbAgentNext fix, which does not touch `UI/`).
