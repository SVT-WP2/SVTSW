# CLAUDE.md — svt-ui (EpicMeasure)

Nx monorepo. Read this first, then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the map and
[docs/RECIPES.md](docs/RECIPES.md) for step-by-step "how do I add X" checklists.

> This directory (`UI/`) is the Nx workspace. It lives inside the larger `SVTSW` repo. The UI talks to four kinds
> of services, all over Kafka through its BFF: the DB agent ([`../DbAgentNext`](../DbAgentNext/CLAUDE.md)) for every
> page, the agents of the wafer probers ([`../WPAgentNext`](../WPAgentNext/README.md), one per machine, a proof of
> concept) for the page of a machine, the agents of the test setups
> ([`../TestProcessingAgent`](../TestProcessingAgent/README.md), one per test setup, a proof of concept) for their state
> and to abort a test, and the Supervisor ([`../SVTSupervisor`](../SVTSupervisor/README.md), the queues of the test
> setups, a proof of concept) to run a test: Run and Cancel of the lists of tests go to it, and the UI never starts a test
> itself. All services and their links are in [`../Documentation/system-overview.md`](../Documentation/system-overview.md).

## The apps

| App | Stack | Role |
|---|---|---|
| `apps/epic-measure-ui` | Angular 21 | Front-end. Serves on **7755**, baseHref `/app/`. |
| `apps/epic-measure-api` | NestJS 11 | BFF. HTTP REST at `/api` + Kafka **client**. Serves on **7373** in dev. |
| `apps/epic-db-agent` | NestJS 11 | **Mock only.** Kafka-consumer microservice standing in for the DB agent so we can develop offline. Never ships to prod. |

The DB agent itself (`svt-db-agent-next`) is **not** in this workspace: it is the standalone app
[`../DbAgentNext`](../DbAgentNext/CLAUDE.md), with its own `package.json`, lockfile, image and pipelines. What it
shares with this workspace is the contract types of `../Shared/svt-ts-types` and nothing else. It is the DB agent
of every environment. The C++ agent in `../DbAgent` is frozen and gets no support: no new work goes there.

The browser never talks to Kafka. Flow is always:

```
Angular → HTTP /api → epic-measure-api → Kafka (svt.db-agent.request) → DB Agent → reply topic → back up
Angular → HTTP /api/wp-agent/… → epic-measure-api → Kafka (svt.wp-agent-next.request) → the WP agent of the machine → reply topic → back up
WP agent → Kafka (svt.wp-agent-next.state) → epic-measure-api → Server-Sent Events (GET /api/wp-agent/machines/:name/events) → Angular
Angular → HTTP /api/test-processing/… → epic-measure-api → Kafka (svt.test-processing-agent.request: GetState, AbortTest) → the agent of the test setup → reply topic → back up
agents of the test setups → Kafka (svt.test-processing-agent.state) → epic-measure-api → Server-Sent Events (GET /api/test-processing/events, one stream for all setups) → Angular
Angular → HTTP /api/supervisor/… (Run, Cancel) → epic-measure-api → Kafka (svt.supervisor.request: RunTests, CancelTests) → the Supervisor → reply topic → back up; the Supervisor sends StartTest to the agent; its state (svt.supervisor.state) → the event `supervisor` of GET /api/test-processing/events → Angular
```

## Commands

```bash
npm run start          # UI + API together
```

```bash
npm run start::ui      # Angular only, http://localhost:7755/app
```

```bash
npm run start::api     # NestJS only, http://localhost:7373/api (Swagger: /api/swagger)
```

```bash
npm run start::db-agent   # fake DB agent — needs Kafka running
```

```bash
docker compose -f ../Dev/docker-compose.kafka-local.yml up -d   # Kafka broker on 9085 + Kafka UI on 8087
```

```bash
npm run pre-pull-request   # lint + test — run this before opening a PR
```

```bash
npm run e2e::api           # BFF e2e: HTTP → Kafka → DbAgentNext → Postgres (apps/epic-measure-api/test-e2e/README.md)
```

```bash
npm run auth:hash-password # the password hash of a user, for the first Admin (../Environment/README.md)
```

Lint/test individually: `npm run lint`, `npm run lint:fix`, `npm test`. `npm run lint:shared` lints and
strictly type-checks `../Shared/svt-ts-types` (part of `npm run lint`).

Tests run on **Vitest** from a single root `vitest.config.ts` + `test-setup.ts` — libs have no
test config of their own. `npm test` runs the whole workspace in one process; `nx test <project>`
or `npm run test::affected` scope it.

**Kafka must be running before the API starts.** Broker is `localhost:9085` per
`apps/epic-measure-api/.env.development` (`../Dev/docker-compose.kafka-local.yml`). The e2e suite has its own broker on 9185
(`../Dev/docker-compose.e2e.yml`). On an empty broker, `main.ts` creates the topics the API consumes before its
consumers start (`ensureEpicMeasureApiKafkaTopics`): kafkajs does not retry a subscribe to a topic the broker is
still auto-creating, and the boot would end.

