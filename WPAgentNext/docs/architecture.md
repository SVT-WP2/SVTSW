# WPAgentNext: architecture

How the agent works inside, today. The plan is [2026-11-wp-agent-next-poc](../../Documentation/decisions/2026-11-wp-agent-next-poc.md);
the Kafka interface is [svt.wp-agent-next.kafka.yaml](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml); what the
agent does for each message is [messages.md](messages.md).

## The modules

```mermaid
flowchart LR
  subgraph kafka["modules/kafka"]
    TOP["topics"]
    CON["request consumer<br/>(plain kafkajs)"]
    INS["instance:<br/>joining, active, standby"]
    PRO["producer"]
    RW["reply writer"]
  end
  DIS["modules/dispatch<br/>dispatcher"]
  H["modules/handlers<br/>GetState"]
  ST["modules/state<br/>state service + publisher"]
  DB["modules/db<br/>DB client + reader"]
  HE["modules/health"]
  LC["app/lifecycle<br/>start and stop"]

  CON -- "GROUP_JOIN" --> INS
  CON -- "hand over, not awaited" --> DIS
  DIS --> H
  H --> ST
  CON -- "reply" --> RW --> PRO
  ST -- "event" --> PRO
  ST -- "tick" --> DB
  INS -- "active" --> DB
  INS -- "active" --> ST
  DB -- "update(change)" --> ST
  LC --> TOP & PRO & CON & ST & DB
```

