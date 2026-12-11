// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicWpAgentState } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextPipelineCommandList, svtWpAgentNextToolFacts } from '../commands/pipeline/testing'
import { dbReply } from '../db/testing'
import { SvtWpAgentNextReply } from '../dispatch'
import describe_ from '../mock/data/wptool-describe.json'
import { SVT_WP_AGENT_NEXT_SESSION_USERS } from '../sessions/testing'
import { toolSuccess } from '../tool/testing'

import { SvtWpAgentNextSetupHarness } from './testing'


import Kafka = SvtWpAgentNextKafka


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const { developer: DEV, user: USER, expert: EXPERT } = SVT_WP_AGENT_NEXT_SESSION_USERS
const MACHINE = 'WPSIM'
const LOAD = 'UpdateWpMachineLoadedWafer'
const INSTALL = 'UpdateWpMachineInstalledProbeCard'
const READ = 'GetWpMachineOperatingData'
const WORK = 'ER2_example_NotchW_ArrowW'
const ALIGN = 'ER2_example_align'
/** The first session that the fake DB agent opens. */
const SESSION = 100

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function success<T>(reply: SvtWpAgentNextReply): T {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as T
}

describe('SvtWpAgentNextSetup (SetLoadedWafer, SetInstalledProbeCard)', () => {

    let harness: SvtWpAgentNextSetupHarness

    const loadWafer = (data: Record<string, unknown>, userId: number = DEV) => harness.request('SetLoadedWafer', data, userId)
    const installProbeCard = (data: Record<string, unknown>, userId: number = DEV) => harness.request('SetInstalledProbeCard', data, userId)

    /** The requests of the fake DB agent of one type, with their data and the user of the header. */
    function dbRequests(type: string): { data: Record<string, unknown>; userId: number | undefined }[] {
        return harness.db.requests.filter((request) => request.type === type).map(({ data, options }) => ({ data, userId: options.userId }))
    }

    /** A harness whose DB was read; `userId` holds the session (the first one: 100), with `process` (#459). */
    async function make(userId: number | null = DEV, process = 'Manual'): Promise<void> {
        harness = new SvtWpAgentNextSetupHarness(LIST, { settings: { sessionStartReadMs: 200 } })
        await harness.readDb()
        if (userId !== null) {
            expect((await harness.request('OpenSession', { process }, userId)).status).toBe('Success')
        }
        harness.db.requests.length = 0
    }

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    afterEach(() => {
        expect(harness.problems).toEqual([])
        expect(harness.slot.held).toBe(false)
    })

    describe('SetLoadedWafer', () => {

        beforeEach(() => make())

        it('records a load in the DB with the session and the header, reads the DB, and shows the new load at once', async () => {
            const from = harness.sent.length

            const reply = success<Kafka.SetLoadedWaferReplyMessageData>(await loadWafer({ waferId: 24, orientation: 'West' }))
            await harness.flush()

            const setup = { wafer: { id: 24, orientation: 'West', loadId: 700 }, probeCard: null }
            expect(reply).toEqual({ setup, alignment: null })
            expect(dbRequests(LOAD)).toEqual([{
                data: { wpMachineId: 1, loadedWaferId: 24, loadedWaferOrientation: 'West', sessionId: SESSION },
                userId: DEV,
            }])
            expect(harness.db.requests.map(({ type }) => type)).toEqual([LOAD, READ])
            expect(harness.state.current.setup).toEqual(setup)
            expect(harness.state.current.unmet).not.toContain('waferLoaded')
            expect(harness.state.current.unmet).toContain('aligned')
            // One event shows the new setup, and the slot is free in it.
            const withLoad = harness.events.slice(from).filter((state: EpicWpAgentState) => state.setup?.wafer?.loadId === 700)
            expect(withLoad).toHaveLength(1)
            expect(withLoad[0].unmet).not.toContain('idle')
            expect(harness.db.loads).toEqual([{ id: 700, wpMachineId: 1, waferId: 24, orientation: 'West', status: 'Loaded', userId: DEV }])
        })

        it('records the same wafer again as a new load: a new load id, and the alignment of the load before is gone', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })
            harness.connect()
            harness.tool.answer = () => toolSuccess({
                message: 'Initialization complete',
                projectName: WORK,
                alignmentProject: ALIGN,
                alignDie: { col: -1, row: 1 },
                orientationChecked: false,
                facts: svtWpAgentNextToolFacts(),
            })
            success(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } }))
            expect(harness.state.current.alignment).toMatchObject({ loadId: 700 })

            const reply = success<Kafka.SetLoadedWaferReplyMessageData>(await loadWafer({ waferId: 24, orientation: 'West' }))

            expect(reply).toEqual({ setup: { wafer: { id: 24, orientation: 'West', loadId: 701 }, probeCard: null }, alignment: null })
            expect(harness.state.current.alignment).toBeNull()
            expect(harness.state.current.unmet).toContain('aligned')
        })

        it('unloads with null, and ignores an orientation with it', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })

            const reply = success<Kafka.SetLoadedWaferReplyMessageData>(await loadWafer({ waferId: null, orientation: 'North' }))

            expect(reply).toEqual({ setup: { wafer: null, probeCard: null }, alignment: null })
            expect(dbRequests(LOAD)[1].data)
                .toEqual({ wpMachineId: 1, loadedWaferId: null, loadedWaferOrientation: null, sessionId: SESSION })
            expect(harness.state.current.unmet).toEqual(expect.arrayContaining(['waferLoaded', 'aligned']))
        })

        it('passes the refusals of the DB agent on (400, its text): nothing to unload, an unknown wafer, a wrong orientation', async () => {
            harness.db.missingWafers.add(999)

            expect(failure(await loadWafer({ waferId: null, orientation: null })))
                .toEqual({ status: 'BadRequest', code: 400, message: 'No wafer is loaded in wafer probe machine 1' })
            expect(failure(await loadWafer({ waferId: 999, orientation: 'West' })))
                .toEqual({ status: 'BadRequest', code: 400, message: 'Wafer 999 does not exist' })
            expect(failure(await loadWafer({ waferId: 24, orientation: 'Up' })))
                .toEqual({ status: 'BadRequest', code: 400, message: 'Up is not a value of the waferMapOrientation enum' })
            expect(harness.state.current.setup).toEqual({ wafer: null, probeCard: null })
        })

        it('passes a refusal of the guard on: the session of the state is not the open one of the DB (400)', async () => {
            // Somebody took the machine in the DB, and the agent has not read it yet.
            await harness.db.request('OpenWpAgentSession', { wpMachineId: 1, process: 'Manual', takeOver: true }, { userId: EXPERT })

            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' }))).toEqual({
                status: 'BadRequest',
                code: 400,
                message: `Session ${SESSION} is not the open session of wafer probe machine 1`,
            })
        })

        it('refuses a wafer without an orientation and wrong types (400) before the checks, and sends nothing', async () => {
            const cases: [Record<string, unknown>, string][] = [
                [{ waferId: 24, orientation: null }, 'orientation is required with a wafer: North, East, South or West'],
                [{ waferId: 24, orientation: '  ' }, 'orientation is required with a wafer: North, East, South or West'],
                [{ waferId: '24', orientation: 'West' }, 'waferId must be an integer, or null'],
                [{ waferId: 2.5, orientation: 'West' }, 'waferId must be an integer, or null'],
                [{ orientation: 'West' }, 'waferId must be an integer, or null'],
                [{ waferId: 24, orientation: 5 }, 'orientation must be a text (North, East, South or West), or null'],
                // The key is required, as in the contract (its value may be null).
                [{ waferId: 24 }, 'orientation must be a text (North, East, South or West), or null'],
                [{ waferId: null }, 'orientation must be a text (North, East, South or West), or null'],
            ]
            for (const [data, message] of cases) {
                expect(failure(await loadWafer(data))).toEqual({ status: 'BadRequest', code: 400, message })
            }
            // The data comes before the checks: also without a user.
            expect(failure(await harness.request('SetLoadedWafer', { waferId: 24 }, undefined))).toMatchObject({ code: 400 })
            expect(harness.db.requests).toEqual([])
        })

        it('needs a user and the sender\'s session (401, 423)', async () => {
            expect(failure(await harness.request('SetLoadedWafer', { waferId: 24, orientation: 'West' }, undefined)))
                .toEqual({ status: 'Unauthorized', code: 401, message: 'SetLoadedWafer needs a user: send the header svt_userId' })
            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' }, USER)))
                .toMatchObject({
                    status: 'Locked',
                    code: 423,
                    message: expect.stringMatching(/^The machine is held by Ada Example \(Manual\)/) as unknown,
                })
            expect((await harness.request('CloseSession', {}, DEV)).status).toBe('Success')
            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' })))
                .toEqual({ status: 'Locked', code: 423, message: 'SetLoadedWafer needs a session: take control first (OpenSession)' })
            expect(dbRequests(LOAD)).toEqual([])
        })

        it('refuses while a command runs (409), and a command while it writes (409)', async () => {
            harness.connect()
            const running = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()

            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' }))).toEqual({
                status: 'Conflict',
                code: 409,
                message: `MoveChuckWide is running since ${harness.slot.holder?.since ?? ''}: wait for it to end`,
            })
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            await running

            harness.db.holdBack(LOAD)
            const writing = loadWafer({ waferId: 24, orientation: 'West' })
            await vi.waitFor(() => expect(harness.db.heldBackCount(LOAD)).toBe(1))
            expect(harness.state.current.unmet).toContain('idle')
            expect(harness.state.current.operation).toBeNull()
            expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toMatchObject({
                code: 409,
                message: expect.stringMatching(/^SetLoadedWafer is running since /),
            })
            harness.db.release(LOAD)
            expect((await writing).status).toBe('Success')
        })

        it('is refused (409) while an alignment is being written: no load comes between an alignment and its record', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })
            harness.connect()
            harness.tool.answer = () => toolSuccess({
                message: 'Initialization complete',
                projectName: WORK,
                alignmentProject: ALIGN,
                alignDie: { col: -1, row: 1 },
                orientationChecked: true,
                facts: svtWpAgentNextToolFacts(),
            })
            harness.db.holdBack('AddWpAgentWaferAlignment')
            const aligning = harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } })
            await vi.waitFor(() => expect(harness.db.heldBackCount('AddWpAgentWaferAlignment')).toBe(1))

            expect(failure(await loadWafer({ waferId: 25, orientation: 'West' }))).toMatchObject({
                code: 409,
                message: expect.stringMatching(/^InitProbing is running since /),
            })
            harness.db.release('AddWpAgentWaferAlignment')
            expect((await aligning).status).toBe('Success')
            expect(harness.state.current.alignment).toMatchObject({ loadId: 700 })
        })

        it('forgets an AlignWafer: a FindHome after a new load records nothing', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })
            harness.connect()
            harness.tool.answer = (command) => toolSuccess({
                message: command,
                facts: svtWpAgentNextToolFacts({ projectName: command === 'AlignWafer' ? ALIGN : WORK }),
            })
            success(await harness.send({ command: 'AlignWafer', params: { align_die_col: 1, align_die_row: 1 } }))
            expect(harness.alignments.remembered).toMatchObject({ loadId: 700 })

            await loadWafer({ waferId: 25, orientation: 'West' })
            expect(harness.alignments.remembered).toBeNull()
            success(await harness.send({ command: 'FindHome' }))

            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('forgets an AlignWafer also when the write of a wafer gets no answer: the DB agent may have written it', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })
            harness.connect()
            harness.tool.answer = (command) => toolSuccess({
                message: command,
                facts: svtWpAgentNextToolFacts({ projectName: command === 'AlignWafer' ? ALIGN : WORK }),
            })
            success(await harness.send({ command: 'AlignWafer', params: { align_die_col: 1, align_die_row: 1 } }))
            harness.db.answer(LOAD, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            expect(failure(await loadWafer({ waferId: 25, orientation: 'West' }))).toMatchObject({ code: 503 })

            expect(harness.alignments.remembered).toBeNull()
            success(await harness.send({ command: 'FindHome' }))
            expect(dbRequests('AddWpAgentWaferAlignment')).toEqual([])
        })

        it('keeps an AlignWafer when the DB agent refuses the write: the load did not change', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' })
            harness.connect()
            harness.tool.answer = (command) => toolSuccess({
                message: command,
                facts: svtWpAgentNextToolFacts({ projectName: command === 'AlignWafer' ? ALIGN : WORK }),
            })
            success(await harness.send({ command: 'AlignWafer', params: { align_die_col: 1, align_die_row: 1 } }))
            harness.db.missingWafers.add(999)

            expect(failure(await loadWafer({ waferId: 999, orientation: 'West' }))).toMatchObject({ code: 400 })

            expect(harness.alignments.remembered).toMatchObject({ loadId: 700 })
        })

        it('answers 503 while the DB agent is away: the last read failed, or the write gets no answer', async () => {
            harness.db.ready = false
            await harness.readDb()

            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' })))
                .toEqual({ status: 'Unavailable', code: 503, message: 'The DB agent does not answer: The DB client is not ready' })

            harness.db.ready = true
            await harness.readDb()
            harness.db.answer(LOAD, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))
            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' }))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: The DB agent did not answer within 2000 ms',
            })
            expect(harness.state.current.setup).toEqual({ wafer: null, probeCard: null })
        })

        it('answers 404 with the text of the DB agent when it has no such machine, and 500 for another status', async () => {
            harness.db.answer(LOAD, () => dbReply(`${LOAD}Reply`, EpicKafkaReplyStatus.NotFound, null, 'Wafer probe machine 1 not found'))
            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' })))
                .toEqual({ status: 'NotFound', code: 404, message: 'Wafer probe machine 1 not found' })

            harness.db.answer(LOAD, () => dbReply(`${LOAD}Reply`, EpicKafkaReplyStatus.UnexpectedError, null,
                'Unexpected error while processing UpdateWpMachineLoadedWafer'))
            expect(failure(await loadWafer({ waferId: 24, orientation: 'West' }))).toEqual({
                status: 'UnexpectedError',
                code: 500,
                message: 'The DB agent answered UnexpectedError: Unexpected error while processing UpdateWpMachineLoadedWafer',
            })
        })

        it('a read after the write that fails: a Success with the setup of the write (no load id); a later read completes it', async () => {
            harness.db.answer(READ, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            const reply = success<Kafka.SetLoadedWaferReplyMessageData>(await loadWafer({ waferId: 24, orientation: 'West' }))

            const written = { wafer: { id: 24, orientation: 'West', loadId: null }, probeCard: null }
            expect(reply).toEqual({ setup: written, alignment: null })
            expect(harness.state.current.setup).toEqual(written)
            expect(harness.state.current.alignment).toBeNull()
            expect(harness.state.current.unmet).toContain('waferLoaded')

            harness.db.answerByRules(READ)
            await harness.readDb()
            expect(harness.state.current.setup).toEqual({ wafer: { id: 24, orientation: 'West', loadId: 700 }, probeCard: null })
            expect(harness.state.current.unmet).not.toContain('waferLoaded')
        })

    })

    describe('SetInstalledProbeCard', () => {

        beforeEach(() => make(EXPERT))

        it('installs a probe card (the orientation may be null) and removes it, also when none is installed', async () => {
            expect(success(await installProbeCard({ probeCardId: 3, orientation: 'West' }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: { id: 3, orientation: 'West' } } })
            expect(dbRequests(INSTALL)).toEqual([{
                data: { wpMachineId: 1, installedProbeCardId: 3, installedProbeCardOrientation: 'West', sessionId: SESSION },
                userId: EXPERT,
            }])
            expect(harness.state.current.setup?.probeCard).toEqual({ id: 3, orientation: 'West' })

            expect(success(await installProbeCard({ probeCardId: 4, orientation: null }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: { id: 4, orientation: null } } })
            expect(success(await installProbeCard({ probeCardId: null, orientation: 'West' }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: null } })
            expect(dbRequests(INSTALL)[2].data).toMatchObject({ installedProbeCardId: null, installedProbeCardOrientation: null })
            expect(success(await installProbeCard({ probeCardId: null, orientation: null }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: null } })
        })

        it('needs the role User (#464): a User installs a probe card in a session of their own, not in another\'s', async () => {
            // The session of the Expert: the role passes, the session check refuses.
            expect(failure(await installProbeCard({ probeCardId: 3, orientation: 'West' }, USER))).toMatchObject({
                status: 'Locked',
                code: 423,
            })
            expect(dbRequests(INSTALL)).toEqual([])

            await make(USER)
            expect(success(await installProbeCard({ probeCardId: 3, orientation: 'West' }, USER)))
                .toEqual({ setup: { wafer: null, probeCard: { id: 3, orientation: 'West' } } })
            expect(dbRequests(INSTALL)).toEqual([expect.objectContaining({ userId: USER })])
        })

        it('leaves the wafer and its alignment as they are, also when the read after the write fails', async () => {
            await loadWafer({ waferId: 24, orientation: 'West' }, EXPERT)
            harness.db.answer(READ, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            expect(success(await installProbeCard({ probeCardId: 3, orientation: 'East' }, EXPERT))).toEqual({
                setup: { wafer: { id: 24, orientation: 'West', loadId: 700 }, probeCard: { id: 3, orientation: 'East' } },
            })
            expect(harness.state.current.setup?.wafer?.loadId).toBe(700)
        })

        it('passes the refusals of the DB agent on (400)', async () => {
            harness.db.missingProbeCards.add(77)
            expect(failure(await installProbeCard({ probeCardId: 77, orientation: null }, EXPERT)))
                .toEqual({ status: 'BadRequest', code: 400, message: 'Probe card 77 does not exist' })
            expect(failure(await installProbeCard({ probeCardId: '3', orientation: null }, EXPERT)))
                .toEqual({ status: 'BadRequest', code: 400, message: 'probeCardId must be an integer, or null' })
        })

        it('needs the key orientation, as the contract says (400 without it, also when it removes the probe card)', async () => {
            for (const data of [{ probeCardId: 3 }, { probeCardId: null }]) {
                expect(failure(await installProbeCard(data, EXPERT))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'orientation must be a text (North, East, South or West), or null',
                })
            }
            expect(dbRequests(INSTALL)).toEqual([])
        })

    })

    describe('sessionId (#459)', () => {

        const BAD_ID = 'sessionId must be a positive integer: the id of the session that OpenSession gave'
        const WAFER = { waferId: 24, orientation: 'West' }
        const CARD = { probeCardId: 3, orientation: null }
        const since = () => harness.state.current.session!.openedAt
        const needsId = (process: string) => `The machine is held by Ada Example (${process}) since ${since()}: a request for that `
            + 'session carries its sessionId. To work by hand, take it over (TakeOverSession)'
        const notOpen = (id: number, process: string) =>
            `Session ${id} is not the open session: the machine is held by Ada Example (${process}) since ${since()}`

        it('refuses a sessionId that is not a session id (400): after the data, before the user; nothing is written', async () => {
            await make()
            for (const sessionId of [0, -1, 1.5, '100', true, {}]) {
                const label = JSON.stringify(sessionId)
                expect(failure(await loadWafer({ ...WAFER, sessionId })), label)
                    .toEqual({ status: 'BadRequest', code: 400, message: BAD_ID })
                expect(failure(await installProbeCard({ ...CARD, sessionId })), label)
                    .toEqual({ status: 'BadRequest', code: 400, message: BAD_ID })
                expect(failure(await harness.request('SetLoadedWafer', { ...WAFER, sessionId }, undefined)).message, label).toBe(BAD_ID)
            }
            expect(failure(await loadWafer({ waferId: 'x', orientation: 'West', sessionId: 0 })).message)
                .toBe('waferId must be an integer, or null')
            expect(failure(await loadWafer({ waferId: 24, orientation: null, sessionId: 0 })).message)
                .toBe('orientation is required with a wafer: North, East, South or West')
            expect(dbRequests(LOAD)).toEqual([])
            expect(dbRequests(INSTALL)).toEqual([])
        })

        it('in a manual session: no id, null and its id pass, another id is 423; the DB gets the id of the state\'s session', async () => {
            await make()

            success(await loadWafer(WAFER))
            success(await loadWafer({ ...WAFER, sessionId: null }))
            success(await loadWafer({ ...WAFER, sessionId: SESSION }))
            success(await installProbeCard({ ...CARD, sessionId: SESSION }))
            expect(failure(await loadWafer({ ...WAFER, sessionId: SESSION + 1 })))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(SESSION + 1, 'Manual') })

            expect(dbRequests(LOAD).map(({ data }) => data['sessionId'])).toEqual([SESSION, SESSION, SESSION])
            expect(dbRequests(INSTALL).map(({ data }) => data['sessionId'])).toEqual([SESSION])
        })

        it('in an exclusive session: no id and another id are 423; its id writes with that id; another user gets 423', async () => {
            await make(DEV, 'Measurement 1')

            expect(failure(await loadWafer(WAFER))).toEqual({ status: 'Locked', code: 423, message: needsId('Measurement 1') })
            expect(failure(await installProbeCard(CARD))).toEqual({ status: 'Locked', code: 423, message: needsId('Measurement 1') })
            expect(failure(await loadWafer({ ...WAFER, sessionId: 7 })))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(7, 'Measurement 1') })
            expect(failure(await installProbeCard({ ...CARD, sessionId: 7 })).message).toBe(notOpen(7, 'Measurement 1'))
            expect(failure(await installProbeCard({ ...CARD, sessionId: SESSION }, EXPERT)))
                .toEqual({ status: 'Locked', code: 423, message: `The machine is held by Ada Example (Measurement 1) since ${since()}` })
            expect(dbRequests(LOAD)).toEqual([])
            expect(dbRequests(INSTALL)).toEqual([])

            success(await loadWafer({ ...WAFER, sessionId: SESSION }))
            success(await installProbeCard({ ...CARD, sessionId: SESSION }))
            expect(dbRequests(LOAD)).toEqual([{
                data: { wpMachineId: 1, loadedWaferId: 24, loadedWaferOrientation: 'West', sessionId: SESSION },
                userId: DEV,
            }])
            expect(dbRequests(INSTALL).map(({ data }) => data['sessionId'])).toEqual([SESSION])
        })

    })

    it('a restart of the agent with the same DB: the setup and the alignment come back from the DB', async () => {
        await make()
        await loadWafer({ waferId: 24, orientation: 'West' })
        await installProbeCard({ probeCardId: 3, orientation: 'West' })
        harness.connect()
        harness.tool.answer = () => toolSuccess({
            message: 'Initialization complete',
            projectName: WORK,
            alignmentProject: ALIGN,
            alignDie: { col: -1, row: 1 },
            orientationChecked: true,
            facts: svtWpAgentNextToolFacts(),
        })
        success(await harness.send({ command: 'InitProbing', params: { projectName: WORK, alignmentProject: ALIGN } }))
        const { setup, alignment } = harness.state.current
        expect(alignment).toMatchObject({ loadId: 700, projectName: WORK })
        expect(harness.problems).toEqual([])

        // A new run of the agent (nothing in memory) on the data of the DB of the first one.
        const machine = harness.db.machine(MACHINE)
        harness = new SvtWpAgentNextSetupHarness(LIST)
        expect(harness.state.current.setup).toBeNull()
        harness.db.setMachine(MACHINE, machine)
        await harness.readDb()

        expect(harness.state.current.setup).toEqual(setup)
        expect(harness.state.current.alignment).toEqual(alignment)
        expect(harness.state.current.unmet).not.toContain('aligned')
    })

})
