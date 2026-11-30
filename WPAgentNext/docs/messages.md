# WPAgentNext: what the agent does for each message

The behaviour of the agent, message by message, as the code does it today. The interface itself (the topics, the
envelope, the statuses, the headers, the schemas) is the contract,
[svt.wp-agent-next.kafka.yaml](../../Documentation/Kafka/svt.wp-agent-next.kafka.yaml); the inside is
[architecture.md](architecture.md).

## 1. Every request

1. **Routing.** The agent acts only on a request whose `data.wpMachineName` names its machine (trimmed, compared
   without case). Every other record gets no reply: a request for another machine is ignored without a log line above
   debug; a record that is not JSON, has no text `type` or no text `data.wpMachineName` gets one log line.
2. **Taken before.** A request whose `kafka_correlationId` the agent took in the last 10 minutes (at most 1000 ids) is
   dropped with a log line: no run, no reply.
3. **Age.** By the time stamp of the record (the broker's, `LogAppendTime`): older than 30 s, `Unavailable`
   `The request is too old (<n> s): send it again`; more than 30 s in the future, `Unavailable`
   `The clocks of the broker and the agent differ by <n> s`. Not run.
4. **Type.** An unknown `type`: `BadRequest` `Unknown request type: <type>`, reply type `<type>Reply`.
5. **Data.** `data` that is not an object: `BadRequest` `data must be an object`. (A record without an object `data`
   never gets here: it names no machine.)
6. **The handler.** Its result is the `data` of a `Success`. A refusal is its status and message. An error that the
   handler did not expect is `UnexpectedError` `Unexpected error while processing <type>`; the error goes to the log
   only.
7. **The reply** goes to `kafka_replyTopic` (none without it), to the partition of `kafka_replyPartition`, with
   `kafka_correlationId` copied and `kafka_nest-is-disposed` set. The log has one line per request for this machine:
   `<type> → <status> in <n> ms user=<id, -, or invalid> [<correlation id>]`, never a raw value of the request.

The header `svt_userId` is read (its text, `null` for a header without text, nothing when it is missing) and handed to
the handler; no message checks it yet (#432).

## 2. GetState

`{ "type": "GetState", "data": { "wpMachineName": "<name>" } }` → `GetStateReply` with `{ state }`: the state document
of this moment, with the `seq` of the last event (0 before the first) and `sentAt` now. It reads nothing from the
machine and makes no event. No user needed.

## 3. The state event

On `svt.wp-agent-next.state`, key the machine name, value `{ "type": "WpMachineState", "data": { "state": { ... } } }`,
from an active agent only:

- when the instance becomes active;
- after every real change of the state (all the changes of one turn of the event loop are one event; a change of
  `db.checkedAt` alone is none);
- every `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS` (5 s), changed or not; the timer waits for nothing.

`seq` grows by one with every event of a run; an event that cannot be sent is dropped (logged once until events go out
again). One event is on its way at a time; a change meanwhile makes one more event after it.

What the state holds today:

| Key | Today |
|---|---|
| `wpMachineName`, `agent` | from the configuration and the start (`agent.mock` is `SVT_WP_AGENT_NEXT_TOOL_MOCK`) |
| `db` | the last read of the DB agent: `ok`, `lastError`, `checkedAt` |
| `machine`, `setup`, `alignment`, `session` | from the last read that was answered (below); `session.userName` is `null` until #432 |
| `oldAgent` | `{ active: false, seenAt: null }` until #431 |
| `tool`, `connection` | not running, not connected, until #429 and #430 |
| `operation`, `lastResult`, `facts` | `null` until #430 |
| `unmet` | `toolRunning` and `connected` always; `waferLoaded` while the record has no wafer with a load record; `aligned` while there is no alignment; never `idle` |
| `hints` | `[]` |

## 4. The read of the machine's data

At every tick of the state timer when no read is pending, once when the instance becomes active, and once when the
client of the DB agent becomes able to send (while the instance is active), the agent sends
`GetWpMachineOperatingData { wpMachineName }` to the DB agent ([its messages](../../DbAgentNext/docs/messages.md)) and
waits at most `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`:

| Reply | State |
|---|---|
| `Success` | `db.ok` true; `machine { id, address: hostName, port: connectionPort }`; `setup.wafer` `{ id: loadedWaferId, orientation: loadedWaferOrientation, loadId: loadedWaferLoadId }` or null; `setup.probeCard` `{ id: installedProbeCardId, orientation: installedProbeCardOrientation }` or null; `alignment { loadId: waferLoadId, alignedAt, projectName, alignmentProject, die: { col: alignDieCol, row: alignDieRow }, userId: alignedByUserId }` or null; `session { id, userId, userName: null, process, openedAt }` or null |
| `NotFound` | `db.ok` true; `machine`, `setup`, `alignment`, `session` null |
| any other status | `db.ok` false, `db.lastError` `The DB agent answered <status>: <message>`; the rest stays |
| no reply | `db.ok` false, `db.lastError` `The DB client is not ready` or `The DB agent did not answer within <n> ms`; the rest stays |

`db.checkedAt` is the time of the last attempt. The agent also keeps whether the DB agent ever answered since the start
(`dbEverRead`): later tickets answer "not read yet" (503) apart from "no record" (404). A changed `hostName` shows in the
next state, with no restart; the address is kept nowhere else.

## 5. The other messages

`GetCommands` (#429), `ExecuteCommand` (#430), `OpenSession`, `CloseSession`, `TakeOverSession` (#432),
`SetLoadedWafer`, `SetInstalledProbeCard` (#433): the contract describes them whole; until their ticket the agent
answers them `BadRequest` `Unknown request type: <type>`. Each ticket adds its section here.

The mock agent (#441, [mock.md](mock.md)) answers all eight already, with the texts of those tickets; it is what the BFF
and the page are built against until the agent answers them.

## 6. Known limits

- A request produced while no agent of its machine runs, or in the moment of a restart or of a change of the group
  (a second instance joining or leaving), gets no reply: its sender times out.
- Two instances with one machine name are a mistake of configuration: one serves, the other waits and says so.
- The correlation ids that the agent took live in the memory of its run: a second copy of a request (a sender's
  producer that sent again) that reaches the topic only after a restart of the agent, or after the partition went to
  another instance, is run there. The producer of a sender sends again within seconds, so this needs a restart in
  exactly that moment.
- The first read of the DB at the start: the consumer of requests and the client of the DB agent join their groups at
  the same time. When the instance becomes active before the client can send, that read fails with
  `The DB client is not ready` (one state event says so), and the agent reads again as soon as the client can send.
