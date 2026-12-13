import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicSupervisorState } from 'svt-ts-types'

import { SvtSupervisorConfig } from '../../config'

import {
    composeState,
    isSameJson,
    SvtSupervisorStateBody,
    SvtSupervisorStateChange,
    withoutTimes,
} from './svt-supervisor-state.models'


/**
 * The one state document of the Supervisor (#471, "The Kafka interface and the state"). It has every key from the start;
 * what a later ticket fills is `null` or its empty value until then (`db` and `queue`: #486). The document changes only
 * through {@link update}, which compares before and after: a real change tells the listeners (the publisher makes one
 * event of all the changes of one turn of the event loop). A change of `db.checkedAt`, `queue.readAt` or the
 * `agent.lastSeenAt` of a setup alone is no real change: such a time goes out with the next event.
 */
@Injectable()
export class SvtSupervisorStateService {

    private readonly logger = new Logger(SvtSupervisorStateService.name)
    private readonly changeListeners = new Set<() => void>()
    private body: SvtSupervisorStateBody
    private currentSeq = 0

    constructor(configService: ConfigService<SvtSupervisorConfig, true>) {
        this.body = {
            supervisor: {
                version: configService.get('version', { infer: true }),
                startedAt: new Date().toISOString(),
            },
            db: { reachable: false, checkedAt: null, lastError: null },
            queue: { readAt: null, waiting: 0 },
            setups: [],
        }
    }

    /** The `seq` of the last event; 0 before the first one. */
    get seq(): number {
        return this.currentSeq
    }

    /** The document of this moment without `seq` and `sentAt`, to read a part of it; it changes only through {@link update}. */
    get current(): Readonly<SvtSupervisorStateBody> {
        return this.body
    }

    /** The document of this moment, for `GetState`: the current `seq` (0 before the first event), `sentAt` now. It makes no event. */
    snapshot(now = new Date()): EpicSupervisorState {
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** The document of the next event: `seq` grows by one, `sentAt` is now. */
    nextEvent(now = new Date()): EpicSupervisorState {
        this.currentSeq += 1
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** Applies a change. Returns `true` when it was a real change, which the listeners hear of. */
    update(change: SvtSupervisorStateChange): boolean {
        const next = { ...this.body, ...structuredClone(change) }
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

    /** Called after each real change. Returns the function that removes the listener. */
    onChange(listener: () => void): () => void {
        this.changeListeners.add(listener)
        return () => this.changeListeners.delete(listener)
    }

}
