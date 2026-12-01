import { Component, input, output } from '@angular/core'
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms'
import { MatButton } from '@angular/material/button'
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle'
import { MatCheckbox } from '@angular/material/checkbox'
import { MAT_FORM_FIELD_DEFAULT_OPTIONS, MatFormFieldDefaultOptions, MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'
import { MatOption, MatSelect } from '@angular/material/select'
import { EpicIconComponent } from 'epic-ui/common/components'

import { EpicWpMachineCommandForm } from '../../models'

import Form = EpicWpMachineCommandForm


/**
 * The form of one command of the WP agent's list, made from its parameters (`EpicWpMachineCommandForm`): one field per
 * parameter, labelled with its name as the tool has it, its `description` and default under it. The form group is the
 * panel's, so that the values stay while the page is open. **Run** sends the parameters with the types of the schema.
 */
@Component({
    selector: 'epic-wp-machine-agent-command-form',
    templateUrl: 'epic-wp-machine-agent-command-form.component.html',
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
        MatButton,
        MatButtonToggle,
        MatButtonToggleGroup,
        MatCheckbox,
        MatFormFieldModule,
        MatInputModule,
        MatOption,
        MatSelect,
        EpicIconComponent,
    ],
    host: {
        class: 'd-block',
    },
})
export class EpicWpMachineAgentCommandFormComponent {

    /** The command, for the button. */
    readonly command = input.required<string>()
    readonly fields = input.required<Form.Field[]>()
    readonly form = input.required<FormGroup<Form.Controls>>()
    /** Why the command cannot run now, or `null`. */
    readonly disabledReason = input<string | null>(null)
    /** Its request is on its way. */
    readonly busy = input(false)

    /** The parameters to send. */
    readonly run = output<Record<string, unknown>>()
    readonly closed = output<void>()

    readonly TEXT = Form.TEXT

    control(field: Form.Field): FormControl<unknown> {
        return this.form().controls[field.name]
    }

    errorOf(field: Form.Field): string | null {
        return Form.errorOf(field, this.control(field).errors)
    }

    placeholderOf(field: Form.Field): string {
        return field.default === undefined ? '' : Form.valueText(field.default)
    }

    choiceText(value: unknown): string {
        return Form.valueText(value)
    }

    onRun(): void {
        const form = this.form()
        if (form.invalid) {
            form.markAllAsTouched()
            return
        }
        this.run.emit(Form.paramsOf(this.fields(), form.getRawValue()))
    }

}
