// @vitest-environment node
import { SvtUserRole, EPIC_WP_AGENT_FUNCTIONS, EpicWpAgentFunction, EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextReply } from '../dispatch'

import { SvtWpAgentNextMockHarness, SvtWpAgentNextMockHarnessUsers } from './testing'


import Fn = EpicWpAgentFunction

/** Made-up users, one of each role. */
const USERS: SvtWpAgentNextMockHarnessUsers = {
    2: { name: 'Developer Example', role: 'Developer' },
    3: { name: 'Expert Example', role: 'Expert' },
    4: { name: 'User Example', role: 'User' },
}
const EXPERT = 3
const USER = 4
const NO_PROJECT = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning the '
    + 'wafer (AlignLoadedWafer)'

function ok(reply: SvtWpAgentNextReply): SvtWpAgentNextKafka.FunctionReplyMessageData {
    expect(reply.error).toEqual({ code: 0, message: '' })
    return reply.data as SvtWpAgentNextKafka.FunctionReplyMessageData
}

function failure(reply: SvtWpAgentNextReply): { code: number; message: string } {
    return reply.error
}

describe('SvtWpAgentNextMockAgent: the functions (#462)', () => {

    let h: SvtWpAgentNextMockHarness

    beforeEach(async () => {
        h = await SvtWpAgentNextMockHarness.start({ users: USERS })
    })

    afterEach(async () => {
        expect(h.problems).toEqual([])
        await h.close()
    })

    const fn = (name: EpicWpAgentFunction, data: Record<string, unknown> = {}, user: number | null = EXPERT) =>
        h.send(name, data, user === null ? undefined : user)

    /** The keys that a function needs to pass its own checks. */
    const keysOf = (name: EpicWpAgentFunction): Record<string, unknown> =>
        name === Fn.AlignLoadedWafer ? { wpProjectId: 1 } : name === Fn.MoveToDie ? { col: 0, row: 0 } : {}

    /** A session of the Expert, connected, with the wafer 24 and the probe card 3 recorded `West`. */
    async function ready(): Promise<void> {
        ok(await h.send('OpenSession', {}, EXPERT))
        ok(await fn(Fn.Connect))
        ok(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT))
        ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }, EXPERT))
    }

    describe('the frame and the table', () => {

        it('answers every function of the table, and refuses an unknown key (400) before anything else', async () => {
            for (const rule of EPIC_WP_AGENT_FUNCTIONS) {
                expect(failure(await fn(rule.name, { colour: 'red', sessionId: 'x' }, null))).toEqual({
                    code: 400,
                    message: `Unknown parameter 'colour' for ${rule.name}`,
                })
            }
        })

        it('refuses a User the Expert functions (403), and lets a User connect and move the chuck away', async () => {
            ok(await h.send('OpenSession', {}, USER))
            for (const rule of EPIC_WP_AGENT_FUNCTIONS.filter(({ level }) => level === SvtUserRole.Expert)) {
                expect(failure(await fn(rule.name, keysOf(rule.name), USER)).message)
                    .toBe(`${rule.name} needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher`)
            }
            ok(await fn(Fn.Connect, {}, USER))
            // The machine of the mock starts with no project open.
            expect(failure(await fn(Fn.MoveChuckToSafePosition, {}, USER))).toEqual({ code: 409, message: NO_PROJECT })
            // A raw command needs an Expert (#464): the Expert opens the project in a session of their own.
            expect(failure(await h.command('OpenProject', USER, { projectName: 'MOCK_Fit_NotchW_ArrowW' })))
                .toEqual({
                    code: 403,
                    message: 'OpenProject needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher',
                })
            ok(await h.send('CloseSession', {}, USER))
            ok(await h.send('OpenSession', {}, EXPERT))
            ok(await h.command('OpenProject', EXPERT, { projectName: 'MOCK_Fit_NotchW_ArrowW' }))
            ok(await h.send('CloseSession', {}, EXPERT))
            ok(await h.send('OpenSession', {}, USER))
            ok(await fn(Fn.MoveChuckToSafePosition, {}, USER))
            ok(await fn(Fn.MoveChuckToSeparation, {}, USER))
            ok(await fn(Fn.Disconnect, {}, USER))
        })

        it('refuses with the keys of requires (the checks of the agent, its texts)', async () => {
            expect(failure(await fn(Fn.Contact, {}, null)).message).toBe('Contact needs a user: send the header svt_userId')
            expect(failure(await fn(Fn.Contact)).message).toBe('Contact needs a session: take control first (OpenSession)')
            ok(await h.send('OpenSession', {}, EXPERT))
            expect(failure(await fn(Fn.Contact)).message).toBe('Not connected to the machine: connect first (Connect)')
            ok(await fn(Fn.Connect))
            expect(failure(await fn(Fn.Contact)).message).toBe(`No wafer is recorded as loaded on ${SvtWpAgentNextMockHarness.MACHINE}: `
                + 'record it first (SetLoadedWafer)')
            ok(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT))
            expect(failure(await fn(Fn.Contact)).message).toBe('The loaded wafer is not aligned: align it first (AlignLoadedWafer)')
            ok(await h.command('_Mock', EXPERT, { action: 'oldAgent' }))
            expect(failure(await fn(Fn.MoveChuckToSeparation)).message).toMatch(/^An old WPAgent listener runs for WPMOCK/)
            expect(failure(await fn(Fn.Disconnect)).message).toMatch(/^An old WPAgent listener runs for WPMOCK/)
        })

        it('follows the sessions of #459, takes a requestId once, and sets operation and lastResult with the name', async () => {
            ok(await h.send('OpenSession', { process: 'Measurement 1' }, EXPERT))
            const id = h.state.session!.id
            expect(failure(await fn(Fn.Connect)).message).toMatch(/: a request for that session carries its sessionId/)
            const reply = ok(await fn(Fn.Connect, { sessionId: id, requestId: 'r-mock' }))
            expect(Object.keys(reply)).toEqual(['requestId', 'result', 'warnings'])
            expect(reply.requestId).toBe('r-mock')
            expect(h.state.lastResult).toMatchObject({ requestId: 'r-mock', command: 'Connect', status: 'Success' })
            expect(failure(await h.command('ShowStatus', EXPERT, undefined, 'r-mock'))).toEqual({
                code: 409,
                message: 'The request r-mock was taken before',
            })
        })

        it('connects to the address of the record and disconnects; the raw Initialize and Disconnect are unknown (#464)', async () => {
            ok(await h.send('OpenSession', {}, EXPERT))
            ok(await fn(Fn.Connect))
            expect(h.state.connection).toMatchObject({ connected: true, address: '192.0.2.10', port: 35555 })
            expect(failure(await h.command('Initialize', EXPERT))).toEqual({ code: 404, message: 'Unknown command: Initialize' })
            ok(await fn(Fn.Disconnect))
            expect(h.state.connection).toMatchObject({ connected: false, address: null, port: null })
            expect(failure(await h.command('Disconnect', EXPERT))).toEqual({ code: 404, message: 'Unknown command: Disconnect' })
            expect(failure(await fn(Fn.Connect, { force: 5 })))
                .toEqual({ code: 400, message: 'Invalid type for \'force\': expected boolean' })
        })

    })

    describe('AlignLoadedWafer and the projects of the mock', () => {

        it('refuses each project that does not fit, with its row of the table, and sends nothing', async () => {
            await ready()
            const machine = vi.spyOn(h.agent.machine, 'run')
            const cases: [number, number, string][] = [
                [99, 404, 'The DB has no WP project 99'],
                [3, 409, 'The project MOCK_OtherWaferType_NotchW_ArrowW is for another wafer type than the loaded wafer: pick a project of '
                    + 'its wafer type'],
                [4, 409, 'The project MOCK_North_NotchN_ArrowN is for the orientation North; the loaded wafer is recorded with West: '
                    + 'pick a project of that orientation, or record the wafer again (SetLoadedWafer)'],
                [5, 409, 'The project MOCK_NoAlignmentProject_NotchW_ArrowW has no alignment project: set it in the project'],
                [6, 409, 'The project MOCK_BadDie_NotchW_ArrowW has no valid alignment die ("1.1"): correct the project (col,row)'],
                [7, 409, 'The project MOCK_OtherMachine_NotchW_ArrowW is of another machine: pick a project of WPMOCK'],
            ]
            for (const [wpProjectId, code, message] of cases) {
                expect(failure(await fn(Fn.AlignLoadedWafer, { wpProjectId }))).toEqual({ code, message })
                expect(h.state.lastResult).toMatchObject({ command: 'AlignLoadedWafer', code, message })
                expect(h.state.operation).toBeNull()
            }
            expect(h.state.alignment).toBeNull()
            ok(await h.command('_Mock', EXPERT, { action: 'dbDown' }))
            expect(failure(await fn(Fn.AlignLoadedWafer, { wpProjectId: 1 })).message).toMatch(/^The DB agent does not answer: /)
            expect(failure(await fn(Fn.AlignLoadedWafer, { wpProjectId: '1' })).message)
                .toBe('wpProjectId must be a positive integer: the id of a WP project')
            // Not a command reached the machine of the mock, not even the read of a project.
            expect(machine).not.toHaveBeenCalled()
            machine.mockRestore()
        })

        it('aligns with a project that fits, and then the functions on the aligned wafer run', async () => {
            await ready()
            const aligned = ok(await fn(Fn.AlignLoadedWafer, { wpProjectId: 1 }))
            expect(aligned.result).toMatchObject({
                projectName: 'MOCK_Fit_NotchW_ArrowW',
                alignmentProject: 'MOCK_Align_NotchW_ArrowW',
                alignDie: { col: -1, row: 1 },
                orientationChecked: true,
            })
            expect(h.state.alignment).toMatchObject({ projectName: 'MOCK_Fit_NotchW_ArrowW', die: { col: -1, row: 1 } })
            ok(await fn(Fn.MoveChuckToProbingArea))
            ok(await fn(Fn.MoveToDie, { col: 0, row: 1 }))
            ok(await fn(Fn.MoveChuckToProbingArea))
            ok(await fn(Fn.Contact))
            ok(await fn(Fn.MoveChuckToSeparation))
            ok(await fn(Fn.MoveChuckToOffAxis))
            expect(h.state.lastResult).toMatchObject({ command: 'MoveChuckToOffAxis', status: 'Success' })
        })

    })

    describe('the open project', () => {

        it('refuses a move without a project, with another one than the alignment\'s, or when the read fails', async () => {
            await ready()
            expect(failure(await fn(Fn.MoveChuckToOffAxis))).toEqual({ code: 409, message: NO_PROJECT })
            expect(h.state.facts).toMatchObject({ after: 'ShowStatus', projectName: '' })
            expect(h.state.hints).toContain('openProject')
            ok(await fn(Fn.AlignLoadedWafer, { wpProjectId: 2 }))
            ok(await h.command('OpenProject', EXPERT, { projectName: 'MOCK_Fit_NotchW_ArrowW' }))
            expect(failure(await fn(Fn.Contact))).toEqual({
                code: 409,
                message: 'The machine has the project MOCK_Fit_NotchW_ArrowW open, not MOCK_Self_NotchW_ArrowW, the project of the '
                    + 'recorded alignment: align the wafer again (AlignLoadedWafer)',
            })
            // MoveToDie: the machine compares projectName itself, and its 409 passes through.
            expect(failure(await fn(Fn.MoveToDie, { col: 0, row: 1 }))).toEqual({
                code: 409,
                message: 'projectName \'MOCK_Self_NotchW_ArrowW\' is not the open project \'MOCK_Fit_NotchW_ArrowW\': open it first '
                    + '(OpenProject)',
            })
            ok(await fn(Fn.MoveChuckToOffAxis))
            ok(await h.command('_Mock', EXPERT, { action: 'failNext', code: 503, message: 'SENTIO does not answer' }))
            expect(failure(await fn(Fn.MoveChuckToSeparation))).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: SENTIO does not answer. Nothing was moved',
            })
            ok(await h.command('_Mock', EXPERT, { action: 'closeProject' }))
            expect(failure(await fn(Fn.MoveChuckToSeparation))).toEqual({ code: 409, message: NO_PROJECT })
            expect(h.state.lastResult).toMatchObject({ command: 'MoveChuckToSeparation', code: 409, message: NO_PROJECT })
        })

        it('has the hint openProject in the state while connected and SENTIO has no project open', async () => {
            await ready()
            const state = (await h.send('GetState')).data as { state: EpicWpAgentState }
            expect(state.state.hints).toContain('openProject')
            ok(await h.command('OpenProject', EXPERT, { projectName: 'MOCK_Fit_NotchW_ArrowW' }))
            expect(h.state.hints).not.toContain('openProject')
            ok(await fn(Fn.Disconnect))
            expect(h.state.hints).toEqual([])
        })

    })

})