## Code style — non-negotiable, enforced by ESLint

- **4-space indent**, **single quotes**, **no semicolons**, trailing commas on multiline.
- Stroustrup braces, `max-len` **140**.
- `padded-blocks: { classes: always }` — a blank line right after `{` of a class and right before `}`.
- Type/interface members use **no delimiter** (neither `;` nor `,` between members).
- `import/order`: alphabetized, **newlines between groups**, and **two blank lines** before the first
  declaration after the import block.
- `id-denylist: ['e']` — never name anything `e` (use `error`, `event`).
- Member ordering is enforced (static → decorated → instance → abstract, fields before ctor before methods).

## Naming

- Files: `epic-<domain>-<thing>.<role>.ts` where role ∈ `component | models | dto | service | api-client |
  data-source | facade | store | actions | effects | selectors | factory | module | routing | providers`.
- Classes: `Epic` prefix (`EpicSvtTestsApiClient`). Component selectors: `epic-`, `app-`, or `ag-`.
- **`index.ts` barrel in every folder.** Import from the barrel, never deep-import a sibling file.
- TypeScript `namespace` is used deliberately for grouping (`EpicSvtTestsGrid`, `SvtDbAgentKafkaSvtTests`,
  `EpicSvtTestSetupsStore`). Inside a file, alias it: `import Grid = EpicSvtTestsGrid`.

## Cross-cutting rules

- **Never import across libs by relative path.** Use the `tsconfig.base.json` aliases (`epic-ui/api`,
  `epic-ui/shared/svt-tests`, `epic/entities`, `svt-ts-types`, `svt-ts-types/kafka`, `@env/environment`, …).
- `svt-ts-types` (`../Shared/svt-ts-types/main`) is the **HTTP contract**: the request bodies, query strings and responses of the
  DB-agent-backed `/api/...` endpoints as plain TypeScript types, and the only lib compiled into both the Angular
  SPA and the NestJS apps. No decorators, no npm imports (`npm run lint:shared` rejects them). The UI
  uses these types as its models; a BE DTO class `implements` them, so a member drifting between FE and BE is a
  compile error. `implements` misses a renamed or missing member of a type with optional members (every
  `ListQuery`), so those DTOs are also paired in `libs/epic/entities/src/contract/epic-api-contract-checks.models.ts`.
  Request bodies end in `Request`, list filters in `ListQuery`. A type exists only for an operation the Kafka contract
  (`../Documentation/Kafka/svt.db-agent-next.kafka.yaml`) defines: no contract operation → no type, no endpoint, no UI flow.
- `svt-ts-types/kafka` (`../Shared/svt-ts-types/kafka`) is the **Kafka contract** of the Node apps: the message
  envelope, the `SvtDbAgentKafka<X>` namespaces and the wire types. Same rule as `svt-ts-types` — no decorators,
  no framework imports — but it is its own entry point, not exported by the `svt-ts-types` barrel, and Angular code
  must not import it (the root `eslint.config.mjs` rejects it). The messages carry the `svt-ts-types` types
  directly; a separate wire type (`EpicSvtTestEntity`) exists only where the Kafka shape differs from the HTTP
  one.
- `libs/epic/*` is Node-only, shared between `epic-measure-api` and `epic-db-agent`: the decorated DTO classes and
  the RxJS / NestJS helpers around the Kafka contract (`mapEpicKafkaMessageData()`, `processKafkaReplyError()`).