| Module | What it holds |
|---|---|
| `config/` | The environment class (`class-validator`) and the typed configuration. A wrong value ends the start. |
| `modules/kafka/` | `SvtWpAgentNextKafkaTopics` (creates the topics), `SvtWpAgentNextKafkaProducer` (the one producer), `SvtWpAgentNextRequestConsumer` (the consumer of requests, the routing and the checks), the reply writer, `SvtWpAgentNextInstanceService` (active or standby), the partition assigner, the health indicator. |
| `modules/dispatch/` | `SvtWpAgentNextDispatcher`: finds the handlers by their decorator and turns every outcome into a reply envelope. Free of Kafka. |
| `modules/handlers/` | One folder per group of messages: here `state/` (`GetState`). |
| `modules/state/` | `SvtWpAgentNextStateService` (the one state document) and `SvtWpAgentNextStatePublisher` (the events and the timer). |
| `modules/db/` | `SvtWpAgentNextDbClient` (the DI token; the real `SvtWpAgentNextKafkaDbClient`, a fake in `testing/`) and `SvtWpAgentNextDbReader` (the periodic read of the machine's data). |
| `modules/health/` | `GET /health` with one indicator, `kafka`. |
| `modules/commands/` | The command list (#441, used by the agent from #429): `buildSvtWpAgentNextCommandList(describe, extra?)` turns a `wptool describe` document into the entries of `GetCommands`, with the rules of the plan each in one table (`svt-wp-agent-next-command-rules.ts`: the groups, `requires`, `hints`, the commands that need a wafer or an alignment, the parameters that come from the setup, the `hints` of the state). `readSvtWpAgentNextToolDescribe` reads a `describe` document. |
| `modules/contract/` | The types of the contract checked at run time (`shapeOfState`, `shapeOfCommand`, `svtWpAgentNextReplyProblems`), for the specs. Typed with the types they mirror: a key added to or removed from a type fails `npm run typecheck` until the shape follows. |
| `modules/mock/` | The mock agent (#441, [mock.md](mock.md)): the second entry point's module, its machine, its memory and its handlers. Not part of the agent's bundle. |
| `app/` | The app module and `SvtWpAgentNextLifecycle`: the start and the stop, in their order. |

## Two entry points

The app has two entry points, and every build makes both (`webpack.config.js`, the `webpackConfigPath` of
`nest-cli.json`):

- `src/main.ts` → `dist/main.js`: the agent (`AppModule`), started with `npm start` / `npm run start:prod`.
- `src/main.mock.ts` → `dist/main.mock.js`: the mock agent (`SvtWpAgentNextMockAppModule`), started with
  `npm run start:mock` / `npm run start:mock:prod`. It has the Kafka layer, the dispatcher, the state and its
  publisher, `GetState`, the health check and `SvtWpAgentNextLifecycle` of the agent as they are; in place of
  `modules/db/` and of the agent's later modules it has `modules/mock/`, whose stand-in client of the DB agent sends
  nothing. See [mock.md](mock.md).

The agent imports nothing of `modules/mock/`; its bundle has none of it.

## How a request flows

1. kafkajs gives a record of `svt.wp-agent-next.request` to `eachMessage` of the consumer.
2. The consumer reads it (`readRequestRecord`): the value must be JSON with a text `type` and a text
   `data.wpMachineName`; else one log line, no reply.
3. A request for another machine (trimmed, compared without case) is ignored: no reply, no log above debug.
4. A correlation id that the agent took in the last 10 minutes is dropped (`SvtWpAgentNextSeenRequests`): no run, no
   reply.
5. A record older than 30 s by the broker's time stamp, or as much in the future, is answered `Unavailable`.
6. Else the request goes to the dispatcher, **without waiting** for it: `eachMessage` returns at once, and the next
   record is read meanwhile. The promise ends in a `catch` that logs.
7. The dispatcher finds the handler; an unknown type, `data` that is not an object, a refusal and an error each become
   a reply envelope.
8. The consumer logs one line (`<type> → <status> in <n> ms user=<id or -> [<correlation id>]`) and, when the request
   named `kafka_replyTopic`, the reply writer builds the reply record (the partition of `kafka_replyPartition`,
   `kafka_correlationId`, `kafka_nest-is-disposed`, the envelope in key order), and the producer sends it. A reply that
   cannot be sent is logged.

## Active and standby

The request topic has one partition, and the consumer group is the same for every instance of one machine. The broker
gives the partition to one member: that instance is **active** (`SvtWpAgentNextInstanceService`, told by the kafkajs
event `GROUP_JOIN`). Another member gets nothing and is **standby**: it sends no state event, reads nothing from the DB,
and logs `Another agent instance serves <machine>: this one waits` once a minute. Before its consumer has joined (the
start, a crash, the stop) an instance is **joining**, and acts as standby.

- The partition stays with the member that holds it: the assigner `svtWpAgentNextHolderAssigner` has each member say
  in its join what it holds, and the leader keeps it there. kafkajs's own assigner would give it to the first member id
  in sorted order, and the broker makes member ids at random, so a second instance would take it over half of the time.
  A member that holds nothing (all of them at a common start, or after a crash, which clears the claim) gets it round
  robin. Two claims of one partition (a member that the broker dropped for silence, and rejoins still claiming it) go
  to the first in sorted order. Within one generation of the group the partition goes to one member only.
- A broker restart (tried on the e2e broker with two instances of one name): the active one crashed with
  `restart: true` and served again about 20 s later; the other one stayed standby; at no moment did both serve.
- When an instance becomes active, the listeners of `onActive` run (today: the first read from the DB, and a state
  event). When an active instance stops being active, the listeners of `onInactive` run (none yet; #430 lets the tool
  give the machine back).
- A clean stop of the active instance leaves the group at once, and the standby one gets the partition. After a crash
  the broker waits for the session timeout of the consumer, 10 s.
- After every change of the group the active consumer starts at the end of the topic (the group has no stored
  offset): a request produced in that moment can be lost.

## A crash of the consumer

kafkajs starts a consumer again by itself when its error can be retried (`consumer.crash` with `restart: true`): the
agent does nothing. When it does not (`restart: false`), the agent disconnects that consumer, waits 5 s, and builds one
new consumer with the same group. The events of an old consumer are ignored; there is never more than one.

## The state

`SvtWpAgentNextStateService` holds the one state document of the contract (`WpAgentState`), with every key from the
start. It changes only through `update(change)`: a change gives the keys that change, each with its whole new value;
`unmet` follows from the rest. `update` compares before and after; a real change tells the publisher, which sends one
event for all the changes of one turn of the event loop. A change of `db.checkedAt` alone is no real change.

`SvtWpAgentNextStatePublisher`:

- sends the document on `svt.wp-agent-next.state` (key: the machine name; value `{ type: 'WpMachineState', data: { state } }`)
  after a real change, when the instance becomes active, and every `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS`;
- gives every event the next `seq` and `sentAt` now; `GetState` gives the current `seq` without an event;
- sends one event at a time: a change while one is on its way makes one more event after it, with the document of that
  moment, so events never overtake each other; an event that cannot be sent is dropped (and said once in the log);
- calls the listeners of the tick (the read from the DB) without waiting for them: the timer is on time.

## The data of the DB

`SvtWpAgentNextDbReader` sends `GetWpMachineOperatingData { wpMachineName }` at every tick when no read is pending,
once when the instance becomes active, and once when the client of the DB agent becomes ready (`onReady`): at the
start the consumer of requests and the client join their groups at the same time, and the read of the activation often
finds the client not ready. A standby instance reads nothing. The answer is a normal change of the
state (`stateOfOperatingData`): `Success` gives `db.ok`, `machine`, `setup`, `alignment` and `session`; `NotFound` gives
`db.ok` and nulls; any other status, or no reply, gives `db.ok: false` with the reason, and the rest stays.
`SvtWpAgentNextStateService.dbEverRead` says whether the DB agent ever answered since the start.

`SvtWpAgentNextKafkaDbClient` is a NestJS `ClientKafka` on `svt.db-agent.request`. It connects in the background, tries
again every 5 s, and can send once its consumer holds its partition of `svt.db-agent.request.reply` (`isReady`; it
tells the listeners of `onReady` then); a request before that rejects with `The DB client is not ready`. Its consumer
group is `svt-wp-agent-next.<machine>.<instance id>-client`: one group per run of the agent, so that two instances of
one machine never fight over the one partition of the reply topic, and it never commits, so the broker forgets the
group of a run that ended. A crash of its consumer makes it not ready until the consumer joins again; when kafkajs does
not start the consumer again (`restart: false`), the client is closed and a new one connects after 5 s. (The
`ClientKafka` is a small subclass that reports the join and the crash of its consumer: `setConsumerAssignments` and
`registerConsumerEventListeners`.)

## Start and stop

`SvtWpAgentNextLifecycle` (`src/app/`), called by `main.ts` after `app.init()` (which registers the handlers):

1. the topics: created when missing; while the broker does not answer, again every 5 s, said in the log;
2. the producer;
3. the client of the DB agent, in the background;
4. the consumer of requests (it joins its group; the first read from the DB comes when it becomes active);
5. the timer of the state;
6. `main.ts` listens on the HTTP port.

The stop (`enableShutdownHooks`, `beforeApplicationShutdown`): the consumer of requests, the timer, the client of the DB
agent, the producer. `main.ts` also logs an unhandled rejection instead of letting it end the process.
