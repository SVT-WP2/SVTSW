import { Component, computed, input, signal } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MatProgressBar } from '@angular/material/progress-bar'
import { EpicIconComponent, EpicLabelModule } from 'epic-ui/common/components'
import { SvtAuthUser, EpicWpAgentState } from 'svt-ts-types'

import { EpicWpMachineActivityView, EpicWpMachineAgent } from '../../models'

import ActivityView = EpicWpMachineActivityView


/**
 * The activity panel of the page of one WP machine (#437): the command that runs now (from `operation` of the state, so
 * also one of another user or another browser), with who sent it, since when and its progress; then the commands of this
 * visit, the newest first: the time, the command, the status, the message; opened, the whole result as formatted JSON and
 * the warnings. In memory only (`facade.activity()`, at most 100).
 */
@Component({
    selector: 'epic-wp-machine-agent-activity',
    templateUrl: 'epic-wp-machine-agent-activity.component.html',
    imports: [
        MatCard,
        MatCardContent,
        MatButton,
        MatProgressBar,
        EpicIconComponent,
        EpicLabelModule,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentActivityComponent {

    /** The commands of this visit, oldest first (`facade.activity()`). */
    readonly activity = input<EpicWpMachineAgent.Activity[]>([])
    readonly state = input<EpicWpAgentState | null>(null)
    readonly me = input<SvtAuthUser | null>(null)

    readonly running = computed(() => ActivityView.runningOf(this.state(), this.activity(), this.me()))
    readonly entries = computed(() => ActivityView.entriesOf(this.activity(), this.state(), this.me()))
    /** The entries that are open. */
    readonly opened = signal<ReadonlySet<string>>(new Set())
    readonly emptyText = ActivityView.TEXT.empty
    readonly TEXT = ActivityView.TEXT

    isOpen(requestId: string): boolean {
        return this.opened().has(requestId)
    }

    toggle(requestId: string): void {
        this.opened.update((current) => {
            const next = new Set(current)
            if (next.has(requestId)) {
                next.delete(requestId)
            }
            else {
                next.add(requestId)
            }
            return next
        })
    }

}
