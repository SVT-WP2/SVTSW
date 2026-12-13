import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicTestProcessingStateSetup } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaSvtTestSetups } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig } from '../../config'
import { errorText, SvtTestProcessingAgentInstanceService } from '../kafka'
import { SvtTestProcessingAgentStateChange, SvtTestProcessingAgentStateService } from '../state'

import { SvtTestProcessingAgentDbClient, SvtTestProcessingAgentDbReply } from './svt-test-processing-agent-db-client'


/**
 * How often the log says that the DB has no record of the setup, while it has none: about once a minute. A read comes
 * every `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS`, and the first one (at the activation or when the client of the DB
 * agent gets ready) is not on the beat of the timer: the line is said again at the first read that comes at least this
 * long minus half a period after the last one, so between 45 and 75 s apart with the default period of 30 s.
 */
export const SVT_TEST_PROCESSING_AGENT_NOT_FOUND_LOG_MS = 60_000

/** A row of `SvtTestSetup` as the agent reads it: the DB allows `NULL` in both columns (`DbAgentNext/docs/database-schema.md` §5.4). */
type SvtTestProcessingAgentSetupRow = {
    name: string | null
    generalLocation: string | null
}

/**
 * What one read of the record of the setup gave: the record (as `setup` of the state shows it), no record, or a failure:
 * `answered` false when the DB agent gave no reply (the client is not ready, or the time ran out), true when it answered
 * another status or data that cannot be read.
 */
export type SvtTestProcessingAgentSetupRead =
    | { kind: 'found'; setup: EpicTestProcessingStateSetup }
    | { kind: 'none' }
    | { kind: 'failed'; reason: string; answered: boolean }

/**
 * The change of the state for a reply of `GetAllSvtTestSetups { filter: { ids: [<setup id>] } }`:
 *
 * - `Success` with the row of the setup: `db.reachable`, and `setup` with `found`, its `name` and `generalLocation` as the
 *   DB has them (a text, also an empty one, or `null`: the DB allows `NULL` in both), and `readAt`;
 * - `Success` without it: `db.reachable`, and `setup.found` false with nulls and `readAt`;
 * - any other status: `db.reachable` false with the reason; `setup` stays as it was.
 *
 * `null` for a `Success` whose data cannot be read (no list of items, or a row of the setup whose `name` or
 * `generalLocation` is missing or is neither a text nor `null`): the caller takes it as a failure.
 */
export function stateOfTestSetups(
    reply: SvtTestProcessingAgentDbReply,
    testSetupId: number,
    checkedAt: string,
): SvtTestProcessingAgentStateChange | null {
    if (reply.status !== EpicKafkaReplyStatus.Success) {
        const message = reply.error?.message ? `: ${reply.error.message}` : ''
        return { db: { reachable: false, checkedAt, lastError: `The DB agent answered ${String(reply.status)}${message}` } }
    }
    const items: unknown = (reply.data as Partial<SvtDbAgentKafkaSvtTestSetups.GetAllSvtTestSetupsReplyMessageData> | null)?.items
    if (!Array.isArray(items)) {
        return null
    }
    const row: unknown = items.find((item) => isObject(item) && item['id'] === testSetupId)
    const db = { reachable: true, checkedAt, lastError: null }
    if (row === undefined) {
        return { db, setup: { found: false, name: null, generalLocation: null, readAt: checkedAt } }
    }
    if (!isTestSetup(row)) {
        return null
    }
    return { db, setup: { found: true, name: row.name, generalLocation: row.generalLocation, readAt: checkedAt } }
}

/**
 * Reads the record of the setup of this instance from the DB agent (`GetAllSvtTestSetups` with
 * `filter: { ids: [<setup id>] }`) and puts it into the state (`db`, `setup`): when the instance becomes active and the
 * client of the DB agent is ready (else when the client becomes ready: at the start both consumers join their groups at
 * the same time), and then every `SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS`, when no read is pending. A standby instance
 * reads nothing. The answer is a normal change of the state: a read that found the same as before makes no event.
 *
 * - No row: `setup.found` is false; the agent keeps running and says so in its log about once a minute.
 * - No reply, or another status: `db` says why; the last `setup` stays.
 *
 * The timer starts with {@link start} (the lifecycle) and ends with {@link stop}. A read that is still on its way when
 * the instance gives its setup up (`onRelease`: standby, the stop, not active again) or when the reader stops changes
 * nothing and logs nothing when its answer comes: the state of an instance that serves no setup stays as it was.
 */
@Injectable()
export class SvtTestProcessingAgentSetupReader implements OnModuleInit {

    private readonly logger = new Logger(SvtTestProcessingAgentSetupReader.name)
    private readonly testSetupId: number
    private readonly periodMs: number
    private pending?: Promise<void>
    private timer?: NodeJS.Timeout
    /** Grows when the instance gives its setup up and when the reader stops: a read of an older generation is dropped. */
    private generation = 0
    /** What the last read that was answered gave: the log says a change of it. */
    private lastFound: boolean | null = null
    /** When the log last said that the DB has no record of the setup. */
    private notFoundSaidAt: number | null = null

