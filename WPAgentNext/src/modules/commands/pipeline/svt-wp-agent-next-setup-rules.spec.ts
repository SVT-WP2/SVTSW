// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicWpAgentStateSetup } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { dbReply } from '../../db/testing'
import { SvtWpAgentNextReply } from '../../dispatch'
import describe_ from '../../mock/data/wptool-describe.json'
import { toolError, toolSuccess } from '../../tool/testing'

import {
    SVT_WP_AGENT_NEXT_HARNESS_SETUP as SETUP,
    svtWpAgentNextPipelineCommandList,
    SvtWpAgentNextPipelineHarness,
    svtWpAgentNextToolFacts,
} from './testing'


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const WORK = 'ER2_example_NotchW_ArrowW'
const ALIGN = 'ER2_example_align'
const NO_WAFER = 'No wafer is recorded as loaded on WPSIM: record it first (SetLoadedWafer)'
const NO_LOAD_RECORD = 'The loaded wafer of WPSIM has no load record: record it again (SetLoadedWafer)'
const SETUP_UNKNOWN = 'The setup of WPSIM is not known: the DB agent does not answer'
const NOT_ALIGNED = 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)'
const NOT_ALIGNED_AFTER_ALL = 'The wafer counts as not aligned: run the alignment again.'
const NO_PROJECT_REPORTED = 'The alignment was not recorded: SENTIO did not report the open project. Align the wafer again '
    + '(AlignLoadedWafer).'

/** The four commands of the table of `waferLoaded` (#429), with parameters that the tool takes. */
const NEEDS_WAFER: [string, Record<string, unknown>][] = [
    ['InitProbing', { projectName: WORK, alignmentProject: ALIGN }],
    ['AlignWafer', { align_die_col: -1, align_die_row: 1 }],
    ['MoveChuckRowColumn', { col: 0, row: 1 }],
    ['MoveChuckContact', {}],
]

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function data(reply: SvtWpAgentNextReply): SvtWpAgentNextKafka.ExecuteCommandReplyMessageData {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as SvtWpAgentNextKafka.ExecuteCommandReplyMessageData
}

/** The `data` of a successful `InitProbing` of the tool (`WPTool/wptool/commands/project.py`). */
function initProbingResult(changes: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        message: 'Initialization complete',
        projectName: WORK,
        alignmentProject: ALIGN,
        alignDie: { col: -1, row: 1 },
        orientationChecked: true,
        facts: svtWpAgentNextToolFacts({ projectName: WORK }),
        ...changes,
    }
}

