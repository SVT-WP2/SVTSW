import { Component, computed, input, output } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicAlertModule, EpicIconComponent, EpicLabelModule } from 'epic-ui/common/components'
import { SvtAuthUser, EpicWpAgentFunction, EpicWpAgentMachineState, EpicWpMachine } from 'svt-ts-types'

import { EpicWpMachineAgent, EpicWpMachineAgentView } from '../../models'

import View = EpicWpMachineAgentView


/**
 * The header of the page of one WP machine: the machine (name, serial number, location, the versions of the agent and
 * of the tool), whether its agent is online and whether it is connected, the marks of what else is wrong, the last
 * command of this visit, and **Connect**, **Reconnect**, **Disconnect** (the functions `Connect` and `Disconnect`, #463).
 * While the agent is offline, a banner says so. It gets its data from the page and sends nothing itself.
 */
@Component({
    selector: 'epic-wp-machine-agent-header',
    templateUrl: 'epic-wp-machine-agent-header.component.html',
    imports: [
        MatCard,
        MatCardContent,
        MatButton,
        MatTooltip,
        EpicAlertModule,
        EpicIconComponent,
        EpicLabelModule,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentHeaderComponent {

    readonly machine = input.required<EpicWpMachine>()
    readonly agent = input<EpicWpAgentMachineState | null>(null)
    readonly me = input<SvtAuthUser | null>(null)
    /** The text of the failed read of the command list, or `null`. */
    readonly commandsError = input<string | null>(null)
    /** The page asks for the state every 2 s while the stream is down. */
    readonly polling = input(false)
    readonly lastActivity = input<EpicWpMachineAgent.Activity | null>(null)
    /** The functions whose request of this page is on its way (`facade.sendingFunctions()`): their buttons are busy. */
    readonly sending = input<ReadonlySet<string>>(new Set())

    readonly connect = output<void>()
    readonly reconnect = output<void>()
    readonly disconnect = output<void>()

    readonly state = computed(() => this.agent()?.state ?? null)
    readonly machineLine = computed(() => View.machineLineOf(this.machine()))
    readonly versions = computed(() => View.versionsOf(this.state()))
    readonly agentStatus = computed(() => View.agentStatusOf(this.agent()))
    readonly offlineBanner = computed(() => View.offlineBannerOf(this.agent(), this.machine().name))
    readonly connection = computed(() => View.connectionOf(this.state()))
    readonly marks = computed(() => View.marksOf(this.state(), this.polling()))
    readonly commandsNote = computed(() => View.commandsErrorOf(this.commandsError()))
    readonly buttons = computed(() => View.connectionButtonsOf(this.agent(), this.me()))
    /** **Connect** and **Reconnect** while `Connect` is on its way, **Disconnect** while `Disconnect` is: sent once. */
    readonly busy = computed(() => ({
        connect: this.sending().has(EpicWpAgentFunction.Connect),
        disconnect: this.sending().has(EpicWpAgentFunction.Disconnect),
    }))
    readonly activity = computed(() => View.activityOf(this.lastActivity()))

}