    constructor(
        configService: ConfigService<SvtTestProcessingAgentConfig, true>,
        private readonly db: SvtTestProcessingAgentDbClient,
        private readonly state: SvtTestProcessingAgentStateService,
        private readonly instance: SvtTestProcessingAgentInstanceService,
    ) {
        this.testSetupId = configService.get('testSetupId', { infer: true })
        this.periodMs = configService.get('setupReadMs', { infer: true })
    }

    /** A read is on its way. */
    get isReading(): boolean {
        return this.pending !== undefined
    }

    onModuleInit(): void {
        this.instance.onActive(() => {
            if (this.db.isReady) {
                this.readIfActive()
            }
        })
        this.db.onReady(() => this.readIfActive())
        this.instance.onRelease(() => {
            this.generation += 1
        })
    }

    /** Starts the timer of the read. */
    start(): void {
        this.clearTimer()
        this.timer = setInterval(() => this.readIfActive(), this.periodMs)
    }

    /** Ends the timer; a read that is on its way changes nothing any more. */
    stop(): void {
        this.generation += 1
        this.clearTimer()
    }

    /** Starts a read when the instance is active and none is pending; never waits for it. */
    readIfActive(): void {
        if (!this.instance.isActive || this.pending) {
            return
        }
        this.pending = this.read()
            .then(() => undefined)
            .catch((error: unknown) => {
                this.logger.error('The read of the test setup failed', error instanceof Error ? error.stack : String(error))
            })
            .finally(() => {
                this.pending = undefined
            })
    }

    /**
     * One read now, whether the instance is active or not and whether a read is pending. Its answer changes the state, and
     * is returned: the record, no record, or why the read failed. When the instance gave its setup up or the reader
     * stopped while the read was on its way, the answer is returned only: the state and the log stay as they are.
     */
    async read(): Promise<SvtTestProcessingAgentSetupRead> {
        const checkedAt = new Date().toISOString()
        const generation = this.generation
        let reply: SvtTestProcessingAgentDbReply
        try {
            const data: SvtDbAgentKafkaSvtTestSetups.GetAllSvtTestSetupsData = { filter: { ids: [this.testSetupId] } }
            reply = await this.db.request(SvtDbAgentKafkaSvtTestSetups.MessageType.GetAllSvtTestSetups, data)
        }
        catch (error) {
            return this.fail(errorText(error), false, checkedAt, generation)
        }
        const change = stateOfTestSetups(reply, this.testSetupId, checkedAt)
        if (!change) {
            return this.fail('The DB agent sent data that the agent cannot read', true, checkedAt, generation)
        }
        if (!change.db?.reachable || !change.setup) {
            return this.fail(change.db?.lastError ?? `The DB agent answered ${String(reply.status)}`, true, checkedAt, generation)
        }
        if (generation === this.generation) {
            this.state.update(change)
            this.say(change.setup.found)
        }
        return change.setup.found ? { kind: 'found', setup: { ...change.setup } } : { kind: 'none' }
    }

    /** The log of an answered read: a found record once, no record about once a minute. */
    private say(found: boolean): void {
        const was = this.lastFound
        this.lastFound = found
        if (found) {
            this.notFoundSaidAt = null
            if (was !== true) {
                this.logger.log(`Test setup ${this.testSetupId} is in the DB`)
            }
            return
        }
        const now = Date.now()
        const again = SVT_TEST_PROCESSING_AGENT_NOT_FOUND_LOG_MS - this.periodMs / 2
        if (this.notFoundSaidAt === null || now - this.notFoundSaidAt >= again) {
            this.notFoundSaidAt = now
            this.logger.warn(
                `The DB has no test setup ${this.testSetupId}: this instance runs, and runs no test until the setup is in the DB. `
                + 'Check SVT_TEST_PROCESSING_AGENT_SETUP_ID.',
            )
        }
    }

    private fail(reason: string, answered: boolean, checkedAt: string, generation: number): SvtTestProcessingAgentSetupRead {
        if (generation === this.generation) {
            this.logger.warn(`The read of test setup ${this.testSetupId} from the DB failed: ${reason}`)
            this.state.update({ db: { reachable: false, checkedAt, lastError: reason } })
        }
        return { kind: 'failed', reason, answered }
    }

    private clearTimer(): void {
        clearInterval(this.timer)
        this.timer = undefined
    }

}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTestSetup(value: unknown): value is SvtTestProcessingAgentSetupRow {
    return isObject(value) && isTextOrNull(value['name']) && isTextOrNull(value['generalLocation'])
}

function isTextOrNull(value: unknown): value is string | null {
    return typeof value === 'string' || value === null
}
