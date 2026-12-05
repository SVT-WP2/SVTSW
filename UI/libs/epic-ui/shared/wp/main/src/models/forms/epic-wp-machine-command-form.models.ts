import { AbstractControl, FormControl, FormGroup, ValidationErrors, ValidatorFn, Validators } from '@angular/forms'
import { EpicWpAgentCommand, EpicWpAgentCommandParam } from 'svt-ts-types'


/**
 * The form of a command of the WP agent's list (#437), made from its `params` (the schema of `wptool describe`): one
 * field per parameter, in the order given. The page knows no single command; a type that it does not know gets a text
 * field that takes JSON. An optional parameter that is left empty is not sent: the tool then uses its default.
 */
export namespace EpicWpMachineCommandForm {

    /**
     * - `select`: a `string` with `choices`;
     * - `text`: a `string`;
     * - `number`: a `number` or an `integer` (whole numbers only);
     * - `checkbox`: a required `boolean`, always sent;
     * - `choice`: an optional `boolean`: "default" (not sent), "yes", "no";
     * - `object`: a text area that must hold a JSON object;
     * - `json`: a type that the page does not know: a text field that takes JSON.
     */
    export type FieldKind = 'select' | 'text' | 'number' | 'checkbox' | 'choice' | 'object' | 'json'

    /** The value of a `choice` field (an optional boolean). */
    export type BooleanChoice = 'default' | 'yes' | 'no'

    export type Field = {
        /** The name of the parameter as the tool has it (`align_die_col`): it is also the label. */
        name: string
        kind: FieldKind
        /** The type as the schema gives it (also one that the page does not know). */
        type: string
        required: boolean
        /** `description` of the schema: the hint under the field. */
        description: string | null
        /** The default of the schema (`undefined` without one): the tool's, when the parameter is not sent. */
        default: unknown
        /** "default: 3" when the schema gives a default; shown, never filled in. */
        defaultNote: string | null
        /** The values of a `select`, as the schema gives them. */
        choices: unknown[]
        minimum: number | null
        maximum: number | null
        /** An `integer`: whole numbers only. */
        integer: boolean
    }

    export type Controls = Record<string, FormControl<unknown>>

    export const TEXT = {
        required: 'Required',
        min: (value: number) => `At least ${value}`,
        max: (value: number) => `At most ${value}`,
        integer: 'A whole number',
        notNumber: 'A number',
        notObject: 'A JSON object, for example {"key": 1}',
        notJson: 'Not valid JSON',
        defaultValue: (value: string) => `default: ${value}`,
        choiceDefault: 'default',
        choiceYes: 'yes',
        choiceNo: 'no',
    } as const

    /** The text of a value of the schema (a default, a choice). */
    export function valueText(value: unknown): string {
        return typeof value === 'string' ? value : JSON.stringify(value)
    }

    /** The field of one parameter. */
    export function fieldOf(name: string, param: EpicWpAgentCommandParam): Field {
        const type = String(param.type)
        const choices = Array.isArray(param.choices) ? param.choices : []
        return {
            name,
            kind: kindOf(type, param.required, choices),
            type,
            required: !!param.required,
            description: param.description?.trim() || null,
            default: param.default,
            defaultNote: param.default === undefined ? null : TEXT.defaultValue(valueText(param.default)),
            choices,
            minimum: typeof param.minimum === 'number' ? param.minimum : null,
            maximum: typeof param.maximum === 'number' ? param.maximum : null,
            integer: type === 'integer',
        }
    }

    function kindOf(type: string, required: boolean, choices: unknown[]): FieldKind {
        switch (type) {
            case 'string':
                return choices.length ? 'select' : 'text'
            case 'number':
            case 'integer':
                return 'number'
            case 'boolean':
                return required ? 'checkbox' : 'choice'
            case 'object':
                return 'object'
            default:
                return 'json'
        }
    }

    /** The fields of a command, in the order of its `params`. */
    export function fieldsOf(command: Pick<EpicWpAgentCommand, 'params'>): Field[] {
        return Object.entries(command.params).map(([name, param]) => fieldOf(name, param))
    }

    /** A form group with one control per field: empty, with the validators of the schema. */
    export function createFormGroup(fields: Field[]): FormGroup<Controls> {
        const controls: Controls = {}
        for (const field of fields) {
            controls[field.name] = new FormControl<unknown>(initialValueOf(field), validatorsOf(field))
        }
        return new FormGroup(controls)
    }

