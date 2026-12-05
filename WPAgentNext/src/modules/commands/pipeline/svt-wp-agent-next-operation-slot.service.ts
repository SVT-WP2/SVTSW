import { Injectable } from '@nestjs/common'

import { SvtWpAgentNextStateService } from '../../state'


/** Who holds the slot: a command, or the message type of a session or setup message (#432, #433), and since when. */
export type SvtWpAgentNextSlotHolder = {
    readonly what: string
    /** ISO time. */
    readonly since: string
}

/**
 * The operation slot (the plan, "How a command runs"): one command runs at a time, and the session and setup messages
 * hold the same slot while they write to the DB. It is the one place that says so.
 *
 * - {@link take} tests and takes it in one step: there is no `await` in it, so two requests can never both get it.
 * - Only the holder frees it, with the holder it got: a late `free` of an old holder frees nothing.
 * - The state follows it: `unmet` has `idle` while it is held.
 */
@Injectable()
export class SvtWpAgentNextOperationSlot {

    private current: SvtWpAgentNextSlotHolder | null = null

    constructor(private readonly state: SvtWpAgentNextStateService) {
    }

    /** The holder, or `null` while the slot is free. */
    get holder(): SvtWpAgentNextSlotHolder | null {
        return this.current
    }

    get held(): boolean {
        return this.current !== null
    }

    /** Takes the slot for `what` when it is free; `null` when somebody holds it. */
    take(what: string): SvtWpAgentNextSlotHolder | null {
        if (this.current) {
            return null
        }
        const holder: SvtWpAgentNextSlotHolder = { what, since: new Date().toISOString() }
        this.current = holder
        this.state.setSlotHeld(true)
        return holder
    }

    /** Frees the slot when `holder` holds it. */
    free(holder: SvtWpAgentNextSlotHolder | null | undefined): void {
        if (!holder || this.current !== holder) {
            return
        }
        this.current = null
        this.state.setSlotHeld(false)
    }

}
