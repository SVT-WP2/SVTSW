# CLAUDE.md — SVTSupervisor (svt-supervisor)

The Supervisor (proof of concept of #471): the one service that decides when each test runs. Read
[README.md](README.md) for what it is and the commands, then [docs/architecture.md](docs/architecture.md) and
[docs/messages.md](docs/messages.md); how it runs as a service, and the script for a person:
[docs/runtime-and-deployment.md](docs/runtime-and-deployment.md). Who works on a ticket of #471 starts at
[docs/poc/README.md](docs/poc/README.md) and [docs/poc/progress.md](docs/poc/progress.md).

> A standalone app, not part of the UI Nx workspace: run every command from this folder, with this folder's
> `node_modules`. It shares one thing with `../UI`, `../DbAgentNext`, `../WPAgentNext` and `../TestProcessingAgent`: the
> contract types of `../Shared/svt-ts-types`. It is built like `../TestProcessingAgent`, whose frame it copies: when a
> rule here is not clear, the rule there is the model. Nothing here imports from `../TestProcessingAgent`, and a ticket of
> the Supervisor changes it only where its ticket says so.

## Commands

```bash
npm start                  # watch build + run, .env.development (Kafka 9085); http://localhost:7698/health
```

```bash
npm run pre-pull-request   # lint + typecheck + unit tests — run this before opening a PR
npx tsc -p tsconfig.spec.json --noEmit   # the specs are not in the typecheck
```

```bash
SVT_SUPERVISOR_E2E_KAFKA=1 npm run e2e   # the specs on the e2e broker on 9185 (.env.test)
```

## Code style

The rules of `../TestProcessingAgent`, enforced by this folder's `eslint.config.mjs`: 4-space indent, single quotes, no
semicolons, trailing commas, Stroustrup braces, `max-len` 140, `padded-blocks` for classes, no member delimiters,
`import/order` with two blank lines after the imports, never name anything `e`. Class prefix `SvtSupervisor`, an
`index.ts` barrel in every folder; import from the barrel. The whole app is `strict`.

File names:

- **A part that NestJS wires, or the types of a module**: `svt-supervisor-<thing>.<role>.ts`, the role one of `module`,
  `service`, `handlers`, `controller`, `factory`, `health-indicator`, `models`.
- **Any other file**: `svt-supervisor-<thing>.ts`, with no role: a plain class or the functions of one job (`-retry`,
  `-request-record`), the texts of a module (`-access-texts`), a fake or a harness of the specs in `testing/`
  (`-fake-db-client`, `-agent-state`), whatever it holds.
- **The clients of the DB agent** are `svt-supervisor-<kind>-db-client.ts` (`-kafka-db-client`, `-fake-db-client`).
- **A unit spec** sits next to what it tests: `<file>.spec.ts`. An e2e spec is `test-e2e/<area>/<area>.e2e-spec.ts`.
- **The entry point** keeps the names of NestJS: `main.ts`, `app/app.module.ts`. There is one entry point: no mock
  Supervisor (D16 of #471; the UI mock mode has a pretend Supervisor in the browser).

## Rules

- **A request runs at most once.** The Supervisor reads its request topic with a plain kafkajs consumer, never with a
  NestJS `@MessagePattern`: NestJS runs the handler inside the consumer loop. The consumer group `svt-supervisor` is
  fixed and never commits an offset (`autoCommit: false`, no `commitOffsets` anywhere), so a restart reads only new
  records; a correlation id that was taken in the last 10 minutes is dropped, and a request older than 30 s is answered
  `Unavailable`. `eachMessage` hands the request to the dispatcher without waiting for it, and never throws.
- **A request names no setup.** A record whose value is JSON with a text `type` is a request; anything else gets one log
  line and no reply. `data` that is not an object (also a missing one) is a `BadRequest` of the dispatcher.
- **The contract file is the authority.** `../Documentation/Kafka/svt.supervisor.kafka.yaml` is the Kafka interface of
  the Supervisor: a change of the behaviour changes it in the same pull request, with its types in `../Shared/svt-ts-types`
  (`SvtSupervisorKafka` in `kafka/src/supervisor/`, the shapes that the UI shows in `main/src/supervisor/`). The shapes
  of `src/modules/contract/` follow the types: the e2e specs check every reply and every state event that they get
  against them, and so do the unit specs of `GetState`, of the publisher and of the state and the setups. A new spec that
  gets a reply or an event checks it the same way (`svtSupervisorReplyProblems`, `shapeOfStateEvent`, `shapeOfState`).
- **One instance is active.** Only the active instance (its consumer holds the partition of the request topic) sends
  state events, reads the queue and starts tests; a standby one waits, and takes over when the active
  one stops. A start step of an active instance goes into the listeners of `SvtSupervisorInstanceService.onActive`, a
  step it gives up into `onRelease`. An instance that loses the partition for a moment keeps its work for 30 s
  (`keepsWork`). **Every instance watches the agents** (`modules/agents/`), so that one that takes over knows them.
- **Nothing stops the Supervisor.** An error is a reply or a state. The broker, the DB agent or the agents being away
  is a state; the Supervisor keeps trying and says so. Only a wrong environment variable ends the start, with a message
  that names it.
- **The start and the stop are in one place**, `src/app/svt-supervisor-lifecycle.service.ts`, in their order. A later
  ticket puts its steps there.
- **The state changes only through `SvtSupervisorStateService.update(change)`.** It compares before and after (without
  `db.checkedAt`, `queue.readAt` and the `agent.lastSeenAt` of each setup); a real change makes one event per turn of
  the event loop. The timer of the state never waits for anything.
- **Handlers are free of Kafka.** A handler gets `data` and the context (`type`, user header, correlation id, time),
  returns the `data` of a `Success`, and throws `SvtSupervisorRequestError` for a refusal: its status and a message that
  says what is wrong and what to do next. Register a group of handlers with `@SvtSupervisorHandlers()` and add its
  module to the handlers module. A handler that needs a user calls `SvtSupervisorAccess.require(context, minimumRole)`
  first.
- **The Supervisor owns the order and nothing else** (#471, "What the Supervisor does for one setup"). What it never
  does:
  - it never talks to a tool;
  - it never writes the start or the finish of a test: the agent of the setup alone writes them;
  - it writes a result only for a test that no agent accepted (a waiting test that is cancelled, a test that its agent
    refuses for a reason that will not change: 401, 403, 404, 409), and only through `FinishQueuedSvtTests` of the DB
    agent, which leaves alone a test that has a start or a result (D9, D13);
  - it never sends `AbortTest` by itself: only for a `CancelTests` of a person;
  - it never starts a test from an old read of the queue (a read that began before the last thing it learned of the
    setup), never sends a second `StartTest` to a setup while one waits for its answer or was just accepted, and never
    starts a test that a `CancelTests` being served names;
  - it keeps nothing in memory that it cannot read again (the queue from the DB, the agents from their states).
- **The queue lives in the DB** (D2). One read at a time (`SvtSupervisorQueue`); a loop that learns something of its
  setup asks for a read and waits for it (`learnedOf`, the marks). A start needs every point of the rule of a start
  (`SvtSupervisorSetups.startable`, [docs/architecture.md](docs/architecture.md#the-loop-of-a-setup)): change one only
  with a spec that shows the race it guards.
- **The docs describe the current state** and change with the code: [docs/architecture.md](docs/architecture.md),
  [docs/messages.md](docs/messages.md), [docs/runtime-and-deployment.md](docs/runtime-and-deployment.md) (the image, the
  services, the script, what a person does when a queue waits), and the notes for later tickets in
  [docs/poc/progress.md](docs/poc/progress.md).
- **The repository is public.** No real address, host name, password, token or person's name in code, tests, logs or
  examples: use `192.0.2.10` and made-up names.

## Gotchas

- **`tsconfig.json` must stay plain JSON** (no comments): `vitest.shared.ts` imports it for the aliases.
- **`importHelpers` stays off** (the default): the app compiles to CommonJS, and the `export *` of the `../Shared`
  barrels would import `tslib`, which does not resolve from there.
- **The lockfile was copied from `../TestProcessingAgent/package-lock.json`** (which came from `../WPAgentNext`, from
  `../DbAgentNext`, from `../UI`), and `npm install` was run on it: a fresh resolution with npm 10.9 crashes in vitest
  4.1's optional peer set. To add or bump a package, change `package.json` and run `npm install`; never delete the
  lockfile.
- **A consumer of a topic that is not there makes the broker create it with its defaults** (seven days, no
  `LogAppendTime`). So the Supervisor creates its own three topics and the three of the agents at its start, before it
  subscribes. A script or a spec that reads `svt.supervisor.state` before any Supervisor ran does the same harm: start
  the Supervisor first (the e2e specs do).
- **A NestJS `ClientKafka` whose `connect()` failed keeps the failed promise** and answers every later `connect()` with
  it: the client of the DB agent builds a new `ClientKafka` for each attempt. It can send only once its consumer holds
  its partition of the reply topic (`SvtSupervisorDbClient.isReady`).
- **The DB client is often not ready when the instance becomes active** (both consumers join at the start at the same
  time). A step that needs the DB on activation checks `isReady` and otherwise waits for `onReady`.
- **NestJS's serializer sends a class instance as `[object Object]`** (it JSON-encodes plain objects and arrays only):
  send `{ type, data }` objects, or `JSON.stringify` a message class first.
- **kafkajs starts again at the end of the topic after every rebalance** (the group has no stored offset): a request
  produced while a second instance joins or leaves can be lost. A sender has a timeout.
- `.env.development`, `.env.test` and `.env.production` **are committed**; no secrets there. The app reads
  `.env.<NODE_ENV>` from the working directory, so run it from this folder.
- **The pre-commit hook changes what it commits**: its lint-staged runs `eslint --fix`, which also applies the fix of a
  rule that is only a warning (`npm run lint` is `--quiet` and does not show it). `no-unnecessary-type-assertion` may
  remove an `as` that the type needs (`new ConfigService(config) as ConfigService<..., true>` in a spec): write such a
  type another way (`new ConfigService<SvtSupervisorConfig, true>(config)`), and run the checks again after the commit.
- The pre-commit hook (`../UI/.husky/pre-commit`) runs this folder's lint-staged for staged `.ts` files here; it fails
  when this folder has no `node_modules`. It lints the checkout being committed, a worktree too
  ([`../UI/README.md`](../UI/README.md#git-hook-pre-commit)).
- **The e2e specs log only errors**: NestJS's testing module overrides the logger. To see the log of a Supervisor of a
  spec, start it with `npm start` instead.
- **The e2e specs share the fixed group `svt-supervisor` on the e2e broker**: two Supervisors of one spec are an active
  one and a standby one, never two active ones. A spec that needs a Supervisor with other settings stops the first one,
  or starts the second one as the standby one that takes over.
- **`npm start` restarts the app after a change of a source file**, and the new process can end with `EADDRINUSE`: the
  old one needs some seconds to stop and still holds the HTTP port. During a run by hand, change no file, or stop and
  start the app yourself.
- **The fake DB client answers late only when told** (`defer(type, 'request' | 'release')`): `'request'` gives the data
  of the moment the request came (a late answer of an early read), `'release'` makes the write when the spec releases
  it. `hang(type)` never answers: a read that hangs blocks every later read (the real client times out).
- **A default parameter of a spec helper hides `undefined`**: `request('GetState', undefined)` sends the default `{}`.
  To send no `data`, build the record without it.
- **The script of `scripts/` is plain Node (`.mjs`)**, not part of the app: not linted, not type-checked, not in the
  bundle nor in the image. It uses only `kafkajs` of this folder and Node's own modules (`parseArgs` of `node:util`): add
  no dependency for it. Its parts are in `scripts/lib/` (copied from `../TestProcessingAgent/scripts/lib/` and adapted),
  each with a unit spec `*.spec.mjs` that `npm test` runs (`vitest.config.ts` includes `scripts/**/*.spec.mjs`). It
  creates no topic: it refuses when the topics of the Supervisor are not there.
- **The image builds from the repository root** with an allow-list (`Dockerfile.dockerignore`): a new folder that the
  build needs must be added there, and nothing of a developer's (`.env*`, `dist/`) may get in. `node main.js` is PID 1
  and gets `SIGTERM` itself: never put `npm` or a shell in between, or the stop (the last state event, the hand-over to
  a standby instance) does not run. The services give it 30 s to stop.
