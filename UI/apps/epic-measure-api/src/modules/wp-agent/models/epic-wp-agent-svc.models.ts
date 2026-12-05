/** The times of the WP agent module, in milliseconds. A spec gives shorter ones (`EpicWpAgentSvc.SETTINGS`). */
export type EpicWpAgentSettings = {
    /** How long `GET .../state` and `GET .../commands` wait for the reply of `GetState` and `GetCommands`. */
    readWaitMs: number
    /** How long `POST .../commands` waits for the reply of `ExecuteCommand` before it answers `202`. */
    commandWaitMs: number
    /** How long the routes of the session and of the setup wait for their reply. */
    changeWaitMs: number
    /** A machine is online while a state of it arrived within this time. */
    onlineMs: number
    /** The keep-alive of the stream: one event of the type `ping` this often. */
    pingMs: number
    /** How long the consumer of the state events waits before it connects again after it failed or ended. */
    consumerRetryMs: number
}

/** The times of the plan (#425, "The BFF and the page") and of the ticket (#435). */
export const EPIC_WP_AGENT_SETTINGS: Readonly<EpicWpAgentSettings> = {
    readWaitMs: 3_000,
    commandWaitMs: 20_000,
    changeWaitMs: 10_000,
    onlineMs: 15_000,
    pingMs: 15_000,
    consumerRetryMs: 5_000,
}

export namespace EpicWpAgentSvc {

    /** The DI token of the module's Kafka client. */
    export const SERVICE_NAME = 'EPIC_WP_AGENT_MICROSERVICE'

    /** The DI token of the module's `EpicWpAgentSettings`. */
    export const SETTINGS = 'EPIC_WP_AGENT_SETTINGS'

    /** The `clientId` and `groupId` of the Kafka client; NestJS adds `-client` to both. */
    export const KAFKA_CLIENT_ID = 'epic-ui.wp-agent'

    /**
     * The start of the consumer group of the state events: a new group at every start of the BFF
     * (`epic-ui.wp-agent-state.<random>`), with no stored offsets, so that a restart replays no old states.
     */
    export const STATE_GROUP_PREFIX = 'epic-ui.wp-agent-state.'

    /** The `clientId` of the consumer of the state events. */
    export const STATE_CLIENT_ID = 'epic-ui.wp-agent-state'

    export function noReplyMessage(wpMachineName: string): string {
        return `The WP agent of ${wpMachineName} does not answer`
    }

    /** The `503` of a command or a function (#463) while the agent is not online: nothing was sent. */
    export function notOnlineMessage(wpMachineName: string, onlineMs: number, what: 'command' | 'function' = 'command'): string {
        return `The WP agent of ${wpMachineName} is not online: it sent no state in the last ${Math.round(onlineMs / 1000)} s. `
            + `Check that it runs, then send the ${what} again`
    }

    export function unreadableReplyMessage(wpMachineName: string): string {
        return `The WP agent of ${wpMachineName} sent a reply that the BFF cannot read`
    }

}
