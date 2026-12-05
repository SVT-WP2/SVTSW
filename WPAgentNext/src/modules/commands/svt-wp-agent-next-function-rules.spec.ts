// @vitest-environment node
import { EPIC_WP_AGENT_FUNCTIONS, EpicWpAgentFunction, epicWpAgentFunctionRule, EpicWpAgentFunctionRule } from 'svt-ts-types'

import {
    svtWpAgentNextAlignmentFit,
    SvtWpAgentNextFitInput,
    svtWpAgentNextForceOf,
    svtWpAgentNextFunctionParamsOf,
    svtWpAgentNextOpenProjectRefusal,
    svtWpAgentNextSameProject,
} from './svt-wp-agent-next-function-rules'


function rule(name: EpicWpAgentFunction): EpicWpAgentFunctionRule {
    return epicWpAgentFunctionRule(name)!
}

describe('the rules of the functions (#462)', () => {

    describe('svtWpAgentNextSameProject: the rule of the tool (WPTool/wptool/checks/project.py)', () => {

        it('compares trimmed, without case, and drops a .trex at the end of SENTIO\'s answer', () => {
            expect(svtWpAgentNextSameProject('ER2_example', 'ER2_example')).toBe(true)
            expect(svtWpAgentNextSameProject('  er2_EXAMPLE ', 'ER2_example')).toBe(true)
            expect(svtWpAgentNextSameProject('ER2_example.trex', 'ER2_example')).toBe(true)
            expect(svtWpAgentNextSameProject('ER2_example.TREX ', ' ER2_example ')).toBe(true)
            expect(svtWpAgentNextSameProject('ER2_example .trex', 'ER2_example')).toBe(true)
        })

        it('refuses another name, and a .trex of the given name (only SENTIO\'s answer loses it)', () => {
            expect(svtWpAgentNextSameProject('ER2_example', 'ER2_other')).toBe(false)
            expect(svtWpAgentNextSameProject('ER2_example', 'ER2_example.trex')).toBe(false)
            expect(svtWpAgentNextSameProject('', 'ER2_example')).toBe(false)
            expect(svtWpAgentNextSameProject('ER2_example.trex.trex', 'ER2_example')).toBe(false)
        })

    })

    describe('svtWpAgentNextForceOf: force as the tool takes it', () => {

        it('takes a boolean, the texts of the tool, and none', () => {
            for (const value of [true, 'true', ' TRUE ', '1', 'yes']) {
                expect(svtWpAgentNextForceOf(value)).toBe(true)
            }
            for (const value of [false, 'false', '0', 'No', undefined, null]) {
                expect(svtWpAgentNextForceOf(value)).toBe(false)
            }
            for (const value of [1, 0, 'maybe', '', {}, []]) {
                expect(svtWpAgentNextForceOf(value)).toBeUndefined()
            }
        })

    })

    describe('svtWpAgentNextFunctionParamsOf: the keys of a function', () => {

        it('takes the frame and the keys of the function, and refuses any other key, the first one found', () => {
            for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
                expect(svtWpAgentNextFunctionParamsOf(fn, { wpMachineName: 'X', requestId: 'r', sessionId: 4, extra: 1, other: 2 }))
                    .toEqual({ ok: false, message: `Unknown parameter 'extra' for ${fn.name}` })
                // The keys that the tool ignores are unknown keys of a function.
                expect(svtWpAgentNextFunctionParamsOf(fn, { user: 'x' }))
                    .toEqual({ ok: false, message: `Unknown parameter 'user' for ${fn.name}` })
            }
            expect(svtWpAgentNextFunctionParamsOf(rule(EpicWpAgentFunction.Disconnect), { force: true }))
                .toEqual({ ok: false, message: 'Unknown parameter \'force\' for Disconnect' })
            expect(svtWpAgentNextFunctionParamsOf(rule(EpicWpAgentFunction.Contact), { wpMachineName: 'X', sessionId: null }))
                .toEqual({ ok: true, params: {} })
        })

        it('Connect: force as Initialize takes it', () => {
            const connect = rule(EpicWpAgentFunction.Connect)
            expect(svtWpAgentNextFunctionParamsOf(connect, {})).toEqual({ ok: true, params: { force: false } })
            expect(svtWpAgentNextFunctionParamsOf(connect, { force: 'yes' })).toEqual({ ok: true, params: { force: true } })
            expect(svtWpAgentNextFunctionParamsOf(connect, { force: 2 }))
                .toEqual({ ok: false, message: 'Invalid type for \'force\': expected boolean' })
        })

        it('AlignLoadedWafer: wpProjectId a JSON integer from 1 to 2147483647', () => {
            const align = rule(EpicWpAgentFunction.AlignLoadedWafer)
            expect(svtWpAgentNextFunctionParamsOf(align, { wpProjectId: 7 })).toEqual({ ok: true, params: { wpProjectId: 7 } })
            expect(svtWpAgentNextFunctionParamsOf(align, { wpProjectId: 2147483647 }).ok).toBe(true)
            for (const wpProjectId of [undefined, null, 0, -1, 1.5, '7', 2147483648, true, [7]]) {
                expect(svtWpAgentNextFunctionParamsOf(align, { wpProjectId }))
                    .toEqual({ ok: false, message: 'wpProjectId must be a positive integer: the id of a WP project' })
            }
        })

        it('MoveToDie: col and row, or a label, never both', () => {
            const die = rule(EpicWpAgentFunction.MoveToDie)
            expect(svtWpAgentNextFunctionParamsOf(die, { col: 0, row: -1 })).toEqual({ ok: true, params: { col: 0, row: -1 } })
            expect(svtWpAgentNextFunctionParamsOf(die, { label: 'SEG3' })).toEqual({ ok: true, params: { label: 'SEG3' } })
            const wrong = [
                {}, { col: 0 }, { row: 1 }, { col: 0, row: 1.5 }, { col: '0', row: 1 }, { col: null, row: null },
                { label: '' }, { label: '  ' }, { label: 5 }, { col: 0, row: 1, label: 'SEG3' }, { col: 0, label: 'SEG3' },
            ]
            for (const data of wrong) {
                expect(svtWpAgentNextFunctionParamsOf(die, data)).toEqual({ ok: false, message: 'MoveToDie takes col and row, or a label' })
            }
        })

    })

    describe('svtWpAgentNextOpenProjectRefusal: the read of the open project', () => {

        const facts = (projectName: string | null, errors: string[] = []) => ({ facts: { projectName, errors }, message: 'Tool' })

        it('passes with a project open (any), and with the project of the alignment, also in SENTIO\'s form', () => {
            expect(svtWpAgentNextOpenProjectRefusal(facts('ER2_other'), null)).toBeNull()
            expect(svtWpAgentNextOpenProjectRefusal(facts('ER2_example'), 'ER2_example')).toBeNull()
            expect(svtWpAgentNextOpenProjectRefusal(facts('er2_example.trex'), 'ER2_example')).toBeNull()
        })

        it('refuses 503 when the project could not be read, with the reason of the facts', () => {
            expect(svtWpAgentNextOpenProjectRefusal(facts(null, ['get_chuck_z: x', 'get_project: timed out.']), null)).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: get_project: timed out. Nothing was moved',
            })
            expect(svtWpAgentNextOpenProjectRefusal(facts(null, ['get_current_index: SENTIO did not answer in time']), 'X')).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: get_current_index: SENTIO did not answer in time. '
                    + 'Nothing was moved',
            })
            expect(svtWpAgentNextOpenProjectRefusal(facts(null), null)).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: SENTIO did not report it. Nothing was moved',
            })
            expect(svtWpAgentNextOpenProjectRefusal({ message: 'Tool', proberConnected: false }, null)).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: the reply of ShowStatus has no facts. Nothing was moved',
            })
        })

        it('refuses 409 when no project is open, also for the alignment', () => {
            const none = {
                code: 409,
                message: 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning '
                    + 'the wafer (AlignLoadedWafer)',
            }
            expect(svtWpAgentNextOpenProjectRefusal(facts(''), null)).toEqual(none)
            expect(svtWpAgentNextOpenProjectRefusal(facts('  '), 'ER2_example')).toEqual(none)
        })

        it('refuses 409 when another project than that of the alignment is open', () => {
            expect(svtWpAgentNextOpenProjectRefusal(facts('ER2_other.trex'), 'ER2_example')).toEqual({
                code: 409,
                message: 'The machine has the project ER2_other.trex open, not ER2_example, the project of the recorded alignment: '
                    + 'align the wafer again (AlignLoadedWafer)',
            })
        })

    })

    describe('svtWpAgentNextAlignmentFit: the project of AlignLoadedWafer', () => {

        const fits: SvtWpAgentNextFitInput = {
            wpProjectId: 7,
            project: {
                id: 7,
                wpMachineId: 1,
                waferTypeId: 3,
                name: 'ER2_example_NotchW_ArrowW',
                orientation: 'West',
                alignmentDie: ' -1, 1 ',
                alignmentProjectName: 'ER2_example_align',
            },
            wafer: { id: 24, waferTypeId: 3 },
            machine: { id: 1, name: 'WPSIM' },
            loaded: { id: 24, orientation: 'West' },
        }
        type Project = NonNullable<SvtWpAgentNextFitInput['project']>
        const project = (changes: Partial<Project>) => ({ ...fits, project: { ...fits.project!, ...changes } })

        it('gives the parameters of InitProbing for a project that fits', () => {
            expect(svtWpAgentNextAlignmentFit(fits)).toEqual({
                ok: true,
                params: {
                    projectName: 'ER2_example_NotchW_ArrowW',
                    alignmentProject: 'ER2_example_align',
                    align_die_col: -1,
                    align_die_row: 1,
                },
            })
        })

        it('refuses by its table, each row with its text', () => {
            const name = 'ER2_example_NotchW_ArrowW'
            const cases: [SvtWpAgentNextFitInput, number, string][] = [
                [{ ...fits, project: null }, 404, 'The DB has no WP project 7'],
                [project({ wpMachineId: 2 }), 409, `The project ${name} is of another machine: pick a project of WPSIM`],
                [{ ...fits, wafer: null }, 409, 'The loaded wafer 24 is not in the DB: record the wafer again (SetLoadedWafer)'],
                [project({ waferTypeId: 4 }), 409,
                    `The project ${name} is for another wafer type than the loaded wafer: pick a project of its wafer type`],
                [project({ orientation: 'East' }), 409, `The project ${name} is for the orientation East; the loaded wafer is recorded `
                    + 'with West: pick a project of that orientation, or record the wafer again (SetLoadedWafer)'],
                [project({ orientation: null }), 409, `The project ${name} is for the orientation none; the loaded wafer is recorded `
                    + 'with West: pick a project of that orientation, or record the wafer again (SetLoadedWafer)'],
                [{ ...project({ orientation: 'West' }), loaded: { id: 24, orientation: null } }, 409, `The project ${name} is for the `
                    + 'orientation West; the loaded wafer is recorded with none: pick a project of that orientation, or record the wafer '
                    + 'again (SetLoadedWafer)'],
                [project({ alignmentDie: '1.1' }), 409,
                    `The project ${name} has no valid alignment die ("1.1"): correct the project (col,row)`],
                [project({ alignmentDie: null }), 409,
                    `The project ${name} has no valid alignment die (""): correct the project (col,row)`],
                [project({ alignmentProjectName: null }), 409, `The project ${name} has no alignment project: set it in the project`],
                [project({ alignmentProjectName: '  ' }), 409, `The project ${name} has no alignment project: set it in the project`],
            ]
            for (const [input, code, message] of cases) {
                expect(svtWpAgentNextAlignmentFit(input)).toEqual({ ok: false, code, message })
            }
        })

        it('gives the first row that applies', () => {
            const all = project({ wpMachineId: 2, waferTypeId: 4, orientation: 'East', alignmentDie: 'x', alignmentProjectName: null })
            expect(svtWpAgentNextAlignmentFit({ ...all, wafer: null }))
                .toMatchObject({ message: expect.stringMatching(/of another machine/) as string })
            expect(svtWpAgentNextAlignmentFit({ ...all, project: { ...all.project, wpMachineId: 1 }, wafer: null }))
                .toMatchObject({ message: expect.stringMatching(/is not in the DB/) as string })
            expect(svtWpAgentNextAlignmentFit({ ...all, project: { ...all.project, wpMachineId: 1 } }))
                .toMatchObject({ message: expect.stringMatching(/another wafer type/) as string })
            expect(svtWpAgentNextAlignmentFit({ ...all, project: { ...all.project, wpMachineId: 1, waferTypeId: 3 } }))
                .toMatchObject({ message: expect.stringMatching(/for the orientation East/) as string })
            expect(svtWpAgentNextAlignmentFit({ ...all, project: { ...all.project, wpMachineId: 1, waferTypeId: 3, orientation: 'West' } }))
                .toMatchObject({ message: expect.stringMatching(/no valid alignment die/) as string })
        })

    })

})
