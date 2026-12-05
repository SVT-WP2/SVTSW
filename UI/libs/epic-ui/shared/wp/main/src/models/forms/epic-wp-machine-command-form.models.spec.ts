import { EpicWpAgentCommandParam } from 'svt-ts-types'

import { EpicWpMachineCommandForm } from './epic-wp-machine-command-form.models'

import Form = EpicWpMachineCommandForm


/** The form of a command with these parameters, its fields, and a helper that fills it and gives the params. */
function formOf(params: Record<string, EpicWpAgentCommandParam>) {
    const fields = Form.fieldsOf({ params })
    const group = Form.createFormGroup(fields)
    const fill = (value: Record<string, unknown>) => {
        group.patchValue(value)
        return group
    }
    const paramsOf = () => Form.paramsOf(fields, group.getRawValue())
    return { fields, group, fill, paramsOf }
}

describe('EpicWpMachineCommandForm', () => {

    describe('the fields', () => {

        it('one per parameter, in the order given, with the name of the tool as the label', () => {
            const { fields } = formOf({
                align_die_col: { type: 'integer', required: true, description: 'the column of the die to align on' },
                subsite: { type: 'integer', required: false, default: 0 },
            })
            expect(fields.map((field) => field.name)).toEqual(['align_die_col', 'subsite'])
            expect(fields[0])
                .toMatchObject({ kind: 'number', integer: true, required: true, description: 'the column of the die to align on' })
            expect(fields[1]).toMatchObject({ required: false, defaultNote: 'default: 0', description: null })
        })

        it('each type gets its field', () => {
            const { fields } = formOf({
                position: { type: 'string', required: true, choices: ['Zero', 'Relative', 'Center'] },
                projectName: { type: 'string', required: true },
                x: { type: 'number', required: true },
                col: { type: 'integer', required: false, minimum: -6, maximum: 3 },
                enable: { type: 'boolean', required: true },
                force: { type: 'boolean', required: false, default: false },
                data: { type: 'object', required: false },
                items: { type: 'array' as unknown as EpicWpAgentCommandParam['type'], required: false },
            })
            expect(fields.map((field) => [field.name, field.kind])).toEqual([
                ['position', 'select'],
                ['projectName', 'text'],
                ['x', 'number'],
                ['col', 'number'],
                ['enable', 'checkbox'],
                ['force', 'choice'],
                ['data', 'object'],
                ['items', 'json'],
            ])
            expect(fields[3]).toMatchObject({ minimum: -6, maximum: 3, integer: true })
            expect(fields[7].type).toBe('array')
        })

        it('starts empty: the default is shown, not filled in', () => {
            const { group } = formOf({
                subsite: { type: 'integer', required: false, default: 0 },
                position: { type: 'string', required: false, default: 'Relative', choices: ['Relative', 'Zero'] },
                name: { type: 'string', required: false, default: 'A' },
                force: { type: 'boolean', required: false, default: false },
                enable: { type: 'boolean', required: true },
            })
            expect(group.getRawValue()).toEqual({ subsite: null, position: null, name: '', force: 'default', enable: false })
        })

    })

    describe('required and optional', () => {

        it('a required parameter must be filled', () => {
            const { group, fill, fields } = formOf({
                projectName: { type: 'string', required: true },
                x: { type: 'number', required: true },
                position: { type: 'string', required: true, choices: ['Zero', 'Relative'] },
            })
            expect(group.valid).toBe(false)
            fill({ projectName: '   ' })
            expect(Form.errorOf(fields[0], group.controls['projectName'].errors)).toBe('Required')
            fill({ projectName: 'P1', x: 0, position: 'Zero' })
            expect(group.valid).toBe(true)
        })

        it('an empty optional field is not sent; a filled one is', () => {
            const { fill, paramsOf } = formOf({
                subsite: { type: 'integer', required: false, default: 0 },
                label: { type: 'string', required: false },
                position: { type: 'string', required: false, choices: ['Zero', 'Relative'] },
                data: { type: 'object', required: false },
                force: { type: 'boolean', required: false, default: false },
            })
            expect(paramsOf()).toEqual({})
            fill({ label: '  ', data: ' ' })
            expect(paramsOf()).toEqual({})
            fill({ subsite: 2, label: 'A1', position: 'Zero', data: '{"a": 1}', force: 'no' })
            expect(paramsOf()).toEqual({ subsite: 2, label: 'A1', position: 'Zero', data: { a: 1 }, force: false })
        })

        it('a required boolean is always sent, true or false (SetPTPA enable: false is a real value)', () => {
            const { fill, paramsOf } = formOf({ enable: { type: 'boolean', required: true } })
            expect(paramsOf()).toEqual({ enable: false })
            fill({ enable: true })
            expect(paramsOf()).toEqual({ enable: true })
        })

        it('an optional boolean: "default" sends nothing, "yes" true, "no" false', () => {
            const { fill, paramsOf } = formOf({ facts: { type: 'boolean', required: false, default: true } })
            expect(paramsOf()).toEqual({})
            fill({ facts: 'yes' })
            expect(paramsOf()).toEqual({ facts: true })
            fill({ facts: 'no' })
            expect(paramsOf()).toEqual({ facts: false })
        })

    })

    describe('the limits', () => {

        const { group, fill, fields } = formOf({
            col: { type: 'integer', required: true, minimum: -6, maximum: 3 },
            z: { type: 'number', required: false, minimum: 0 },
        })
        const error = (name: string) => Form.errorOf(fields.find((field) => field.name === name)!, group.controls[name].errors)

        it('minimum and maximum', () => {
            fill({ col: -7 })
            expect(error('col')).toBe('At least -6')
            fill({ col: 4 })
            expect(error('col')).toBe('At most 3')
            fill({ col: 3, z: -1 })
            expect(error('col')).toBeNull()
            expect(error('z')).toBe('At least 0')
        })

        it('an integer takes whole numbers only; a number takes fractions', () => {
            fill({ col: 1.5, z: 2.5 })
            expect(error('col')).toBe('A whole number')
            expect(error('z')).toBeNull()
        })

    })

    describe('JSON', () => {

        it('an object field must hold a JSON object', () => {
            const { group, fill, fields } = formOf({ data: { type: 'object', required: true } })
            const error = () => Form.errorOf(fields[0], group.controls['data'].errors)
            for (const wrong of ['{a: 1}', '[1, 2]', 'null', '3', '"text"']) {
                fill({ data: wrong })
                expect([wrong, error()]).toEqual([wrong, 'A JSON object, for example {"key": 1}'])
            }
            fill({ data: '{"a": [1, 2], "b": {"c": null}}' })
            expect(error()).toBeNull()
        })

        it('a type that the page does not know: a text field that takes any JSON', () => {
            const items = { type: 'array' as unknown as EpicWpAgentCommandParam['type'], required: false }
            const { group, fill, fields, paramsOf } = formOf({ items })
            fill({ items: '[1, ' })
            expect(Form.errorOf(fields[0], group.controls['items'].errors)).toBe('Not valid JSON')
            fill({ items: '[1, "two"]' })
            expect(group.valid).toBe(true)
            expect(paramsOf()).toEqual({ items: [1, 'two'] })
        })

    })

    describe('the values are sent with the types of the schema', () => {

        it('a number is a number, not a text; a text stays a text', () => {
            const { fill, paramsOf } = formOf({
                x: { type: 'number', required: true },
                col: { type: 'integer', required: true },
                projectName: { type: 'string', required: true },
            })
            // An <input type="number"> gives a number; a text that reaches the control is converted too.
            fill({ x: '12.5', col: 3, projectName: '42' })
            const params = paramsOf()
            expect(params).toEqual({ x: 12.5, col: 3, projectName: '42' })
            expect(typeof params['x']).toBe('number')
            expect(typeof params['projectName']).toBe('string')
        })

        it('a select sends the choice as the list gives it', () => {
            const { fill, paramsOf } = formOf({ speed: { type: 'string', required: true, choices: ['Slow', 'Fast'] } })
            fill({ speed: 'Fast' })
            expect(paramsOf()).toEqual({ speed: 'Fast' })
        })

    })

})
