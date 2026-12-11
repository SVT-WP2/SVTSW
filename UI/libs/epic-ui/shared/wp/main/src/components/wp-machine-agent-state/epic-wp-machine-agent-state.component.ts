import { Component, computed, input, output } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MatDivider } from '@angular/material/divider'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicAlertModule, EpicIconComponent } from 'epic-ui/common/components'
import { EpicWafer, EpicWpAgentState, EpicWpProbeCard } from 'svt-ts-types'

import { EpicWpMachineAgentView } from '../../models'

import View = EpicWpMachineAgentView


/**
 * The state panel of the page of one WP machine: the machine facts of the last copy with its age, the setup (the loaded
 * wafer and the probe card), the alignment, the command in progress and the last result. **Read now** sends
 * `ShowStatus`, **Change** of the wafer and of the probe card opens the dialog that records them (#437); the page
 * decides whether they may (`readNowDisabledReason`, `waferChangeDisabledReason`, `probeCardChangeDisabledReason`), and
 * whether **Read now** is there at all (`showReadNow`: `ShowStatus` is a raw command, for `Expert` and higher, #464).
 */
@Component({
    selector: 'epic-wp-machine-agent-state',
    templateUrl: 'epic-wp-machine-agent-state.component.html',
    imports: [
        MatCard,
        MatCardContent,
        MatButton,
        MatDivider,
        MatTooltip,
        EpicAlertModule,
        EpicIconComponent,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentStateComponent {

    /** The last state document of the agent (also while it is offline), or `null`. */
    readonly state = input<EpicWpAgentState | null>(null)
    /** The time now (milliseconds), every second: the age of the facts. */
    readonly now = input(Date.now())
    /** The loaded wafer of the state as the DB agent has it, for its serial number; `null` while not read. */
    readonly wafer = input<EpicWafer | null>(null)
    /** The installed probe card of the state, for its name; `null` while not read. */
    readonly probeCard = input<EpicWpProbeCard | null>(null)
    /** **Read now** is shown: it sends `ShowStatus`, a raw command, which needs `Expert` (#464); the page hides it below. */
    readonly showReadNow = input(true)
    /** Why **Read now** (`ShowStatus`) cannot run, or `null`. */
    readonly readNowDisabledReason = input<string | null>(null)
    /** Why the loaded wafer cannot be recorded now, or `null`. */
    readonly waferChangeDisabledReason = input<string | null>(null)
    /** Why the installed probe card cannot be recorded now, or `null`. */
    readonly probeCardChangeDisabledReason = input<string | null>(null)

    readonly readNow = output<void>()
    readonly changeWafer = output<void>()
    readonly changeProbeCard = output<void>()

    readonly facts = computed(() => this.state()?.facts ?? null)
    readonly factRows = computed(() => View.factRowsOf(this.facts()))
    readonly factErrors = computed(() => this.facts()?.errors ?? [])
    readonly factsAge = computed(() => View.factsAgeOf(this.facts(), this.now()))
    readonly lastCopyNote = computed(() => View.lastCopyNoteOf(this.state()))
    readonly setupRows = computed(() => {
        const setup = this.state()?.setup ?? null
        return [
            { label: 'Wafer', value: View.waferOf(setup, this.wafer()), change: 'wafer', disabledReason: this.waferChangeDisabledReason() },
            {
                label: 'Probe card',
                value: View.probeCardOf(setup, this.probeCard()),
                change: 'probeCard',
                disabledReason: this.probeCardChangeDisabledReason(),
            },
            { label: 'Alignment', value: View.alignmentOf(this.state()?.alignment ?? null), change: null, disabledReason: null },
        ] satisfies { label: string; value: string; change: 'wafer' | 'probeCard' | null; disabledReason: string | null }[]
    })
    readonly operation = computed(() => View.operationOf(this.state()?.operation ?? null))
    readonly lastResult = computed(() => View.lastResultOf(this.state()?.lastResult ?? null))
    readonly noResultText = View.TEXT.noResult

    onChange(change: 'wafer' | 'probeCard' | null): void {
        if (change === 'wafer') {
            this.changeWafer.emit()
        }
        else if (change === 'probeCard') {
            this.changeProbeCard.emit()
        }
    }

}