- **Every BFF route needs a session unless it is marked `@EpicPublic()`** (the global `EpicAuthGuard`). A route
  for some roles only takes `@EpicRoles(SvtUserRole.X)`. The SPA keeps no user, password or hash: the session is
  an `HttpOnly` cookie ([docs/ARCHITECTURE.md §10](docs/ARCHITECTURE.md#10-authentication)).
- **A part of the SPA for some roles only** goes through the helpers of `epic-ui/common/auth`, never a role compared
  by hand: the pipe `epicHasRole` in a template (`@if ('Expert' | epicHasRole) { … }`, no structural directive),
  `EpicAuthRoles.filterByRole` with `minimumRole` for a list of tabs or menu entries, `EpicAuthService.hasRole` /
  `hasRole$` in code, `AppRoleGuard` for a route. A role is a minimum (User < Expert < Developer < Admin). They only
  hide: the BFF refuses what a role may not use.
- Angular components are **standalone** (`imports: [...]`), except a few legacy `NgModule` feature modules.
- Angular UI code must never import from `libs/epic/*`. For the DB-agent-backed domains `epic-ui/api` holds the
  HTTP clients only — the types come from `svt-ts-types`. `iv-mnt` and `tcp` (BFF endpoints that are not DB-agent
  operations) and the instruments / measurement / wafer-tests models still keep their types next to their clients.

## Data-loading patterns — pick the right one

1. **`SimpleDataSource` subclass** (`*-grid.data-source.ts`) — page-local list/grid data, no global cache.
   Default choice for a new list page.
2. **NgRx feature store** (`store/{actions,effects,selectors}` + `provideEpicXxxStore()` registered in
   `app.module.ts`) — for entities read by many pages and worth caching (test setups, test types, wafer types, WP).
3. **A page-scoped facade with a live stream** (`*.facade.ts`, `@Injectable()` without `providedIn`, in the
   `providers` of the page) — for one page whose data changes while it is open: one instance per page, signals, its
   own stream and timers, all ended with the page. The page of a WP machine (`EpicWpMachineAgentFacade`,
   [docs/ARCHITECTURE.md §11](docs/ARCHITECTURE.md#the-page-of-a-machine)) is the example. Components get the data as
   inputs from the page; the rules of what is shown are pure functions in a `models` file.

Don't add a NgRx store for a single grid, nor for one live page.

## Mocking — two independent levels

- **UI-level:** `epic-ui/api/__mock__` clients swapped in by `provideMockData()` when `environment.useMockData`
  is true *or* `localStorage['epic.mockSettings'] = {"useMockData":true}`. No backend needed at all.
- **System-level:** run `epic-db-agent` over real Kafka. Exercises the whole API + Kafka path.

For the full path with PostgreSQL, run the DB agent (`npm start` in `../DbAgentNext`) in place of `epic-db-agent`.
Run only one of the two on a broker: each of them answers every request.

## Gotchas

- Dev API port is **7373** (`.env.development`), not the `9393` fallback in `main.ts`. `proxy.conf.json`
  targets 7373 — keep them in sync.
- `.env.development` / `.env.production` / `.env.test` **are committed** for `epic-measure-api` and
  `epic-db-agent`. Don't put secrets there. `nx serve` loads the project's
  `.env.<configuration>` itself; the `envFilePath` in `app.module.ts` is for containers.
  The one exception is `SVT_UI_AUTH_SECRET` of the API (the key of the sessions): `.env.development` and `.env.test`
  hold a value marked `DEVELOPMENT-ONLY-`, which protects nothing and which the BFF refuses when `NODE_ENV` is
  `production`. `.env.production` has none: a server sets its own (`../Environment/README.md`). Without the
  variable the BFF does not start.
- New SCSS in a lib needs its `styles/` dir added to `stylePreprocessorOptions.includePaths` in
  `apps/epic-measure-ui/project.json`; new lib `assets/` needs an entry in the same file's `assets` array.
- A Kafka request is sent with `sendEpicDbAgentRequest(this.kafkaClient, message)` (the JSON and the header
  `svt_userId` of the logged-in user, the reply delivered in the context of the request), never with a bare
  `kafkaClient.send`: the reply comes back needing `mapEpicKafkaMessageData()` to unwrap. `sendEpicDbAgentRequest`
  is the general `sendEpicKafkaRequest(client, topic, message)` with the topic of the DB agent; only the modules of
  the WP agent and of the agents of the test setups call the general one, and always with the rxjs `timeout`: a
  machine or a setup with no running agent never replies.
- **The WP agent module** (`src/modules/wp-agent`, [docs/ARCHITECTURE.md §11](docs/ARCHITECTURE.md#11-the-wp-agent))
  has two Kafka parts: a `ClientKafka` (group `epic-ui.wp-agent-client`) and a kafkajs consumer of
  `svt.wp-agent-next.state` in a new group at every start (`epic-ui.wp-agent-state.<random>`, no stored offsets),
  which starts in the background: the BFF starts with no agent and no events. The state reaches the browser as
  Server-Sent Events; the format is in §11. The connect check at boot waits for the reply topic of each client. When
  the DB agent is away, the log-in guard stops these routes too (after its 30 s cache), although the WP agent would
  still run commands; an open stream stays open.
- **The test processing module** (`src/modules/test-processing`, [docs/ARCHITECTURE.md §12](docs/ARCHITECTURE.md#12-the-agents-of-the-test-setups))
  is built like the WP agent module: a `ClientKafka` (group `epic-ui.test-processing-client`) that also reads the
  replies of the DB agent (`abort` of a test that no state runs finds its setup with `GetAllSvtTests` and
  `GetAllSvtTestSetupConfigs`), and a kafkajs consumer of `svt.test-processing-agent.state` in a new group at every start
  (`epic-ui.test-processing-state.<random>`). One stream for all setups, with a timer per setup; `abort` answers `503 No
  agent serves test setup <id>` at once when the setup sent no state in the last 15 s. **It has no route that starts a
  test** (#490): Run goes to the Supervisor (`/api/supervisor/tests/run`), which sends `StartTest`; Abort stays direct, so
  that it works also when the Supervisor does not run. nginx has a `location` of its own for the stream, as for the WP
  agent's.
- **The Supervisor module** (`src/modules/supervisor`, [docs/ARCHITECTURE.md §13](docs/ARCHITECTURE.md#13-the-supervisor))
  is built like the test processing module (a `ClientKafka`, group `epic-ui.supervisor-client`, and a kafkajs consumer of
  `svt.supervisor.state` in a new group at every start, `epic-ui.supervisor-state.<random>`), but has **no stream of its
  own**: its state is the named event `supervisor` of `GET /api/test-processing/events`, which the test processing module
  takes from `EpicSupervisorStateService.stream()` (D18 of #471). `run` and `cancel` answer one item per test, passed on as
  the Supervisor gave them; their body is checked by the pipe of the route (`forbidNonWhitelisted`), because the global
  `ValidationPipe` would drop another key in silence. In the browser `EpicSupervisorFacade` (provided next to
  `EpicTestProcessingFacade`) builds on the state that the facade of the agents keeps from the one stream: it opens no
  stream of its own ([docs/ARCHITECTURE.md §13, "The pages"](docs/ARCHITECTURE.md#13-the-supervisor)).
- **After pulling a branch that bumps Angular or Nx, wipe the build caches before you build:**
  `npx nx reset && rm -rf .angular/cache`. A cache written by the previous major makes `@angular/build`'s
  lmdb store blow up with `Error: Not enough space` (lmdb code 12) — that's the cache, not your disk.
  CI sidesteps this by running `rm -rf .nx` before `build::all`.
- Every dependency must satisfy the Angular 21 peer ranges so plain `npm i` / `npm ci` resolve. If you add
  or bump a package, check its peers — a single stale one (e.g. a lib still pinned to `@angular/*@^19`)
  forces the whole workspace onto `npm i --force` and hides every other conflict behind it.
- The contract types (`svt-ts-types`, `svt-ts-types/kafka`) are in `../Shared/svt-ts-types`, **outside the
  workspace**. Two rules follow from it. A tsconfig that compiles to CommonJS sets `"importHelpers": false` (else
  the barrels' `export *` imports `tslib`, which does not resolve from `../Shared`: TS2354). And **no comments in a
  tsconfig** that an Nx webpack build reads, nor in its `extends` chain: Nx 22.7 reads that chain with
  `JSON.parse`, and on a comment it resolves the aliases from the app folder ("Module not found" for every alias
  with a `/`). Docker builds use the repository root as context (`docker build -f UI/Dockerfile .`). The rest
  (Nx cache input, lint-staged, CI filters) is in `../Shared/svt-ts-types/README.md`.
- **The pre-commit hook** (`.husky/pre-commit`) lints the checkout being committed, a worktree too: the
  lint-staged of `UI/`, `../DbAgentNext` and `../WPAgentNext`, each when it has staged files. In a worktree, run
  `npm ci` in each of those folders whose files you commit, or the hook stops the commit and says where. A worktree
  with neither its own `core.hooksPath` nor `UI/.husky/_` commits with no check at all. Never `--no-verify` or
  `core.hooksPath=/dev/null`. How it works and what a worktree needs: [README.md](README.md#git-hook-pre-commit).
- Release/CI details live in [README.md](README.md); don't duplicate them here.

## External sources of truth (outside this workspace)

- `../Documentation/Kafka/SvtKafkaConventions.md` + `svt.db-agent-next.kafka.yaml` — **the** Kafka contract, that of
  `svt-db-agent-next`. `svt.db-agent.kafka.yaml` next to it is the contract of the frozen C++ agent: it says what the
  C++ code does, and it is not the contract to build on. Check the first before inventing a message type.
- `../DbAgentNext/docs/database-schema.md` — the database schema: every table, column, key and enum type.
- `../Dev/` — auxiliary compose files (Kafka, Postgres).
- `../DbAgentNext/` — the DB agent (`svt-db-agent-next`), a standalone app with its own `CLAUDE.md`. Its docs
  (`../DbAgentNext/docs/`) hold the data model, the database schema, what the agent does for each message, and its
  decisions.
- `../DbAgent/` — the frozen C++ agent, without support. Do not read its docs to learn about this system: they
  describe its frozen state, and they are not a source of truth for the contract, the schema or the domain model.
- `../Documentation/system-overview.md`, `domain-model.md`, `glossary.md`, `flows/` — the services, the entities and
  the terms across services.
- `../Shared/svt-ts-types/` — the contract types this workspace and the agent compile (aliases `svt-ts-types`,
  `svt-ts-types/kafka`).
