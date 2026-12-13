# CLAUDE.md — TestProcessingAgent (svt-test-processing-agent)

The agent of one test setup (proof of concept of #469): it runs the tests of its setup through the test tool of their
family. Read [README.md](README.md) for what it is and the commands, then [docs/architecture.md](docs/architecture.md)
and [docs/messages.md](docs/messages.md); how it runs as a service:
[docs/runtime-and-deployment.md](docs/runtime-and-deployment.md). Who works on a ticket of #469 starts at
[docs/poc/README.md](docs/poc/README.md) and [docs/poc/progress.md](docs/poc/progress.md).

> A standalone app, not part of the UI Nx workspace: run every command from this folder, with this folder's
> `node_modules`. It shares one thing with `../UI`, `../DbAgentNext` and `../WPAgentNext`: the contract types of
> `../Shared/svt-ts-types`. It is built like `../WPAgentNext`, whose frame it copies: when a rule here is not clear, the
> rule there is the model. Nothing here imports from `../WPAgentNext`, and a ticket of this agent never changes it.

## Commands

```bash
npm start                  # watch build + run, .env.development (setup 1, Kafka 9085); http://localhost:7696/health
```

```bash
npm run pre-pull-request   # lint + typecheck + unit tests — run this before opening a PR
```

```bash
SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1 npm run e2e   # the specs on the e2e broker on 9185 (.env.test)
```

The spec of the real tool needs `dummytool` on the `PATH` (the venv of `../TestTools/Dummy`), or its command line as a
JSON list in `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL` (a relative program is resolved against this folder); without it
it is skipped with a message (README, "Commands").

## Code style

The rules of `../DbAgentNext` and `../WPAgentNext`, enforced by this folder's `eslint.config.mjs`: 4-space indent, single
quotes, no semicolons, trailing commas, Stroustrup braces, `max-len` 140, `padded-blocks` for classes, no member
delimiters, `import/order` with two blank lines after the imports, never name anything `e`. Class prefix
`SvtTestProcessingAgent`, an `index.ts` barrel in every folder; import from the barrel. The whole app is `strict`.

File names:

- **A part that NestJS wires, or the types of a module**: `svt-test-processing-agent-<thing>.<role>.ts`, the role one of
  `module`, `service`, `handlers`, `controller`, `factory`, `health-indicator`, `models`.
- **Any other file**: `svt-test-processing-agent-<thing>.ts`, with no role: a plain class or the functions of one job
  (`-retry`, `-request-record`), the texts of a module (`-access-texts`), a fake or a harness of the specs in
  `testing/` (`-fake-db-client`), whatever it holds.
- **The clients of the DB agent** are `svt-test-processing-agent-<kind>-db-client.ts` (`-kafka-db-client`,
  `-fake-db-client`).
- **A unit spec** sits next to what it tests: `<file>.spec.ts`. An e2e spec is `test-e2e/<area>/<area>.e2e-spec.ts`.
- **The entry point** keeps the names of NestJS: `main.ts`, `app/app.module.ts`. There is one entry point: no mock
  agent (D17 of #469).

## Rules

- **A request runs at most once.** The agent reads its request topic with a plain kafkajs consumer, never with a NestJS
  `@MessagePattern`: NestJS answers every request of a pattern (also for another setup) and runs the handler inside the
  consumer loop. The consumer group `svt-test-processing-agent.<setup id>` is fixed and never commits an offset
  (`autoCommit: false`, no `commitOffsets` anywhere), so a restart reads only new records; a correlation id that was
  taken in the last 10 minutes is dropped, and a request older than 30 s is answered `Unavailable`. `eachMessage` hands
  the request to the dispatcher without waiting for it, and never throws.
- **A request names its setup by `data.testSetupId`**: a JSON number, an integer from 1 to 2147483647 (D2). A request for
  another setup is ignored: no reply, no log line above debug. A record without a readable `type` and `testSetupId` gets
  one log line and no reply.
- **The contract file is the authority.** `../Documentation/Kafka/svt.test-processing-agent.kafka.yaml` is the Kafka
  interface of this agent: a change of the behaviour changes it in the same pull request, with its types in
  `../Shared/svt-ts-types` (`SvtTestProcessingAgentKafka` in `kafka/src/test-processing-agent/`, the shapes that the UI
  shows in `main/src/test-processing/`). The shapes of `src/modules/contract/` follow the types: the e2e spec checks
  every reply and every state event that it gets against them, and so do the unit specs of `GetState`, of the
  publisher and of the reader of the setup for the replies, events and states they make. A new spec that gets a reply
  or an event checks it the same way (`svtTestProcessingAgentReplyProblems`, `shapeOfStateEvent`, `shapeOfState`).
- **One instance serves a setup.** Only an active instance (its consumer holds the partition of the request topic)
  sends state events and reads the DB; a standby one waits. A start step of an active agent goes into the listeners of
  `SvtTestProcessingAgentInstanceService.onActive`, a step it gives up into `onRelease`. An instance that loses the
  partition for a moment (a crash of its consumer) keeps its setup for 30 s (`keepsSetup`), as in WPAgentNext.
- **Nothing stops the agent.** An error is a reply or a state. The broker or the DB agent being away is a state; the agent
  keeps trying and says so. Only a wrong environment variable ends the start, with a message that names it.
- **The start and the stop are in one place**, `src/app/svt-test-processing-agent-lifecycle.service.ts`, in their order.
  A later ticket puts its steps there.
- **The state changes only through `SvtTestProcessingAgentStateService.update(change)`.** It compares before and after
  (without `db.checkedAt` and `setup.readAt`); a real change makes one event per turn of the event loop. The timer of
  the state never waits for anything.
- **Handlers are free of Kafka.** A handler gets `data` and the context (`type`, user header, correlation id, time),
  returns the `data` of a `Success`, and throws `SvtTestProcessingAgentRequestError` for a refusal: its status and a
  message that says what is wrong and what to do next. Register a group of handlers with
  `@SvtTestProcessingAgentHandlers()` and add its module to the handlers module. A handler that needs a user calls
  `SvtTestProcessingAgentAccess.require(context, minimumRole)` first.
- **The tool does the test; the agent runs the tool (#475, D12 to D15).** The rules of the run of a test:
  - **The bodies are never parsed.** `configBody` of the test type configuration and of the setup configuration go to
    the tool as the text of the DB (`testConfig`, `setupConfig` of `RunTest`); the agent never reads inside them (D8).
  - **One tool process per test** (D13), started for the test in its output folder with `serve --no-log-file
    --log-level <level> --abort-at-end-of-input` (D14) in a process group of its own, and ended after it; never started
    again. Its stop ends its whole tree. Nothing of a tool may live on beside the next test.
  - **The agent is the only writer of the start and the finish** of a test (`UpdateSvtTestStart`,
    `UpdateSvtTestFinish`); a tool knows no DB. Every test that got a start gets a finish: also a start that could not
    be confirmed, also a test that an earlier run of the agent left (`current.json`).
  - **The slot is free only after the finish is recorded.** One test at a time (D5): `StartTest` takes the slot at its
    step 4 and gives it back on every refusal after it; `last` changes only when the finish is in the DB.
  - **The outcome is set once** (`SvtTestProcessingAgentRun.setOutcome`): the reply, the end of the tool, the timer of an
    abort or an abort before the start, whichever comes first; the outcome table of D9 is in
    [docs/messages.md](docs/messages.md).
  - The texts of `StartTest`, `AbortTest` and of the outcomes are in `src/modules/run/svt-test-processing-agent-run-texts.ts`,
    in the order of the checks of the contract. Change them there and in the contract together.
- **The docs describe the current state** and change with the code: [docs/architecture.md](docs/architecture.md),
  [docs/messages.md](docs/messages.md), and the notes for later tickets in [docs/poc/progress.md](docs/poc/progress.md).
- **The repository is public.** No real address, host name, password, token or person's name in code, tests, logs or
  examples: use `192.0.2.10` and made-up names.

## Gotchas

- **`tsconfig.json` must stay plain JSON** (no comments): `vitest.shared.ts` imports it for the aliases.
- **`importHelpers` stays off** (the default): the app compiles to CommonJS, and the `export *` of the `../Shared`
  barrels would import `tslib`, which does not resolve from there.
- **The lockfile was copied from `../WPAgentNext/package-lock.json`** (seeded from `../DbAgentNext`, from `../UI`): a
  fresh resolution with npm 10.9 crashes in vitest 4.1's optional peer set. To add or bump a package, change
  `package.json` and run `npm install`; never delete the lockfile.
- **A NestJS `ClientKafka` whose `connect()` failed keeps the failed promise** and answers every later `connect()` with
  it: the client of the DB agent builds a new `ClientKafka` for each attempt. It can send only once its consumer holds
  its partition of the reply topic (`SvtTestProcessingAgentDbClient.isReady`).
- **The DB client is often not ready when the instance becomes active** (both consumers join at the start at the same
  time). A step that needs the DB on activation checks `isReady` and otherwise waits for `onReady`, as the read of the
  setup does.
- **NestJS's serializer sends a class instance as `[object Object]`** (it JSON-encodes plain objects and arrays only):
  send `{ type, data }` objects, or `JSON.stringify` a message class first.
- **kafkajs starts again at the end of the topic after every rebalance** (the group has no stored offset): a request
  produced while a second instance joins or leaves can be lost. A sender has a timeout.
- `.env.development`, `.env.test` and `.env.production` **are committed**; no secrets there. The app reads
  `.env.<NODE_ENV>` from the working directory, so run it from this folder.
- **The pre-commit hook changes what it commits**: its lint-staged runs `eslint --fix`, which also applies the fix of a
  rule that is only a warning (`npm run lint` is `--quiet` and does not show it). `no-unnecessary-type-assertion` may
  remove an `as` that the type needs (`new ConfigService(config) as ConfigService<..., true>` in a spec): write such a
  type another way (`new ConfigService<SvtTestProcessingAgentConfig, true>(config)`), and run the checks again after
  the commit.
- The pre-commit hook (`../UI/.husky/pre-commit`) runs this folder's lint-staged for staged `.ts` files here; it fails
  when this folder has no `node_modules`. It lints the checkout being committed, a worktree too
  ([`../UI/README.md`](../UI/README.md#git-hook-pre-commit)).
- **The e2e specs log only errors**: NestJS's testing module overrides the logger. To see the log of an agent of a spec,
  start it with `npm start` instead.
- **`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` of `.env.test` is only for the check of the environment** when the app module
  is loaded (`ConfigModule.forRoot` validates `process.env`): the e2e harness gives every agent a new folder in the
  temporary folder of the system (`svt-tpa-e2e-<setup id>-XXXXXX`) and removes it at the stop of the agent. Remove
  neither.
- **The specs of the run start real child processes**: the fake test tool (`test/fake-test-tool/fake-test-tool.mjs`,
  `node` of the running Node) and, in `test-e2e/tool/`, the Dummy tool. A spec that leaves a tool running hangs the
  next one; the run service's `stop()` waits for every task on the slot, so a fake DB answer that never comes keeps it
  waiting (`hang` of the fake DB client): answer it before the spec ends.
- **A relative program in `SVT_TEST_PROCESSING_AGENT_TOOLS` is resolved at the start** against the working directory of
  the agent (`svtTestProcessingAgentProgramOf`): the tool runs elsewhere (`describe` in the temporary folder, `serve`
  in the output folder), so `../x/dummytool` would not be found there. Relative is a word with a `/`, or with the
  separator of the system (`\` on Windows), that is not absolute. A bare name stays a name found on the `PATH`.
- **The fake test tool is not linted** (`.mjs`; ESLint looks at `*.ts`). Its options come before its mode, so that each
  tool of a spec can be configured by its words in `SVT_TEST_PROCESSING_AGENT_TOOLS`.
- **The scripts of `scripts/` are plain Node (`.mjs`)**, not part of the app: not linted, not type-checked, not in the
  bundle nor in the image. They use only `kafkajs` of this folder and Node's own modules (`parseArgs` of `node:util`):
  add no dependency for them. Their parts are in `scripts/lib/`, each with a unit spec `*.spec.mjs` that `npm test`
  runs (`vitest.config.ts` includes `scripts/**/*.spec.mjs`). The seed reads the example files of
  `../TestTools/Dummy/examples/` by their names (`scripts/lib/dummy-family.mjs`; its spec fails when one is renamed).
- **The image builds from the repository root** with an allow-list (`Dockerfile.dockerignore`): a new folder that the
  build or the install of a tool needs must be added there, and nothing of a developer's (a venv, `out/`, `.env*`) may
  get in. `node main.js` is the process that gets `SIGTERM` (`tini` is PID 1): never put `npm` or a shell in between,
  the stop of the agent is what aborts and records a running test.