    /** The value of an empty field: nothing (`null` or `''`); a checkbox starts unchecked, or checked when its default is `true`. */
    export function initialValueOf(field: Field): unknown {
        switch (field.kind) {
            case 'checkbox':
                return field.default === true
            case 'choice':
                return 'default' satisfies BooleanChoice
            case 'text':
            case 'object':
            case 'json':
                return ''
            default:
                return null
        }
    }

    function validatorsOf(field: Field): ValidatorFn[] {
        const validators: ValidatorFn[] = []
        if (field.required && field.kind !== 'checkbox' && field.kind !== 'choice') {
            validators.push(requiredValue)
        }
        if (field.kind === 'number') {
            validators.push(numberValue(field))
        }
        if (field.kind === 'object') {
            validators.push(jsonValue(true))
        }
        if (field.kind === 'json') {
            validators.push(jsonValue(false))
        }
        return validators
    }

    /** Empty: `null`, `undefined`, or a text of blanks. */
    export function isEmpty(value: unknown): boolean {
        return value === null || value === undefined || (typeof value === 'string' && !value.trim())
    }

    function requiredValue(control: AbstractControl): ValidationErrors | null {
        return isEmpty(control.value) ? { required: true } : null
    }

    function numberValue(field: Field): ValidatorFn {
        return (control: AbstractControl): ValidationErrors | null => {
            if (isEmpty(control.value)) {
                return null
            }
            const value = Number(control.value)
            if (!Number.isFinite(value)) {
                return { notNumber: true }
            }
            if (field.integer && !Number.isInteger(value)) {
                return { integer: true }
            }
            const min = field.minimum === null ? null : Validators.min(field.minimum)(control)
            const max = field.maximum === null ? null : Validators.max(field.maximum)(control)
            return min ?? max
        }
    }

    function jsonValue(objectOnly: boolean): ValidatorFn {
        return (control: AbstractControl): ValidationErrors | null => {
            if (isEmpty(control.value)) {
                return null
            }
            const parsed = parseJson(String(control.value))
            if (!parsed.ok) {
                return objectOnly ? { notObject: true } : { notJson: true }
            }
            if (objectOnly && !isPlainObject(parsed.value)) {
                return { notObject: true }
            }
            return null
        }
    }

    function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
        try {
            return { ok: true, value: JSON.parse(text) }
        }
        catch {
            return { ok: false }
        }
    }

    function isPlainObject(value: unknown): value is Record<string, unknown> {
        return typeof value === 'object' && value !== null && !Array.isArray(value)
    }

    /** The text of the first error of a field, for `mat-error`; `null` when it has none. */
    export function errorOf(field: Field, errors: ValidationErrors | null): string | null {
        if (!errors) {
            return null
        }
        if (errors['required']) {
            return TEXT.required
        }
        if (errors['notNumber']) {
            return TEXT.notNumber
        }
        if (errors['integer']) {
            return TEXT.integer
        }
        if (errors['min'] && field.minimum !== null) {
            return TEXT.min(field.minimum)
        }
        if (errors['max'] && field.maximum !== null) {
            return TEXT.max(field.maximum)
        }
        if (errors['notObject']) {
            return TEXT.notObject
        }
        if (errors['notJson']) {
            return TEXT.notJson
        }
        return null
    }

    /**
     * The `params` of the request, from the value of a valid form: each value with the type that the schema names (a
     * number is a number, not a text; a JSON field is the value it holds). An optional field that is left empty is not
     * sent, nor a choice left at "default"; a required checkbox is always sent, `true` or `false`.
     */
    export function paramsOf(fields: Field[], value: Record<string, unknown>): Record<string, unknown> {
        const params: Record<string, unknown> = {}
        for (const field of fields) {
            const raw = value[field.name]
            switch (field.kind) {
                case 'checkbox':
                    params[field.name] = raw === true
                    break
                case 'choice':
                    if (raw === 'yes' || raw === 'no') {
                        params[field.name] = raw === 'yes'
                    }
                    break
                case 'number':
                    if (!isEmpty(raw)) {
                        params[field.name] = Number(raw)
                    }
                    break
                case 'object':
                case 'json':
                    if (!isEmpty(raw)) {
                        const parsed = parseJson(String(raw))
                        if (parsed.ok) {
                            params[field.name] = parsed.value
                        }
                    }
                    break
                case 'select':
                    if (!isEmpty(raw)) {
                        params[field.name] = raw
                    }
                    break
                default:
                    if (!isEmpty(raw)) {
                        params[field.name] = String(raw)
                    }
            }
        }
        return params
    }

}
