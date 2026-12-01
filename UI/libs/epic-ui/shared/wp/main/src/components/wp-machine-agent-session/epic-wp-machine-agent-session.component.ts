import { Component, computed, input, output } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicAlertModule, EpicIconComponent } from 'epic-ui/common/components'
import { EpicAuthUser, EpicWpAgentMachineState } from 'svt-ts-types'

import { EpicWpMachineAgentView } from '../../models'


/**
 * The session panel of the page of one WP machine: who holds the machine, and **Take control**, **Release** or
 * **Take over** (`EpicWpMachineAgentView.sessionOf`). It shows the notice of a session that ended without me
 * ("<name> took over the machine", "The agent restarted: your session ended") until it is dismissed.
 */
@Component({
    selector: 'epic-wp-machine-agent-session',
    templateUrl: 'epic-wp-machine-agent-session.component.html',
    imports: [
        MatCard,
        MatCardContent,
        MatButton,
        MatTooltip,
        EpicAlertModule,
        EpicIconComponent,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentSessionComponent {

    readonly agent = input<EpicWpAgentMachineState | null>(null)
    readonly me = input<EpicAuthUser | null>(null)
    /** What the page says once when my session ended without me, or `null`. */
    readonly notice = input<string | null>(null)

    readonly takeControl = output<void>()
    readonly release = output<void>()
    readonly takeOver = output<void>()
    readonly dismissNotice = output<void>()

    readonly view = computed(() => EpicWpMachineAgentView.sessionOf(this.agent(), this.me()))

}
