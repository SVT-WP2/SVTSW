import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { Consumer, Kafka, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, timeout } from 'rxjs'
import { SvtUserRole, EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextToolCommandWords } from '../../src/config'
import { shapeOfStateEvent, svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpMachineOperatingData, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The setup and the alignment (#433) with the real tool on its simulator (`wptool serve --mock`), through Kafka: the
 * whole path of a wafer. A NestJS `ClientKafka` sends the requests with the header `svt_userId`, as the BFF does, and a
 * consumer of the state topic sees every step in the state events. The agent runs in this process with the fake client of
 * the DB agent, whose setup, loads, alignments and guard follow the rules of #427. The rules of the tool spec of #429
 * hold: it needs Python 3.12 with the tool (`cd WPTool && python -m pip install -r requirements.txt`),
 * `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another program; without the tool it is skipped with a message, and in CI
 * (`CI` set) it fails instead.
 */
const TOOL_COMMAND = process.env['SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND'] ?? '["python", "-m", "wptool"]'
const WORDS = svtWpAgentNextToolCommandWords(TOOL_COMMAND)

function toolProblem(): string | null {
    const run = spawnSync(WORDS[0], [...WORDS.slice(1), 'describe'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
    if (run.error) {
        return run.error.message
    }
    return run.status === 0 ? null : `exit code ${String(run.status)}: ${run.stderr.trim().split(/\r?\n/).pop() ?? ''}`
}

const withBroker = process.env['SVT_WP_AGENT_NEXT_E2E_KAFKA'] === '1'
const problem = withBroker ? toolProblem() : null
if (problem) {
    const message = `The spec of the setup needs the tool: "${WORDS.join(' ')} describe" failed (${problem}). Install it with `
        + 'Python 3.12: cd WPTool && python -m pip install -r requirements.txt; or name its program in SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The spec of the setup is SKIPPED. ${message}`)
}
const describeWithTool = withBroker && !problem ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const MACHINE = `WPE2E-SET-${RUN}`
/** A made-up Developer. */
const USER = 31
const TOOL_ENV = {
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: TOOL_COMMAND,
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
}
/** A project whose name asks for a wafer and a probe card in West, and one that asks for East. */
const PROJECT_WEST = 'ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW'
const PROJECT_EAST = 'ER2_babyMOSAIX_Vertical_V0_NotchE_ArrowE'
const NOT_ALIGNED = 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithTool('the setup and the alignment with the real tool, through Kafka (e2e: wptool serve --mock, a real broker)', () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-setup-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    const db = new SvtWpAgentNextFakeDbClient()
    const states: EpicWpAgentState[] = []
    const problems: string[] = []
    let agent: SvtWpAgentNextTestAgent | undefined
    let client: ClientKafka
    let stateConsumer: Consumer

    /** One request through the ClientKafka, as the user. */
    async function request(type: string, data: Record<string, unknown> = {}, user: number | undefined = USER, ms = 60_000) {
        const value = JSON.stringify({ type, data: { wpMachineName: MACHINE, ...data } })
        const headers = user === undefined ? {} : { svt_userId: String(user) }
        const reply = await firstValueFrom(
            client.send<SvtWpAgentNextReply>(SvtWpAgentNextKafka.TopicName.Request, { value, headers }).pipe(timeout(ms)),
        )
        problems.push(...svtWpAgentNextReplyProblems(type, reply).map((text) => `${type}: ${text}`))
        return reply
    }

    const command = (name: string, params?: Record<string, unknown>) =>
        request('ExecuteCommand', { command: name, ...(params ? { params } : {}) })

    /** A request and a state event after it that fits `check`. */
    async function step(
        reply: Promise<SvtWpAgentNextReply>,
        expected: { status: string; message?: string | RegExp },
        check: (state: EpicWpAgentState) => boolean = () => true,
    ): Promise<SvtWpAgentNextReply> {
        const before = states.length
        const answer = await reply
        expect({ status: answer.status, message: answer.error.message }).toMatchObject(expected)
        await vi.waitFor(() => expect(states.slice(before).some(check), 'a state event after the step').toBe(true), {
            timeout: 10_000,
            interval: 20,
        })
        return answer
    }

    /** Starts an agent on the fake DB and waits until it answers GetState over Kafka and has read the DB. */
    async function startAgent(): Promise<SvtWpAgentNextTestAgent> {
        const started = await SvtWpAgentNextTestAgent.start(MACHINE, db, TOOL_ENV)
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            if (await request('GetState', {}, undefined, 1000).catch(() => null)) {
                await vi.waitFor(() => {
                    expect(started.state.current.tool.running).toBe(true)
                    expect(started.commands.everWorked).toBe(true)
                    expect(started.state.current.machine).not.toBeNull()
                }, { timeout: 30_000, interval: 100 })
                return started
            }
        }
        throw new Error(`The agent of ${MACHINE} did not answer GetState within 30 s`)
    }

    beforeAll(async () => {
        db.setMachine(MACHINE, fakeWpMachineOperatingData())
        db.setUser(fakeUser({ id: USER, login: 'una.example', name: 'Una Example', role: SvtUserRole.Developer }))

        stateConsumer = kafka.consumer({ groupId: `svt-wp-agent-next-setup-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
        await stateConsumer.connect()
        await stateConsumer.subscribe({ topic: SvtWpAgentNextKafka.TopicName.State, fromBeginning: false })
        const joined = new Promise<void>((resolve) => stateConsumer.on(stateConsumer.events.GROUP_JOIN, () => resolve()))
        await stateConsumer.run({
            autoCommit: false,
            eachMessage: ({ message }) => {
                if (message.key?.toString() === MACHINE) {
                    const value: unknown = JSON.parse(message.value?.toString() ?? '{}')
                    problems.push(...shapeOfStateEvent.problems(value, 'event'))
                    states.push((value as { data: { state: EpicWpAgentState } }).data.state)
                }
                return Promise.resolve()
            },
        })
        await joined

        client = new ClientKafka({
            client: { clientId: `svt-wp-agent-next-setup-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-wp-agent-next-setup-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtWpAgentNextKafka.TopicName.Request)
        await client.connect()
        const deadline = Date.now() + 30_000
        while (client.getConsumerAssignments()[SvtWpAgentNextKafka.TopicName.RequestReply] === undefined && Date.now() < deadline) {
            await sleep(50)
        }

        agent = await startAgent()
    }, 180_000)

    afterAll(async () => {
        await agent?.stop().catch(() => undefined)
        await client?.close()
        await stateConsumer?.disconnect()
    })

    afterEach(() => {
        expect(problems).toEqual([])
    })

    it('the path of a wafer: no wafer, a recorded wafer, not aligned, aligned, a mismatch, a new wafer, a restart', { timeout: 240_000 },
        async () => {
            // 1. A session; Connect.
            await step(request('OpenSession'), { status: 'Success' }, (state) => state.session?.userId === USER)
            await step(request('Connect'), { status: 'Success' }, (state) => state.connection.connected)

            // 2. No wafer is recorded: a move to a die is refused.
            const noWafer = await command('MoveChuckRowColumn', { col: 0, row: 1 })
            expect(noWafer.error).toEqual({
                code: 409,
                message: `No wafer is recorded as loaded on ${MACHINE}: record it first (SetLoadedWafer)`,
            })

            // 3. A wafer and a probe card, both West, recorded inside the session.
            const loaded = await step(request('SetLoadedWafer', { waferId: 24, orientation: 'West' }), { status: 'Success' },
                (state) => state.setup?.wafer?.id === 24 && state.setup.wafer.loadId !== null)
            const loadId = (loaded.data as SvtWpAgentNextKafka.SetLoadedWaferReplyMessageData).setup.wafer?.loadId
            expect(loaded.data).toEqual({ setup: { wafer: { id: 24, orientation: 'West', loadId }, probeCard: null }, alignment: null })
            await step(request('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }), { status: 'Success' },
                (state) => state.setup?.probeCard?.id === 3)
            const session = db.openSession(MACHINE)
            expect(db.requests.filter(({ type }) => type === 'UpdateWpMachineLoadedWafer')).toEqual([{
                type: 'UpdateWpMachineLoadedWafer',
                data: { wpMachineId: 1, loadedWaferId: 24, loadedWaferOrientation: 'West', sessionId: session?.id },
                options: { userId: USER },
            }])
            // The guard of the DB agent (#427): a write without the session id is refused while the session is open.
            const stray = await db.request('UpdateWpMachineLoadedWafer',
                { wpMachineId: 1, loadedWaferId: 99, loadedWaferOrientation: 'West' })
            expect(stray.error?.message)
                .toBe(`Wafer probe machine 1 is held by session ${session?.id}: the change must carry its sessionId`)

            // 4. Not aligned yet.
            expect((await command('MoveChuckRowColumn', { col: 0, row: 1 })).error).toEqual({ code: 409, message: NOT_ALIGNED })

            // 5. InitProbing with a project that asks for West: the tool checked the orientations; the alignment is recorded.
            const initProbing = await step(command('InitProbing', { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }),
                { status: 'Success' }, (state) => state.alignment?.loadId === loadId)
            expect(initProbing.data).toMatchObject({ result: { orientationChecked: true, projectName: PROJECT_WEST }, warnings: [] })
            expect(db.alignments).toEqual([expect.objectContaining({
                waferLoadId: loadId,
                projectName: PROJECT_WEST,
                alignmentProject: PROJECT_WEST,
                alignDieCol: -1,
                alignDieRow: 1,
                alignedByUserId: USER,
            })])
            expect(agent!.state.current.alignment)
                .toMatchObject({ loadId, projectName: PROJECT_WEST, die: { col: -1, row: 1 }, userId: USER })

            // 6. The move to a die runs.
            await step(command('MoveChuckRowColumn', { col: 0, row: 1 }), { status: 'Success' },
                (state) => state.lastResult?.command === 'MoveChuckRowColumn' && state.lastResult.status === 'Success')

            // 7. A project that asks for East: the tool's 400, with its text.
            const mismatch = await command('InitProbing', { projectName: PROJECT_EAST, alignmentProject: PROJECT_EAST })
            expect(mismatch.error.code).toBe(400)
            expect(mismatch.error.message)
                .toMatch(/^Wafer orientation mismatch: Project 'ER2_babyMOSAIX_Vertical_V0_NotchE_ArrowE' requires /)
            expect(db.alignments).toHaveLength(1)

            // 8. Another wafer: no alignment at once, and the move to a die is refused again.
            const other = await step(request('SetLoadedWafer', { waferId: 25, orientation: 'West' }), { status: 'Success' },
                (state) => state.setup?.wafer?.id === 25 && state.alignment === null)
            expect(other.data).toMatchObject({ setup: { wafer: { id: 25, orientation: 'West' } }, alignment: null })
            expect((await command('MoveChuckRowColumn', { col: 0, row: 1 })).error).toEqual({ code: 409, message: NOT_ALIGNED })
            expect(db.loads.map(({ waferId, status }) => `${status} ${waferId}`)).toEqual(['Loaded 24', 'Loaded 25'])

            // Aligned again, for the restart.
            await step(command('InitProbing', { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }), { status: 'Success' },
                (state) => state.alignment !== null && state.alignment.loadId === state.setup?.wafer?.loadId)
            const { setup, alignment } = agent!.state.current

            // 9. A restart of the agent with the same DB: the setup and the alignment come back from the DB.
            await agent!.stop()
            agent = await startAgent()
            await vi.waitFor(() => expect(agent!.state.current.db.ok).toBe(true), { timeout: 10_000, interval: 100 })
            expect(agent.state.current.setup).toEqual(setup)
            expect(agent.state.current.alignment).toEqual(alignment)
            expect(agent.state.current.unmet).not.toContain('waferLoaded')
            expect(agent.state.current.unmet).not.toContain('aligned')
            // The stop closed the session (AgentRestart): a person takes control again.
            expect(agent.state.current.session).toBeNull()
        })

    it('an exclusive session (#459): a manual setup message is refused; with the session\'s id it is written with that id',
        { timeout: 120_000 },
        async () => {
            const opened = await step(request('OpenSession', { process: 'Measurement 1' }), { status: 'Success' },
                (state) => state.session?.process === 'Measurement 1')
            const id = (opened.data as SvtWpAgentNextKafka.OpenSessionReplyMessageData).session.id
            const writes = () => db.requests.filter(({ type }) => type.startsWith('UpdateWpMachine')).length
            const before = writes()
            const needsId = expect.stringMatching(/: a request for that session carries its sessionId\. To work by hand, take it over/)

            expect((await request('SetLoadedWafer', { waferId: 26, orientation: 'West' })).error)
                .toMatchObject({ code: 423, message: needsId })
            expect((await request('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' })).error)
                .toMatchObject({ code: 423, message: needsId })
            expect((await request('SetLoadedWafer', { waferId: 26, orientation: 'West', sessionId: id + 1 })).error)
                .toMatchObject({ code: 423, message: expect.stringMatching(new RegExp(`^Session ${id + 1} is not the open session: `)) })
            expect((await request('SetLoadedWafer', { waferId: 26, orientation: 'West', sessionId: '1' })).error).toEqual({
                code: 400,
                message: 'sessionId must be a positive integer: the id of the session that OpenSession gave',
            })
            expect(writes()).toBe(before)

            await step(request('SetLoadedWafer', { waferId: 26, orientation: 'West', sessionId: id }), { status: 'Success' },
                (state) => state.setup?.wafer?.id === 26)
            await step(request('SetInstalledProbeCard', { probeCardId: 4, orientation: 'West', sessionId: id }), { status: 'Success' },
                (state) => state.setup?.probeCard?.id === 4)
            const written = db.requests.filter(({ type }) => type.startsWith('UpdateWpMachine')).slice(before)
            expect(written.map(({ data }) => data['sessionId'])).toEqual([id, id])
            await step(request('CloseSession', { sessionId: id }), { status: 'Success' }, (state) => state.session === null)
        })

})
