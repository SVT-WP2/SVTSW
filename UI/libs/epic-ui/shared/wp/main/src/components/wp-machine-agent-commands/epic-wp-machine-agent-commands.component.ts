import { Component, computed, input, output, signal } from '@angular/core'
import { FormGroup } from '@angular/forms'
import { MatButton } from '@angular/material/button'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicAlertModule, EpicIconComponent, EpicLabelModule } from 'epic-ui/common/components'
import { EpicAuthUser, EpicWpAgentCommand, EpicWpAgentMachineState } from 'svt-ts-types'

import { EpicWpMachineCommandForm, EpicWpMachineCommands } from '../../models'
import { EpicWpMachineAgentCommandFormComponent } from '../wp-machine-agent-command-form'

import Commands = EpicWpMachineCommands
import Form = EpicWpMachineCommandForm


/** What the panel sends up: a command of the list and its parameters (the page asks first when it must). */
export type EpicWpMachineAgentCommandRun = {
    command: EpicWpAgentCommand
    params: Record<string, unknown>
}

/**
 * The commands panel of the page of one WP machine (#437): every command of the agent's list, in its groups and its
 * order, each with its summary, its marks (level, "moves the chuck", "takes long"), why it cannot run (shown next to
 * it), the warnings of its hints, and **Run**. A command with parameters opens its form in place first; the values of
 * a form stay while the page is open. It gets its data from the page and sends nothing itself.
 */
@Component({
    selector: 'epic-wp-machine-agent-commands',
    templateUrl: 'epic-wp-machine-agent-commands.component.html',
    imports: [
        MatCard,
        MatCardContent,
        MatButton,
        MatTooltip,
        EpicAlertModule,
        EpicIconComponent,
        EpicLabelModule,
        EpicWpMachineAgentCommandFormComponent,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentCommandsComponent {

    /** The command list (`facade.commands()?.commands`), or `null` while it was never read. */
    readonly commands = input<EpicWpAgentCommand[] | null>(null)
    readonly commandsLoading = input(false)
    /** The text of the failed read of the command list, or `null`. */
    readonly commandsError = input<string | null>(null)
    readonly agent = input<EpicWpAgentMachineState | null>(null)
    readonly me = input<EpicAuthUser | null>(null)
    /** The commands whose request of this page is on its way (`facade.sending()`). */
    readonly sending = input<ReadonlySet<string>>(new Set())

    readonly run = output<EpicWpMachineAgentCommandRun>()

    readonly note = computed(() => Commands.listNoteOf(this.commands(), this.commandsLoading(), this.commandsError()))
    readonly groups = computed(() => Commands.groupRowsOf(this.commands() ?? [], this.agent(), this.me()))
    /** The commands whose form is open. */
    readonly open = signal<ReadonlySet<string>>(new Set())

    /** The form of each command with parameters, kept while the page is open (made again when its parameters change). */
    protected readonly forms = new Map<string, { key: string; fields: Form.Field[]; group: FormGroup<Form.Controls> }>()

    formOf(command: EpicWpAgentCommand): { fields: Form.Field[]; group: FormGroup<Form.Controls> } {
        const key = JSON.stringify(command.params)
        let form = this.forms.get(command.name)
        if (form?.key !== key) {
            const fields = Form.fieldsOf(command)
            form = { key, fields, group: Form.createFormGroup(fields) }
            this.forms.set(command.name, form)
        }
        return form
    }

    isOpen(name: string): boolean {
        return this.open().has(name)
    }

    /** **Run**: a command without parameters is sent; one with parameters opens (or closes) its form. */
    onRun(row: Commands.Row): void {
        if (!row.hasParams) {
            this.run.emit({ command: row.command, params: {} })
            return
        }
        this.toggle(row.command.name)
    }

    onSubmit(row: Commands.Row, params: Record<string, unknown>): void {
        this.run.emit({ command: row.command, params })
    }

    toggle(name: string): void {
        this.open.update((current) => {
            const next = new Set(current)
            if (next.has(name)) {
                next.delete(name)
            }
            else {
                next.add(name)
            }
            return next
        })
    }

}
