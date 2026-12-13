# svt-ts-types (main entry point)

The HTTP contract between `epic-measure-ui` (Angular) and `epic-measure-api` (NestJS): the request bodies,
query strings and responses of the DB-agent-backed `/api/...` endpoints, as plain TypeScript types.

It is the **only** library compiled into both the browser bundle and the Node apps, which is why it has to
stay dependency-free:

- types, interfaces, enums and the occasional tiny pure function only;
- **no** decorators, **no** `@angular/*`, `@nestjs/*`, `class-validator`, `rxjs`, and **no** imports from
  `epic/*` or `epic-ui/*`. `../eslint.config.mjs` rejects them (`SVT_TS_TYPES_RESTRICTED_IMPORTS` of
  `UI/eslint.config.mjs`) and `tsc` rejects any npm import: `npm run lint:shared` in `UI/`, see
  [`../README.md`](../README.md).

## How each side uses it

| Side | Does | Example |
|---|---|---|
| Angular (`epic-ui/*`, `apps/epic-measure-ui`) | imports the types directly — there is no separate view model | `fetchOne(id): Observable<EpicAsic>` |
| NestJS (`UI/libs/epic/entities`) | the decorated DTO class `implements` the shared type, so a drifting field is a compile error; a type with optional members is also paired in `contract/epic-api-contract-checks.models.ts` | `class EpicAsicDto implements EpicAsic` + `EpicSameKeys<EpicAsicDto, EpicAsic>` |
| Kafka contract (`svt-ts-types/kafka`) | the messages carry the shared type directly while the wire shape equals the HTTP shape; a separate wire type exists only where the two differ | `PageReplyMessageData<EpicAsic>`, `type EpicSvtTestEntity = Omit<EpicSvtTest, 'status'>` |

The alias is `svt-ts-types` (see `UI/tsconfig.base.json`). The Kafka contract is the sibling entry point
`svt-ts-types/kafka` — see [`../kafka/README.md`](../kafka/README.md).

## Layout

```
src/
├── common/                 paging envelope shared by every list endpoint
└── <domain>/
    ├── requests/           bodies + query-string filters   (*-request.models.ts, *-query.models.ts)
    ├── responses/          what the endpoints return        (*.models.ts)
    └── enums/              string enums that are part of the contract (optional)
```

File naming follows the workspace rule `epic-<domain>-<thing>.models.ts`; every folder has an `index.ts`
barrel.

`wp-agent/` is the HTTP domain of the WP agent (WPAgentNext), whose routes are not backed by the DB agent but by the
agent of each machine (`/api/wp-agent/machines/:wpMachineName`, #435). It holds the shapes of the agent that the UI shows
and that Angular code may import (it may not import `svt-ts-types/kafka`): the state document (`EpicWpAgentState` and
its parts, named `EpicWpAgentState<Part>` so that they are not mixed up with the DB rows `EpicWpAgentSession` and
`EpicWpAgentWaferAlignment` of `wp/`), the command entry (`EpicWpAgentCommand`), the requirement and hint keys, and the
nine reply statuses with their codes (`EpicWpAgentReplyStatus`, `EPIC_WP_AGENT_REPLY_CODE`); and the types of the routes:
the bodies in `requests/`, the answers in `responses/` (`EpicWpAgentMachineState`, the data of the stream too, with
`EPIC_WP_AGENT_EVENTS_PING`), and in `rules/` the length of a machine name, the rule of a `requestId`, and the table of
the functions of #462 (`EpicWpAgentFunction`, `EPIC_WP_AGENT_FUNCTIONS`: level, keys, `requires`, hints, the open
project), the one place for the agent, its mock and the page. The
authority is `Documentation/Kafka/svt.wp-agent-next.kafka.yaml`; a route exists only for a message of that contract.

`test-processing/` is the domain of the agent of a test setup (TestProcessingAgent, #469): the shapes that the UI shows
and that Angular code may import, as for `wp-agent/`: the state document (`EpicTestProcessingState` and its parts:
`EpicTestProcessingTool`, `EpicTestProcessingCurrentTest`, `EpicTestProcessingLastTest`, ...), the phase of a test
(`EpicTestProcessingPhase`), and the nine reply statuses with their codes (`EpicTestProcessingReplyStatus`,
`EPIC_TEST_PROCESSING_REPLY_CODE`); and the answers of the routes of the BFF (`/api/test-processing`, #477) in
`responses/`: `EpicTestProcessingSetupState` (the data of the stream too, with `EPIC_TEST_PROCESSING_EVENTS_PING`) and
`EpicTestProcessingAbortResult` (the BFF starts no test since #490: the Supervisor does). The authority is
`Documentation/Kafka/svt.test-processing-agent.kafka.yaml`.

`supervisor/` is the domain of the Supervisor (SVTSupervisor, #471): the shapes that the UI shows and that Angular code
may import, as for `test-processing/`: the state document (`EpicSupervisorState` and its parts: `EpicSupervisorSetup`,
`EpicSupervisorSetupAgent`, `EpicSupervisorSetupHold`, ...), the phase of a setup (`EpicSupervisorSetupPhase`), what
`RunTests` and `CancelTests` did with one test (`EpicSupervisorTestResult`, `EpicSupervisorTestOutcome`), and the nine
reply statuses with their codes (`EpicSupervisorReplyStatus`, `EPIC_SUPERVISOR_REPLY_CODE`); and the types of the routes
of the BFF (`/api/supervisor`, #488): the body of `run` and `cancel` in `requests/` (`EpicSupervisorTestsRequest`), the
answers in `responses/` (`EpicSupervisorStateReceived`, also the data of the event `supervisor` of the stream of the
test setups, named by `EPIC_SUPERVISOR_EVENT`; `EpicSupervisorTestsResult`). The authority is
`Documentation/Kafka/svt.supervisor.kafka.yaml`.

## Adding a domain

1. Create `src/<domain>/{requests,responses}` with the types + barrels and export the domain from `src/index.ts`.
2. BE: make the DTO classes in `UI/libs/epic/entities/src/<domain>/dtos` `implements` the shared types and use the
   shared types directly in the Kafka messages (`../kafka/src/db-agent/kafka-messages`) — `../kafka/src/db-agent/models`
   holds a type only for a wire shape that differs from the HTTP one. If a type has optional members (all `*ListQuery`
   types), also pair its DTO in `UI/libs/epic/entities/src/contract/epic-api-contract-checks.models.ts`: such a type
   is satisfied by a class sharing a single member, so without the pair a renamed or added filter compiles and is
   then dropped by the `ValidationPipe` (`whitelist: true`).
3. FE: delete the view models in `UI/libs/epic-ui/api/main/src/<domain>/models` and point every importer at
   `svt-ts-types`.

Every DB-agent-backed domain the BE exposes is in here, and nothing else: a request type exists only when the
Kafka contract (`Documentation/Kafka/svt.db-agent-next.kafka.yaml` at the repository root) defines the operation behind
it. The BFF's other endpoints (`iv-mnt`, `tcp`) are not DB-agent operations and still keep their types in
`UI/libs/epic-ui/api`. If the contract has no `UpdateX`, there is no `EpicXUpdateRequest` — the UI flow is removed,
not stubbed. See `UI/docs/RECIPES.md` → Recipe 1
for where this step sits in the end-to-end flow.
