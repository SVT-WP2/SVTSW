import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentState } from 'svt-ts-types'

import { SvtWpAgentNextConfig } from '../../config'

import {
    composeState,
    isSameJson,
    SvtWpAgentNextStateBody,
    SvtWpAgentNextStateChange,
    withDerived,
} from './svt-wp-agent-next-state.models'


/**
 * The one state document of the agent (the plan, "The state document"). It has every key from the start; what a later
 * ticket fills is `null` or its empty value until then. The document changes only through {@link update}, which compares
 * before and after: a real change tells the listeners (the publisher makes one event of all the changes of one turn of
 * the event loop). A change of `db.checkedAt` alone is no real change: the time of a read that found the same as before
 * goes out with the next event. Nor is a change of `oldAgent.seenAt` alone (#431): a heartbeat of the old WPAgent
 * every 2 s makes an event only when `oldAgent.active` changes. `unmet`, `hints` and `connection.addressChanged` follow
 * from the rest of the document (and `unmet` from the operation slot, {@link setSlotHeld}), so that every writer leaves
 * them right.
 */
@Injectable()
export class SvtWpAgentNextStateService {

    private readonly logger = new Logger(SvtWpAgentNextStateService.name)
    private readonly changeListeners = new Set<() => void>()
    private body: SvtWpAgentNextStateBody
    private currentSeq = 0
    private dbRead = false
    private slotHeld = false

    constructor(configService: ConfigService<SvtWpAgentNextConfig, true>) {
        const body: SvtWpAgentNextStateBody = {
            wpMachineName: configService.get('machineName', { infer: true }),
            agent: {
                version: configService.get('version', { infer: true }),
                startedAt: new Date().toISOString(),
                mock: configService.get('toolMock', { infer: true }),
            },
            db: { ok: false, lastError: null, checkedAt: null },
            machine: null,
            oldAgent: { active: false, seenAt: null },
            tool: { running: false, version: null, startedAt: null, restarts: 0, lastExit: null },
            connection: { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null },
            session: null,
            operation: null,
            lastResult: null,
            setup: null,
            alignment: null,
            facts: null,
            unmet: [],
            hints: [],
        }
        this.body = withDerived(body)
    }

    /** The `seq` of the last event; 0 before the first one. */
    get seq(): number {
        return this.currentSeq
    }

    /** The document of this moment without `seq` and `sentAt`, to read a part of it; it changes only through {@link update}. */
    get current(): Readonly<SvtWpAgentNextStateBody> {
        return this.body
    }

    /**
     * True once the DB agent has answered a read of the machine since the start: with the record, or with "no such
     * record". Later tickets answer "not read yet" apart from "no record".
     */
    get dbEverRead(): boolean {
        return this.dbRead
    }

    /** The document of this moment, for `GetState`: the current `seq`, `sentAt` now. It makes no event. */
    snapshot(now = new Date()): EpicWpAgentState {
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** The document of the next event: `seq` grows by one, `sentAt` is now. */
    nextEvent(now = new Date()): EpicWpAgentState {
        this.currentSeq += 1
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** Applies a change. Returns `true` when it was a real change, which the listeners hear of. */
    update(change: SvtWpAgentNextStateChange): boolean {
        return this.apply(withDerived({ ...this.body, ...structuredClone(change) }, this.slotHeld))
    }

    /**
     * Whether the operation slot is held (the slot of `modules/commands/pipeline` says it): `unmet` has `idle` while it
     * is, also before `operation` is set (the checks after `idle`) and while a session or setup message writes. Returns
     * `true` when it was a real change.
     */
    setSlotHeld(held: boolean): boolean {
        this.slotHeld = held
        return this.apply(withDerived(this.body, held))
    }

    /** Remembers that the DB agent answered a read of the machine. */
    markDbRead(): void {
        this.dbRead = true
    }

    /** Called after each real change. Returns the function that removes the listener. */
    onChange(listener: () => void): () => void {
        this.changeListeners.add(listener)
        return () => this.changeListeners.delete(listener)
    }

    private apply(next: SvtWpAgentNextStateBody): boolean {
        const changed = !isSameJson(withoutTimes(this.body), withoutTimes(next))
        this.body = next
        if (changed) {
            for (const listener of [...this.changeListeners]) {
                try {
                    listener()
                }
                catch (error) {
                    this.logger.error('A listener of the state failed', error instanceof Error ? error.stack : String(error))
                }
            }
        }
        return changed
    }

}

/** The document without the two times whose change alone is no real change: `db.checkedAt` and `oldAgent.seenAt`. */
function withoutTimes(body: SvtWpAgentNextStateBody): SvtWpAgentNextStateBody {
    return { ...body, db: { ...body.db, checkedAt: null }, oldAgent: { ...body.oldAgent, seenAt: null } }
}
