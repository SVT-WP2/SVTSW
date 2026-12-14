# Architecture Map

Orientation document for the `UI/` Nx workspace. Companion to [RECIPES.md](RECIPES.md) (how to add things)
and [../CLAUDE.md](../CLAUDE.md) (conventions).

## 1. System context

`UI/` is one workspace inside the larger `SVTSW` repo. In production the Angular app and the NestJS BFF
are packaged into a **single container** (nginx serving the SPA + the Node API). The BFF talks to four other
services, and only over Kafka: the DB agent, the agents of the wafer probers (WPAgentNext, a proof of concept,
[§11](#11-the-wp-agent)), the agents of the test setups (TestProcessingAgent, a proof of concept,
[§12](#12-the-agents-of-the-test-setups)), and the Supervisor of their queues (SVTSupervisor, a proof of concept,
[§13](#13-the-supervisor)).

```mermaid
flowchart LR
    B["Browser<br/>Angular SPA"]
    A["epic-measure-api<br/>NestJS BFF"]
    K(["Kafka broker"])
    D["DB agent<br/>svt-db-agent-next<br/>(../DbAgentNext)"]
    P[("PostgreSQL")]
    M["epic-db-agent<br/>MOCK, dev only"]

    B -->|"HTTP /api"| A
    B -.->|"WebSocket /ws"| A
    A <-->|"svt.db-agent.request<br/>+ .reply"| K
    A <-->|"svt.wp-agent-next.request + .reply,<br/>svt.wp-agent-next.state"| K
    K <--> W["WPAgentNext<br/>one per prober (§11)"]
    A <-->|"svt.test-processing-agent.request + .reply,<br/>svt.test-processing-agent.state"| K
    K <--> T["TestProcessingAgent<br/>one per test setup (§12)"]
    A <-->|"svt.supervisor.request + .reply,<br/>svt.supervisor.state"| K
    K <--> S["SVTSupervisor<br/>one per installation (§13)"]
    K <--> D
    D <--> P
    K <-.-> M
```

The DB agent is `svt-db-agent-next`, the standalone NestJS app [`../DbAgentNext`](../../DbAgentNext/README.md). It
is the DB agent of every environment, and the only service that connects to PostgreSQL. It is not part of this
workspace: the two share the contract types of `../Shared/svt-ts-types` and nothing else. Its data model, its
database schema and what it does for each message are in
[`../DbAgentNext/docs`](../../DbAgentNext/docs/README.md).

The C++ agent in `../DbAgent` is frozen and gets no support. Do not build on its code, its docs or its contract.

`epic-db-agent` exists so the whole stack can run on a laptop with nothing but a Kafka broker. It implements
the same Kafka contract as the DB agent, backed by in-memory arrays.

The other services of the repo (WPAgent, TestAgent) are clients of the same DB agent. The UI has no link to them:
see [`../Documentation/system-overview.md`](../../Documentation/system-overview.md). Besides the DB agent, the BFF talks
to the new agent of the probers, WPAgentNext ([§11](#11-the-wp-agent)), to the agents of the test setups,
TestProcessingAgent ([§12](#12-the-agents-of-the-test-setups)), and to the Supervisor, SVTSupervisor
([§13](#13-the-supervisor)).

## 2. Workspace layout

```
UI/
├── apps/
│   ├── epic-measure-ui/      Angular 21 SPA
│   ├── epic-measure-api/     NestJS BFF (HTTP + Kafka client)
│   └── epic-db-agent/        NestJS Kafka microservice — mock DB agent
├── libs/
│   ├── epic/                 Node-side shared code (API ↔ db-agent)
│   │   ├── entities/         DTO classes, RxJS / NestJS helpers around the Kafka contract
│   │   └── core/             low-level helpers (TCP connection factory)
│   └── epic-ui/              Angular-side shared code
│       ├── api/              HTTP clients  (+ __mock__ twins) — DB-agent domain types come from svt-ts-types
│       ├── common/           auth, layout, ag-grid, design-system components
│       ├── shared/<domain>/  feature domain libs (the bulk of the UI)
│       └── utils/            base classes, pipes, directives, material, colors
└── docker/                   nginx template + entrypoint for the prod image

../Shared/svt-ts-types/       contract types as plain TS only, outside the workspace — two entry points
├── main/                     HTTP contract types shared by the SPA and the Node apps — `svt-ts-types`
└── kafka/                    Kafka contract of the Node apps — `svt-ts-types/kafka`
```

The contract types are outside `UI/` because the DB agent, the standalone app `../DbAgentNext`, compiles them too
(`../Documentation/decisions/2026-11-repository-layout.md`). The workspace reaches them through the two aliases of
`tsconfig.base.json` only; how each tool handles a file outside `UI/` is in `../Shared/svt-ts-types/README.md`.

**The hard boundary:** `libs/epic/*` is Node-only and shared by the two NestJS apps. `libs/epic-ui/*` is
Angular-only. They never import each other. What they *share* is `../Shared/svt-ts-types`: the request / query /
response types of the DB-agent-backed HTTP API as plain TypeScript, with no decorators and no framework imports
(`npm run lint:shared` rejects them). The UI uses those types as its models; a BE DTO class `implements`
them (and, where the type has optional members, `libs/epic/entities/src/contract` checks that the two declare the
same members — `implements` cannot); the Kafka messages
(`svt-ts-types/kafka`) carry them directly while the wire shape equals the HTTP one. A field drifting between FE and BE is a
compile error instead of a silently ignored query param. (`iv-mnt` and `tcp` are not DB-agent operations; their
types still live in `libs/epic-ui/api`.)

## 3. Request lifecycle — one round trip

Following `GET /api/svt-tests` all the way down:

```mermaid
sequenceDiagram
    participant C as EpicSvtTestsGridDataSource
    participant AC as EpicSvtTestsApiClient
    participant CT as EpicSvtTestsController
    participant S as EpicSvtTestsService
    participant K as Kafka
    participant DA as EpicDbAgentWafersController

    C->>AC: fetchList(filter)
    AC->>CT: GET /api/svt-tests?…
    CT->>S: getAll(params)
    S->>K: send('svt.db-agent.request',<br/>JSON of GetAllSvtTestsMessage)
    K->>DA: @MessagePattern(Request)
    DA->>DA: switch(message.type) → EpicDbAgentSvtTestsService
    DA-->>K: GetAllSvtTestsReplyMessage
    K-->>S: reply
    S->>S: mapEpicKafkaMessageData()<br/>mapSvtDbAgentListReplyData()
    S-->>CT: EpicSvtTestEntity[]
    CT->>CT: processKafkaReplyError()<br/>+ ClassSerializerInterceptor → DTO
    CT-->>AC: JSON
    AC-->>C: EpicSvtTest[]
```

The receiver in this diagram is the mock DB agent. With the DB agent (`../DbAgentNext`) the BFF side is the same:
the same message goes to the same topic. The dispatcher of the agent then calls the handler of the message type
(`../DbAgentNext/docs/05-implementation-notes.md`, §3).

### Files involved, in order

| Step | File |
|---|---|
| Grid data source | `libs/epic-ui/shared/svt-tests/tests/src/services/epic-svt-tests-grid.data-source.ts` |
| HTTP client | `libs/epic-ui/api/main/src/svt-tests/services/epic-svt-tests.api-client.ts` |
| HTTP contract type (FE + BE) | `../Shared/svt-ts-types/main/src/svt-tests/responses/epic-svt-test.models.ts` |
| Controller | `apps/epic-measure-api/src/modules/svt-test/controllers/epic-svt-tests-controller.ts` |
| DTO (`implements` the contract type) | `libs/epic/entities/src/svt-tests/dtos/epic-svt-test.dto.ts` |
| Nest service | `apps/epic-measure-api/src/modules/svt-test/services/epic-svt-tests.service.ts` |
| Kafka contract | `../Shared/svt-ts-types/kafka/src/db-agent/kafka-messages/svt-db-agent-kafka-svt-tests.ts` |
| Mock handler | `apps/epic-db-agent/src/modules/db-agent/services/epic-db-agent-svt-tests.service.ts` |
| DB agent handler | `../DbAgentNext/src/modules/handlers/svt-tests/svt-db-agent-next-svt-tests.handlers.ts` |

### The status of a test

The DB agent stores no status. The BFF derives `status` from three columns of the test (`resolveEpicSvtTestStatus` in
`libs/epic/entities/src/svt-tests/models`, called by `EpicSvtTestsService`):

| The test has | Status |
| --- | --- |
| a result `SUCCESS` or `PARTIAL_SUCCESS` | Completed |
| a result `FAILURE` or `ERROR` | Failed |
| a result `CANCELLED` | Cancelled |
| no result, and a `startedAt` | Running |
| no result, no `startedAt`, and a `queuedAt` | Queued |
| none of them | Pending |

Queued (#489) is a test for which a run was requested (the Supervisor queued it, `QueueSvtTests` of #484) and that has
not started: it waits in the queue of its test setup. Pending is a test that nobody asked to run. A queued test that
starts is Running, and keeps `queuedAt`; a test that ends in the queue (cancelled, or refused by its agent) has its
result. The DB agent derives the state of a test by the same rule (`../DbAgentNext/docs/messages.md`, §3.16).

The filter goes the other way. The browser asks with `statuses` (the statuses above); the BFF sends the DB agent the
filter `testStates` (`resolveEpicSvtTestStates`): Pending is `PENDING`, Queued is `QUEUED`, Running is `RUNNING`,
Completed is `SUCCESS` and `PARTIAL_SUCCESS`, Failed is `FAILURE` and `ERROR`, Cancelled is `CANCELLED`. One table
(`EPIC_SVT_TEST_STATUS_OF_STATE`) gives both directions. The filter of the lists offers every status of
`EpicSvtTestStatus`. "Running" comes from the DB (D3 of #470). The live part (the percent, the step, "Aborting") comes
from the state events of the agents, and a row is read again when its test starts, changes its phase or ends
([§12, "The pages"](#the-pages)): a queued row is open as a pending one (an agent that shows it makes it "Running 37 %",
a `last` that names it gives its result until the row is read again); Run is for a Pending test, Cancel for a Queued
one and Abort for a Running one, and a Queued test shows its place in the queue ("Queued (3)", #490:
[§13, "The pages"](#13-the-supervisor)). The status label of Queued wears a colour of its own (`QUALITATIVE_4` on `QUALITATIVE_PAIRED_7` of
`DEFAULT_SYSTEM_COLORS`, an indigo); Pending the neutral grey.

The lists of tests (`/svt-tests` and the list of a device) have the columns "Queued At" and "Queued By"
(`queuedByUserName`) after "Created By", a dash for a test that was never queued. The tiles of a device count Pending,
Queued and Running as "Not Finished" (`<n> pending, <n> queued, <n> running`).

`resultMessage`, the one line that says how a test ended, passes through as the DB agent gives it. The lists of tests
show it in the column "Result", after the status: cut with an ellipsis, the whole text in its tooltip; a message that
ends with `The state of the setup is unknown: a person must look at it` (an outcome that the agent of the setup records
itself) is shown in the colour of a warning.

The UI mock client (`libs/epic-ui/api/__mock__/src/svt-tests/epic-svt-tests.api-client.mock.ts`) has its own copy
of the rule (`resolveMockEpicSvtTestStatus`: Angular code does not import `libs/epic`), and the mock DB agent filters by
`testStates` with the rule of `libs/epic/entities`. The mock DB agent refuses, with the texts of the DB agent, what the
DB agent refuses in `GetAllSvtTests` and `GetSvtTestQueue`: a `data` or `data.filter` that is no object, a pager with
another key or a `limit` / `offset` that is no integer of 0 or more, a value of `testStates` that is no test state, and
for the queue another key of the filter and a `testSetupIds` that is no list of integers. Both have tests in every status, finished tests with and without a
message, and four queued tests on the setups 1 and 2 (two requests: the two newer tests were queued first, so the order
of a queue is not the order of the ids): 1993 to 1996 in the mock DB agent, 1997 to 2000 in the UI mock.

### The queue of a test setup

`GET /api/svt-tests/queue` (#489) lists the waiting tests in the order in which they run: `GetSvtTestQueue` of the DB
agent, by `queuedAt`, then the id. It is a route of the module `svt-test`, declared before `GET /svt-tests/:id` (which
would take the path `queue`), with no role limit.

- Query (`EpicSvtTestQueueListQuery` and `EpicApiPager`, the DTO `EpicSvtTestQueueGetAllParamsDto`): `testSetupIds`
  (integers from 1 to 2147483647, in the three forms of a list), `limit` and `offset` as the list of the tests takes them
  (40 and 0 by default, a `limit` up to 10 000). A wrong value is 400 (a negative pager: the 400 of the DB agent).
- Answer (`EpicSvtTestQueuePage`, the DTO `EpicSvtTestQueueDto`): `{ items, totalCount }`; an item is
  `{ testSetupId, test }`, `testSetupId` the setup of the setup configuration of the test, `test` an `EpicSvtTest` built
  by the code that builds a test of the list (`resolveEntity`), so its `status` is Queued; `totalCount` the number of
  all waiting tests of the filter.
- In the browser: `EpicSvtTestsApiClient.fetchQueue(testSetupId, pager)`, and its mock twin, which finds the setup of a
  test through the mock client of the configurations, and answers a setup id that the BFF refuses with its 400.

The details page of a test setup has the card "Queue" under the panel of its agent: the component
`epic-svt-test-setup-queue` (`epic-ui/shared/svt-tests`, inputs `queue`, `loading`, `error`, output `refresh$`; the rules
of what it shows in `EpicSvtTestSetupQueue.viewOf`) shows the first 50 waiting tests with their place, the id of the
test, the device (its kind and id, a link to its page), "Queued At" and "Queued By"; `Queue (<totalCount>)` as its title,
`and <n> more` below the rows when more wait, and `No test waits for this test setup` for an empty queue. The page reads
the queue through its own `EpicSvtTestSetupQueueDataSource` (a `SimpleDataSource` in its `providers`: `show(testSetupId)`,
`refresh()`) when it opens and on the button Refresh; since #491 also by itself when the Supervisor shows a change of the
queue of the setup, with one line of the Supervisor above the list and a Cancel per row (§13, "The pages").

## 4. The Kafka layer

The contract — envelope, message namespaces, wire types — is plain TypeScript in `../Shared/svt-ts-types/kafka`,
imported as `svt-ts-types/kafka` by the Node apps only (ESLint rejects it in Angular code). The RxJS operators and
`processKafkaReplyError()` used below stay in `libs/epic/entities`.

Everything goes through **two topics**, declared in
`../Shared/svt-ts-types/kafka/src/db-agent/kafka-messages/svt-db-agent-kafka.ts`:

```ts
svt.db-agent.request         // API → DB Agent
svt.db-agent.request.reply   // DB Agent → API  (NestJS request/response convention)
```

### Message envelope

Every message is `{ type, data }`, built from a class so the `type` is impossible to get wrong:

```ts
export class GetAllSvtTestsMessage extends EpicKafkaMessageClass<GetAllSvtTestsData> {
    readonly type = MessageType.GetAllSvtTests
}
```

Per domain there is one namespace (`SvtDbAgentKafkaSvtTests`) holding: a `MessageType` enum, request +
reply data types, request + reply classes, and the `RequestMessage | ReplyMessage | Message` unions.

### Standard reply shapes

| Shape | Type | Unwrap with |
|---|---|---|
| List | `{ items: T[], totalCount?: number }` | `mapSvtDbAgentListReplyData()` |
| Page | `{ items: T[], totalCount: number }` | — |
| One entity | `{ entity: T }` | `mapSvtDbAgentEntityReplyData()` |

The outer envelope is always unwrapped first with `mapEpicKafkaMessageData()`. Errors surface via
`processKafkaReplyError()` in the controller, which turns a Kafka reply error into an HTTP exception.

### Sending, in the Nest service

```ts
protected sendMessageAndGetReply<TReply>(message: SvtDbAgentKafkaSvtTests.Message): Observable<TReply> {
    return sendEpicDbAgentRequest<TReply>(this.kafkaClient, message)
}
```

`sendEpicDbAgentRequest()` (`apps/epic-measure-api/src/common/kafka`) is the one way to send to the DB agent: it makes the Kafka
record (the message as JSON, and the header `svt_userId` with the user of the HTTP request, [§10](#10-authentication))
when it is called, and delivers the reply in the context of that request. It is `sendEpicKafkaRequest(client, topic,
message)` with the topic of the DB agent; the modules of the WP agent, of the agents of the test setups and of the
Supervisor send through the general one ([§11](#11-the-wp-agent), [§12](#12-the-agents-of-the-test-setups),
[§13](#13-the-supervisor)). Each service must also
`subscribeToResponseOf(TopicName.Request)` in `onModuleInit()`. Every Kafka client connects at boot
(`connectEpicMeasureApiKafkaClients`, in `main.ts` and the e2e harness), which waits until each client holds a partition
of each of its reply topics (`svt.db-agent.request.reply`, `svt.wp-agent-next.request.reply`,
`svt.supervisor.request.reply`; the client of the test processing module reads both
`svt.test-processing-agent.request.reply` and `svt.db-agent.request.reply`). `ensureEpicMeasureApiKafkaTopics` creates
the topics of these services that the broker has not got, the agents' and the Supervisor's with their settings, so the
BFF starts on a fresh broker with no agent and no Supervisor running.

### Receiving, in the mock DB agent

There is **one** controller (`epic-db-agent-wafers.controller.ts` — the name is historical; it handles
everything) with a single `@MessagePattern(SvtDbAgentKafka.TopicName.Request)` and a big `switch` on
`message.type` dispatching to per-domain services.

The DB agent (`../DbAgentNext`) does not use this controller. It has a dispatcher with one handler entry for each
message type (`../DbAgentNext/docs/05-implementation-notes.md`).

> The authoritative contract lives outside this workspace, in
> `../Documentation/Kafka/SvtKafkaConventions.md` and `svt.db-agent-next.kafka.yaml` (`svt.db-agent.kafka.yaml` is the contract of the frozen C++ agent). Consult it before adding
> a message type.

## 5. NestJS API structure

Uniform per module under `apps/epic-measure-api/src/modules/<domain>/`:

```
controllers/     thin — validate, delegate, serialize; one per resource
services/        Kafka messaging; returns Observables of entities
models/          the DI token for the Kafka client (SERVICE_NAME)
epic-<x>.module.ts   registers ClientsModule.registerAsync (Kafka) + providers
index.ts
```

Bootstrap (`main.ts`, with `configureEpicMeasureApiApp()` that the e2e harness shares) sets: global prefix `api`,
extended query parser, a whitelisting/transforming `ValidationPipe`, JSON bodies only (`415` otherwise,
[§10](#10-authentication)), 50 MB body limit, `cookie-parser`, the request context ([§10](#10-authentication)), `WsAdapter` for WebSockets, Swagger at `/api/swagger`, and connects the Kafka
microservice with consumer group `epic-ui`.

**Every route needs a session** unless it is marked `@EpicPublic()`: the global guard `EpicAuthGuard` refuses the
others with `401` ([§10](#10-authentication)).

Controllers use `@UseInterceptors(ClassSerializerInterceptor)` + `@SerializeOptions({ type: XxxDto })` so the
DTO class controls what goes over the wire.

Registered modules: `Auth`, `Health`, `IvMnt`, `Tcp`, `Wafers`, `Asics`, `Wp`, `WpAgent` ([§11](#11-the-wp-agent)),
`TestProcessing` ([§12](#12-the-agents-of-the-test-setups)), `Supervisor` ([§13](#13-the-supervisor); `TestProcessing`
imports it too, for its stream), `Enums`, `Chips`, `ChipBlocks`, `Equipment`, `SvtTest`, `Users`.

## 6. Angular structure

### App shell

`apps/epic-measure-ui/src/app/`

- `app.routes.ts` — a login route plus an authed `AppLayoutPageComponent` with **lazy-loaded** children.
  Dev-only routes are appended when `!environment.production`.
- `guards/` — `AppAuthGuard` (a session, else `/auth/login`), `AppNotAuthOnlyGuard` (the log-in page), and
  `AppRoleGuard.canActivate(minimum, redirectTo = '/admin')` for a route of some roles only: a lower role goes to
  `redirectTo`. `/admin/users` uses it with `SvtUserRole.Admin`. It only hides; the BFF refuses (`403`). The parts of a
  page for some roles only use the role helpers of `epic-ui/common/auth` (§10).
- `app.module.ts` — providers for router, HTTP (with `epicAuthInterceptor`), i18n, Material defaults, ECharts,
  icons, the root NgRx store, every `provideEpicXxxStore()`, and conditionally `provideMockData()`.
- `app.mock.providers.ts` — the `EpicXxxApiClient → EpicXxxApiClientMock` swap table.
- `models/app-sidebar-nav.models.ts` — the sidebar menu.

`src/modules/<feature>/` holds **routing + page components only**. Pages are thin: they wire a data source or
store facade to a presentational component from a `shared` lib.

### Feature domain libs

`libs/epic-ui/shared/<domain>/` — the standard skeleton (take only what you need):

```
src/
├── components/    presentational, @Input/@Output only
├── dialogs/       Material dialog wrappers
├── forms/         reactive forms + a *.factory.ts building the FormGroup
├── models/        *-grid.models.ts (AG Grid ColDefs), form/dialog models
├── services/      *-grid.data-source.ts, *-data.facade.ts, *-dialog.service.ts
├── store/         actions/ effects/ selectors/ + <x>.store.ts + services/<x>.store.facade.ts
├── epic-<x>-store.providers.ts    provideEpicXxxStore()
└── index.ts
```

`svt-tests` is split into four aliased entry points — `main` (test setups), `test-types`, `test-templates`,
`tests` — a useful precedent when a domain gets large.

### State management

**Pattern A — `SimpleDataSource`** (`libs/epic-ui/utils/main/src/models/search-query/simple-data-source.model.ts`)

An abstract class managing `{ data, loadingProcessing }` plus a filter subject. Subclass it, implement
`getDataObserver()`, and the page calls `connect()` / `load()` / `setFilter()` / `disconnect()`. This is the
lightweight default for grids.

```ts
@Injectable({ providedIn: 'root' })
export class EpicSvtTestsGridDataSource extends SimpleDataSource<EpicSvtTestsGrid.RowEntity[], Filter> {
    protected readonly api = inject(EpicSvtTestsApiClient)
    protected override getDataObserver(filterValue: Filter): Observable<EpicSvtTestsGrid.RowEntity[]> {
        return this.api.fetchList(filterValue)
    }
}
```

**Pattern B — NgRx feature store**

For entities many pages read and that are worth caching. Uses `@ngrx/entity` adapters, and a `ProcessingStore`
helper that tracks `{ inProgress, error }` per operation. Effects short-circuit on `isAllDataFetched` unless
`force` is passed. A `*.store.facade.ts` hides the store from components by dispatching a request action and
returning an Observable that resolves on the matching success/error action.

Currently registered stores: wafer types, wafer tests, WP, SVT test setups, SVT test types.

**Pattern C — `BaseEntitiesListCachedFacade`** — a trivial in-memory cache for reference lists.

**Pattern D — a page-scoped facade with a live stream** — for one page whose data changes on its own while it is
open (the page of a WP machine, [§11](#the-page-of-a-machine); the live state of the agents of the test setups on the
lists of tests and the pages of the test setups, [§12](#the-pages)). An `@Injectable()` class **without**
`providedIn`, listed in the `providers` of the page component: one instance per open page, ended with the page
(`ngOnDestroy`), and no NgRx store. It holds signals, reads the HTTP routes and the stream itself, and is the only
thing the page talks to; the components get their data as inputs from the page. The rules of what is shown are pure
functions in a `models` file, so that each has a test.

```ts
@Component({ providers: [EpicWpMachineAgentFacade], /* … */ })
export class EpicWpMachineDetailsPageComponent {
    protected readonly facade = inject(EpicWpMachineAgentFacade)
    constructor() { this.facade.start(this.wpMachineId) }
}
```

### Grids

AG Grid is the workhorse. Each list has a `*-grid.models.ts` namespace exposing `ColId`, `RowEntity`,
`CellEventEvent`, `getColDefs()` and `getGridOptions()` (spreading `EpicAgGrid.getDefaultGridOptions()`).
Row actions are declared as cell schemas (`AgIconActionsCell.getCellSchema`) and surface as a single
`onCellEvent` switch in the component.

## 7. Path aliases

Defined in `tsconfig.base.json`. Always import through these.

| Alias | Points at |
|---|---|
| `@env`, `@env/*` | `apps/epic-measure-ui/src/environments` |
| `svt-ts-types` | `../Shared/svt-ts-types/main` — HTTP contract types, compiled into both sides |
| `svt-ts-types/kafka` | `../Shared/svt-ts-types/kafka` — Kafka contract (envelope, messages, wire types), Node side only |
| `epic/core`, `epic/entities` | `libs/epic/*` (Node side) |
| `epic-ui/api`, `epic-ui/api/__mock__` | HTTP clients (+ mocks) |
| `epic-ui/common`, `.../auth`, `.../ag-grid`, `.../components`, `.../layout` | design system |
| `epic-ui/utils`, `.../colors`, `.../material` | base classes and helpers |
| `epic-ui/shared/<domain>` | feature libs — `wafers`, `wafer-tests`, `wafer-types`, `asics`, `asic-tests`, `chips`, `chip-blocks`, `wp`, `equipment`, `equipment-types`, `iv-mnt`, `kafka`, `tcp`, `location`, `users` |
| `epic-ui/shared/svt-tests` | SVT test **setups** |
| `epic-ui/shared/svt-test/test-types` | SVT test types |
| `epic-ui/shared/svt-test/test-templates` | SVT test templates |
| `epic-ui/shared/svt-test/tests` | SVT test **runs** |

> The `svt-tests` aliases are inconsistent (`svt-tests/…` vs `svt-test/…`). That's the state of the file,
> not a typo to fix casually — changing it touches every importer.

## 8. Ports & environment

| Thing | Where | Value |
|---|---|---|
| Angular dev server | `apps/epic-measure-ui/project.json` | 7755, baseHref `/app/` |
| Dev proxy `/api` → | `apps/epic-measure-ui/proxy.conf.json` | `http://localhost:7373` |
| API dev port | `apps/epic-measure-api/.env.development` | `SVT_UI_API_PORT=7373` |
| API fallback port | `apps/epic-measure-api/src/main.ts` | 9393 |
| API port in the container | `Dockerfile` | `SVT_UI_API_PORT=9393`; nginx passes `/api/` to it |
| Kafka broker (dev) | `.env.development`, both Nest apps | `localhost:9085`, the broker of `../Dev/docker-compose.kafka-local.yml` |
| Kafka broker (inside the local network) | `../Dev/docker-compose.kafka-local.yml` | `kafka:9084` |
| Kafka UI (local) | `../Dev/docker-compose.kafka-local.yml` | http://localhost:8087 |
| Kafka broker (BFF e2e) | `apps/epic-measure-api/.env.test`, `../Dev/docker-compose.e2e.yml` | `localhost:9185` |
| DB agent (local) | `../DbAgentNext`, `npm start` | Kafka `localhost:9085`, PostgreSQL `localhost:5500`, http://localhost:7676/health |
| `svt-ui` container, local | `../Dev/docker-compose.swtsw.yml` | UI 7575, `KAFKA_BROKER=kafka:9084` |
| `svt-ui` container, dev server | `../Environment/Dev/docker-compose-svtsw-dev.yml` | UI 8090, `KAFKA_BROKER=kafka:9094` |
| `svt-ui` container, prod server | `../Environment/Prod/docker-compose-svtsw-prod.yml` | UI 80, `KAFKA_BROKER=kafka:9094` |
| Session secret | `.env.development`, `.env.test` (development values); the server `.env` | `SVT_UI_AUTH_SECRET`, [§10](#10-authentication) |

This folder has no compose file. The local stack is in `../Dev` and the server stacks are in `../Environment`.

`.env.{development,production,test}` are committed for both Nest apps — they hold ports and broker
addresses. `.env.test` of the API also holds the settings of the e2e database. `.env.development` and `.env.test`
of the API hold a session secret marked `DEVELOPMENT-ONLY-`, which protects nothing; `.env.production` has none.

Which DB agent a server runs is in `../Environment/README.md`: the dev server and the prod server run
`svt-db-agent-next`.

Consumer groups: `epic-ui` (API), `epic-ui.fake-db-agent` (mock agent), `svt.db-agent.request` (the DB agent). Run
only one DB agent on a broker, the mock or `svt-db-agent-next`. Their groups are different, so each of them receives
each request and each of them sends a reply.

## 9. Build & test

- Angular build: `@angular-devkit/build-angular:application` → `dist/apps/epic-measure-ui`.
  Production swaps `environment.ts` → `environment.prod.ts`.
- API and mock DB agent build: `webpack-cli` via `nx:run-commands`. The DB agent (`../DbAgentNext`) has its own
  build, tests and image, outside this workspace.
- BFF e2e: `npm run e2e::api` — HTTP → Kafka → the DB agent (`../DbAgentNext`) → PostgreSQL
  (`apps/epic-measure-api/test-e2e/README.md`).
- Tests: Vitest, jsdom environment, `@analogjs/vite-plugin-angular` for Angular compilation.
  One root `vitest.config.ts` + `test-setup.ts` covers the whole workspace — libs do **not**
  carry their own config. `npm test` runs everything in a single process; `nx test <project>`
  and `npm run test::affected` scope it per project. Coverage is thin today.
- Husky + lint-staged run on commit; `npm run pre-pull-request` is the gate before a PR.

CI/CD, release flow and the deploy workflows are documented in [../README.md](../README.md).

## 10. Authentication

The users and their roles are a table of the DB agent (`SvtUser`). The BFF logs people in against it; the browser
never sees a password hash, and keeps no user. Decisions: `../Documentation/decisions/2026-11-users-and-roles.md`.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as BFF
    participant D as DB agent

    B->>A: POST /api/auth/login (login, password)
    A->>D: GetUserCredentials (login), no svt_userId
    D-->>A: the user and the password hash
    A->>A: verifyEpicPassword
    A-->>B: the user + cookie svt_session (HttpOnly)
    B->>A: GET /api/wafers (cookie)
    A->>A: EpicAuthGuard: token → user 42 (cache 30 s)
    A->>D: GetAllWafers, header svt_userId = 42
```

| Piece | Where | What |
|---|---|---|
| Routes | `apps/epic-measure-api/src/modules/auth/controllers` | `POST /api/auth/login` (public: `200` + cookie, `401` with one text for every cause, `429` after 5 failed log-ins of a login within 5 minutes, for 60 s), `POST /api/auth/logout` (public, `204`, clears the cookie), `GET /api/auth/me`, `POST /api/auth/password` (the own password: `204`; the current password is checked like a log-in of the user's login, under the same limit, and a wrong one is `400` and a counted failure; the session stays valid). Each attempt takes a slot of its login before any work: the failures of the last 5 minutes and the attempts that run now may not reach 5 together, beyond that `429` at once (no hash check, no Kafka request, `Retry-After: 10`). A failed attempt becomes a counted failure, a success clears the failures, an attempt without an answer gives its slot back (`EpicAuthLoginThrottleService`). At most 8 attempts run at the same time over every login (`MAX_RUNNING`): beyond that, `429` at once too (`Retry-After: 10`), so a flood of different logins cannot queue hash checks. |
| Password hash | `libs/epic/core/src/auth` | `hashEpicPassword` / `verifyEpicPassword`: scrypt, `scrypt$N$r$p$<salt>$<key>`. Only the BFF hashes and checks; a plain password is not logged, not sent, not returned. `npm run auth:hash-password` prints the hash for the first Admin (`../Environment/README.md`). The hash itself travels on Kafka (the reply of `GetUserCredentials`, the requests `CreateUser` and `UpdateUserPassword`) and stays in the topics until the broker deletes old records: access to the broker and to Kafka UI stays limited to the team. |
| Forged requests | `src/common/http/epic-json-body-only.middleware.ts` | The cookie is `SameSite=Strict`, and a `POST`, `PUT`, `PATCH` or `DELETE` with a body that is not `application/json` gets `415` before any parser, guard or Kafka request. A page of the same site (another port of the host counts: dev and prod share one) cannot post a plain HTML form with the Admin's cookie (ticket 396). |
| Session | `EpicAuthSessionService` | A JWT (HS256 only, `{ sub: "<user id>", login: "<login>" }`, the id as a strict decimal string, the login not empty) in the cookie `SVT_UI_AUTH_COOKIE_NAME` (`svt_session`; `svt_session_dev` on the dev server, which shares its host with prod): `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` when `SVT_UI_AUTH_COOKIE_SECURE=true`. Lifetime `SVT_UI_AUTH_SESSION_HOURS` (12). Key `SVT_UI_AUTH_SECRET` (32 characters at least, spaces around it not counted; one per environment; the BFF does not start without it, and refuses a `DEVELOPMENT-ONLY-` value when `NODE_ENV=production`). No session store: a token stays valid until it expires, also after a log-out. |
| Guard | `EpicAuthGuard` (`APP_GUARD`) | Every HTTP route needs a valid session of an active user whose login is the login of the token (after a reset of the database, the same id can belong to another person) unless it is marked `@EpicPublic()` (the log-in, the log-out, `/api/health`). The user is read with `GetAllUsers` through a cache of `SVT_UI_AUTH_USER_CACHE_SECONDS` (30 s): a user switched off by hand in the database loses access within that time, and after a reset of the database while the BFF runs a token of the old user of an id can pass for that time; a change on the users page drops the user from the cache, so it counts from the user's next request (a log-in that read the user before the change does not put it back: `EpicAuthUserCacheService.mark`). `@EpicRoles(SvtUserRole.X)` needs that role or a higher one (`403`); the user management (Admin) and the change of a WP project (`PUT /api/wp-projects/:id`, Expert) use it. `@EpicCurrentUser()` is the user of the request. Swagger (`/api/swagger`, `-json`, `-yaml`) is outside the controllers and stays open. |
| No reply | `EpicAuthUsersService` | The requests of the log-in, the guard and the own password time out after 10 s (`EpicAuthSvc.DB_AGENT_TIMEOUT_MS`): `503` with a plain text. A timeout is not a failed log-in (the count stays), and a guard read that timed out is not kept in the cache. The other services have no timeout, the user management included. |
| User management | `apps/epic-measure-api/src/modules/users` | `GET /api/users` (`200`, every user in ascending order of id), `POST /api/users` (`201`), `PATCH /api/users/:id` (`200`: name, role, `isActive`), `POST /api/users/:id/password` (`201`, without the current password). An Admin only (`@EpicRoles(SvtUserRole.Admin)` on the controller): another role `403`. The BFF trims the login and puts it in lower case, checks the password (8 to 128 characters, `SVT_USER_PASSWORD_*_LENGTH` of `svt-ts-types`) and sends only its hash; the DB agent checks the login rule, refuses a login that exists and keeps one active Admin (`400` with its text). After a change of a user, the user is dropped from the guard's cache: a new role or a switch-off counts from the user's next request. No route returns a hash or deletes a user. The request log of the topic (`EpicWafersController.handleDbRequest`) prints a `passwordHash` as `[redacted]` (`redactEpicKafkaSecrets`). |
| WebSocket | `modules/iv-mnt/iv-mnt.gateway.ts` | No HTTP guard: `handleConnection` checks the same cookie and closes the socket (code 4401) without a valid session. |
| Request context | `apps/epic-measure-api/src/common/request-context` | `AsyncLocalStorage`: `epicRequestContextMiddleware` opens one per request, the guard writes the user id. |
| Header | `sendEpicDbAgentRequest()` | Every Kafka request of a logged-in user carries `svt_userId`; without a user (the log-in, the guard's own read) the record has no header at all. The record is made when the service method is called, and the reply is delivered in the context of the request: a request sent while reacting to a reply (`switchMap`) carries the user of the request that started the chain. The DB agent stores this user on the history rows of a move, a load or an install and on a created test, and the replies name it (`userId` / `userName`, `createdByUserId` / `createdByUserName`). The mock DB agent reads the header only for those rows, and checks nothing. |
| SPA | `libs/epic-ui/common/auth`, `libs/epic-ui/api/main/src/auth` | `EpicAuthService` keeps the user in memory only: `login` calls the BFF, `authorize` asks `GET /api/auth/me` once, `logout` calls the BFF and reloads (when the BFF does not answer, the user stays logged in and the page shows an error). `epicAuthInterceptor`: a `401` of another `/api` request clears the user and goes to `/auth/login`. The users of the code, the hash in the browser and the `localStorage` key `epic.user` are gone. The user menu has "Change password" (`EpicAuthPasswordChangeDialogService`). The users page is `/admin/users` (`epic-ui/shared/users`), behind `AppRoleGuard` and the tab "Users" (`minimumRole: Admin` in `EPIC_ADMIN_NAV_TABS`), both for an Admin only; the own row cannot be switched off and its role cannot be changed. |
| Role helpers | `libs/epic-ui/common/auth` | What the SPA shows by role, always for a minimum role, following the logged-in user: the pipe `epicHasRole` (`EpicAuthHasRolePipe`) in a template, `@if ('Admin' | epicHasRole) { … } @else { … }` or a binding such as `[disabled]="!('Expert' | epicHasRole)"` (impure: it reads the user as a signal, so the template follows a log-in, a log-out or a new own role, also with `OnPush`); `EpicAuthRoles.filterByRole(items, user)` for a list of tabs or menu entries, whose restricted items carry `minimumRole`; `EpicAuthService.hasRole(minimum)` / `hasRole$(minimum)` and `EpicAuthRoles.hasRole(user, minimum)` in code. A role is the enum or its text (`'Admin'`). `AppRoleGuard` uses the same check. They only hide: the BFF refuses (`@EpicRoles`, `403`). |
| Mock mode | `EpicAuthApiClientMock`, `EpicUsersApiClientMock` | The users `admin`, `developer`, `expert`, `user`; any password that is not empty, also as the current password of "Change password". The mock user is kept in `localStorage` (`epic.mockAuth.login`) so that a reload keeps it. The users page starts with the same four users, on a list in memory, with the duplicate-login and the last-Admin answers of the BFF. |
| Mock DB agent | `apps/epic-db-agent` | The five user messages on a list in memory: the same four logins, each with the password equal to the login (`admin` / `admin`). Laptop only. |

Roles: `User` < `Expert` < `Developer` < `Admin` (`isSvtUserRoleAtLeast` of `svt-ts-types`; in the SPA through the
role helpers above). The only role rule is the user management (ticket 396): `/api/users` and the page
`/admin/users` for an Admin; the other pages stay open to every logged-in user (D13). The login rule (`isSvtUserLogin`, `normalizeSvtUserLogin`) is in
`svt-ts-types` too: a log-in with a login that breaks it is an unknown login, without a Kafka request.

**Known limit: the lock of a login.** Anybody who knows a login can keep it locked: five wrong attempts a minute
answer `429` to the real user too. The lock is per login, on purpose (a lock per address would not stop an attacker
with many addresses); accepted for now.

**Known limit: the 8 attempts over every login.** A flood of log-ins with different logins (some tens of requests a
second) keeps the 8 slots taken: a real user then gets `429` too, at the log-in and at `POST /api/auth/password`. The
BFF stays responsive, and a retry succeeds when a slot is free. A slot is also held while the BFF waits for the DB
agent (10 s at most): when the agent does not answer, a ninth attempt at the same time gets `429`, not `503`.
Accepted for now, as the lock is (no limit per address).

## 11. The WP agent

The BFF's second Kafka service (ticket [#435](https://github.com/SVT-WP2/SVTSW/issues/435), decision A18 of
[the plan](../../Documentation/decisions/2026-11-wp-agent-next-poc.md)): the agents of the wafer probers,
WPAgentNext ([`../WPAgentNext`](../../WPAgentNext/README.md)), one per machine, a proof of concept. The contract is
[`svt.wp-agent-next.kafka.yaml`](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml); what the agent does for each
message is in [`../WPAgentNext/docs/messages.md`](../../WPAgentNext/docs/messages.md). The mock agent
([`../WPAgentNext/docs/mock.md`](../../WPAgentNext/docs/mock.md), `npm run start:mock`) answers the whole contract
with a simulated machine: the BFF is built and tried against it.

```mermaid
flowchart LR
    B["Browser"] -->|"HTTP /api/wp-agent/machines/:name/…"| A["BFF<br/>module wp-agent"]
    A -->|"svt.wp-agent-next.request<br/>(svt_userId)"| K(["Kafka"])
    K -->|".request.reply"| A
    W["WP agent of the machine<br/>(or its mock)"] <--> K
    W -->|"svt.wp-agent-next.state<br/>every change, every 5 s"| K
    K -->|"state events"| A
    A -.->|"Server-Sent Events<br/>GET …/events"| B
```

The module is `apps/epic-measure-api/src/modules/wp-agent`:

| Piece | What |
|---|---|
| `EpicWpAgentMachinesController` | the routes below; `:wpMachineName` through `EpicWpAgentMachineNamePipe` |
| `EpicWpAgentService` | what the routes do: the waits, "online", the stream |
| `EpicWpAgentKafkaService` | the requests: one `ClientKafka`, client and group `epic-ui.wp-agent` (NestJS adds `-client`), replies on `svt.wp-agent-next.request.reply`; every request goes through `sendEpicKafkaRequest` with the rxjs `timeout` |
| `EpicWpAgentStateService` | the consumer of `svt.wp-agent-next.state` (kafkajs directly) and the last state of each machine |
| `models/` | the waits (`EpicWpAgentSettings`, token `EpicWpAgentSvc.SETTINGS`), the texts, the status table (`epicWpAgentReplyError`), the check of the machine name |
| `testing/` | a whole state document, a session, a setup and a reply for the specs (unit and e2e) |

The request and response types are in `../Shared/svt-ts-types/main/src/wp-agent/` (`requests/`, `responses/`,
`rules/`), the DTO classes in `libs/epic/entities/src/wp-agent/`. The Kafka types (`SvtWpAgentNextKafka` of
`svt-ts-types/kafka`) are for the BFF only, never for Angular code.

### The routes

All under `/api/wp-agent/machines/:wpMachineName`. `:wpMachineName` is the `name` of the machine's record,
URL-encoded by the caller (`CERN%20WP`); the BFF trims it and refuses one that is empty then, or longer than 100
characters (`400`). The agent compares the name without case.

| Route | Sends | Waits | Answers |
|---|---|---|---|
| `GET .../state` | `GetState`, only when no state of the machine arrived in the last 15 s | 3 s | `200 { online, receivedAt, state }` (`EpicWpAgentMachineState`); with no state and no reply: `online: false`, and the last state the BFF has, or `null` |
| `GET .../events` | nothing | | the stream (below) |
| `GET .../commands` | `GetCommands` | 3 s | `200 { toolVersion, commands }` |
| `POST .../commands` | `ExecuteCommand` with `{ command, params?, requestId }` | 20 s | `200 { requestId, pending: false, command, result, warnings }`; no reply in 20 s: `202 { requestId, pending: true }`; the agent not online: `503` at once, nothing sent |
| `POST .../session` | `OpenSession`, or `TakeOverSession` when the body has `takeOver: true` | 10 s | `200 { session }` |
| `DELETE .../session` | `CloseSession` | 10 s | `200 { session }` (as it was closed) |
| `PUT .../loaded-wafer` | `SetLoadedWafer` `{ waferId, orientation }` | 10 s | `200 { setup, alignment }` |
| `PUT .../installed-probe-card` | `SetInstalledProbeCard` `{ probeCardId, orientation }` | 10 s | `200 { setup }` |
| `POST .../functions/<route>` | the function as its own message (below) | 20 s | as `POST commands`: `200 { requestId, pending: false, result, warnings }`, `202 { requestId, pending: true }`, `503` at once while the agent is not online |

- Every route needs a session; none has `@EpicRoles`: the agent checks the role (A9). The guard puts the user into
  `svt_userId` of each request.
- The bodies are checked for their shape only (types, `requestId` 1 to 64 characters of `A-Z a-z 0-9 . _ -`, the
  same rule as the agent); the agent checks the values and answers with its own texts. Every member keeps the value
  of the JSON (`TransformKeepPlainValue`): `"24"` is no wafer id.
- `POST commands` takes `requestId` from the body, or makes a UUID, and sends it in `data.requestId`. A command that
  takes longer than 20 s answers `202` with that `requestId`; its result arrives in `lastResult` of the state with the
  same `requestId` and its warnings. The body has `pending`, so the API client of the page can tell `200` and `202`
  apart without the status.
- A raw command (`ExecuteCommand`) needs at least `Expert` (#464): the agent refuses it below its level (`403`), and
  `Initialize` or `Disconnect` as any unknown command (`404 Unknown command: <name>`). Connecting is the function
  `Connect` (below).
- **The functions** (#463): one route per function of the agent (#462, `EPIC_WP_AGENT_FUNCTIONS` of `svt-ts-types`),
  `POST .../functions/<route>` (`EPIC_WP_AGENT_FUNCTION_ROUTES`), each sent as its own message type with the keys of the
  body that are the function's, `requestId` (of the body or a new UUID) and the user in `svt_userId`. No route carries a
  `sessionId` (the page is a manual client, #459; the global pipe drops a key that the DTO does not have), and none has
  a role rule: the agent checks the role. They answer as `POST commands` does (the same wait, `202`, `503` while not
  online); the result of a `202` arrives in `lastResult` with the name of the function as `command`.

  | Route | Function | Body (`svt-ts-types`) |
  |---|---|---|
  | `connect` | `Connect` | `{ force?, requestId? }` (`EpicWpAgentConnectRequest`) |
  | `disconnect` | `Disconnect` | `{ requestId? }` (`EpicWpAgentFunctionRequest`) |
  | `move-chuck-to-separation` | `MoveChuckToSeparation` | `{ requestId? }` |
  | `move-chuck-to-off-axis` | `MoveChuckToOffAxis` | `{ requestId? }` |
  | `move-chuck-to-safe-position` | `MoveChuckToSafePosition` | `{ requestId? }` |
  | `align-loaded-wafer` | `AlignLoadedWafer` | `{ wpProjectId, requestId? }` (`EpicWpAgentAlignLoadedWaferRequest`) |
  | `move-chuck-to-probing-area` | `MoveChuckToProbingArea` | `{ requestId? }` |
  | `move-to-die` | `MoveToDie` | `{ col, row, requestId? }` or `{ label, requestId? }` (`EpicWpAgentMoveToDieRequest`) |
  | `contact` | `Contact` | `{ requestId? }` |

  The BFF checks the shape only: `force` a boolean, `wpProjectId` an integer (required), `col` and `row` integers and
  `label` a text when they are there (`null` is none of them: the contract has no `null` for these keys, so `400`),
  `requestId` by its rule. Whether the body is one of the two of `MoveToDie`, and every value, is the agent's to check,
  with its texts.
- No reply in time on the other routes: `503 The WP agent of <name> does not answer`. The wait ends with the rxjs
  `timeout`: the unsubscription removes the pending request from the `ClientKafka`, and a reply that comes later is
  dropped. A request for a machine with no running agent gets no reply at all, so every request has a wait.
- **Online** means: a state of the machine reached the BFF in the last 15 s, a state event or the reply of
  `GetState` (the agent sends one every 5 s). It means the same on every route.

### The answers of the agent

A reply that is not a `Success` becomes the usual error body of the BFF (`{ statusCode, message, error }`) with the
agent's `error.message` as its message (`epicWpAgentReplyError`; `processKafkaReplyError` stays the DB agent's):

| Status of the agent | HTTP |
|---|---|
| `Success` | 200, with `data` |
| `BadRequest` | 400 |
| `Unauthorized` | **403**: "the user of the header is not known to the agent"; the browser's user is logged in, and the interceptor of the UI sends every 401 to the log-in page |
| `Forbidden` | 403 |
| `NotFound` | 404 |
| `Conflict` | 409 |
| `Locked` | 423 |
| `Unavailable` | 503 |
| `UnexpectedError`, anything else, a reply that is no envelope | 500 |

### The state events

`EpicWpAgentStateService` reads `svt.wp-agent-next.state` with a kafkajs consumer:

- **Its group is new at every start of the BFF** (`epic-ui.wp-agent-state.<8 hex>`), with no stored offsets
  (`autoCommit: false`) and `fromBeginning: false`: after a restart the BFF replays no old states. Every BFF gets
  every event.
- It starts in the background: it never delays or fails the start of the app, and the BFF runs with no agent and no
  events. A start that failed, or a crash that kafkajs does not restart itself, is tried again every 5 s (said once in
  the log). It leaves its group in `onModuleDestroy`.
- It keeps the last state of each machine (by the name trimmed, in lower case) with the time it arrived, and gives
  each one to the streams. The reply of a `GetState` is kept the same way. A state of the same run of the agent
  (`agent.startedAt`) that is older than the one kept is not kept: a lower `seq` (a reply that an event overtook), or
  the same `seq` with an earlier `sentAt` (an event that came after the reply of `GetState` made after it: the reply
  has the `seq` of the last event and `sentAt` of its own moment). So a stream never goes back to an older state.
- A record that cannot be read (not JSON, not a `WpMachineState` event, no machine name, `seq` or `sentAt`) is logged
  and dropped.
- The last state event of an agent instance that stops can come after the stop of its tool, up to about 35 s after the
  stop began; a standby instance of the same machine may have sent its own events by then, so for up to one period the
  BFF can show the old instance's last state (#429).

### The stream

`GET /api/wp-agent/machines/:wpMachineName/events` (NestJS `@Sse`), what the page (#436) builds its client on:

- **The first event** is the state the BFF has now, as `GET .../state` answers it but without asking the agent.
- **Then every state** of the machine, as `{ online: true, receivedAt, state }`.
- **When 15 s pass with none** after an online one: one `{ online: false, receivedAt, state }` with the last state.
  The next state makes it online again.
- **Every 15 s a keep-alive**: an event of the type `ping` whose data is its time, `{"at":"<ISO time>"}`
  (`EPIC_WP_AGENT_EVENTS_PING` and `EpicWpAgentEventsPing` of `svt-ts-types`), so that a proxy does not end a quiet
  stream (NestJS can write only event fields, not a comment line). It has data so that a browser dispatches it (an
  `EventSource` drops an event without data): the page counts it as a sign of life, and tells a quiet stream (the agent
  offline) from a dead one (the owner's decision of 2026-12-01, in #437; until then the ping had no data).
- A state is an event **without a type**, so the `onmessage` of an `EventSource` gets it; its data is the JSON of an
  `EpicWpAgentMachineState`. NestJS gives every event an `id` (1, 2, … per stream); the BFF ignores `Last-Event-ID`:
  after a reconnect the first event is again the state now.

On the wire (a state, then a ping):

```
id: 1
data: {"online":true,"receivedAt":"2026-12-02T14:02:31.130Z","state":{"wpMachineName":"CERN WP","seq":1042,…}}

event: ping
id: 2
data: {"at":"2026-12-02T14:02:45.000Z"}

```

- NestJS sets `Content-Type: text/event-stream`, `Cache-Control: private, no-cache, no-store, must-revalidate,
  max-age=0, no-transform`, `Connection: keep-alive` and `X-Accel-Buffering: no` itself. The Observable of the route
  never errors (NestJS would write an event `error` and end the response); it ends when the BFF stops.
- The session cookie is checked when the stream opens (the global guard): without a valid session the answer is a
  `401` with a JSON body, which an `EventSource` treats as a failed connection that it does not open again. **A
  stream that is open when the session ends stays open** until the browser closes it; accepted for the PoC.
- Closing the stream (the tab, `EventSource.close()`) ends the subscription: no timer and no listener stays.
- While the stream is down, the page asks for the state every 2 s (A18, #436).
- **nginx** (`docker/nginx.conf.template`): the events route has a `location` of its own, with no buffering,
  HTTP/1.1 to the BFF, no `Connection: upgrade` and a read timeout of one hour; the ping every 15 s keeps it alive.
  The dev proxy of `npm start` (`apps/epic-measure-ui/proxy.conf.json`) passes the events as they come.

### When the DB agent is away

Every route of the BFF passes the log-in guard, which reads the user from the DB agent and keeps it for 30 s
(§10). So when the DB agent is away, the routes of this module answer for about 30 s more and then `503`
(`The user database does not answer`), although the WP agent itself would still run commands inside an open
session. **A stream that is open stays open**, and its states keep coming: the owner's decision of 2026-12-01 (#435),
not only a limit of the PoC. Opening a stream, or opening it again after it dropped, passes the guard, so it needs the
DB agent once the user's 30 s in the cache are over. Letting the routes of this module work without the DB agent
would be a change of the guard, a ticket of its own.

### The page of a machine

`/wp-machines/details/:wpMachineId` (tickets [#436](https://github.com/SVT-WP2/SVTSW/issues/436),
[#437](https://github.com/SVT-WP2/SVTSW/issues/437) and [#463](https://github.com/SVT-WP2/SVTSW/issues/463)), reached by
the arrow "Details" of the card of a machine on `/wp-machines/list`, behind the same guard as the list. It shows the live
state of the machine as its agent sees it, its session, the functions of the agent, every command of the agent with its
form (for `Expert` and higher), the activity of this visit, and it records the loaded wafer and the installed probe card.

| Piece | Where | What |
|---|---|---|
| Page | `apps/epic-measure-ui/src/modules/wp-machines/pages/wp-machine-details/` | thin: provides the facade, reads `:wpMachineId`, wires the components, asks before a take-over and before the commands that need it, opens the setup dialog |
| Facade | `EpicWpMachineAgentFacade`, `epic-ui/shared/wp` (`services/`) | Pattern D of [§6](#state-management): the record, the state, the stream, the command list, the session calls, `execute`, `recordSetup`, the commands of this visit (`activity`) |
| Rules | `EpicWpMachineAgent`, `EpicWpMachineAgentView`, `EpicWpMachineFunctions`, `EpicWpMachineCommands`, `EpicWpMachineCommandForm`, `EpicWpMachineActivityView`, `EpicWpMachineSetupDialog`, `EpicWpMachineAlignDialog` (`models/`) | pure functions: why a function, a command or a setup change cannot run, the hints, the confirmation, the form of a command and its parameters, the die of **To a die**, the projects that fit the loaded wafer, the activity, the notice of a lost session, the end of a `202`, every text and button of the components |
| Components | `epic-wp-machine-agent-header`, `-session`, `-state`, `-functions`, `-commands`, `-command-form`, `-activity` (`components/`) | standalone, inputs and outputs only; they do not inject the facade |
| Dialogs | `EpicWpMachineTakeOverDialogService`, `EpicWpMachineCommandConfirmDialogService`, `EpicWpMachineSetupDialogService`, `EpicWpMachineAlignDialogService` | ask before a take-over (naming the user who holds the machine) and before a command or `Contact` (naming it), all as text; record the loaded wafer or the installed probe card; pick the WP project of the alignment |
| Clients | `EpicWpAgentApiClient` (one method per route; `runFunction(name, fn, body)` for the nine of the functions), `EpicWpAgentEventsClient` (the stream), `epic-ui/api` (`wp-agent/`) | the machine name URL-encoded |
| Mock twins | `EpicWpAgentApiClientMock`, `EpicWpAgentEventsClientMock`, `EpicWpAgentMockAgents`, `epic-ui/api/__mock__` | a small agent in memory for "Use Mock Data" |

**The stream on the Angular side.** `EpicWpAgentEventsClient.connect(name)` wraps the browser's `EventSource` (made by
the token `EPIC_WP_AGENT_EVENT_SOURCE_FACTORY`, so that a spec gives a fake one). It gives each state (the data of an
event without a type) and a status, `open` or `down`. The `EventSource` and its timer run outside the Angular zone,
and every value is given inside it: the app is zone-based, and a value outside the zone would not update the page.
After a short break the browser connects again by itself; when it gives up (its state is closed: a `401`, the `502`
of a proxy while the BFF is down), the client opens a new `EventSource` after 5 s. **A stream that gives no event for
30 s counts as dead** (`down`) and is opened again at once: the dev server of `npm run start::ui` keeps the browser's
request open after the BFF behind it ended, and then no error ever comes. The keep-alive of the BFF (`ping`, every
15 s) counts as an event: the client listens to it and gives the page nothing for it, so a stream that is only quiet
while the agent is offline stays open, and only a dead one is opened again. Unsubscribing closes it.

**The data of the page.**

- At the start: `GET /api/wp-machines/:id` (an unknown id shows the usual error block), then `GET .../state`, then the
  stream; the command list (`GET .../commands`) at the same time.
- While the stream is down, `GET .../state` every 2 s, and the header says "No live stream: the page reads the state
  every 2 s"; when it is open again, the polling stops. A `401` of any call is the interceptor's (the log-in page):
  while the stream is down, the next `GET state` shows whether the session of the browser ended.
- A state older than the one shown (the same run of the agent, a lower `seq` or the same `seq` sent earlier) is
  dropped, as the BFF does: the page never goes back.
- The command list is read again when `tool.version` or `tool.startedAt` changes. While it cannot be read, the page
  says so and tries again with the next new state document.
- The agent offline (`online: false`, no state for 15 s): a banner "The agent of <name> is not running", and every
  button that sends something is disabled.
- `connection.lastError` is shown whenever the agent has one: why the connection ended or could not be made while not
  connected, and `The machine does not answer since <time>` while connected (a read of the agent's own with no reply
  for 30 s).
- The loaded wafer and the probe card of the state are read by id (`GET /api/wafers/:id`, `GET /api/wp-probe-cards/:id`)
  for their serial number and name. Times are shown as the grids show them (`DD.MM.YY - HH:mm:ss`, local time).

**What the page sends.**

- **The page is a manual client** (#459): it opens its sessions with the process `Manual` (`SESSION_PROCESS`), which
  every client of the same user shares (two tabs work in one session), and sends no `sessionId`. A session of my user
  with another process belongs to a program (a measurement) and is exclusive: the agent refuses the page's requests in
  it. So **mine** (`isMySession`, `heldByMe`) is a session of my user with the process `Manual`; a session of my user
  with another process (`isMyOtherProcess`) is the kind `myProcess` of the session panel: "Your process <process> holds
  the machine since <time>", no **Release**, **Take over** for every role (disabled while the agent is offline or a
  command runs), and every command or setup change that needs a session is disabled with "Held by your process
  <process>" (`heldText`). The facade counts it in `heldByOther`.
- **Take control** (`POST session`, process `Manual`), **Release** (`DELETE session`), **Take over** (`POST session`
  with `takeOver: true`, after the dialog: for `Expert` and higher when another user holds the machine, for every role
  when it is a process of my own user, `canTakeOver(me, session)`; the dialog then names the process and says that its
  next command is refused). The new state comes with the stream; the facade does not guess it.
- **`runFunction(fn, body)`** (#463: **Connect**, **Reconnect** with `force`, **Disconnect** of the header, and the
  functions panel) works as `execute` below, with the function's route and the name of the function in the activity.
  The page knows each function from the table of the functions: it needs no command list for them.
- **`execute(command, params)`** (Read now and the commands panel):
  when the command needs a session (`session` in its `requires`) and nobody holds the machine, it takes control
  first; when another user (or a process of my user) holds it, it stops with "Held by <name>" ("Held by your process
  <process>") and never takes over by itself. Then
  `POST commands` with a new `requestId` (`crypto.randomUUID`, or one made from `crypto.getRandomValues` where
  `randomUUID` is missing: a page served over plain HTTP from a host name is no secure context). `200`: the result
  and its warnings. `202`: the entry waits for the `lastResult` of a later state with its `requestId`, and ends as
  "Result not known: check the state" when a newer state has neither its `operation` nor its `lastResult`. Nothing is
  retried.
- **Why a function cannot run** (`EpicWpMachineAgent.whyFunctionCannotRun`) is the rule of a command below, with the
  level and the `requires` of the function's row of `EPIC_WP_AGENT_FUNCTIONS`: one rule, the same texts.
- **Why a command cannot run** (`EpicWpMachineAgent.whyCommandCannotRun`) is the first reason in the order of the
  agent's checks ("Requirements" of the contract): the agent offline, the role below the level, held by another user
  or by a process of my user (`session`), then `toolRunning` and `idle` of `unmet`, an old WPAgent (`noOldAgent`),
  then `connected`, `waferLoaded`, `aligned` of `unmet`. No open session is not a reason; `machineRecord` and a key
  the page does not know are left to the agent. A disabled button has the reason as its tooltip; a command of the panel shows it as
  text next to it too.
- A failed call is returned to the caller with the text of the BFF (`toEpicApiErrorMessage`), and shown as a toast
  (the setup calls: in their dialog).
- When my session ends without me, the page says so once, comparing the sessions of two states one after the other:
  "<name> took over the machine", "Your process <process> took over the machine" (a session of my user with another
  process replaced my manual one), or "The agent restarted: your session ended" (no session, and `agent.startedAt`
  changed). Only a manual session of mine counts: a session of my process that ends was not the page's.

**The functions panel (#463)** sits above the commands panel and shows the functions that are not in the header, in
three groups: **Load and unload** (**To separation**, **To the off-axis side**, **To the safe position**), **Alignment**
(**Align the wafer**) and **On the wafer** (**To the probing area**, **To a die**, **Contact**). It knows each function
(`EpicWpMachineFunctions.GROUPS`: its label and what it asks for); the level, the `requires` and the hints come from the
table of the functions. The rules:

- A function above the role of the user is not shown: a `User` sees the three moves to load and unload only.
- A function that cannot run is disabled, with its reason next to it (`whyFunctionCannotRun`). No open session is not a
  reason; the page takes control first.
- **The open project**: while `hints` of the state has `openProject` (the copy of the facts says that no project is
  open), each function that needs one shows "No project seems to be open on the machine. The agent reads it again before
  it moves, and refuses the move without one." A hint never disables; the agent refuses the move with its own text.
- **To a die** takes `col` and `row` (whole numbers), or a label, in place; **Move** waits for a whole die.
  **Contact** asks first in the confirm dialog, which names it.
- **Sent once**: a function (and a command) is on its way from the click to its answer, also while the page takes control
  first; meanwhile its button is busy (`facade.sendingFunctions()`, `facade.sending()` for the commands; the header's
  **Connect** and **Reconnect** while `Connect` is, **Disconnect** while `Disconnect` is), and a second request of the
  same one is not sent. A function and a command of one name are two (no command of the list has the name of a function
  since #464); the activity marks an entry that this page sent as a function. **Align** of the dialog sends once, also on a second click while it closes.
- **Align the wafer** opens `EpicWpMachineAlignDialogComponent`: it lists the WP projects of the machine
  (`fetchWpMachineProjects`) whose `waferTypeId` is that of the loaded wafer (`GET /api/wafers/:id` with
  `setup.wafer.id`) and whose `orientation` is `setup.wafer.orientation` (after trimming; no orientation fits nothing),
  each with its name, ASIC family, alignment die and alignment project. A project without a valid alignment die
  (`parseEpicWpDie`) or without an alignment project is listed and cannot be picked; its row says what is missing and
  that the project must be corrected on the projects page. With exactly one project that can be picked, it is picked;
  with none, the dialog says why (no wafer recorded, no orientation, no project of this machine for the wafer type and
  the orientation, or every one must be corrected). **Align** sends `AlignLoadedWafer` with the id and closes at once:
  the alignment takes minutes, so the answer is usually a `202`, and its progress and its result show in the activity
  panel. The agent checks the project again; its refusal is shown as it comes (a toast and the activity).
- The state panel shows the open project of the facts and the project of the recorded alignment ("aligned at <time> for
  the project <projectName> (alignment project <alignmentProject>), die (<col>, <row>)"): the moves on the wafer need
  that project open.

**The commands panel (#437) is built from the command list.** The page knows no single command: it shows what
`GetCommands` lists, in its groups and its order, and decides from `requires`, `hints`, `level`, the state and the
user's role; a new command of the tool appears with no change of the UI. Each row: the name, the summary, the marks
(the level, "moves the chuck", "takes long"), why it cannot run (as text), the warnings of its hints, and **Run**.

**The panel is there for `Expert` and higher only** (#464): a raw command needs at least `Expert`. The level of a command
of the tool is the higher of the tool's level and `Expert`; `RestartTool`, the one command of the agent, is `Developer`.
The list has no `Initialize` and no `Disconnect`: the header sends the functions `Connect` and `Disconnect`. The page
shows the panel through `'Expert' | epicHasRole`: a `User` sees the header, the session, the state, the functions, the
setup and the activity, and no commands panel. An `Expert` sees every command; one of `Developer` is disabled with
"Needs the role Developer". **Read now** of the state panel sends `ShowStatus`, a raw command: the page shows it to
`Expert` and higher only (the input `showReadNow` of the state panel, `'Expert' | epicHasRole`), as the commands panel;
a `User` reads the machine through the state that the agent sends.

The rules of the panel are in `models/`:

- **Hints** (`EpicWpMachineCommands.hintWarningsOf`) never disable: a key that is in `hints` of the command and in
  `hints` of the state is a warning next to **Run** (`separation`, `probingArea`, and a general text for a key the page
  does not know).
- **The form** (`EpicWpMachineCommandForm`): one field per parameter of `params`, in the order given, labelled with the
  name as the tool has it, `description` and the default ("default: 3") under it, never filled in. `string` with
  `choices` a select (an optional one has "default"), `string` a text field, `number` and `integer` a number field
  with `minimum` and `maximum` (`integer` whole numbers only), a required `boolean` a checkbox (always sent), an
  optional one "default", "yes", "no", `object` a text area that must hold a JSON object, and a type the page does not
  know a text field of JSON. An optional field left empty is not sent (the tool uses its default); the values go with
  the types of the schema. The form groups are kept by the panel while the page is open, so a command can be sent
  again with the same values.
- **Confirmation** (`EpicWpMachineCommands.needsConfirmation`): a command with `movesChuck` or `changesMachine` at the
  level `Developer`, and `RestartTool`, get a dialog that names the command; every other command runs at once.
- **While its request is on its way** the row is busy (`facade.sending()`).

**The activity panel** (`EpicWpMachineActivityView`): the command that runs now comes from `operation` of the state
(so also one of another user or another browser), with who sent it, since when and its progress. Below, the commands of
this visit, the newest first (`facade.activity()`, in memory, at most 100): those of this page, and the `lastResult` of
a command that this page did not send, marked with its user id (added once, when a later state brings it; the one in
the first state of the visit is left to the state panel). Each with its time, status, code and message; opened, the
warnings and the whole result as JSON. A `202` entry that ended as "result not known" still takes its `lastResult` when
it comes later. The header's "Your last command" is the last entry of this page.

**The setup** (`recordSetup(kind, { id, orientation })`, `PUT .../loaded-wafer` and `PUT .../installed-probe-card`):
**Change** of the wafer and of the probe card in the state panel opens `EpicWpMachineSetupDialogComponent` through its
dialog service: a select of the wafers by serial number with a text filter (`GET /api/wafers`) or of the probe cards
(`GET /api/wp-probe-cards`), the orientation (`waferMapOrientation`, required with a wafer, optional for a probe card),
**Record**, and **Record as unloaded** / **Record as removed**. It records only: the agent sends nothing to the
machine. Like a command it takes control first; it is disabled with the reason (`EpicWpMachineAgent.whySetupCannotRun`)
while another user holds the machine, a command runs, or the setup is not known. Both need the role `User`
(`SETUP_LEVELS`, the agent's rule since #464). An error of the agent is shown in the dialog, which stays open. After a success the new setup comes with
the stream, the dialog closes, and the facade dispatches `EpicWpMachinesActions.fetchAllRequestAction({ force: true })`
so that the list page does not show the old wafer.

**Mock mode.** The mock twins share one small agent per machine name: `CERN WP` starts free and not connected,
`Prague WP` starts held by "Mock Operator" (a user of no mock log-in), connected, with a wafer and an alignment. Its
commands (`EpicWpAgentMock.getCommands()`): one of each group and of each type of parameter, `OpenProject` (opens a
project), `InitProbing` (records an alignment for the loaded wafer), `MoveChuckRowColumn` (needs it; a new wafer resets
it), `RunPTPA` and `InitProbing` (five seconds, with a progress), `_Wait` (answers `202` after 2 s and ends later), `Echo`
(an `object` parameter and one of a type that the page does not know), `_CloseProject` (closes the project on the
machine), `RestartTool`; an event every 5 s. The levels follow the agent's rule (#464): each command of the tool at least
`Expert`, `RestartTool` `Developer`; the list has no `Initialize` and no `Disconnect`, and a raw one is
`404 Unknown command: <name>`. It checks the role, the session, a running command, the connection (`Not connected to
the machine: connect first (Connect)`), `waferLoaded` and `aligned` (`The loaded wafer is not aligned: align it first
(AlignLoadedWafer)`) with the texts of the agent's mock, `SetInstalledProbeCard` with the role `User`, and the
parameters and the contact check with the tool's texts (`../WPAgentNext/docs/mock.md` is the reference, not this demo).
It answers the nine functions (#463) by the table of the functions and the agent's rules and texts: the keys, the level,
the session and the other checks, the read of the open project before a move (none is open after a connect until an
alignment or `OpenProject` opens one; the mock-only command `_CloseProject` closes it again, as `_Mock closeProject` of
the agent's mock),
the tool's check of the project for `MoveToDie` (a label is refused: the mock has no die maps), and `AlignLoadedWafer`
with the WP projects of the mock projects client and the wafer type of the mock wafers client (a project corrected on the
projects page counts at once): a project that does not fit is refused with the agent's text, a read that fails is the
agent's `503 The DB agent does not answer: …`, and a project that fits answers `202` after 2 s and runs 7 or 9 steps.

### Tests

Unit specs beside the code (a fake `ClientKafka`, a fake kafkajs consumer, fake timers): each route's message, data
and `svt_userId` (each function too), each status, the waits, the `202`, "online", the state service and the stream. The e2e spec
`apps/epic-measure-api/test-e2e/wp-agent` plays a WP agent on the e2e broker (its README says what is not covered).

The page has Vitest specs only: the facade with fake clients and fake timers, the events client with a fake
`EventSource`, the pure rules and texts (the hints, the form of each type of parameter, the activity, the setup, why each
function cannot run in the agent's order, the projects of the alignment), the components in each state (the functions
panel by role), the panels of the page by role (the commands panel for `Expert` and higher), the dialogs, and the mock
twins. A whole state document for
a spec is `EpicWpAgentMock.newState(change)` of `epic-ui/api/__mock__`.

## 12. The agents of the test setups

The BFF's third Kafka service (ticket [#477](https://github.com/SVT-WP2/SVTSW/issues/477) of
[#470](https://github.com/SVT-WP2/SVTSW/issues/470), decisions D1, D2 and D5): the agents of the test setups,
TestProcessingAgent ([`../TestProcessingAgent`](../../TestProcessingAgent/README.md)), one per test setup, a proof of
concept. The contract is [`svt.test-processing-agent.kafka.yaml`](../../Documentation/Kafka/svt.test-processing-agent.kafka.yaml);
what the agent does for each message is in [`../TestProcessingAgent/docs/messages.md`](../../TestProcessingAgent/docs/messages.md).
**The BFF starts no test** since [#490](https://github.com/SVT-WP2/SVTSW/issues/490) (Q7 of
[#471](https://github.com/SVT-WP2/SVTSW/issues/471)): a person asks the Supervisor to run a test (§13), and the
Supervisor sends `StartTest` to the agent when the setup is free. **Abort stays direct** (D17 of #471): the BFF sends
`AbortTest` to the agent, so that a person can stop a measurement also when the Supervisor does not run. A local stack
with two Dummy setups is in
[`../TestProcessingAgent/docs/runtime-and-deployment.md`](../../TestProcessingAgent/docs/runtime-and-deployment.md#two-dummy-setups-on-a-developer-computer).

```mermaid
flowchart LR
    B["Browser"] -->|"HTTP /api/test-processing/…"| A["BFF<br/>module test-processing"]
    A -->|"svt.test-processing-agent.request<br/>(svt_userId)"| K(["Kafka"])
    K -->|".request.reply"| A
    A -->|"svt.db-agent.request<br/>(the setup of a test)"| K
    T["agent of each test setup"] <--> K
    T -->|"svt.test-processing-agent.state<br/>every change, every 5 s"| K
    K -->|"state events of all setups"| A
    A -.->|"Server-Sent Events<br/>GET /api/test-processing/events"| B
```

The module is `apps/epic-measure-api/src/modules/test-processing`, built like the WP agent module (§11):

| Piece | What |
|---|---|
| `EpicTestProcessingController` | the routes below; `:testSetupId` and `:testId` through `EpicTestProcessingIdPipe` |
| `EpicTestProcessingService` | what the routes do: the setup of a test, the waits, "online", the stream |
| `EpicTestProcessingKafkaService` | the requests: one `ClientKafka`, client and group `epic-ui.test-processing` (NestJS adds `-client`), replies on `svt.test-processing-agent.request.reply`; every request goes through `sendEpicKafkaRequest` with the rxjs `timeout`. The same client reads the DB agent (`sendEpicDbAgentRequest`, with a `timeout` too), so it also subscribes to `svt.db-agent.request.reply` |
| `EpicTestProcessingStateService` | the consumer of `svt.test-processing-agent.state` (kafkajs directly) and the last state of each setup |
| `models/` | the waits (`EpicTestProcessingSettings`, token `EpicTestProcessingSvc.SETTINGS`), the texts, the status table (`epicTestProcessingReplyError`), the check of an id |
| `testing/` | a whole state document, a running test, a last test and a reply for the specs (unit and e2e) |

The answer types are in `../Shared/svt-ts-types/main/src/test-processing/responses/` (`EpicTestProcessingSetupState`,
`EpicTestProcessingAbortResult`, `EPIC_TEST_PROCESSING_EVENTS_PING`; the BFF starts no test since #490), next to the state
document of the agent (`EpicTestProcessingState`); the DTO classes in `libs/epic/entities/src/test-processing/`. The
Kafka types (`SvtTestProcessingAgentKafka` of `svt-ts-types/kafka`) are for the BFF only, never for Angular code.

### The routes

| Route | Asks | Waits | Answers |
|---|---|---|---|
| `GET /api/test-processing/setups` | nobody | | `200`, an `EpicTestProcessingSetupState` for every setup whose state the BFF got since its start, online or not, sorted by the setup id; `[]` until the first state event |
| `GET /api/test-processing/setups/:testSetupId/state` | `GetState`, only when no state of the setup arrived in the last 15 s | 3 s | `200 { testSetupId, online, receivedAt, state }`; with no state and no reply: `online: false`, and the last state the BFF has, or `null` |
| `GET /api/test-processing/events` | nobody | | the stream (below) |
| `POST /api/test-processing/tests/:testId/abort` | the setup whose kept state runs the test, else the DB agent for the setup of the test (`404 Test <n> not found`); then `AbortTest` `{ testSetupId, testId }` to its agent | 10 s per read, 10 s for the agent | `200 { testId, testSetupId, phase }` |

There is no route that starts a test (the route `start` of #477 went away in #490): a test is run through the
Supervisor, `POST /api/supervisor/tests/run` (§13).

- `:testSetupId` and `:testId` are integers from 1 to 2147483647, else `400` (`testId must be the id of a test: an
  integer from 1 to 2147483647`). The global `ValidationPipe` makes the text a number first, as on the other routes.
- Every route needs a session; none has `@EpicRoles`: the agent checks the user and its role (`User` or higher for
  `AbortTest`, D5 of #470 and D16 of #469). The guard puts the user into `svt_userId`.
- **The setup of a test** (`abort`): the setup whose kept state has the test in `current` (the one received last, when
  two have it). None: `GetAllSvtTests` with `filter: { ids: [testId] }` (no item: `404 Test <n> not found`), then
  `GetAllSvtTestSetupConfigs` with its `testSetupConfigId`, whose item has `setupId`; its agent then answers `409` when
  the test does not run there. The agent checks everything again (the test, the user); the BFF only needs to know whom
  to ask.
- Before it sends `AbortTest`, the BFF answers `503 No agent serves test setup <id>` at once when no state of that setup
  arrived in the last 15 s: nothing is sent. No reply within the wait: `503 The agent of test setup <id> does not
  answer`. The wait ends with the rxjs `timeout`: the pending request is removed from the `ClientKafka`, and a reply that
  comes later is dropped.
- The run of a test is in the state events: `current.phase` goes `starting`, `running` (with `progress`), `aborting`
  after an abort, `recording`; then `current` is `null` and `last` names the test once its finish is in the DB.
- `AbortTest` answers when the abort is under way: `phase` is `aborting` while the tool ends the test (up to its
  `abortGraceSeconds` plus 5 s), `recording` when the test was cancelled before its tool was ready. A second abort is a
  `200` too; the end is in the state events.
- **Online** means: a state of the setup reached the BFF in the last 15 s, a state event or the reply of `GetState`
  (an active agent sends one every 5 s). It means the same on every route. Whether an agent serves a setup is
  `online`, never `state === null`: the last state stays (with `online: false`) after its agent went away, and `state`
  is `null` only for a setup the BFF never heard of since its start.

### The answers of the agent

A reply that is not a `Success` becomes the usual error body of the BFF (`{ statusCode, message, error }`) with the
agent's `error.message` unchanged (`epicTestProcessingReplyError`), so that a page can show it: every refusal of the
agent says what is wrong and what to do. The table is that of the WP agent (§11):

| Status of the agent | HTTP |
|---|---|
| `Success` | 200, with `data` |
| `BadRequest` | 400 |
| `Unauthorized` | **403**: the browser's user is logged in, and the UI sends every 401 to the log-in page |
| `Forbidden` | 403 (the user is switched off, or its role is below `User`) |
| `NotFound` | 404 |
| `Conflict` | 409 (the test does not run on this setup; for `StartTest`, which the Supervisor sends: started already, no family, a test type that the tool does not have) |
| `Locked` | 423 (`Test setup <id> runs test <n>: wait until it has ended, or abort it`) |
| `Unavailable` | 503 (for `StartTest` also no tool of the family, a tool that cannot run tests, and a folder of the test that exists already: a person corrects them at the setup, #486) |
| `UnexpectedError`, anything else, a reply that is no envelope | 500 |

The steps of each message and their texts are in the contract (`StartTest`, `AbortTest`).

### The state events

`EpicTestProcessingStateService` reads `svt.test-processing-agent.state` as §11 reads the WP agent's:

- **Its group is new at every start of the BFF** (`epic-ui.test-processing-state.<8 hex>`), with no stored offsets
  (`autoCommit: false`) and `fromBeginning: false`: after a restart the BFF replays no old states, and knows no setup
  until the agents send their next event (within 5 s).
- It starts in the background, never delays or fails the start of the app, tries again every 5 s after a start that
  failed or a crash that kafkajs does not restart, and leaves its group in `onModuleDestroy`.
- It keeps the last state of each setup (by `testSetupId`) with the time it arrived. A state of the same run of the agent
  (`agent.startedAt`) that is older than the kept one (a lower `seq`, or the same `seq` with an earlier `sentAt`) is
  dropped; a state of a new run replaces the kept one whatever its `seq`. The reply of a `GetState` is kept the same way.
- A record that cannot be read (not JSON, not a `TestSetupState` event, no `testSetupId` from 1 to 2147483647, no number
  `seq` or no text `sentAt`) is logged and dropped. The rest of the document is the agent's, passed on as it came.
- An active agent sends an event after every change and every 5 s; a standby instance of the same setup sends none. A
  setup whose last event is older than 15 s has no agent now.

### The stream

`GET /api/test-processing/events` (NestJS `@Sse`): **one stream for all setups** (D2), so that a page of tests that
shows tests of several setups opens one stream.

- **The first events**: one for every setup the BFF knows, sorted by the setup id, as `GET .../setups` gives them,
  without asking an agent. When it knows none, nothing of the setups comes until their first state or a ping (the kept
  state of the Supervisor, below, can come first).
- **Then every state** of every setup, as `{ testSetupId, online: true, receivedAt, state }`.
- **When 15 s pass without a state of a setup** after an online one: one `{ testSetupId, online: false, receivedAt,
  state }` with its last state. The timer is per setup: a state of setup B does not reset the timer of setup A. The next
  state of the setup makes it online again.
- **Every 15 s a keep-alive**: an event of the type `ping` whose data is its time, `{"at":"<ISO time>"}`
  (`EPIC_TEST_PROCESSING_EVENTS_PING` and `EpicTestProcessingEventsPing` of `svt-ts-types`), for the same reasons as in
  §11: it keeps a proxy from ending a quiet stream, and a browser dispatches it.
- A state is an event **without a type** (the `onmessage` of an `EventSource`); its data is the JSON of an
  `EpicTestProcessingSetupState`. NestJS gives every event an `id`; the BFF ignores `Last-Event-ID`: after a reconnect
  the first events are again the states now.
- **The state of the Supervisor** travels in this stream too ([#488](https://github.com/SVT-WP2/SVTSW/issues/488), D18
  of #471), as a **named event**: `event: supervisor` (`EPIC_SUPERVISOR_EVENT`), whose data is the JSON of an
  `EpicSupervisorStateReceived` (`{ online, receivedAt, state }`, [§13](#13-the-supervisor)). The kept state of the
  Supervisor, when the BFF has one, comes after the first events of the setups; then every state of the Supervisor as
  it comes (about every 5 s); and one with `online: false` after 15 s without one. The states of the setups have no
  name, so a client that listens only to `onmessage` (the pages of #479) does not see these events; the states of the
  setups and the ping are as before. The module takes them from `EpicSupervisorStateService.stream()` of the module
  `supervisor`, which holds the rule of "offline"; it reads no topic of the Supervisor itself.

On the wire (a state of a running test, a ping, then a state of the Supervisor):

```
id: 1
data: {"testSetupId":1,"online":true,"receivedAt":"2026-12-12T14:02:31.130Z","state":{"testSetupId":1,"seq":212,…,"current":{"testId":11,"phase":"running","progress":{"step":3,"totalSteps":19,"percent":15.8,…}},…}}

event: ping
id: 2
data: {"at":"2026-12-12T14:02:45.000Z"}

event: supervisor
id: 3
data: {"online":true,"receivedAt":"2026-12-12T14:02:46.120Z","state":{"seq":88,"sentAt":"2026-12-12T14:02:46.117Z","supervisor":{…},"db":{…},"queue":{"readAt":…,"waiting":3},"setups":[{"testSetupId":1,…,"phase":"running","testId":11,"waiting":2,"next":[12,13],"hold":null},…]}}

```

- The headers, the `401` of a stream without a session, a stream that stays open when its session ends, and the end of
  the subscription when the browser closes the stream are as in §11. The Observable never errors and ends when the BFF
  stops.
- **nginx** (`docker/nginx.conf.template`): the stream has a `location` of its own,
  `location = /api/test-processing/events` (an exact match, so it wins over the prefix `/api/`), with the settings of the
  stream of a WP agent: no buffering, no cache, HTTP/1.1 to the BFF, an empty `Connection` header, a read timeout of one
  hour, and `proxy_pass` without a URI. The other routes of the module stay under `location /api/`. The dev proxy of
  `npm start` (`apps/epic-measure-ui/proxy.conf.json`) passes the events as they come, with no change. Both were tried
  by hand with a Dummy test (#477): each event came when the agent sent it.

### When the DB agent is away

- Every route passes the log-in guard, which reads the user from the DB agent and keeps it for 30 s (§10): after that,
  `503` (`The user database does not answer`) on every route, the stream when it opens too. **An open stream stays
  open**, and its states keep coming, as in §11.
- `abort` of a test that no kept state runs reads the setup of the test from the DB agent: `503 The DB agent does not
  answer: the test setup of test <n> cannot be found. Try again later` after 10 s. A refusal of the DB agent becomes its
  HTTP error, as on the other routes of the DB agent (`processKafkaReplyError`).
- The agent needs the DB agent too: it answers `AbortTest` `503` when it cannot check the user.
- `GET .../setups`, `GET .../state` and the stream need nothing of the DB agent beyond the guard.

### The pages

Ticket [#479](https://github.com/SVT-WP2/SVTSW/issues/479) (decisions D2 to D7 of #470): **Run** and **Abort** in the
lists of tests, the live progress of a running test in its status cell, the column "Agent" of the test setups and the
panel of the agent on the page of a setup, and the offer of the families in the form of a test type. Built like the page
of a WP machine (§11): a page-scoped facade, pure rules, components with inputs only, and mock twins. **Since #490 Run
and Cancel go through the Supervisor** (§13, "The pages"): this part keeps Abort, the stream and the live state of the
agents.

| Piece | Where | What |
|---|---|---|
| Clients | `EpicTestProcessingApiClient` (`fetchSetups`, `fetchSetupState`, `abortTest`), `EpicTestProcessingEventsClient` (`connect()`: the one stream, with the event `supervisor` of §13), `epic-ui/api` (`test-processing/`) | one method per route; the events client has the rules of §11 (`EventSource` behind the token `EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY`, outside the zone, a new one 5 s after it gave up, dead after 30 s without an event, the `ping` counts and is not passed on); and it is closed while the tab is hidden (`paused`, behind the token `EPIC_TEST_PROCESSING_PAGE_VISIBILITY`), then opened again when the tab is shown: the servers have plain HTTP, and over HTTP/1.1 a browser has 6 connections per host, which a stream in every tab of tests would use up |
| Facade | `EpicTestProcessingFacade`, `epic-ui/shared/svt-tests` (`services/`) | pattern D: `@Injectable()` without `providedIn`, in the `providers` of `/svt-tests`, of `epic-svt-dut-tests-container` (the tests of an ASIC, a chip, a chip block) and of the two pages of the test setups; one instance each, ended with it |
| Rules | `EpicTestProcessingLive` (`epic-ui/shared/svt-tests`, `models/`), `EpicSvtTestsLive` (`epic-ui/shared/svt-test/tests`, `models/`), `EpicSvtTestTypeFamily.offerOf` | pure functions: the map of the states, `runningByTestId`, `lastByTestId`, `changedTestIds`, the texts of the column "Agent" and of the panel; the status cell, Run, Cancel and Abort, the rows to draw again, the read of one row; the offer |
| Components | `epic-svt-tests-list`, `epic-svt-dut-tests-list` (inputs `live`, `canRun`, `selectionContext`; outputs `run$`, `cancel$`, `abort$`, `runSelected$`, `cancelSelected$`), `epic-svt-test-setups-list` (inputs `agentStates`, `agentsKnown`, and the three of the column "Queue" of §13), `epic-svt-test-setup-agent-panel` (inputs `setupState`, `known`), `epic-test-processing-stream-mark`, `epic-svt-test-type-family-fields` (input `offer`) | inputs and outputs only; none reads the stream or injects the facade |
| Dialogs | `EpicSvtTestAbortDialogService.ask(testId)`, `EpicSvtTestCancelDialogService.ask(testId)` | "Abort test <n>?" before an abort, "Cancel test <n>?" before the cancel of a waiting test (#490) |
| Mock twins | `EpicTestProcessingApiClientMock`, `EpicTestProcessingEventsClientMock`, `EpicTestProcessingMockAgents`, `epic-ui/api/__mock__` (`test-processing/`) | pretend agents in the browser (below) |

**The facade.** `connect()` opens the one stream (D2) and keeps a map from a setup id to its
`EpicTestProcessingSetupState`: a state of the same run of an agent that is older than the kept one is dropped (the rule
of the BFF). When the stream opens it reads `GET .../setups` once, and a setup that the BFF does not know any more becomes
offline with its last state. The answer leaves alone a setup that the stream gave while the read was on its way (the
stream is newer: an offline setup stays offline, a new one stays online), and a document said offline is not made online
again by the same document received at the same time. While the stream is not open it reads `GET .../setups` every 5 s:
when it is `down`, `streamDown` makes the lists show a small mark "No live updates" (the lists work as without the
agents, D3); when it is `paused` (a hidden tab) there is no mark, and the reads keep the rows of the tests up to date.
`streamUp` and `streamDown` come from the status of the stream; `statesKnown` is true once a read of the setups answered,
or failed while the stream is open (the stream gave the states before the answer); not at the open itself, which comes
before the states (before, the map may lack a setup whose agent runs). **The state of the Supervisor** comes in the same
stream (the event `supervisor`, §13): the facade keeps the last one in `supervisor`, and next to each read of the setups
(once when the stream opens, every 5 s while it is not) it reads `GET /api/supervisor/state` too, whose answer does not
undo an event that came while it was on its way; `supervisorKnown` is true once a state came or was read, or a read
failed. `EpicSupervisorFacade` builds on these two (§13). The other signals are pure functions of the map:

- `runningByTestId`: each test that an **online** agent shows in `current`, with its setup, phase and progress (an
  offline agent runs nothing now; when two setups name one test, the state received last);
- `lastByTestId`: the test of each `last`, online or not (its finish is in the DB);
- `setups`: every setup the page knows, sorted by id (the pages of #479 read `states`, a map by setup id, to look a
  setup up);
- `sending`: the tests whose `abort` is on its way; a second call of the same test is not sent.

`abort(testId)` calls the BFF and gives back the answer or the text of the refusal; it shows a notice: "Test <n> is
aborting on test setup <m>" (the answer
`aborting`), "Test <n> is cancelled on test setup <m>" (the answer `recording` for a test that the page showed in
`starting`), or "Test <n> has ended on test setup <m>: its outcome is being recorded" (the answer `recording` for a test
that was in `recording` already, or that the page did not show: its outcome may be `SUCCESS` or `ERROR`); a page that
is left before the answer gets "The page was left before the answer came" and no notice. A refusal of the BFF or of the
agent is shown as it is, as an error ("No agent serves test setup <m>",
"Test setup <m> runs test <k>: wait until it has ended, or abort it", ...). The buttons are never disabled for a reason
that only the agent knows (D4).

**`testChanged$`** gives a test id when its record may have changed (`changedTestIds`): a test that appears in a
`current`, whose phase changes, that leaves a `current`, and that appears in a `last` (the agent sets `last` only
after the finish is in the DB, so a read after it sees the result). A new progress in the same phase gives nothing, and
neither does the first state of a setup (the list was read just now).

**The lists of tests.** The page gives the list `live` (`running`, `last` of the facade; `sending` of both facades; and
since #490 `places` and `setups` of `EpicSupervisorFacade`, §13) and `canRun` (`'User' | epicHasRole`, D5; without it
the list has no actions column). The list puts the live view into the context
of its grid (a holder that its cells read) and draws again only the cells of the rows whose live state changed
(`EpicSvtTestsGrid.applyLiveView`): the status and the result of a row at every new progress, and its buttons only when
they may change (an agent starts or stops showing the test, a `last` names it, its request starts or ends), so that a
click on Abort is not lost while the progress changes every second. The label cell of the grids refreshes in place, so
that its tooltip stays open.

- **The status cell** (`EpicSvtTestsLive.statusCellOf`): a row without a result (Pending, Queued or Running in the DB)
  that an agent shows in `current` is "Running 37 %" (the percent when the tool gives one), "Aborting" in the phase
  `aborting` (in the colours of a warning), with the step, the message, the phase and the setup as its tooltip
  (`step 7 of 19: 40 V · phase running · test setup 2`); a test that is Running in the DB and that no agent shows keeps
  the plain "Running"; a row without a result that a `last` names shows the status of that result, and the column
  "Result" its message, until the row is read again. **A row whose finish is in the DB keeps its status**: an agent can
  still show the test in `recording` for up to about 40 s after it wrote the finish, while the process of its tool ends
  (the agent waits 20 s for the tool, then 10 s after `SIGTERM` and 10 s after `SIGKILL`: a test that hung, then was
  aborted). A waiting test is "Queued (3)" with its place in the queue (§13, "The pages").
- **Run** (the play icon) puts a test into the queue of its setup (§13). **Abort** (the stop icon, tooltip "Abort") is
  enabled for a test that is Running in the DB or that an agent shows; it asks "Abort test <n>?" first, and goes to the
  agent directly. For a waiting test the same icon is **Cancel** (§13).
- **The read of one row** (`EpicSvtTestsLive.rowReads`): on `testChanged$`, at most one read of a test a second (the
  first change at once, the last change of a burst at its end), only of a test whose row the list has; the reads of one
  test are sequential, the newest winning (an older answer never comes after a newer one); a read that fails is left out,
  and a test that changed nothing for 30 s frees its group. `/svt-tests` uses the infinite row model: it reads the test with its relations
  (`EpicSvtTestsGridDataSource.fetchRow`, `GET /api/svt-tests/:id`) and sets the data of its row
  (`EpicSvtTestsListComponent.updateRow`); a row that is not loaded is left alone, and the list is not reloaded (the place
  in it would be lost). The list of a device holds every row of the device: `EpicSvtDutTestsDataSource.replaceRow`
  replaces the row in its data, so the statistics follow and no loader covers the list.

**The pages of the test setups.** The list has the column "Agent" (`EpicTestProcessingLive.agentSummaryOf`, D7): "No
agent" (no state seen since the BFF started), "Offline since <time>" (a state seen, no state for 15 s), "Ready: Dummy"
(the families of its tools; a tool that cannot run tests is "Dummy (cannot run tests)" with its error as the tooltip;
an agent that refuses every test, its DB agent not reachable or its setup not in the DB, keeps "Ready" in the colours of
a warning, with the problem as the tooltip), "Runs test <n> (37 %)" (the phase and progress as the tooltip), and "…"
for a setup without a state while the page does not know the states yet (`statesKnown`). The rows of the grid are the
setups of the store: the view of the agents is in the context of the grid, and a state redraws only the cells "Agent"
whose summary changed (`EpicSvtTestSetupsGrid.applyAgents`), never the Details button. A setup with no name shows "(no name)", one without a
location "-". The column "Queue" next to it, and the live card "Queue" of the details page, are the Supervisor's (§13,
"The pages"). The details page has the panel of the agent (`agentPanelOf`): the summary, its version and since when it
runs, the time of its last state, why it refuses every test (the DB agent not reachable, the setup not in the DB), its
tools with their test types, the test in flight with its progress (online only), and the last test with its result (a
message that asks a person to look at the setup in the colour of a warning). No button.

**The form of a test type.** "Family" and "Test type in the tool" offer what the online agents report (D6), as HTML
datalists: the families of all their tools, and the test types of the family typed in the first field. The dialogs
(create and "Edit family") are opened by services outside the providers of a page: the services read
`GET /api/test-processing/setups` once when they open the dialog (`EpicSvtTestTypeFamilyOfferService`) and give the
offer to the form as data. With no agent online there is no offer, and anything can be typed.

**Mock mode.** `EpicTestProcessingMockAgents` holds a pretend agent for each of the setups 1 and 2 of the mock data,
with the Dummy tool (`SelfCheck`, `VoltageSweep`); the setup 3 was seen once and is offline since ten minutes, the
setup 4 never. An agent sends its state at every change and every 5 s. Only the pretend Supervisor of §13 starts a test
(`EpicTestProcessingMockAgents.start`, the mock's own `StartResult`): the agent reads the test (404 `Test <n> is not in
the database: ...`) and checks it with the texts and statuses of the agent (423 for a busy setup; 409 for a test that
ran, a test type without a family, a test type that the tool does not have; 503 for a family that the setup has no tool
of and a tool that cannot run tests, as the agent since #486); then `starting` for 1 s, 10 steps of 1 s with a progress,
`recording`, and the finish `SUCCESS` in the mock tests (`EpicSvtTestsMockDb`, which the mock tests client reads too),
then `last`. `abortTest` does what the BFF does (404 `Test <n> not found`, 503 `No agent serves test setup <m>`), ends a
test that is `starting` at once (`CANCELLED`, "Cancelled before the test started"), one that runs after 1.5 s of
`aborting` (`CANCELLED` with the steps done), and answers 409 for a test that does not run (the mock tests 4, 2001 and
2002 are Running in the "DB", and no pretend agent runs them). A reload of the page starts the mock data again.

### Tests

Unit specs beside the code (a fake `ClientKafka` that answers the agents and the DB agent, a fake kafkajs consumer, fake
timers): the store (a newer state, an older one, a new run, online by time), the routes (the two reads, the `404`, the
`503` with no agent seen, the message and `svt_userId`, each status, the waits), the setup of an abort, the ids, and the
stream (the first events, every state, the timer per setup, the ping, nothing held after the end). The e2e spec
`apps/epic-measure-api/test-e2e/test-processing` plays the agents of the setups on the e2e broker, with the real DB
agent for the setup of a test (its README says what is not covered).

The pages (#479) have Vitest specs only: the clients (each route; the events client with a fake `EventSource`, in the
form of the specs of §11, and its event `supervisor`), the mock twins (a pretend run to `SUCCESS`, two setups at once, an
abort in `starting`, in `running`, again while `aborting`, and in `recording`, the refusals), the facade (the stream, the
polling while it is down and the way back, `statesKnown`, the state of the Supervisor from the stream and the reads,
`abort` with a success and a refusal, the notice of an abort by the phase shown before, a page left before the answer,
`sending`, `testChanged$`), the rules (the map of the states, a
running test, two setups, a stale and an offline state, `last`, which changes are `testChanged`, the texts of the
column "Agent" with "…" and the warning, the panel), the status cell and the two buttons in each status and phase, the
rows drawn again, the cells "Agent" drawn again, the read of one row at most once a second and in order, the panel, the
offer and its fields, and the label cell that refreshes in place.

## 13. The Supervisor

The BFF's fourth Kafka service (ticket [#488](https://github.com/SVT-WP2/SVTSW/issues/488) of
[#471](https://github.com/SVT-WP2/SVTSW/issues/471), decisions D5, D11, D12 and D18): the Supervisor, SVTSupervisor
([`../SVTSupervisor`](../../SVTSupervisor/README.md)), one per installation, the one service that decides when each
test runs, a proof of concept. The contract is [`svt.supervisor.kafka.yaml`](../../Documentation/Kafka/svt.supervisor.kafka.yaml);
what the Supervisor does for each message is in [`../SVTSupervisor/docs/messages.md`](../../SVTSupervisor/docs/messages.md).
The BFF sends `RunTests` and `CancelTests` for the logged-in user, and passes the state of the Supervisor on to the
browser in the stream of the test setups (§12). Since [#490](https://github.com/SVT-WP2/SVTSW/issues/490) the **Run**
and the **Cancel** of the lists of tests go through it ("The pages" below); the UI starts no test itself, and **Abort** of
a running test stays direct to the agent (§12, D17).

```mermaid
flowchart LR
    B["Browser"] -->|"HTTP /api/supervisor/…"| A["BFF<br/>module supervisor"]
    A -->|"svt.supervisor.request<br/>(svt_userId)"| K(["Kafka"])
    K -->|".request.reply"| A
    S["SVTSupervisor<br/>(the active instance)"] <--> K
    S -->|"svt.supervisor.state<br/>every change, every 5 s"| K
    K -->|"state events"| A
    A -.->|"the event supervisor in<br/>GET /api/test-processing/events (§12)"| B
```

The module is `apps/epic-measure-api/src/modules/supervisor`, built like the module of §12:

| Piece | What |
|---|---|
| `EpicSupervisorController` | the routes below; the body of `run` and `cancel` through `EpicSupervisorTestsBodyPipe` |
| `EpicSupervisorService` | what the routes do: the waits, "online", the items of the answer |
| `EpicSupervisorKafkaService` | the requests: one `ClientKafka`, client and group `epic-ui.supervisor` (NestJS adds `-client`), replies on `svt.supervisor.request.reply`; every request goes through `sendEpicKafkaRequest` with the rxjs `timeout`. The module does not ask the DB agent |
| `EpicSupervisorStateService` | the consumer of `svt.supervisor.state` (kafkajs directly), the one kept state, and `stream()`: what the stream of §12 sends as the event `supervisor`. The module exports it, and the module `test-processing` imports the module |
| `models/` | the waits (`EpicSupervisorSettings`, token `EpicSupervisorSvc.SETTINGS`), the texts, the status table (`epicSupervisorReplyError`), the read of the items, the pipe of the body |
| `testing/` | a whole state document, a setup, an item and a reply for the specs (unit and e2e) |

The types of the routes are in `../Shared/svt-ts-types/main/src/supervisor/`: the body in `requests/`
(`EpicSupervisorTestsRequest`), the answers in `responses/` (`EpicSupervisorStateReceived`, `EpicSupervisorTestsResult`,
`EPIC_SUPERVISOR_EVENT`), next to the state document of the Supervisor (`EpicSupervisorState`) and the item of an answer
(`EpicSupervisorTestResult`); the DTO classes in `libs/epic/entities/src/supervisor/`. The Kafka types
(`SvtSupervisorKafka` of `svt-ts-types/kafka`) are for the BFF only, never for Angular code.

### The routes

| Route | Asks | Waits | Answers |
|---|---|---|---|
| `GET /api/supervisor/state` | `GetState`, only when no state of the Supervisor arrived in the last 15 s | 3 s | `200 { online, receivedAt, state }`; with no state and no reply: `online: false`, and the last state the BFF has, or `null` |
| `POST /api/supervisor/tests/run` | `RunTests { testIds }` | 15 s | `200 { items }` |
| `POST /api/supervisor/tests/cancel` | `CancelTests { testIds }` | 30 s | `200 { items }` |

- **The body** of `run` and `cancel` is `{ testIds }`: 1 to 100 different integers from 1 to 2147483647, the values of
  the JSON (a text is no id), and no other key. Else `400` with the list of the `ValidationPipe` (`testIds must be a list
  of 1 to 100 different test ids, each an integer from 1 to 2147483647`, `property <key> should not exist`), before
  anything is sent; the Supervisor checks again. The check is the pipe of the route, not the global one: the global
  `ValidationPipe` drops another key in silence (`whitelist` without `forbidNonWhitelisted`, finding E2E-8 of the e2e
  README). So the body param has the plain type (its metatype is `Object`, which the global pipe leaves as it came), and
  `EpicSupervisorTestsBodyPipe` names the DTO itself (`expectedType`, `forbidNonWhitelisted`, one message per key).
- Every route needs a session; none has `@EpicRoles`: the Supervisor checks the user and its role (`User` or higher for
  `RunTests` and `CancelTests`, D11). The guard puts the user into `svt_userId`; `GetState` ignores it.
- **The answer of `run` and `cancel` is per test** (D12): `items` has one entry per id of the request, in its order,
  `{ testId, outcome, testSetupId, message }`, with `outcome` `queued` (`run`), `cancelled` or `aborting` (`cancel`),
  or `refused` with the message of the Supervisor. **A `200` does not mean that every test was queued or cancelled.**
  The BFF passes the items on as they came (the same objects, their keys in their order); it checks only that it can
  read them (a list of objects, each with a number `testId` and a text `outcome`), else `500 The Supervisor sent a reply
  that the BFF cannot read`. What each outcome means for a page: "For the UI" in
  [`../SVTSupervisor/docs/poc/progress.md`](../../SVTSupervisor/docs/poc/progress.md).
- Before it sends `RunTests` or `CancelTests`, the BFF answers `503 The Supervisor does not run: tests cannot be queued
  or cancelled now` at once when no state of the Supervisor arrived in the last 15 s: nothing is sent. No reply within
  the wait: `503 The Supervisor does not answer`. The wait ends with the rxjs `timeout`: the pending request is removed
  from the `ClientKafka`, and a reply that comes later is dropped. A `CancelTests` may wait for a start and for the
  aborts of the agents (at most about 25 s), so its wait is 30 s.
- **Online** means: a state of the Supervisor reached the BFF in the last 15 s, a state event or the reply of `GetState`
  (the active Supervisor sends one every 5 s). It means the same on every route and in the stream. Whether a Supervisor
  runs is `online`, never `state === null`: the last state stays (with `online: false`) after the Supervisor went away.

### The answers of the Supervisor

A refusal of the whole request becomes the usual error body of the BFF (`{ statusCode, message, error }`) with the
Supervisor's `error.message` unchanged (`epicSupervisorReplyError`), by the table of §12: `BadRequest` 400,
`Unauthorized` **403** (the UI sends every 401 to the log-in page), `Forbidden` 403, `NotFound` 404, `Conflict` 409,
`Locked` 423, `Unavailable` 503, `UnexpectedError`, anything else, and a reply that is no envelope 500. The Supervisor
answers `NotFound`, `Conflict` and `Locked` to no message today (a test that cannot be queued or cancelled is an item
`refused`); the table maps them anyway. A refusal without a message is `The Supervisor answered <status>`. The texts of
the refusals (the ids, the user, the DB agent: `503 The DB agent did not answer: the tests may be in the queue or not.
...`) are in the contract.

### The state events

`EpicSupervisorStateService` reads `svt.supervisor.state` as §12 reads the states of the agents:

- **Its group is new at every start of the BFF** (`epic-ui.supervisor-state.<8 hex>`), with no stored offsets
  (`autoCommit: false`) and `fromBeginning: false`: after a restart the BFF replays no old state, and knows the
  Supervisor with its next event (within 5 s). It starts in the background, never delays or fails the start of the app,
  tries again every 5 s after a start that failed or a crash that kafkajs does not restart, and leaves its group in
  `onModuleDestroy`.
- **It keeps one state, the newest by the rule of the contract** ("State events", "The last event of a stop"): within a
  run (the same `supervisor.startedAt`) a higher `seq` is newer (and with the same `seq` a later `sentAt`: the reply of
  `GetState` has the `seq` of the last event); a state of a later run is newer whatever its `seq` (a restart, or a
  standby instance that took over); a state of an earlier run is dropped (the last event of a stopping instance can come
  after the first events of the instance that took over, with a higher `seq`), unless the kept run has sent nothing for
  15 s: then the instance that started earlier is the active one again, and its state is taken. `seq` is never compared
  across runs. The reply of a `GetState` is kept the same way.
- A record that cannot be read (not JSON, not a `SupervisorState` event, no integer `seq`, a `sentAt` or a
  `supervisor.startedAt` that is no time) is logged and dropped. The rest of the document is the Supervisor's, passed on
  as it came.
- **The topics**: `ensureEpicMeasureApiKafkaTopics` creates the three topics of the Supervisor with its settings
  (`SvtSupervisorKafka.TOPIC_SETTINGS`), so that a BFF that starts before any Supervisor does not make the broker create
  `svt.supervisor.state` with its defaults (seven days).

### No stream of its own

A browser holds six connections to one host over HTTP/1.1, and a page of tests holds one open stream already
(`GET /api/test-processing/events`, §12): a second stream per page would block the whole UI after three open tabs. So
the state of the Supervisor travels in that stream (D18), as the named event `supervisor` (§12, "The stream"): the kept
state after the first events of the setups, then every state as it comes, and one `{ online: false, receivedAt, state }`
after 15 s without one. `EpicSupervisorStateService.stream()` holds that rule; the module `test-processing` sends what
it gives, and reads no topic of the Supervisor. nginx and the dev proxy need no change: the route is the one of #477.
`GET /api/supervisor/state` is for a page that wants the state once (or after its stream was closed).

### When the Supervisor is away

- `GET .../state` asks `GetState` (3 s), then answers `200 { online: false, receivedAt, state }` with the last state, or
  two `null`s when the BFF never had one.
- `run` and `cancel` answer `503 The Supervisor does not run: tests cannot be queued or cancelled now` at once once 15 s
  passed without a state; in the 15 s after its last state, `503 The Supervisor does not answer` after the wait.
- The stream sends one event `supervisor` with `online: false` 15 s after the last state; the states of the setups and
  the ping go on.
- The BFF starts without a Supervisor: the consumer starts in the background, and the topics are there.
- A restart of the Supervisor, or a hand-over to a standby instance, shows a new `supervisor.startedAt`. When the
  instance that takes over started later than the stopping one (a restart, and the usual hand-over), its first event is
  taken at once (its `db.reachable: false` for a moment, before its first read of the queue), and the last event of the
  stopping instance is dropped. When it started earlier (the rare case of the contract: a standby that started first),
  its events are dropped, and the last event of the stopping instance stays, until that one has sent nothing for 15 s
  ("The state events" above).
- When the DB agent is away, the log-in guard answers `503` after its cache (§10), and the Supervisor answers `RunTests`
  and `CancelTests` `503` when it cannot check the user or reach the queue; the BFF passes that on.

### The pages

Ticket [#490](https://github.com/SVT-WP2/SVTSW/issues/490) (Q7 of #471, D4 to D12, D17, D18): **Run** puts a test into the
queue of its setup, **Cancel** takes a waiting test out of it, and a waiting test shows its place in the queue and why
the queue waits. Ticket [#491](https://github.com/SVT-WP2/SVTSW/issues/491) (Q8, D11, D12, D15, D17): **several tests at
once** ("Run selected", "Cancel selected"), the column **"Queue"** of the test setups, and the **live card "Queue"** of a
setup. Built like the part of §12: a page-scoped facade, pure rules, components with inputs only, and mock twins; **no
second stream**.

| Piece | Where | What |
|---|---|---|
| Client | `EpicSupervisorApiClient` (`fetchState`, `runTests`, `cancelTests`), `epic-ui/api` (`supervisor/`) | one method per route; the state of the Supervisor comes in the stream of §12: `EpicTestProcessingEventsClient` listens to the named event `supervisor` of its one `EventSource` and gives it as `{ kind: 'supervisor', received }` (`parseSupervisorState` drops data that is no `EpicSupervisorStateReceived`); such an event is a sign of life of the stream as every event is |
| Facade | `EpicSupervisorFacade`, `epic-ui/shared/svt-tests` (`services/`) | `@Injectable()` without `providedIn`, in the `providers` of the four places that provide `EpicTestProcessingFacade` (`/svt-tests`, `epic-svt-dut-tests-container`, the two pages of the test setups), ended with them |
| Rules | `EpicSupervisorLive`, `EpicSvtTestSetupsGrid`, `EpicSvtTestSetupQueue` (`epic-ui/shared/svt-tests`, `models/`), `EpicSvtTestsLive`, `EpicSvtTestsSelection` (`epic-ui/shared/svt-test/tests`) | pure functions: `isOnline`, `setupById`, `placeByTestId`, `changedTestIds` (between two states), `changedByItems`, the notices of `run` and `cancel`, the texts; the cell of a waiting test, Cancel, `stopKindOf`; the two buttons of a selection (`viewOf`); the column "Queue" (`queueSummaryOf`, `changedQueueIds`, `applyQueues`); the line of the Supervisor and the reads of the card (`supervisorLineOf`, `queueKeyOf`, `reloads`, `readTestIds`) |
| Components | `epic-supervisor-mark` (input `down`); `epic-svt-tests-selection-bar` (input `view`; outputs `run$`, `cancel$`); the lists of §12 (outputs `cancel$`, `runSelected$`, `cancelSelected$`); `epic-svt-test-setups-list` (inputs `supervisorSetups`, `supervisorKnown`, `supervisorOnline`); `epic-svt-test-setup-queue` (inputs `supervisorLine`, `canCancel`, `sending`; output `cancel$`) | inputs and outputs only |
| Dialogs | `EpicSvtTestCancelDialogService.ask(testId)`, `EpicSvtTestsCancelSelectedDialogService.ask(waiting, running)` | "Cancel test <n>?" before the cancel of a waiting test; "Cancel 6 waiting tests and abort 2 running tests?" before "Cancel selected" |
| Mock twins | `EpicSupervisorApiClientMock`, `EpicSupervisorMockSupervisor`, `epic-ui/api/__mock__` (`supervisor/`); `EpicTestProcessingEventsClientMock` | a pretend Supervisor in the browser (below) |

**The facade.** It opens no stream: `EpicTestProcessingFacade` keeps the last `EpicSupervisorStateReceived` of its stream
(and of its reads of `GET /api/supervisor/state`, next to its reads of the setups: once when the stream opens, every 5 s
while it is not open), and this facade builds on it (§12, "The facade"):

- `online`: a Supervisor runs (`online` of the state the BFF kept); `known`: a state came or was read, or a read failed;
  `down` = `known` and not `online`: the lists show the mark;
- `setupById`: for each setup of the state its phase, its test, the number of waiting tests, and the reason and time of a
  hold (`hold`);
- `placeByTestId`: for each test of a `next` list its place (1 is the next test) and its setup;
- `sending`: the tests whose `run` or `cancel` is on its way; a call that names one of them is not sent. A test that the
  answer changed (an item that is not `refused`) stays in it until the page read its row again (`rowRead(testId)`, which
  the page calls for each row that `rowReads` gives, and the details page of a setup for each test that a new read of its
  queue no longer lists), at most `ROW_READ_WAIT_MS` (5 s): until then the row still shows the status before the call,
  and Run or Cancel must not turn on again for a moment;
- `calling`: a call of `run` or `cancel` is on its way (#491): "Run selected" and "Cancel selected" are off until its
  answer.

`run(testIds)` and `cancel(testIds)` call the BFF and give back the items or the text of the refusal; they show one
notice by the items: `run`, all queued: "Test <n> is in the queue of test setup <m>", or "<k> tests are in the queue";
`cancel`: "Test <n> is cancelled", "Test <n> is aborting on test setup <m>", or the counts ("6 tests are cancelled, 2 are
aborting"); some refused: one warning with the count ("7 of 10 tests are in the queue") and the message of each refused
test, at most five, then "and <n> more" (a call of one test: the message alone); a refusal of the whole request (`403`,
`503`, ...): the text of the BFF as it is, as an error ("The Supervisor does not run: tests cannot be queued or cancelled
now"). A page that is left before the answer gets "The page was left before the answer came" and no notice.

**`testChanged$`** gives a test id when its record may have changed: each test of an answered call that was not
refused; each test of a call whose whole request was refused (a `503 The Supervisor does not answer` may have been
served: a read shows what happened); and each test that enters or leaves a `next` list between two states (it was
queued by another page, it started, it ended in the queue); not the first state, and not a test that only moves up. The
lists merge it with the `testChanged$` of §12 and read a row with the same rule (`rowReads`: at most one read of a test
a second).

**The lists of tests** (`/svt-tests` and the list of a device):

- **Run** (the play icon, tooltip "Run: put the test into the queue of its test setup") is enabled for a Pending test that
  no agent shows and that is not being sent; a click calls `run([id])`: no question, the test waits in the queue of its
  setup.
- **The stop icon** is one button with two meanings (`stopKindOf`): for a test that is Queued in the DB and that no
  online agent shows, "Cancel": it asks "Cancel test <n>?" ("The test has not started. It is taken out of the queue and
  ends as Cancelled. A test runs once: to run it, create a new test."), then calls `cancel([id])`; for a test that runs
  (Running in the DB, or an online agent shows it), "Abort": the dialog and the direct call of §12; off for every other
  test, and while the test is being sent.
- **The status cell** of a Queued test: "Queued", or "Queued (3)" when the Supervisor shows its place; the tooltip says
  "Place 3 in the queue of test setup <m>" and, when that setup holds its queue, " · The queue waits: <reason>" (one
  line, as the tooltip of a running test: a cell tooltip shows no line break). A queued test that an online agent shows
  keeps the rule of #489: "Running". A new place draws the status cell again, never the buttons.
- **The mark** "The Supervisor does not run" (its tooltip: "Run and Cancel do not work now, and the tests in the queues
  wait. Abort of a running test still works.") stands next to "No live updates" while `down`. Run and Cancel stay enabled
  then: a click shows the `503` of the BFF, which says why.

**Several tests at once** (#491, the lists of tests). For the role `User` and above (`canRun`, `'User' | epicHasRole` of
the page, the same input as the buttons of a row) a list has the row selection of the grid with a check box per row
(`EpicSvtTestsGrid.getRowSelection`; a click on a row picks nothing), and above the grid the two buttons
(`epic-svt-tests-selection-bar`). Without the role: no check box and no buttons.

- **"Run selected (<k>)"** sends the picked tests that Run of their row would send (Pending, no agent shows them, not
  being sent: `canRun`) with one `run(ids)`, no question. **"Cancel selected (<k>)"** sends the picked waiting tests
  (`canCancel`) and the picked running tests (`canAbort`) with one `cancel(ids)`, after one question with the two counts
  ("Cancel 6 waiting tests and abort 2 running tests?", the texts of "Cancel test <n>?" and "Abort test <n>?" in short;
  only the kind that was picked is named): the Supervisor cancels the waiting ones and asks the agents to abort the
  running ones (D8). `<k>` is the number of tests that the button sends; the ids go in their order.
- A button is off, with the reason as its tooltip (on a wrapper: a disabled button shows none), in this order: while a
  call of the facade runs (`calling`: `A request is on its way: wait for its answer`); when it would send nothing; with
  more than 100 tests (`At most 100 tests in one request`, the limit of the BFF); and while no Supervisor runs or the
  page does not know yet (the mark of #490 says why). While a call runs, both buttons count the picked tests that they
  would send without it: the facade puts the tests of a call into `sending` at once, and the button that made the call
  must not read "(0)" over the rows that are still picked. The buttons of a row stay as #490 made them (on also without
  a Supervisor).
- After an answered call (`ok`) the list lets go of the rows that were picked at the click (`EpicSvtTestsSelection.Click`:
  the button and `pickedIds`; `clearSelection(pickedIds)`): a row that the person picked while the call ran stays picked.
  A refusal of the whole request (a `503`, a `403`) keeps the picks, so that the person can try again. The notices are
  those of the facade (the counts, the refused tests). A picked row that is read again keeps its pick with its new data,
  and the buttons count its new status.
- **`/svt-tests`** (the infinite row model, rows in blocks of 100): only a loaded row has a check box and can be picked,
  and there is no check box in the header (no "select all" of rows that are not loaded). The grid makes the rows of a
  block on its way selectable and asks `isRowSelectable` only when their data comes, so `checkboxes: ({ data }) => !!data`
  hides their check boxes (the grid asks it again when the data comes); `isRowSelectable` keeps the API from picking them. A new data source (another
  filter, a reload) lets go of all picks: the grid would keep them by id, and send tests that the list does not show.
- **The list of a device** (all rows in the browser): the check box of the header picks the rows that pass its filter
  (`selectAll: 'filtered'`; the filter bar gives the grid only those, over all pages of the grid). A row that the filter
  leaves out is let go by the grid.

**The pages of the test setups** (#491). Both use `EpicSupervisorFacade` (in their `providers` since #490).

- **The list** has the column **"Queue"** next to "Agent" (`EpicSupervisorLive.queueSummaryOf`, from `setupById`, `known`
  and `online` of the facade): empty when nothing waits (or the state does not name the setup), `<n> waiting` (in the
  colours of the status Queued), `<n> waiting` in the colours of a warning with `The queue waits since <time>: <reason>`
  as its tooltip when the queue waits (`hold`), `…` while the state is being read, and `no Supervisor` in the colours of a
  warning when none runs. As the column "Agent": the view is in the context of the grid (a holder), and a state redraws
  only the cells "Queue" whose summary changed (`EpicSvtTestSetupsGrid.applyQueues`; the whole column when `known` or
  `online` changes), never a row. When the grid is ready, it draws the cells "Agent" and "Queue" once more
  (`refreshLiveCells`): the grid draws the rows that it gets at its start before it says that it is ready, and a view
  that came in between would be drawn nowhere.
- **The details page**: the card "Queue" of #489 has one line of the Supervisor above its list
  (`EpicSvtTestSetupQueue.supervisorLineOf`): `Runs test <n>`, `Starts test <n>`, `Waits since <time>: <reason>` (as a
  warning), or nothing (also when no Supervisor runs: the page shows the mark "The Supervisor does not run" next to the
  mark of the stream then). For the role `User` and above each row has a **Cancel** (the question "Cancel test <n>?" and
  `cancel([id])`, as in the lists), off while its test is in `sending`, and off for the test that the Supervisor starts or
  runs (`cancelOffIds`: its row stays until the next read of the queue, and "The test has not started" would be false). The page **reads the queue by itself** when
  `waiting` or `next` of its setup change in the state of the Supervisor (`queueKeyOf`, `reloads`: not for the first state
  that the page knows, at most one read a second, the first change at once and the last change of a burst at its end);
  Refresh stays. After each read it tells the facade that the tests of `sending` that the read no longer lists were read
  (`rowRead`). The state of the Supervisor comes every 5 s and with every change; its `waiting` and `next` are those of its
  last read of the queue.

**Mock mode.** `EpicSupervisorMockSupervisor` is the pretend Supervisor in the browser (D16: no mock service). It starts
with its first use (a page that opens the stream, a request) and keeps its queue in the mock tests (`EpicSvtTestsMockDb`:
`recordQueued` as `QueueSvtTests`, `recordFinishInQueue` as `FinishQueuedSvtTests`). The loop of a setup starts the first
waiting test (by `queuedAt`, then the id) through the pretend agents (`EpicTestProcessingMockAgents.start`, with the user
who queued it) when the pretend agent of the setup is free. A refusal that means "this test will not start" (401, 403,
404, 409) ends the test with `ERROR` and `The agent of test setup <m> refused the test: <message>`; `423` waits for the
next state of the agent; 503 and another status keep the queue with the message as the hold, and try again after 10 s; a
setup without a pretend agent (3, 4) keeps its queue with `No agent of test setup <m> was seen since the Supervisor
started`. As the real one, a test refused for good while a `cancel` names it gets no `ERROR` (the cancel ends it), the
`since` of a hold stays while its reason stays (also over the `starting` of a retry), and an abort with no answer is
`refused` with `The agent of test setup <m> does not answer: test <n> may be aborting or not; ...`. `cancel` ends a waiting test with `CANCELLED` (`Cancelled in the queue by user <id>`), aborts a running one
through its pretend agent, and waits for a start that is on its way first. Each item has the text of the real Supervisor
(`SVTSupervisor/docs/messages.md` §3); the ids are checked as the BFF does (`400`), and no user is the `403` of the
access check. Its state (`online: true`) goes into the mock of the stream as the event `supervisor`, after every change
and every 5 s. When it starts, it starts the queued tests of the mock data (1999 and 2000, then 1997 and 1998); the
pending tests 2005 and 1995 (setup 1), 2003, 1996 and 5 (setup 2) can be run, and 2004 (setup 3) waits. So the five
pending tests of the setups 1 and 2 can be picked and run with one click of "Run selected", the column "Queue" counts
down, the card of a setup follows its queue, a waiting test is cancelled from the card, and the rest with "Cancel
selected" (#491). Not pretended: a Supervisor that does not run (the BFF's `503`s), a standby instance, the DB agent
away.

### Tests

Unit specs beside the code (a fake `ClientKafka`, a fake kafkajs consumer, fake timers): the kept state (a newer state,
an older one, a new run, the last event of a stopping instance, an earlier run after 15 s, online by time), the reads,
the consumer, `stream()` (the kept state, every state, the offline event, nothing held after the end); `GET state`,
`run` and `cancel` (the message and `svt_userId`, the `503` with no Supervisor seen, each refusal with its text, the
`503` with no reply, the items unchanged, a `Success` that the BFF cannot read); the body (0 and 101 ids, a text, an id
twice, another key); and in §12's spec the events `supervisor` of the stream. The e2e spec
`apps/epic-measure-api/test-e2e/supervisor` plays the Supervisor on the e2e broker (`E2eFakeSupervisor`), and reads
the stream over HTTP (its README says what is not covered).

The pages (#490) have Vitest specs only: the client (each route, a refusal); the events client (the named event, the data
it drops, the event as a sign of life, its listener only on the open `EventSource`, nothing while the tab is hidden); the
rules (the maps from a state, a state of another version, the tests that changed between two states and by the items,
every notice); the facade (the state from the stream and from the polling, `known` and `down`, `run` and `cancel` with all
done, some refused and a refusal of the whole request, `sending`, the notices, a page left before the answer,
`testChanged$`); the cell and the buttons of a row in each status, with and without a place and a hold; the mark; the
lists (`cancel$`); and the pretend Supervisor (two setups from the start to `SUCCESS` in the order of the queue, the
queued tests of the mock data, the state, a cancel of a waiting test, an abort, a cancel while a start is on its way, a
test that will not start, a "later" with its retry, a setup without an agent, the refused items, the refused requests).

#491 adds: the selection (`EpicSvtTestsSelection`: what each button sends, the count on the button, the limit of 100,
the buttons while a call runs and with no Supervisor, the live view as for the buttons of a row; the two counts of the
question; the bar; the lists: the row selection of each, what they give the page, a picked row read again, the picks let
go after an answered call and with a new data source, and with `epicHasRole` in a host: a user below `User` sees no check
box and no buttons; the container of a device: one call for the picked tests, the picks of the click let go after the
answer (a row picked while the call ran stays), the picks kept after a refused request, the question before "Cancel
selected"; `calling` of the facade); the column "Queue" (each text and colour, the cells that change, the whole column
when the state becomes known or a Supervisor starts or stops, never a row, the live cells drawn once when the grid is
ready); and the card (the
line of the Supervisor for each phase, the Cancel of a row, the key of a queue, the reads by itself and their limit of
one a second, the tests read). After the review: the bar while a call takes long (the container with the real facade,
the buttons in the DOM), the check boxes of rows that are still loading, the Cancel of a test that started, the singular
buttons of the question, and the list of the setups that draws its live cells when the grid is ready.
