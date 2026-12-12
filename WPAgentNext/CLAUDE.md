# CLAUDE.md — WPAgentNext (svt-wp-agent-next)

The new agent of one wafer prober (proof of concept of #425), side by side with `../WPAgent`. Read
[README.md](README.md) for what it is and the commands, then [docs/architecture.md](docs/architecture.md) and
[docs/messages.md](docs/messages.md). Who works on a ticket of #425 starts at [docs/poc/README.md](docs/poc/README.md)
and [docs/poc/progress.md](docs/poc/progress.md).

> A standalone app, not part of the UI Nx workspace: run every command from this folder, with this folder's
> `node_modules`. It shares one thing with `../UI` and `../DbAgentNext`: the contract types of `../Shared/svt-ts-types`.

## Commands

```bash
npm start                  # watch build + run, .env.development (machine WPSIM, Kafka 9085); http://localhost:7686/health
```

```bash
npm run start:mock         # the mock agent (docs/mock.md): the same app with a simulated machine in memory
```

```bash
npm run pre-pull-request   # lint + typecheck + unit tests — run this before opening a PR
```

```bash
SVT_WP_AGENT_NEXT_E2E_KAFKA=1 npm run e2e   # the specs on the e2e broker on 9185 (.env.test): the agent, the mock, the real tool
```

```bash
docker build -f WPAgentNext/Dockerfile -t svt-wp-agent-next .   # from the repository root: the image (docs/runtime-and-deployment.md)
```

## Code style

The rules of `../DbAgentNext` (and of the UI workspace), enforced by this folder's `eslint.config.mjs`: 4-space indent,
single quotes, no semicolons, trailing commas, Stroustrup braces, `max-len` 140, `padded-blocks` for classes, no member
delimiters, `import/order` with two blank lines after the imports, never name anything `e`. Class prefix
`SvtWpAgentNext`, an `index.ts` barrel in every folder; import from the barrel. The whole app is `strict`.

File names:

- **A part that NestJS wires, or the types of a module**: `svt-wp-agent-next-<thing>.<role>.ts`, the role one of `module`,
  `service`, `handlers`, `controller`, `factory`, `health-indicator`, `models`.
- **Any other file**: `svt-wp-agent-next-<thing>.ts`, with no role: a plain class or the functions of one job
  (`-tool-client`, `-retry`, `-request-record`), the texts of a module (`-command-texts`), and a fake or a harness of
  the specs in `testing/` (`-fake-tool`, `-pipeline-harness`), whatever it holds.
- **The clients of the DB agent** are `svt-wp-agent-next-<kind>-db-client.ts` (`-kafka-db-client`, `-mock-db-client`),
  whatever their decorator.
- **A unit spec** sits next to what it tests: `<file>.spec.ts` for one file (`-instance.service.spec.ts`), or
  `svt-wp-agent-next-<thing>.spec.ts` for a part or a topic (`-setup-rules.spec.ts`). An e2e spec is
  `test-e2e/<area>/<area>.e2e-spec.ts`.
- **The entry points** keep the names of NestJS: `main.ts`, `main.mock.ts`, `app/app.module.ts`.

## Rules

- **A request runs at most once (A6 of the plan).** The agent reads its request topic with a plain kafkajs consumer,
  never with a NestJS `@MessagePattern`: NestJS answers every request of a pattern (also for another machine) and runs
  the handler inside the consumer loop. The consumer group `svt-wp-agent-next.<machine>` is fixed and never commits an
  offset (`autoCommit: false`, no `commitOffsets` anywhere), so a restart reads only new records; a correlation id that
  was taken is dropped, and a request older than 30 s is refused. `eachMessage` hands the request to the dispatcher
  without waiting for it, and never throws.
- **Never keep the machine's address (A3).** It is read from the DB (`GetWpMachineOperatingData`) and lives in the
  state document only: no config, no cache, no variable of the agent holds it. It is read again before every connect
  (#430).
- **The contract file is the authority.** `../Documentation/Kafka/svt.wp-agent-next.kafka.yaml` is the Kafka interface
  of this agent: a change of the behaviour changes it in the same pull request, with its types in
  `../Shared/svt-ts-types` (`SvtWpAgentNextKafka` in `kafka/`, the shapes that the UI shows in `main/src/wp-agent/`).
  A change of the contract changes the mock agent (#441, `src/modules/mock/`, [docs/mock.md](docs/mock.md)) in the
  same pull request (A22). The specs check every reply against the shapes of `src/modules/contract/`, which follow the
  types. The rules of the sessions (manual and exclusive, `sessionId`, the tables of `OpenSession` and
  `TakeOverSession`, #459) are one file of pure functions for the agent and the mock agent,
  `src/modules/commands/svt-wp-agent-next-session-rules.ts`: change them there, never in one of the two.
- **The table of the functions is one place** (#462): `EPIC_WP_AGENT_FUNCTIONS` of
  `../Shared/svt-ts-types/main/src/wp-agent/rules/` (level, keys, `requires`, hints, the open project, moves the chuck,
  long, summary) for the agent, the mock agent and the page. Their rules (the keys, the tool command of each function,
  the rule of two project names, the read of the open project, the fit of a WP project) are pure functions of
  `src/modules/commands/svt-wp-agent-next-function-rules.ts`, for the agent and the mock. A function runs through the
  pipeline of the commands (`runPrepared`, the second way in), never past it: the checks, the slot, `operation`,
  `lastResult` and the record of an alignment are those of a command. `Connect` and `Disconnect` are the only way to
  connect and disconnect: `ExecuteCommand` is for raw commands only (#464).
- **The level of a raw command** (#464): a command of the tool needs at least `Expert`, also when `wptool describe`
  says `User`. One constant holds the floor (`SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR` in
  `src/modules/commands/svt-wp-agent-next-command-rules.ts`), and the table `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS` next to
  it raises a single command to `Developer` with one line. The agent and the mock agent build the list with the same
  code. Never lower it for a test: what a `User` does is a function.
- **Two entry points.** `src/main.ts` is the agent, `src/main.mock.ts` the mock agent; every build makes both. The
  agent imports nothing of `modules/mock/` (`npm run lint` refuses such an import outside the mock and the specs). The
  command list is built in one place, `src/modules/commands/`, for both.
- **One instance serves a machine.** Only an active instance (its consumer holds the partition of the request topic)
  sends state events, reads the DB, and runs commands and reads of its own; a standby one waits. A start step of an
  active agent goes into the listeners of `SvtWpAgentNextInstanceService.onActive`, a step it gives up into `onRelease`.
  An instance that loses the partition for a moment (a crash of its consumer) keeps its machine for 30 s
  (`keepsMachine`): it runs nothing meanwhile, and gives the machine up only when it is not active again by then, when
  it becomes standby, or when it stops (the owner's decision of 2026-12-01).
- **Two programs never drive one machine (A16).** The guard of `src/modules/old-agent/` reads the heartbeats of the old
  WPAgent on `svt.wp-agent.heartbeat`, and never creates that topic (`allowAutoTopicCreation: false`, and a look with an
  admin client before it subscribes).
- **Nothing stops the agent (A15).** An error is a reply or a state. The broker or the DB agent being away is a state;
  the agent keeps trying and says so. No step of the start ends the process because the DB agent is away.
- **The tool is a child process (A4)**, `wptool serve`, owned by `SvtWpAgentNextToolProcess` (`src/modules/tool/`): every
  request to the tool goes through its `request()`, one at a time, never retried. The agent never sends `Initialize` by
  itself (A15). The client follows the rules of `WPTool/wptool/client.py`; a change of them is a change of the tool's
  contract. Never change `WPTool/` in an agent ticket (A20).
- **The start and the stop are in one place**, `src/app/svt-wp-agent-next-lifecycle.service.ts`, in their order. A
  later ticket puts its steps there.
- **The state changes only through `SvtWpAgentNextStateService.update(change)`.** It compares before and after; a real
  change makes one event per turn of the event loop. The timer of the state never waits for anything.
- **Handlers are free of Kafka.** A handler gets `data` and the context (user header, correlation id, time), returns the
  `data` of a `Success`, and throws `SvtWpAgentNextRequestError` for a refusal: its status and a message that says what
  to do next. Register a group of handlers with `@SvtWpAgentNextHandlers()` and add it to the handlers module.
- **The docs describe the current state** and change with the code: [docs/architecture.md](docs/architecture.md),
  [docs/messages.md](docs/messages.md), and the notes for later tickets in [docs/poc/progress.md](docs/poc/progress.md).
- **The repository is public.** No real machine address, host name, password, token or person's name in code, tests,
  logs or examples: use `192.0.2.10` and made-up names.
- Nothing of `../WPAgent` is imported or changed (A1, A21).

## Gotchas

- **`tsconfig.json` must stay plain JSON** (no comments): `vitest.shared.ts` imports it for the aliases.
- **`importHelpers` stays off** (the default): the app compiles to CommonJS, and the `export *` of the `../Shared`
  barrels would import `tslib`, which does not resolve from there.
- **The lockfile was seeded from `../DbAgentNext/package-lock.json`** (which was seeded from `../UI`): a fresh
  resolution with npm 10.9 crashes in vitest 4.1's optional peer set. To add or bump a package, change `package.json`
  and run `npm install`; never delete the lockfile.
- **A NestJS `ClientKafka` whose `connect()` failed keeps the failed promise** and answers every later `connect()` with
  it: the client of the DB agent builds a new `ClientKafka` for each attempt. It can send only once its consumer holds
  its partition of the reply topic (`SvtWpAgentNextDbClient.isReady`).
- **The DB client is often not ready when the instance becomes active** (both consumers join at the start at the same
  time). A step that needs the DB on activation checks `isReady` and otherwise waits for `onReady`, as the read of the
  machine's data does.
- **NestJS's serializer sends a class instance as `[object Object]`** (it JSON-encodes plain objects and arrays only):
  send `{ type, data }` objects, or `JSON.stringify` a message class first.
- **kafkajs starts again at the end of the topic after every rebalance** (the group has no stored offset): a request
  produced while a second instance joins or leaves can be lost. A sender has a timeout.
- **The specs start the fake tool**, `test/fake-tool/fake-tool.mjs` (its commands and variables are at its top), as
  `[process.execPath, <its path>]` (`src/modules/tool/testing`); the broker harness gives it to every agent unless a spec
  names another tool. Only `test-e2e/tool/` runs the real one (Python 3.12 and `pip install -r requirements.txt` in
  `WPTool/`).
- **Windows and the tool**: `python3` may be the Microsoft Store's stand-in, and a path with a space needs the JSON form
  of `SVT_WP_AGENT_NEXT_TOOL_COMMAND` (`["python", "-m", "wptool"]`). No signal reaches the tool there: the stop kills it
  with `taskkill /T /F` after its 20 s.
- `.env.development`, `.env.test` and `.env.production` **are committed**; no secrets there. The app reads
  `.env.<NODE_ENV>` from the working directory, so run it from this folder.
- **The pre-commit hook changes what it commits**: its lint-staged runs `eslint --fix`, which also applies the fix of a
  rule that is only a warning (`npm run lint` is `--quiet` and does not show it). `no-unnecessary-type-assertion` there
  wrongly removed a needed `as` in #462, and `npm run typecheck` failed on the commit only. Write such a type another
  way (`Object.entries<T>(...)`), and run the checks again after the commit.
- The pre-commit hook (`../UI/.husky/pre-commit`) runs this folder's lint-staged for staged `.ts` files here; it fails
  when this folder has no `node_modules`. It lints the checkout being committed, a worktree too
  ([`../UI/README.md`](../UI/README.md#git-hook-pre-commit)).
