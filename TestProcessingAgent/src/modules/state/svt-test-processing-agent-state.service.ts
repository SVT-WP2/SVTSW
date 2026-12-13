import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicTestProcessingState } from 'svt-ts-types'

import { SvtTestProcessingAgentConfig } from '../../config'

import {
    composeState,
    isSameJson,
    SvtTestProcessingAgentStateBody,
    SvtTestProcessingAgentStateChange,
} from './svt-test-processing-agent-state.models'


/**
 * The one state document of the agent (#469, "The state of an instance"). It has every key from the start; what a later
 * ticket fills is `null` or its empty value until then (`tools`, `current`, `last`: #475). The document changes only
 * through {@link update}, which compares before and after: a real change tells the listeners (the publisher makes one
 * event of all the changes of one turn of the event loop). A change of `db.checkedAt` or `setup.readAt` alone is no real
 * change: the time of a read that found the same as before goes out with the next event.
 */
@Injectable()
export class SvtTestProcessingAgentStateService {

    private readonly logger = new Logger(SvtTestProcessingAgentStateService.name)
    private readonly changeListeners = new Set<() => void>()
    private body: SvtTestProcessingAgentStateBody
    private currentSeq = 0

    constructor(configService: ConfigService<SvtTestProcessingAgentConfig, true>) {
        this.body = {
            testSetupId: configService.get('testSetupId', { infer: true }),
            agent: {
                version: configService.get('version', { infer: true }),
                startedAt: new Date().toISOString(),
            },
            db: { reachable: false, checkedAt: null, lastError: null },
            setup: { found: false, name: null, generalLocation: null, readAt: null },
            tools: [],
            current: null,
            last: null,
        }
    }

    /** The `seq` of the last event; 0 before the first one. */
    get seq(): number {
        return this.currentSeq
    }

    /** The document of this moment without `seq` and `sentAt`, to read a part of it; it changes only through {@link update}. */
    get current(): Readonly<SvtTestProcessingAgentStateBody> {
        return this.body
    }

    /** The document of this moment, for `GetState`: the current `seq` (0 before the first event), `sentAt` now. It makes no event. */
    snapshot(now = new Date()): EpicTestProcessingState {
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** The document of the next event: `seq` grows by one, `sentAt` is now. */
    nextEvent(now = new Date()): EpicTestProcessingState {
        this.currentSeq += 1
        return structuredClone(composeState(this.body, this.currentSeq, now.toISOString()))
    }

    /** Applies a change. Returns `true` when it was a real change, which the listeners hear of. */
    update(change: SvtTestProcessingAgentStateChange): boolean {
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

/** The document without the two times whose change alone is no real change: `db.checkedAt` and `setup.readAt`. */
function withoutTimes(body: SvtTestProcessingAgentStateBody): SvtTestProcessingAgentStateBody {
    return { ...body, db: { ...body.db, checkedAt: null }, setup: { ...body.setup, readAt: null } }
}
