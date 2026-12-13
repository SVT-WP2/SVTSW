import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { Consumer, Kafka, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, timeout } from 'rxjs'
import { SvtUserRole, EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextToolCommandWords } from '../../src/config'
import { shapeOfStateEvent, svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpMachineOperatingData, fakeWpProject, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The functions (#462) with the real tool on its simulator (`wptool serve --mock`), through Kafka: connect, the moves,
 * an alignment with a project of the fake DB, the probing area, a die, contact, separation and disconnect; a manual and
 * an exclusive session; a project that does not fit. A NestJS `ClientKafka` sends the requests with the header
 * `svt_userId`, as the BFF does; a consumer of the state topic checks every state event against the contract. The rules
 * of the tool spec of #429 hold: it needs Python 3.12 with the tool (`cd WPTool && python -m pip install -r
 * requirements.txt`), `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another program; without the tool it is skipped with a
 * message, and in CI (`CI` set) it fails instead.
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
    const message = `The spec of the functions needs the tool: "${WORDS.join(' ')} describe" failed (${problem}). Install it with `
        + 'Python 3.12: cd WPTool && python -m pip install -r requirements.txt; or name its program in SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The spec of the functions is SKIPPED. ${message}`)
}
const describeWithTool = withBroker && !problem ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const MACHINE = `WPE2E-FN-${RUN}`
/** A made-up Expert. */
const USER = 41
const TOOL_ENV = {
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: TOOL_COMMAND,
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
}
/** Made-up projects of the fake DB: one that fits the wafer (West, wafer type 1), one of another wafer type. */
const FIT = fakeWpProject({ id: 11, name: 'E2E_Fit_NotchW_ArrowW', alignmentProjectName: 'E2E_Align_NotchW_ArrowW' })
const OTHER_TYPE = fakeWpProject({ id: 12, name: 'E2E_OtherType_NotchW_ArrowW', waferTypeId: 2 })
const NO_PROJECT = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning the '
    + 'wafer (AlignLoadedWafer)'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithTool('the functions with the real tool, through Kafka (e2e: wptool serve --mock, a real broker)', () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-functions-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    const db = new SvtWpAgentNextFakeDbClient()
    const states: EpicWpAgentState[] = []
    const problems: string[] = []
    let agent: SvtWpAgentNextTestAgent | undefined
    let client: ClientKafka
    let stateConsumer: Consumer

    /** One request through the ClientKafka, as the user. */
    async function request(type: string, data: Record<string, unknown> = {}, user: number | undefined = USER, ms = 120_000) {
        const value = JSON.stringify({ type, data: { wpMachineName: MACHINE, ...data } })
        const headers = user === undefined ? {} : { svt_userId: String(user) }
        const reply = await firstValueFrom(
            client.send<SvtWpAgentNextReply>(SvtWpAgentNextKafka.TopicName.Request, { value, headers }).pipe(timeout(ms)),
        )
        problems.push(...svtWpAgentNextReplyProblems(type, reply).map((text) => `${type}: ${text}`))
        return reply
    }

    /** A function that must succeed; resolves after a state event with its `lastResult`. */
    async function run(type: string, data: Record<string, unknown> = {}): Promise<SvtWpAgentNextKafka.FunctionReplyMessageData> {
        const before = states.length
        const reply = await request(type, data)
        expect({ type, status: reply.status, error: reply.error }).toEqual({ type, status: 'Success', error: { code: 0, message: '' } })
        const answer = reply.data as SvtWpAgentNextKafka.FunctionReplyMessageData
        await vi.waitFor(() => expect(states.slice(before).some((state) => state.lastResult?.requestId === answer.requestId
            && state.lastResult.command === type && state.operation === null)).toBe(true), { timeout: 10_000, interval: 20 })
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
        db.setUser(fakeUser({ id: USER, login: 'eve.example', name: 'Eve Example', role: SvtUserRole.Expert }))
        db.projects.set(FIT.id, FIT)
        db.projects.set(OTHER_TYPE.id, OTHER_TYPE)

        stateConsumer = kafka.consumer({ groupId: `svt-wp-agent-next-functions-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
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
            client: { clientId: `svt-wp-agent-next-functions-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-wp-agent-next-functions-e2e-${RUN}-nest` },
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

    it('connect, the moves, an alignment, the probing area, a die, contact, separation and disconnect, in a manual session',
        { timeout: 300_000 },
        async () => {
            const tool = vi.spyOn(agent!.tool, 'request')
            const all = () => tool.mock.calls.map(([command]) => command)
            /** What went to the tool but the reads (`ShowStatus`: of the open project, or of the agent's own during a session). */
            const sent = () => all().filter((command) => command !== 'ShowStatus')

            expect((await request('OpenSession')).status).toBe('Success')
            await run('Connect')
            expect(agent!.state.current.connection).toMatchObject({ connected: true, address: '192.0.2.10', port: 35555 })

            // The simulator has no project open: a move is refused, and only the read went to the tool (the read during the
            // session is a ShowStatus too, so there may be more than one).
            const before = all().length
            expect((await request('MoveChuckToSeparation')).error).toEqual({ code: 409, message: NO_PROJECT })
            const read = all().slice(before)
            expect(read).toContain('ShowStatus')
            expect(read.filter((command) => command !== 'ShowStatus')).toEqual([])
            expect(agent!.state.current.facts).toMatchObject({ after: 'ShowStatus', projectName: '' })
            expect(agent!.state.current.hints).toContain('openProject')

            expect((await request('SetLoadedWafer', { waferId: 24, orientation: 'West' })).status).toBe('Success')
            expect((await request('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' })).status).toBe('Success')

            // A project of another wafer type: 409, nothing sent to the tool (but the reads of the agent's own).
            const before2 = sent().length
            const refused = await request('AlignLoadedWafer', { wpProjectId: OTHER_TYPE.id })
            expect(refused.error).toEqual({
                code: 409,
                message: 'The project E2E_OtherType_NotchW_ArrowW is for another wafer type than the loaded wafer: pick a project of its '
                    + 'wafer type',
            })
            expect(sent().length).toBe(before2)
            expect(agent!.state.current.lastResult).toMatchObject({ command: 'AlignLoadedWafer', code: 409 })

            // The project that fits: InitProbing with its names, its die and the orientations; the alignment is recorded.
            const aligned = await run('AlignLoadedWafer', { wpProjectId: FIT.id })
            expect(aligned.result).toMatchObject({
                projectName: 'E2E_Fit_NotchW_ArrowW',
                alignmentProject: 'E2E_Align_NotchW_ArrowW',
                alignDie: { col: -1, row: 1 },
                orientationChecked: true,
            })
            expect(tool.mock.calls.find(([command]) => command === 'InitProbing')?.[1]).toEqual({
                projectName: 'E2E_Fit_NotchW_ArrowW',
                alignmentProject: 'E2E_Align_NotchW_ArrowW',
                align_die_col: -1,
                align_die_row: 1,
                waferOrientation: 'West',
                probeCardOrientation: 'West',
            })
            expect(db.alignments)
                .toEqual([expect.objectContaining({ projectName: 'E2E_Fit_NotchW_ArrowW', alignDieCol: -1, alignDieRow: 1 })])
            expect(agent!.state.current.alignment).toMatchObject({ projectName: 'E2E_Fit_NotchW_ArrowW' })
            expect(agent!.state.current.hints).not.toContain('openProject')

            await run('MoveChuckToSafePosition')
            await run('MoveChuckToOffAxis')
            await run('MoveChuckToSeparation')
            await run('MoveChuckToProbingArea')
            const die = await run('MoveToDie', { col: 0, row: 1 })
            expect(die.result).toMatchObject({ die: { col: 0, row: 1 } })
            expect(tool.mock.calls.find(([command]) => command === 'MoveChuckRowColumn')?.[1])
                .toEqual({ col: 0, row: 1, projectName: 'E2E_Fit_NotchW_ArrowW' })
            await run('MoveChuckToProbingArea')
            await run('Contact')
            expect(agent!.state.current.facts).toMatchObject({ after: 'Contact', chuckZPositionState: 'In Contact' })
            await run('MoveChuckToSeparation')
            await run('Disconnect')
            expect(agent!.state.current.connection.connected).toBe(false)
            expect(sent()).toEqual([
                'Initialize', 'InitProbing', 'MoveChuckSafePosition', 'MoveChuckOffAxis', 'MoveChuckSeparation', 'MoveChuckWide',
                'MoveChuckRowColumn', 'MoveChuckWide', 'MoveChuckContact', 'MoveChuckSeparation', 'Disconnect',
            ])
            expect((await request('CloseSession')).status).toBe('Success')
            tool.mockRestore()
        })

    it('an exclusive session: a function without its id is refused, with its id it runs', { timeout: 120_000 }, async () => {
        const opened = await request('OpenSession', { process: 'Measurement 1' })
        const id = (opened.data as SvtWpAgentNextKafka.OpenSessionReplyMessageData).session.id
        const connected = agent!.state.current.connection.connected
        expect((await request('Connect')).error.message).toMatch(/: a request for that session carries its sessionId\. To work by hand/)
        expect(agent!.state.current.connection.connected).toBe(connected)
        await run('Connect', { sessionId: id, requestId: `r-${RUN}-connect` })
        expect((await request('Connect', { sessionId: id, requestId: `r-${RUN}-connect` })).error)
            .toEqual({ code: 409, message: `The request r-${RUN}-connect was taken before` })
        // A project open, whatever an earlier test left (the raw OpenProject, in the session with its id).
        const open = await request('ExecuteCommand', { command: 'OpenProject', params: { projectName: FIT.name }, sessionId: id })
        expect(open.status).toBe('Success')
        await run('MoveChuckToSeparation', { sessionId: id })
        await run('Disconnect', { sessionId: id })
        expect((await request('CloseSession', { sessionId: id })).status).toBe('Success')
    })

})
