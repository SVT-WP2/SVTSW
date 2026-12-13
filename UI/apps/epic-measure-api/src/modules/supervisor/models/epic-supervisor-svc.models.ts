/** The times of the Supervisor module, in milliseconds. A spec gives shorter ones (`EpicSupervisorSvc.SETTINGS`). */
export type EpicSupervisorSettings = {
    /** How long `GET /supervisor/state` waits for the reply of `GetState`. */
    readWaitMs: number
    /** How long `POST /supervisor/tests/run` waits for the reply of `RunTests`. */
    runWaitMs: number
    /**
     * How long `POST /supervisor/tests/cancel` waits for the reply of `CancelTests`: the Supervisor may wait for a start
     * and ask agents to abort before it answers (at most about 25 s).
     */
    cancelWaitMs: number
    /** The Supervisor is online while a state of it arrived within this time. */
    onlineMs: number
    /** How long the consumer of the state events waits before it connects again after it failed or ended. */
    consumerRetryMs: number
}

/** The times of the ticket (#488). */
export const EPIC_SUPERVISOR_SETTINGS: Readonly<EpicSupervisorSettings> = {
    readWaitMs: 3_000,
    runWaitMs: 15_000,
    cancelWaitMs: 30_000,
    onlineMs: 15_000,
    consumerRetryMs: 5_000,
}

export namespace EpicSupervisorSvc {

    /** The DI token of the module's Kafka client. */
    export const SERVICE_NAME = 'EPIC_SUPERVISOR_MICROSERVICE'

    /** The DI token of the module's `EpicSupervisorSettings`. */
    export const SETTINGS = 'EPIC_SUPERVISOR_SETTINGS'

    /** The `clientId` and `groupId` of the Kafka client; NestJS adds `-client` to both. */
    export const KAFKA_CLIENT_ID = 'epic-ui.supervisor'

    /**
     * The start of the consumer group of the state events: a new group at every start of the BFF
     * (`epic-ui.supervisor-state.<random>`), with no stored offsets, so that a restart replays no old states.
     */
    export const STATE_GROUP_PREFIX = 'epic-ui.supervisor-state.'

    /** The `clientId` of the consumer of the state events. */
    export const STATE_CLIENT_ID = 'epic-ui.supervisor-state'

    /** The `503` of `run` and `cancel` while no state of the Supervisor arrived in the last `onlineMs`: nothing was sent. */
    export const NOT_RUNNING_MESSAGE = 'The Supervisor does not run: tests cannot be queued or cancelled now'

    /** The `503` of `run` and `cancel` when the Supervisor did not reply within the wait. */
    export const NO_REPLY_MESSAGE = 'The Supervisor does not answer'

    /** The `500` of a reply that is no reply envelope, or a `Success` whose data the BFF cannot read. */
    export const UNREADABLE_REPLY_MESSAGE = 'The Supervisor sent a reply that the BFF cannot read'

    /** The message of a refusal whose `error.message` is empty. */
    export function answeredMessage(status: string): string {
        return `The Supervisor answered ${status}`
    }

}