describe('the setup in the run of a command (#433: waferLoaded, aligned, the orientations, the alignment record)', () => {

    let harness: SvtWpAgentNextPipelineHarness

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    beforeEach(() => {
        harness = new SvtWpAgentNextPipelineHarness(LIST)
        harness.connect()
    })

    afterEach(() => {
        expect(harness.problems).toEqual([])
    })

    /** The setup of the state, as a read of the DB would put it there. */
    function setSetup(setup: EpicWpAgentStateSetup | null, aligned = false): void {
        harness.state.update({ setup, alignment: aligned ? harness.state.current.alignment : null })
    }

    /** The requests of the fake DB agent of one type, with their data and header. */
    function dbRequests(type: string) {
        return harness.db.requests.filter((request) => request.type === type).map(({ data: sent, options }) => ({ data: sent, options }))
    }

    describe('waferLoaded and aligned', () => {

        it('let each command of the table run when a wafer with a load record is aligned', async () => {
            harness.tool.answer = (command) => command === 'InitProbing' ? toolSuccess(initProbingResult()) : toolSuccess({ message: 'ok' })
            for (const [command, params] of NEEDS_WAFER) {
                expect(data(await harness.send({ command, params })).command).toBe(command)
            }
            expect(harness.tool.commands).toEqual(NEEDS_WAFER.map(([command]) => command))
        })

        it('refuse each command of the table without a recorded wafer (409), and send nothing', async () => {
            setSetup({ wafer: null, probeCard: null })
            for (const [command, params] of NEEDS_WAFER) {
                expect(failure(await harness.send({ command, params }))).toEqual({ status: 'Conflict', code: 409, message: NO_WAFER })
            }
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.lastResult).toBeNull()
            expect(harness.state.current.unmet).toEqual(expect.arrayContaining(['waferLoaded', 'aligned']))
            expect(harness.slot.held).toBe(false)
        })

        it('refuse a wafer that has no load record (409: record it again), and unmet says waferLoaded', async () => {
            setSetup({ wafer: { id: SETUP.waferId, orientation: 'West', loadId: null }, probeCard: null })
            for (const [command, params] of NEEDS_WAFER) {
                expect(failure(await harness.send({ command, params }))).toEqual({ status: 'Conflict', code: 409, message: NO_LOAD_RECORD })
            }
            expect(harness.state.current.unmet).toContain('waferLoaded')
            expect(harness.tool.requests).toEqual([])
        })

        it('answer 503 while the setup is not known (the DB was never read)', async () => {
            setSetup(null)
            for (const [command, params] of NEEDS_WAFER) {
                expect(failure(await harness.send({ command, params })))
                    .toEqual({ status: 'Unavailable', code: 503, message: SETUP_UNKNOWN })
            }
        })

        it('refuse MoveChuckRowColumn without an alignment of the load (409); the other three run', async () => {
            harness.recordSetup(false)
            harness.tool.answer = (command) => command === 'InitProbing'
                ? toolSuccess(initProbingResult())
                : toolSuccess({ message: 'ok' })
            harness.db.answer('AddWpAgentWaferAlignment', () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            expect(failure(await harness.send({ command: 'MoveChuckRowColumn', params: { col: 0, row: 1 } })))
                .toEqual({ status: 'Conflict', code: 409, message: NOT_ALIGNED })
            for (const [command, params] of NEEDS_WAFER.filter(([name]) => name !== 'MoveChuckRowColumn')) {
                expect(data(await harness.send({ command, params })).command).toBe(command)
            }
            expect(harness.tool.commands).toEqual(['InitProbing', 'AlignWafer', 'MoveChuckContact'])
            expect(harness.state.current.unmet).toContain('aligned')
        })

        it('do not touch a command outside the table: it runs without a wafer and without an alignment', async () => {
            setSetup({ wafer: null, probeCard: null })
            harness.tool.answer = () => toolSuccess({ message: 'ok' })
            for (const command of ['MoveChuckWide', 'MoveChuckSeparation', 'ShowStatus', 'FindHome', 'RunPTPA']) {
                expect(data(await harness.send({ command })).command).toBe(command)
            }
        })

        it('come after connected: a command of the table while not connected and without a wafer gets 503 not connected', async () => {
            setSetup({ wafer: null, probeCard: null })
            harness.state.update({ connection: { ...harness.state.current.connection, connected: false } })
            expect(failure(await harness.send({ command: 'MoveChuckContact' })))
                .toEqual({ status: 'Unavailable', code: 503, message: 'Not connected to the machine: connect first (Connect)' })
        })

    })

    describe('the orientations of OpenProject and InitProbing (A13)', () => {

        it('are not in the command list', () => {
            for (const name of ['OpenProject', 'InitProbing']) {
                const entry = LIST.commands.find((command) => command.name === name)
                expect(Object.keys(entry?.params ?? {})).not.toContain('waferOrientation')
                expect(Object.keys(entry?.params ?? {})).not.toContain('probeCardOrientation')
            }
        })

        it('are added from the setup of the state, both; the tool checked them: no warning', async () => {
            harness.tool.answer = (command, params) => command === 'OpenProject'
                ? toolSuccess({ message: `Opened project: ${String(params['projectName'])}`, projectName: WORK, orientationChecked: true })
                : toolSuccess(initProbingResult())

            expect(data(await harness.send({ command: 'OpenProject', params: { projectName: WORK } })).warnings).toEqual([])
            expect(data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })).warnings)
                .toEqual([])

            expect(harness.tool.requests.map(({ command, params }) => ({ command, params }))).toEqual([
                { command: 'OpenProject', params: { projectName: WORK, waferOrientation: 'West', probeCardOrientation: 'West' } },
                {
                    command: 'InitProbing',
                    params: { projectName: WORK, alignmentProject: ALIGN, waferOrientation: 'West', probeCardOrientation: 'West' },
                },
            ])
            expect(harness.state.current.lastResult?.warnings).toEqual([])
        })

        it('adds what it has: one missing is a warning that says which (also in lastResult)', async () => {
            harness.tool.answer = () => toolSuccess({ message: 'Opened project (orientation not checked)', orientationChecked: false })

            setSetup({ wafer: { id: 24, orientation: 'West', loadId: 612 }, probeCard: { id: 3, orientation: null } })
            const first = data(await harness.send({ command: 'OpenProject', params: { projectName: WORK } }))
            setSetup({ wafer: { id: 24, orientation: null, loadId: 612 }, probeCard: { id: 3, orientation: 'East' } })
            const second = data(await harness.send({ command: 'OpenProject', params: { projectName: WORK } }))

            expect(harness.tool.requests.map(({ params }) => params)).toEqual([
                { projectName: WORK, waferOrientation: 'West' },
                { projectName: WORK, probeCardOrientation: 'East' },
            ])
            expect(first.warnings).toEqual(['The orientation was not checked: the probe card orientation is not recorded'])
            expect(second.warnings).toEqual(['The orientation was not checked: the wafer orientation is not recorded'])
            expect(harness.state.current.lastResult?.warnings).toEqual(second.warnings)
        })

        it('adds none when nothing is recorded: one warning', async () => {
            setSetup({ wafer: null, probeCard: null })
            harness.tool.answer = () => toolSuccess({ message: 'Opened project (orientation not checked)', orientationChecked: false })

            expect(data(await harness.send({ command: 'OpenProject', params: { projectName: WORK } })).warnings)
                .toEqual(['The orientation was not checked: the wafer orientation is not recorded'])
            expect(harness.tool.requests[0].params).toEqual({ projectName: WORK })
        })

        it('both added, and a project name with no orientation: the tool compared nothing, the warning says why', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult({ projectName: 'ER2_example', orientationChecked: false }))

            expect(data(await harness.send({ command: 'InitProbing', params: { projectName: 'ER2_example', alignmentProject: ALIGN } }))
                .warnings).toEqual(['The orientation was not checked: the project name names no orientation'])
        })

        it('follows the result, not the request: no warning when the tool reports nothing about it', async () => {
            setSetup({ wafer: null, probeCard: null })
            harness.tool.answer = () => toolSuccess({ message: 'Opened project' })

            expect(data(await harness.send({ command: 'OpenProject', params: { projectName: WORK } })).warnings).toEqual([])
        })

        it('refuses an orientation that the caller sends (400), before the checks, and sends nothing', async () => {
            for (const [command, parameter] of [
                ['OpenProject', 'waferOrientation'],
                ['OpenProject', 'probeCardOrientation'],
                ['InitProbing', 'waferOrientation'],
                ['InitProbing', 'probeCardOrientation'],
            ]) {
                expect(failure(await harness.send({ command, params: { projectName: WORK, alignmentProject: ALIGN, [parameter]: null } })))
                    .toEqual({ status: 'BadRequest', code: 400, message: `${parameter} comes from the machine record: do not send it` })
            }
            // Before the checks: also without a session.
            harness.endSession()
            expect(failure(await harness.send({ command: 'OpenProject', params: { projectName: WORK, waferOrientation: 'West' } })))
                .toMatchObject({ code: 400 })
            expect(harness.tool.requests).toEqual([])
        })

        it('answers OpenProject 503 while the setup is not known, frees the slot, and sets no lastResult', async () => {
            setSetup(null)

            expect(failure(await harness.send({ command: 'OpenProject', params: { projectName: WORK } })))
                .toEqual({ status: 'Unavailable', code: 503, message: SETUP_UNKNOWN })
            expect(harness.tool.requests).toEqual([])
            expect(harness.slot.held).toBe(false)
            expect(harness.state.current.lastResult).toBeNull()
        })

        it('passes a mismatch of the tool on: its 400 with its text', async () => {
            const mismatch = 'Wafer orientation mismatch: Project \'ER2_example_NotchE_ArrowE\' requires wafer in East orientation, but '
                + 'wafer is loaded in West orientation. Please reload wafer with correct orientation.'
            harness.tool.answer = () => toolError(400, mismatch)

            expect(failure(await harness.send({ command: 'OpenProject', params: { projectName: 'ER2_example_NotchE_ArrowE' } })))
                .toEqual({ status: 'BadRequest', code: 400, message: mismatch })
        })

    })

    describe('the alignment record (A12)', () => {

        beforeEach(() => {
            harness.recordSetup(false)
        })

        it('after a successful InitProbing: AddWpAgentWaferAlignment with the session and the header, then one event', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult())
            const from = harness.sent.length

            const reply = data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } }))
            await harness.flush()

            expect(reply.warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([{
                data: { wpMachineId: 1, sessionId: 88, projectName: WORK, alignmentProject: ALIGN, alignDieCol: -1, alignDieRow: 1 },
                options: { userId: 12 },
            }])
            const alignment = {
                loadId: SETUP.loadId,
                alignedAt: expect.any(String) as string,
                projectName: WORK,
                alignmentProject: ALIGN,
                die: { col: -1, row: 1 },
                userId: 12,
            }
            expect(harness.state.current.alignment).toEqual(alignment)
            expect(harness.state.current.unmet).not.toContain('aligned')
            // The record is part of the command: the event with the alignment is the one of lastResult.
            const events = harness.events.slice(from)
            expect(events.filter((state) => state.alignment !== null)).toHaveLength(1)
            expect(events.at(-1)).toMatchObject({ alignment, operation: null, lastResult: { command: 'InitProbing', warnings: [] } })
        })

        it('after AlignWafer and FindHome with two projects: each name from its own reply, the die of AlignWafer', async () => {
            harness.tool.answer = (command) => command === 'AlignWafer'
                ? toolSuccess({ message: 'Wafer aligned', facts: svtWpAgentNextToolFacts({ projectName: ALIGN }) })
                : command === 'FindHome'
                    ? toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })
                    : toolSuccess({ message: 'Opened' })

            await harness.send({ command: 'OpenProject', params: { projectName: ALIGN } })
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: -3 } })
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
            await harness.send({ command: 'OpenProject', params: { projectName: WORK } })
            const reply = data(await harness.send({ command: 'FindHome' }))

            expect(reply.warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment').map(({ data: sent }) => sent)).toEqual([
                { wpMachineId: 1, sessionId: 88, projectName: WORK, alignmentProject: ALIGN, alignDieCol: 2, alignDieRow: -3 },
            ])
            expect(harness.state.current.alignment).toMatchObject({ projectName: WORK, alignmentProject: ALIGN, die: { col: 2, row: -3 } })
        })

        it('records nothing when SENTIO did not report a project after AlignWafer or after FindHome: a warning', async () => {
            for (const [aligned, home] of [[null, WORK], [ALIGN, null], [ALIGN, '  ']]) {
                harness.tool.answer = (command) => command === 'AlignWafer'
                    ? toolSuccess({ message: 'Wafer aligned', facts: svtWpAgentNextToolFacts({ projectName: aligned }) })
                    : toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: home }) })
                await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })

                expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([NO_PROJECT_REPORTED])
                expect(harness.state.current.lastResult?.warnings).toEqual([NO_PROJECT_REPORTED])
            }
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
            expect(harness.state.current.alignment).toBeNull()
        })

        it('records nothing for FindHome alone, nor after an AlignWafer that failed', async () => {
            harness.tool.answer = (command) => command === 'AlignWafer'
                ? toolError(500, 'SENTIO refused the alignment')
                : toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })

            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])
            harness.tool.answer = (command) => command === 'AlignWafer'
                ? toolSuccess({ message: 'Wafer aligned', facts: svtWpAgentNextToolFacts({ projectName: ALIGN }) })
                : toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })
            harness.tool.answer = (command) => command === 'AlignWafer'
                ? toolError(500, 'SENTIO refused the alignment')
                : toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })
            expect(failure(await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })))
                .toMatchObject({ code: 500 })
            harness.tool.waiting.forEach((request) => request.reply(toolSuccess({ message: 'read' })))
            await harness.flush()

            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('records nothing for a FindHome after an AlignWafer during which the tool ended', async () => {
            harness.tool.answer = (command) => command === 'FindHome'
                ? toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })
                : command === 'AlignWafer'
                    ? toolSuccess({ message: 'Wafer aligned', facts: svtWpAgentNextToolFacts({ projectName: ALIGN }) })
                    : undefined
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })
            expect(harness.alignments.remembered).not.toBeNull()
            harness.tool.answer = (command) => command === 'FindHome'
                ? toolSuccess({ message: 'Found home', facts: svtWpAgentNextToolFacts({ projectName: WORK }) })
                : undefined
            const cut = harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })
            await vi.waitFor(() => expect(harness.tool.waiting.map(({ command }) => command)).toEqual(['AlignWafer']))

            harness.tool.end()
            expect(failure(await cut))
                .toMatchObject({ code: 503, message: expect.stringMatching(/^The tool ended during AlignWafer: /) as unknown })
            harness.tool.ready()

            expect(harness.alignments.remembered).toBeNull()
            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('forgets an AlignWafer after an InitProbing that succeeded: a FindHome records nothing of the older one', async () => {
            const project = (command: string) => command === 'AlignWafer' ? 'old_align' : WORK
            harness.tool.answer = (command) => command === 'InitProbing'
                ? toolSuccess(initProbingResult())
                : toolSuccess({ message: command, facts: svtWpAgentNextToolFacts({ projectName: project(command) }) })
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 7, align_die_row: 7 } })
            expect(harness.alignments.remembered).toMatchObject({ die: { col: 7, row: 7 } })

            expect(data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })).warnings)
                .toEqual([])
            expect(harness.alignments.remembered).toBeNull()
            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])

            // One row, the one of InitProbing: the newest alignment of the load is the one that SENTIO has.
            expect(dbRequests('AddWpAgentWaferAlignment').map(({ data: sent }) => sent)).toEqual([
                { wpMachineId: 1, sessionId: 88, projectName: WORK, alignmentProject: ALIGN, alignDieCol: -1, alignDieRow: 1 },
            ])
            expect(harness.state.current.alignment).toMatchObject({ alignmentProject: ALIGN, die: { col: -1, row: 1 } })
        })

        it('forgets an AlignWafer after an InitProbing that failed: it may have aligned again, or broken the alignment', async () => {
            const project = (command: string) => command === 'AlignWafer' ? ALIGN : WORK
            harness.tool.answer = (command) => command === 'InitProbing'
                ? toolError(500, 'InitProbing failed at step 6 of 7 (Align the wafer on die col=-1, row=1): SENTIO refused')
                : toolSuccess({ message: command, facts: svtWpAgentNextToolFacts({ projectName: project(command) }) })
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })

            expect(failure(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })))
                .toMatchObject({ code: 500 })
            harness.tool.waiting.forEach((request) => request.reply(toolSuccess({ message: 'read' })))
            await harness.flush()

            expect(harness.alignments.remembered).toBeNull()
            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('records nothing when the load changed between AlignWafer and FindHome', async () => {
            harness.tool.answer = (command) => toolSuccess({
                message: command,
                facts: svtWpAgentNextToolFacts({ projectName: command === 'AlignWafer' ? ALIGN : WORK }),
            })
            await harness.send({ command: 'AlignWafer', params: { align_die_col: 2, align_die_row: 3 } })
            expect(harness.alignments.remembered).toMatchObject({ loadId: SETUP.loadId })
            // A new load of the same wafer (SetLoadedWafer, or a read of the DB that shows one).
            setSetup({ wafer: { id: SETUP.waferId, orientation: 'West', loadId: 613 }, probeCard: null })

            expect(data(await harness.send({ command: 'FindHome' })).warnings).toEqual([])
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('a write that fails for the first alignment of a load: a Success, both warnings, no alignment in the state', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult())
            harness.db.answer('AddWpAgentWaferAlignment', () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            const reply = await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })

            const warnings = ['The alignment was not recorded: The DB agent did not answer within 2000 ms.', NOT_ALIGNED_AFTER_ALL]
            expect(reply.status).toBe('Success')
            expect(data(reply).warnings).toEqual(warnings)
            expect(harness.state.current.lastResult).toMatchObject({ command: 'InitProbing', status: 'Success', warnings })
            expect(harness.state.current.alignment).toBeNull()
            expect(harness.state.current.unmet).toContain('aligned')
        })

        it('a write that the DB agent refuses for a later alignment: a Success, one warning, the earlier alignment stays', async () => {
            harness.recordSetup(true)
            const earlier = harness.state.current.alignment
            harness.tool.answer = () => toolSuccess(initProbingResult())
            const refusal = 'Session 88 is not the open session of wafer probe machine 1'
            harness.db.answer('AddWpAgentWaferAlignment', () => dbReply('AddWpAgentWaferAlignmentReply', EpicKafkaReplyStatus.BadRequest,
                null, refusal))

            const reply = data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } }))

            expect(reply.warnings).toEqual([`The alignment was not recorded: ${refusal}.`])
            expect(harness.state.current.lastResult?.warnings).toEqual(reply.warnings)
            expect(harness.state.current.alignment).toEqual(earlier)
        })

        it('another answer of the DB agent: its status and its text in the warning', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult())
            harness.db.answer('AddWpAgentWaferAlignment', () => dbReply('AddWpAgentWaferAlignmentReply',
                EpicKafkaReplyStatus.UnexpectedError, null, 'Unexpected error while processing AddWpAgentWaferAlignment'))

            expect(data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })).warnings)
                .toEqual([
                    'The alignment was not recorded: The DB agent answered UnexpectedError: Unexpected error while processing '
                    + 'AddWpAgentWaferAlignment.',
                    NOT_ALIGNED_AFTER_ALL,
                ])
        })

        it('holds the slot until the DB agent has answered: the operation and idle stay, then lastResult', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult())
            harness.db.holdBack('AddWpAgentWaferAlignment')

            const replying = harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })
            await vi.waitFor(() => expect(harness.db.heldBackCount('AddWpAgentWaferAlignment')).toBe(1))

            expect(harness.slot.holder?.what).toBe('InitProbing')
            expect(harness.state.current.operation?.command).toBe('InitProbing')
            expect(harness.state.current.lastResult).toBeNull()
            expect(failure(await harness.send({ command: 'ShowStatus' }))).toMatchObject({ code: 409 })

            harness.db.release('AddWpAgentWaferAlignment')
            expect(data(await replying).warnings).toEqual([])
            expect(harness.slot.held).toBe(false)
            expect(harness.state.current.lastResult).toMatchObject({ command: 'InitProbing', status: 'Success' })
        })

        it('a read of the DB that crossed the write does not bring the old alignment back', async () => {
            harness.tool.answer = () => toolSuccess(initProbingResult())
            harness.db.holdBack('GetWpMachineOperatingData')
            const reading = harness.reader.readNow()

            data(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } }))
            const recorded = harness.state.current.alignment
            expect(recorded).not.toBeNull()
            // The read was answered by the DB as it was before the write: it would show no alignment.
            harness.db.answer('GetWpMachineOperatingData', () => dbReply('GetWpMachineOperatingDataReply', EpicKafkaReplyStatus.Success,
                { entity: { ...harness.db.machine('WPSIM'), alignment: null } }))
            harness.db.release('GetWpMachineOperatingData')
            await reading

            expect(harness.state.current.alignment).toEqual(recorded)
        })

    })

})
