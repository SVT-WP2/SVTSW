import { Component, computed, input, output } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms'
import { MatButton } from '@angular/material/button'
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle'
import { MatCard, MatCardContent } from '@angular/material/card'
import { MAT_FORM_FIELD_DEFAULT_OPTIONS, MatFormFieldDefaultOptions, MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicAlertModule, EpicIconComponent, EpicLabelModule } from 'epic-ui/common/components'
import { map } from 'rxjs'
import { SvtAuthUser, EpicWpAgentFunction, EpicWpAgentMachineState } from 'svt-ts-types'

import { EpicWpMachineFunctions } from '../../models'

import Functions = EpicWpMachineFunctions


/**
 * What the panel sends up: a function, what the page must ask first (`ask`: the project of the alignment in its
 * dialog, a confirmation of `Contact`), and the keys that the panel has (`col` and `row`, or `label`, of `MoveToDie`).
 */
export type EpicWpMachineAgentFunctionRun = {
    fn: EpicWpAgentFunction
    ask: Functions.Ask
    request: Record<string, unknown>
}

/**
 * The functions panel of the page of one WP machine (#463): the functions of the agent that are not in the header, in
 * their groups (load and unload, alignment, on the wafer), each with its summary, its marks, why it cannot run (shown
 * next to it) and the warnings of its hints (the open project among them). A function above the role of the user is not
 * shown. **To a die** takes `col` and `row`, or a label, in place. It gets its data from the page and sends nothing
 * itself: the page opens the dialog of the alignment and asks before `Contact`.
 */
@Component({
    selector: 'epic-wp-machine-agent-functions',
    templateUrl: 'epic-wp-machine-agent-functions.component.html',
    providers: [
        {
            provide: MAT_FORM_FIELD_DEFAULT_OPTIONS,
            useValue: {
                appearance: 'outline',
                floatLabel: 'always',
                subscriptSizing: 'dynamic',
            } as MatFormFieldDefaultOptions,
        },
    ],
    imports: [
        ReactiveFormsModule,
        MatCard,
        MatCardContent,
        MatButton,
        MatButtonToggle,
        MatButtonToggleGroup,
        MatFormFieldModule,
        MatInputModule,
        MatTooltip,
        EpicAlertModule,
        EpicIconComponent,
        EpicLabelModule,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentFunctionsComponent {

    readonly agent = input<EpicWpAgentMachineState | null>(null)
    readonly me = input<SvtAuthUser | null>(null)
    /** The functions whose request of this page is on its way (`facade.sendingFunctions()`): their buttons are busy. */
    readonly sending = input<ReadonlySet<string>>(new Set())

    readonly run = output<EpicWpMachineAgentFunctionRun>()

    readonly TEXT = Functions.TEXT
    readonly groups = computed(() => Functions.groupRowsOf(this.agent(), this.me()))

    /** The fields of **To a die**: they keep their values while the page is open. */
    readonly dieForm = new FormGroup({
        by: new FormControl<Functions.DieBy>('die', { nonNullable: true }),
        col: new FormControl<number | null>(null),
        row: new FormControl<number | null>(null),
        label: new FormControl<string | null>(null),
    })
    readonly dieInput = toSignal(
        this.dieForm.valueChanges.pipe(map(() => this.dieForm.getRawValue())),
        { initialValue: this.dieForm.getRawValue() },
    )
    readonly dieRequest = computed(() => Functions.dieRequestOf(this.dieInput()))

    isSending(row: Functions.Row): boolean {
        return this.sending().has(row.fn)
    }

    /** The button of a function: **To a die** sends the die of its fields; every other one sends what it asks for. */
    onRun(row: Functions.Row): void {
        if (row.ask === 'die') {
            const request = this.dieRequest()
            if (request) {
                this.run.emit({ fn: row.fn, ask: row.ask, request })
            }
            return
        }
        this.run.emit({ fn: row.fn, ask: row.ask, request: {} })
    }

}
