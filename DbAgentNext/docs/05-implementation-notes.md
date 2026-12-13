# 05. Implementation notes: how the agent is built

This file covers how the code is organised, the rules that keep it consistent, and the traps already met. What the
agent does is in [messages.md](messages.md) (behaviour) and [04](04-runtime-and-deployment.md) (runtime). How
the schema maps onto MikroORM is in [02 §3](02-database-migration.md#3-mapping-the-schema-onto-mikroorm). Commands
and code style are in [`../README.md`](../README.md) and [`../CLAUDE.md`](../CLAUDE.md).

## 1. Where to read what

| Task | Read |
|---|---|
| The entities, their relations and their rules | [domain-model.md](domain-model.md) |
| A table, a column, an enum type | [database-schema.md](database-schema.md) |
| What a message does: checks, statuses, rows written | [messages.md](messages.md) |
| Message shapes | `Documentation/Kafka/svt.db-agent-next.kafka.yaml`, the contract of this agent; the TypeScript in `Shared/svt-ts-types/kafka/src/db-agent/kafka-messages/` |
| Envelope, headers, statuses, heartbeat | [04 §2 and §3](04-runtime-and-deployment.md#2-kafka-transport) |
| An entity or a migration | [02](02-database-migration.md) |
| Wafer creation | [wafer-map.md](wafer-map.md): the format of the map, its validation, the generation of the ASICs |
| Why a behaviour is as it is | [01](01-behaviour-decisions.md) |
| Proof of behaviour against the C++ agent | [03](03-parity-testing.md), `../test-parity/` |

## 2. Code layout and dependency rules

```
src/
├── main.ts                 boot: app.init(), migrations, backlog skip, Kafka microservice, heartbeat, HTTP listener
├── app/                    AppModule
├── config/                 SVT_DB_AGENT_* variables, validated at boot (04 §1)
├── modules/
│   ├── dispatch/           dispatcher, handler marker, request validation helpers, pager DTO
│   ├── handlers/<domain>/  one handlers class per domain, plus its app-local request DTOs
│   ├── kafka/              transport options, controller, heartbeat, backlog skip, kafka health indicator
│   └── health/             GET /health (database, kafka)
├── db/                     the database layer, strict (src/db/tsconfig.json)
│   ├── orm/                SvtDbOrmModule, runtime options, SvtDbNamingStrategy
│   └── data/<domain>/      entities, repositories, enum values service, pure domain logic (wafer-maps/)
└── migrations/             MikroORM migrations 0 to 7 and their list, applied at start (02)
```

| Topic | Rule | Why |
|---|---|---|
| Names | classes `SvtDb…` in `src/db` (`SvtDbWaferEntity`, `SvtDbOrmModule`), files `svt-db-<thing>.<role>.ts`; the rest of the app `SvtDbAgentNext…` and `svt-db-agent-next-<thing>.<role>.ts` | a bounded context apart from the `Epic…` UI and BFF code |
| Dependencies | `src/db/data` → `src/db/orm`, `svt-ts-types`. The rest of the app → both, `svt-ts-types`, `svt-ts-types/kafka`. `src/db` imports neither `svt-ts-types/kafka` nor `modules/` (enforced by `eslint.config.mjs`). Folders are imported by relative path, through their `index.ts` | the data layer must not know the Kafka contract |
| Request DTOs | app-local `class-validator` classes, `svt-db-agent-next-<domain>.dtos.ts` next to the handlers; each `implements` its contract type, so a contract change is a compile error | decorated classes cannot live in `Shared/` (no `node_modules` there) |
| MikroORM | **7.2.x** with `@mikro-orm/nestjs` 7.1.x. Decorators from `@mikro-orm/decorators/legacy`; `OptionalProps`, `PrimaryKeyProp`, `DeferMode` from `@mikro-orm/core`; `EntityManager`, `EntityRepository` from `@mikro-orm/postgresql`. `moduleResolution: nodenext` with `skipLibCheck` (webpack still emits CommonJS) | decided 2026-11-08; v7's types are invisible to the legacy `node` resolution |
| Metadata | runtime: `ReflectMetadataProvider` (set explicitly), `emitDecoratorMetadata`, explicit entity list (`SVT_DB_ENTITIES`), and an explicit `type` on every scalar property. CLI: the TypeScript sources through `@swc-node/register`, with `tsconfig.mikro-orm.json` | the app is a webpack bundle (no globs). Vitest (esbuild) emits no metadata, hence the explicit types. The CLI note is in §6 |
| Naming | `SvtDbNamingStrategy`: `EntityCaseNamingStrategy` plus PostgreSQL's default constraint names (`_pkey`, `_key`, `_fkey`); explicit `tableName` on every entity, `schema: 'main'` | the database uses quoted camelCase identifiers and the default constraint names, so `schema:update --dump` stays empty |
| Enum columns | `string` in TypeScript, `@Enum({ nativeEnumName, items })` with `items` from the generated `svt-db-enum-values.ts` (02 §4); string-literal unions only for the values logic depends on. No TypeScript enum of the 86 ASIC family types | values are data maintained in the database; `GetAllEnums` serves them from `pg_enum` |
| Transactions | each message runs in its own MikroORM request context (opened by the dispatcher); writes in `em.transactional()` | one transaction per message (01 §1, X-1); MikroORM needs a context outside HTTP |
| Replies | the controller returns the envelope as a **string**; every error becomes an envelope (§3); NestJS's own error path is never used | WPAgent and the BFF read `status` from the body |
| Wire formats | `date` columns `YYYY-MM-DD`; timestamps ISO 8601 UTC; `json` and `text` documents as strings, byte for byte (01 §3, R-6, R-7) | |
| Enum values | read from `pg_type ⋈ pg_enum` per request, no cache | the database owner adds values live |
| Tests | unit specs `src/**/*.spec.ts` (`vitest.config.ts`, Node environment); the e2e suite `test-e2e/` against a real PostgreSQL ([`../test-e2e/README.md`](../test-e2e/README.md)); the parity suite `test-parity/` | |

## 3. The dispatcher and the handler contract

`modules/dispatch/`:

- `SvtDbAgentNextRequestDispatcher.dispatch(message)` always returns a reply `{ type, status, data, error }`, keys in
  that order: `error: { code: 0, message: '' }` on success, `data: null` and `code: -1` on failure.
  - An unknown or malformed request gets `BadRequest`.
  - `SvtDbAgentNextRequestError` carries the status a handler chose (`badRequest`, `notFound`).
  - A MikroORM unique violation becomes `BadRequest`, and so does a Postgres `22P02` (a filter value that is no
    value of its enum: `Error: "ChipBlock" is not a value of the asicFamilyType enum`).
  - Anything else becomes `UnexpectedError` with a generic message. The real error is logged, never sent.
- Reply `data` shapes: a list `{ items, totalCount }`, an entity `{ entity }`, `GetAllEnums` the map
  `{ [enumType]: string[] }` itself.
- Every handler runs inside `RequestContext.create(orm.em, …)`. Repositories therefore inject the global
  `EntityManager` and need no decorators of their own.
- A handlers class is `@Injectable() @SvtDbAgentNextHandlers()` and implements
  `getHandlerDefinitions(): { type, replyType, handle }[]`. The dispatcher discovers every marked provider
  (`DiscoveryService`) in its module-init hook. A new domain only adds its class to `SvtDbAgentNextHandlersModule`.
  `main.ts` awaits `app.init()` before the consumer starts: a record consumed earlier would find no handler.
- `handle(data, context)` gets a second argument, the context of the request (`SvtDbAgentNextRequestContext`):
  `{ userId }`, the user of the header `svt_userId`, or `null` without the header. A handler that does not need it
  takes one argument; TypeScript accepts a function with fewer parameters. No handler reads it yet.
- `dispatch(message, headers?)` takes the text of the headers it reads (`SvtDbAgentNextRequestHeaders`,
  `{ userId?: string | null }`: absent without the header, `null` for a header without text). After the envelope and
  the type, and inside the MikroORM request context, it checks `svt_userId` (`null` is refused, then
  `parseUserIdHeader`, then `SvtDbUsersRepository.exists`, one count by primary key) and answers a failure with
  `BadRequest` ([messages.md §1.5](messages.md#15-the-user-of-a-request)). The lookup counts and loads no entity: a
  user loaded there would stay in the identity map of the request, and `UpdateUser` would find a copy read before its
  own lock. A test in `user-header.e2e-spec.ts` changes the row between the check and the handler and fails when the
  lookup loads the user.
- Request `data` is validated by name. `validateRequestData(Dto, data.create, 'data.create')` uses the app-local
  DTOs with `whitelist` and `forbidNonWhitelisted`, so unknown keys are rejected. The rest goes through the helpers
  of `svt-db-agent-next-request-validation.ts`:
  - `requireRecord`, `requireInteger`, `optionalIntegerList`, `optionalStringList`, `optionalDateTime`;
  - `requireAllowedFilterKeys`, which answers `Error: <key> is not an allowed filter.`, the C++ text;
  - `parseJsonOrBadRequest` and `jsonTextOrBadRequest` for JSON documents;
  - `optionalPager` (in the pager DTO's file): `limit 20`, `offset 0` when the pager is present.

  Enum values are checked against the live catalogue (`SvtDbEnumsService`), not against the generated snapshot.
- The Kafka controller is one `@MessagePattern('svt.db-agent.request')` method. It reads the header `svt_userId`
  of the record, hands the payload and that header to the dispatcher, and logs one line for each request:
  `<type> → <status> in <n> ms user=<id> [<correlation id>]`.
  - NestJS's `KafkaParser` decodes every header before the controller sees it: to a string; to a `Buffer` for a
    value that starts with a zero byte; to `null` for a header without a value; and, for text that starts with `[` or
    `{` and is valid JSON, to the parsed array or object. A header that a record has twice arrives as one string,
    its values joined by a comma (`1,1`), which the check refuses.
  - The controller (`headerText`) takes the text of a string or a `Buffer` (UTF-8). Any other value of a header that
    is there becomes `null`, which the dispatcher refuses: it never unwraps an array and never turns an object into a
    string (`String()` can throw on an object). The read cannot throw.
  - The log line prints no value of the record raw: a raw value could hold a line break and forge a line. The type
    is printed when it is 1 to 100 safe characters, otherwise `<invalid type>` (the reply keeps the type as it came);
    the user is `-` without the header and `invalid` for a value that is no positive integer; the correlation id is
    printed when it is 1 to 100 characters of `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-`, otherwise
    `[invalid correlation id]`. The rules are in [04 §4](04-runtime-and-deployment.md#4-logging).
  - A dispatcher failure becomes an `UnexpectedError` envelope; nothing is thrown out of the method.
  - The unit spec builds its records with the real `KafkaParser`, so it sees what the controller sees.

## 4. The data layer

- **Repositories.** One per aggregate, `@Injectable()`, registered in `SvtDbDataModule`, with the global
  `EntityManager` injected.
  - Lists are `findPage(filter, pager?)`: one `em.findAndCount` with `limit` and `offset` in the database, ordered
    by `id` ascending. Tests list newest first (01 §6.8). With no pager, every row comes back.
  - Writes run in `em.transactional`.
  - Reply fields that are no column (`Asic.chipId`, `Chip.familyType`, `SvtTestTemplate.testTypeId`, the
    `userName` of a history record, the `createdByUserName` of a test) are computed in the repository, by a populated
    relation or one extra query per page, never one query per row. The e2e helper `countE2eQueries` proves it for the
    names: a list of more rows by more users sends the same number of statements.
  - The user of a request: a handler that writes a row with a user takes the second argument `context` and passes
    `context.userId` (a number, or `null`) in the input of the repository. `src/db` never sees the header or the
    contract. The relation is `user` (column `userId`) or `createdByUser` (column `createdByUserId`), written as the
    plain id.
  - Business rules live in the handlers. The exceptions are the pure functions of `wafer-maps/` and
    `chips/svt-db-chip-block-generation.ts`, and the rules that must be checked inside the transaction of a write:
    the last-Admin rule of the users, the guard of the open session of a WP machine, and the states that the writes of
    the queue and the start of a test accept (`queue`, `finishQueued`, `start` of the tests). Such a write returns an
    outcome (`{ outcome: 'updated', … } | { outcome: 'notFound' } | …`, or one result per id for the queue), and the
    handler makes the reply: `src/db` imports neither the modules nor the contract.
- **Location pattern** (wafers, chips, equipment):
  - `createWithLocation` writes the parent and a first history row with the note `Location at creation` and the
    `userId` of the input.
  - `appendLocation(id, { generalLocation, date?, note, userId })` writes a history row and sets the parent's
    `generalLocation` to that row's value (X-9: the row just written is current).
  - `findLocationHistory(id)` orders by `id` and populates `user`. The input type `SvtDbLocationInput` is in
    `db/data/common`.
- **Enum values service** (`SvtDbEnumsService`). It reads the catalogue on every call:

  ```sql
  SELECT t.typname AS type, e.enumlabel AS value
  FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = $1 ORDER BY t.typname, e.enumsortorder
  ```

  `getAll(names?)` answers the requested types and leaves out an unknown name, or every type when `names` is
  absent. The `GetAllEnums` handler turns an empty list of names into "every type".
- **Pure domain logic.**
  - `wafer-maps/` holds the validation and the generation of [wafer-map.md](wafer-map.md). Serial numbers and
    positions are business keys that already exist in production, so the output of the generation must not change.
  - `generateAsics` reproduces the production rows exactly. Its unit spec regenerates a prod ER2 wafer and compares
    a digest of all 3421 dies with the fixture in `__fixtures__`, made from the dump. The wafers e2e spec does the
    same against the rows `CreateWafer` writes.
  - The validation keeps the eight documented rules and their messages.

## 5. Adding a message type or a domain

1. **Entities** in `src/db/data/<domain>/`, following [02 §3](02-database-migration.md#3-mapping-the-schema-onto-mikroorm),
   appended to `SVT_DB_ENTITIES`. Against a migrated database, `npm run db:schema:update:dump` must stay
   "Schema is up-to-date". A change of the schema starts as a change of
   [database-schema.md](database-schema.md#8-how-to-change-the-schema).
2. **Repository** in the same folder (§4), registered in `SvtDbDataModule`.
3. **Handlers** in `src/modules/handlers/<domain>/`, one class per domain (§3). Reply shapes come from the message
   classes of `svt-ts-types/kafka`. A type exists only if the Kafka contract defines it. Describe what the message
   does in [messages.md](messages.md), and a new rule of an entity in [domain-model.md](domain-model.md).
4. **e2e spec** `test-e2e/<domain>/<domain>.e2e-spec.ts`, with one `describe` per message type. It covers the success
   path, every reply status the handler can produce and the database rows after each write. A list also gets
   `expectListPaging` (`test-e2e/utils/list-paging.ts`). Add the message types to `dispatch/dispatch.e2e-spec.ts`.
   Seed through the agent's own `Create*` messages where one exists, otherwise through `setup.em()` or SQL; there
   are no shared fixtures.
5. Pure domain logic also gets a unit spec next to it.

A new message type gets no parity case and no line in a log of differences: the parity suite is the record of the
comparison with the C++ agent ([03](03-parity-testing.md)), and the C++ agent gets no support.

## 6. Pitfalls met

- **The MikroORM CLI and the decorator metadata.** The CLI loads the TypeScript sources through
  `@swc-node/register`. With `emitDecoratorMetadata` it fails on the circular entity imports ("Cannot access
  'SvtDbWaferTypeMapEntity' before initialization"), hence `tsconfig.mikro-orm.json` without it. The runtime
  bundle needs the metadata.
- **Identity columns** diff cleanly only with `generated: 'by default as identity'` on the primary key.
  `autoincrement: true` alone makes MikroORM want `id serial`.
- **`json` columns** need `columnType: 'json'` (the default is `jsonb`). The three of them use `SvtDbJsonTextType`:
  MikroORM's `type: 'json'` parses the document and serialises it again, which loses the stored text (03 §5.1).
- **Timestamps** are `timestamp without time zone`. Declare `type: 'datetime', columnType: 'timestamp'` (MikroORM's
  PostgreSQL default is `timestamptz`). `forceUtcTimezone: true` keeps values from being shifted by the host zone.
  Sub-millisecond precision is lost in a JavaScript `Date`.
- **`date` columns** are `type: 'date'`, a `YYYY-MM-DD` string, not a `Date`.
- **Health.** Terminus's `MikroOrmHealthIndicator` reports `down` on an idle lazy connection.
  `SvtDbAgentNextDatabaseHealthIndicator` (`orm.checkConnection()` with a 3 s timeout) replaces it.
  `MikroOrmModule.forRootAsync` needs the explicit `driver: PostgreSqlDriver` next to `useFactory`.
- **Lazy connection.** MikroORM 7 always connects lazily. The first query is that of the migrations at start, so
  a database that is down then ends the boot; a database that goes down later is reported by `/health`.
- **No database is created.** `ensureDatabase: false` covers the connection only: MikroORM's migrator creates a
  database that does not exist, whatever the option says. `SvtDbOrmMigrationsService` therefore runs a query
  before the migrator, and a database name that does not exist ends the boot (`database "…" does not exist`).
- **Kafka.** NestJS appends `-server` to the client and group ids unless `postfixId` is `''`. kafkajs resumes from
  a committed offset whatever `fromBeginning` says. Both are handled ([04 §2](04-runtime-and-deployment.md#2-kafka-transport)).
- **Errors through Kafka.** An exception that leaves a `@MessagePattern` method becomes a `kafka_nest-err` header
  with a serialised exception, which the Python client does not understand. The dispatcher catches everything.
- **Unique indexes created with `CREATE UNIQUE INDEX`** keep their names: `SvtTestTypeConfig_testTypeId_name_idx`
  (a type config's name is unique per test type) and `SvtTestTemplate_dutType_testTypeConfigId_idx` are declared
  with `@Unique({ name })`. Every other constraint takes the naming strategy's name.
- **Composite primary keys** of two enums (`AsicFamilyTypeBlockList`) or of a relation and an enum
  (`ProbeCardFamilyType`, `SvtTestListToEntityName`): `primary: true` on both properties plus `[PrimaryKeyProp]`.
- **Line endings.** The repository stores LF; on Windows `core.autocrlf=true` checks out CRLF. Tools that read files
  byte by byte must tolerate `\r` (MSYS `grep` strips it silently, so it cannot be used to detect it).
- **The debug log writes the values of each query.** With `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY=DEBUG` (the default of
  `.env.development`) MikroORM logs every query with its values. A transaction that writes a password hash therefore
  runs with `loggerContext: { enabled: false }`, which turns the query log off for that transaction only (§7, Users).
- **A transaction started by a test runs the agent's work inside it.** MikroORM keeps the transaction of
  `em.transactional(cb)` in the async context, so a request sent from inside `cb` joins it as a savepoint. A test
  that holds a lock while the agent works uses `em.begin()` and `em.commit()` instead (`users.e2e-spec.ts`).

## 7. Notes per domain

Implementation details behind the decisions of [01 §6](01-behaviour-decisions.md#6-decided-while-implementing-per-domain).

- **Wafers.** `CreateWafer` writes the wafer, its `Location at creation` row and all ASICs (`em.insertMany`) in one
  transaction. `UpdateWaferLocation` is validated with an app-local DTO (`SvtDbAgentNextWaferLocationRecordDto`):
  the contract's record DTO had no validators on `note`, which the whitelist would reject.
- **ASICs.** `chipId` on every item comes from one extra query per page (the `Chip` rows of the page's ASIC ids).
- **Chips.** `familyType` comes from a populated `asic` relation; the `familyTypes` filter is a condition on that
  relation. The e2e harness boots the application with `SVT_DB_AGENT_FEATURE_CHIP_BLOCKS` for
  `chip-blocks.e2e-spec.ts` (`new TestSetup({ env })`); `chips.e2e-spec.ts` covers the default.
- **Wafer probing** (`db/data/wp/`). The machine reply type is `EpicWpMachine`, which carries the two
  orientations since 2026-11-16 (until then the handlers had a wire type of their own). Probe cards and their family
  types have no create message; the e2e suite seeds them with SQL (`test-e2e/utils/wp-fixtures.ts`).
- **WP agent sessions and alignments** (`db/data/wp/svt-db-wp-agent.repository.ts`, `handlers/wp-agent/`).
  - `lockWpMachine(em, machineId)` takes `pg_advisory_xact_lock(SVT_DB_WP_MACHINE_LOCK, machineId)`, the form with two
    `int4` keys, which PostgreSQL keeps apart from the one key of `SVT_DB_USERS_UPDATE_LOCK`. The five writes of a
    machine (open, close, the two setup writes of `svt-db-wp-machines.repository.ts`, the alignment) call it first in
    their transaction, then `checkWpMachineSession(em, machineId, sessionId)` where the guard applies. The handlers
    check that the machine exists before: an id out of the range of `int4` would make the lock call fail.
  - What a write decides on is read after the lock with `refresh: true`. The request's identity map can hold an
    entity read before the lock (the handler's own check of the machine), and `transactional` forks it with its
    identity map; a `findOne` by id answers from the map without a query.
  - The database stamps `openedAt`, `closedAt` and `alignedAt` in UTC (`SVT_DB_UTC_NOW_SQL`, `now() AT TIME ZONE
    'utc'`, whatever the `TimeZone` of the server or of the connection; `test-e2e/wp-agent/wp-agent-time-zone`
    checks it in `Europe/Zurich`): an insert takes the default, and a close is
    `em.nativeUpdate(…, { closedAt: raw(SVT_DB_UTC_NOW_SQL), … })`, before the insert of a take-over (the unique
    index on the open rows checks each statement). A `Date` of Node is not written.
  - `findOperatingData` reads in `em.transactional(…, { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true })`.
  - The e2e spec puts two requests in a known order behind a table lock (`lock table … in share mode` in a test
    transaction opened with `em.begin()`), as `users.e2e-spec.ts` does: the first waits at its write, the second at
    the advisory lock. Without the advisory lock, the second open would end with the generic text of a unique
    violation.
- **Test setups and types.** `configBody` is `@Property({ type: 'text', lazy: true })`: lists never load it, and the
  two `Get*ConfigBody` messages populate it.
- **Test types.** The tool of a test type is `SvtDbSvtTestTypeTool`, a union of two texts or two `null`s, so the
  repository cannot write one without the other. `UpdateSvtTestType` reads which keys `data.update` has: after the
  DTO, an absent key is `undefined` and a `null` stays `null` (`dutTypes: null` is taken as absent).
- **Tests.** The two device filters are resolved through the link tables first and intersected with `ids`; the
  rest is one `findAndCount`. The filter `testStates` is one `$or` of up to four conditions (the result statuses,
  `RUNNING`, `QUEUED`, `PENDING`) under `$and`, because the `$or` of the query is taken by `testResultStatuses`.
  `findDevice` reads the device of a kind and an id; `CreateSvtTest` checks with it that the device exists, and
  `GetSvtTestProcessingData` gives its serial number and DUT type.
- **The queue of the tests and the guarded start** (#484, `svt-db-svt-tests.repository.ts`).
  - The state of a test is `svtDbSvtTestStateOf(test)`, from `testResultStatus`, `startedAt` and `queuedAt`; the
    repository has a constant for each of the three states without a result (`SVT_DB_SVT_TEST_STATE_PENDING`,
    `_QUEUED`, `_RUNNING`). In the filter `testStates` (`stateCondition`), the three never reach `testResultStatus IN
    (…)`, which fails for a value that the enum of the database does not have.
  - **The row lock.** `queue`, `finishQueued` and `start` lock the rows of their tests first in their transaction:
    `lockTests(em, ids)` is a `find` without `populate`, with `lockMode: LockMode.PESSIMISTIC_WRITE`,
    `orderBy: { id: 'asc' }` and `refresh: true` (`SELECT … FOR UPDATE`). It is the first row lock of the code base:
    the other guarded writes take an advisory lock. No relation is populated because PostgreSQL refuses `FOR UPDATE`
    on the nullable side of an outer join, which a populated user (`createdByUser`) would add. The order of the ids
    keeps two of these writes from a deadlock. What the write decides on is the state read by this `find`, after the
    lock: under `READ COMMITTED`, `FOR UPDATE` waits for a transaction that changed the row, and returns the row as
    that transaction left it.
  - The write is one `em.nativeUpdate` for all the ids that pass: `queuedAt` (and the `finishedAt` of an end in the
    queue) is `raw(SVT_DB_UTC_NOW_SQL)`, so all the tests of one request get the time of the transaction. The rows are
    read again after it (`refresh: true`, with `testSetupConfig` populated for the setup of each test), and the
    results come in the order of the request.
  - `start` returns `notFound`, `hasResult` (the handler's `BadRequest`) or `started` with the start that it replaced,
    for the warning of the handler. `update` writes the columns of a finish only, so no code path starts a test past
    the guard.
  - `findQueue` is one `findAndCount` with the condition of the state `QUEUED` from `stateCondition` (so the rule is
    written once for the filters, and once in `svtDbSvtTestStateOf`), the filter `testSetupIds` as a condition on
    `testSetupConfig.setup`, ordered by `queuedAt`, then `id`. Every test that
    the repository returns has `createdByUser` and `queuedByUser` populated (`TEST_USERS`).
  - The e2e spec `test-e2e/svt-tests/svt-test-queue.e2e-spec.ts` puts a start and an end in the queue of one test in a
    known order behind a table lock (`lock table … in share mode`: the first request locks its row and waits at its
    write, the second waits for the row lock of the first), as the WP agent spec does with its advisory lock.
- **`GetSvtTestProcessingData`.** `findProcessingData` reads in `em.transactional(…, { isolationLevel:
  IsolationLevel.REPEATABLE_READ, readOnly: true })`, every read with the `em` of the transaction.
  `findSvtTestTypeWithDutTypes(em, id)` is the read with which `CreateSvtTestType` and `UpdateSvtTestType` answer (the
  private `findAllIn` before #473), exported. `findSvtTestSetupWithDefault(em, id)` reads one setup and the id of its
  default configuration with `defaultConfigIds`, the helper of `findPage`. The e2e spec checks that every statement of
  the message runs in that transaction, and that a write committed after its first statement does not show. The handler builds the parts with the functions of the list messages, exported from
  their handlers files: `toSvtTestTypeWire`, `toSvtTestTypeConfigWire`, `toSvtTestSetupConfigWire`,
  `toSvtTestSetupWire`, as `toWpMachineWire` is for `GetWpMachineOperatingData`.
- **Users** (`db/data/users/`).
  - `passwordHash` is `lazy: true`: a list never loads it, and only `findCredentialsByLogin` populates it. The
    handlers build every reply with `toWire`, which has no hash; only `GetUserCredentials` adds it.
  - `create` and `updatePasswordHash` run their transaction without the query log (§6).
  - `create` inserts with `ON CONFLICT DO NOTHING` (for every unique constraint: the login, and the key when a row
    entered by hand with its own id has left the identity behind) and reads "no row back" as a duplicate: a
    duplicate is no failing statement. PostgreSQL logs the text of a failing statement (`log_min_error_statement`
    is `error` by default), and the text holds the hash (next point). The e2e spec proves it: the dispatcher's
    warning `CreateUser: unique constraint violated`, which only a failing insert gives, is never written.
  - **Known limit: the hash is in the text of the statement.** MikroORM puts the values into the SQL text that it
    sends (it does not send them as parameters). A database server that logs statements (`log_statement`,
    `log_min_duration_statement`, or a statement that fails for another reason) therefore logs the hash, also on
    success. Keep the logging of statements off on the servers, and treat the server log as secret as the hashes.
  - The last-Admin rule is the pure function `removesLastActiveAdmin` (unit spec next to it). `update` calls it in
    the transaction of the write. The transaction first takes the advisory lock `SVT_DB_USERS_UPDATE_LOCK`
    (`pg_advisory_xact_lock`, released at commit): the updates of users run one at a time, so two updates at the
    same time cannot both remove an Admin of the last two. It is the only lock taken before the write, so two
    updates cannot deadlock, and it locks no user row, so it does not wait for a row that another table locks
    through a foreign key. Users are changed rarely, so one update at a time costs nothing.
  - The DTOs trim `login` and `name` with `@Transform` before they validate them; `login` is also lower-cased.
    `GetUserCredentials` normalises `data.login` with the same function. The check `SvtUser_login_check` refuses
    any other login in the database.
  - Lengths are checked with `HasTextLength` (`modules/dispatch`), which counts code points as a `varchar(n)`
    column does. class-validator's `@Length` does not count U+FE0F and U+FE0E: a name of 100 characters and
    U+FE0F would pass it and then fail in the column with `UnexpectedError`.
