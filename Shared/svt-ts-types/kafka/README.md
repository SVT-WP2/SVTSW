# svt-ts-types/kafka

The Kafka contracts of SVTSW as plain TypeScript: the contract between `epic-measure-api` (the BFF) and the DB agent
(`svt-db-agent-next`, and the mock `epic-db-agent`), the contract of the WP agent (`svt-wp-agent-next`,
`wp-agent-next/`), the contract of the agent of a test setup (`svt-test-processing-agent`, `test-processing-agent/`) and
the contract of the Supervisor (`svt-supervisor`, `supervisor/`). Each contract file in `Documentation/Kafka/` (repository
root) is the authority for its own namespace, and the namespace is its TypeScript mirror: `svt.db-agent-next.kafka.yaml`
for the DB agent; the sections below name the others. (`svt.db-agent.kafka.yaml` there is the contract of the frozen
C++ agent.)

It is the second entry point of `Shared/svt-ts-types` ([`../README.md`](../README.md)) and obeys the same rule as
`svt-ts-types` ([`../main`](../main/README.md)): dependency-free — types, enums and plain classes only, **no**
decorators, **no** `@nestjs/*`, `class-validator`, `rxjs`, and **no** imports from `epic/*` or `epic-ui/*`
(`SVT_TS_TYPES_RESTRICTED_IMPORTS`, run by `npm run lint:shared` in `UI/`).

- The Node apps import it as `svt-ts-types/kafka` (see `UI/tsconfig.base.json`).
- Angular code must not: the browser never talks to Kafka, and the message classes and enums would end up in the
  SPA bundle. `UI/eslint.config.mjs` rejects the import in `apps/epic-measure-ui` and `libs/epic-ui`.
- It imports the HTTP contract types through the alias `svt-ts-types`, never the other way round.

## Layout

```
src/
├── common/                 message envelope: EpicKafkaMessage(Class), EpicKafkaReplyMessage(Class), reply status / error
├── db-agent/
│   ├── kafka-messages/     one `SvtDbAgentKafka<X>` namespace per domain + the topic names (`SvtDbAgentKafka`)
│   └── models/             wire types that differ from the HTTP shape, and the Kafka filters
├── supervisor/
│   └── kafka-messages/     `SvtSupervisorKafka`: the topics and their settings, the headers, the three message types,
│                           their request and reply classes, and the state event
├── test-processing-agent/
│   └── kafka-messages/     `SvtTestProcessingAgentKafka`: the topics and their settings, the headers, the three message
│                           types, their request and reply classes, and the state event
└── wp-agent-next/
    └── kafka-messages/     `SvtWpAgentNextKafka`: the topics and their settings, the headers, the eight message types,
                            their request and reply classes, and the state event
```

## Wire types

The messages carry the `svt-ts-types` types directly while the Kafka shape equals the HTTP shape
(`PageReplyMessageData<EpicAsic>`, `create: EpicAsicCreateRequest`). `db-agent/models` holds a type only where the
two differ: `EpicSvtTestEntity` (no `status` — the BFF derives it), the WP machine updates (extra `wpMachineId`), the
Kafka-only `EpicSvtTestStartUpdate` / `EpicSvtTestFinishUpdate` and the `EpicGetAll<X>QueryFilter` filters. The `data`
of `Update<Entity>LocationMessage` is the HTTP body plus the entity id, typed in its message file: it has no user,
because the user travels in the header `svt_userId`.

## The WP agent

`SvtWpAgentNextKafka` mirrors `Documentation/Kafka/svt.wp-agent-next.kafka.yaml`. Its replies have nine statuses with
their codes (`EpicWpAgentReplyStatus` and `EPIC_WP_AGENT_REPLY_CODE` of `svt-ts-types`, not the four of
`EpicKafkaReplyStatus`), so its reply classes extend `SvtWpAgentNextKafka.ReplyMessageClass`, which writes the four
keys in the order of the wire. The state document and the command entry are `svt-ts-types` types, because the UI shows
them.

What needs RxJS or NestJS around the contract — `mapEpicKafkaMessageData()`, `processKafkaReplyError()`, the
decorated DTOs — stays in `UI/libs/epic/entities`.

## The agent of a test setup

`SvtTestProcessingAgentKafka` mirrors `Documentation/Kafka/svt.test-processing-agent.kafka.yaml` (#474), in the form of
`SvtWpAgentNextKafka`: every request names its setup by `data.testSetupId`, the replies have the nine statuses with
their codes of `EpicTestProcessingReplyStatus` and `EPIC_TEST_PROCESSING_REPLY_CODE` (`svt-ts-types`), and its reply
classes extend `SvtTestProcessingAgentKafka.ReplyMessageClass`. The state document (`EpicTestProcessingState`) and the
phase of a test are `svt-ts-types` types (`test-processing/`), because the UI shows them.

## The Supervisor

`SvtSupervisorKafka` mirrors `Documentation/Kafka/svt.supervisor.kafka.yaml` (#485), in the form of
`SvtTestProcessingAgentKafka`: the same envelope and headers, but a request names no setup (`{ type, data }`; one
Supervisor serves an installation). The replies have the nine statuses with their codes of `EpicSupervisorReplyStatus`
and `EPIC_SUPERVISOR_REPLY_CODE` (`svt-ts-types`), and its reply classes extend `SvtSupervisorKafka.ReplyMessageClass`.
The state document (`EpicSupervisorState`), the phase of a setup, and the item of the answer of `RunTests` and
`CancelTests` (`EpicSupervisorTestResult`, `EpicSupervisorTestOutcome`) are `svt-ts-types` types (`supervisor/`),
because the UI shows them.
