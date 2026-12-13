import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { Consumer, Kafka, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, timeout } from 'rxjs'
import { SvtUserRole, EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextToolCommandWords } from '../../src/config'
import { shapeOfStateEvent, svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpAgentSession, fakeWpMachineOperatingData, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The users, the roles and the sessions (#432) with the real tool on its simulator (`wptool serve --mock`), through Kafka:
 * a NestJS `ClientKafka` sends the requests with the header `svt_userId`, as the BFF does, and a consumer of the state
 * topic sees every step in the state events. The agent runs in this process with the fake client of the DB agent, whose
 * sessions follow the rules of #427. The rules of the tool spec of #429 hold: it needs Python 3.12 with the tool (`cd
 * WPTool && python -m pip install -r requirements.txt`), `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another program;
 * without the tool it is skipped with a message, and in CI (`CI` set) it fails instead.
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
    const message = `The spec of the sessions needs the tool: "${WORDS.join(' ')} describe" failed (${problem}). Install it with `
        + 'Python 3.12: cd WPTool && python -m pip install -r requirements.txt; or name its program in SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The spec of the sessions is SKIPPED. ${message}`)
}
const describeWithTool = withBroker && !problem ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const MACHINE = `WPE2E-SES-${RUN}`
/** Made-up users: A a Developer, B a User, C an Expert. */
const A = 21
const B = 22
const C = 23
const TOOL_ENV = {
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: TOOL_COMMAND,
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
    // The read during a session every second here (5 s by default), so that the spec sees it soon.
    SVT_WP_AGENT_NEXT_MACHINE_READ_MS: '1000',
}
const HELD_BY = (name: string, process: string) => new RegExp(`^The machine is held by ${name} \\(${process}\\) since \\d{4}-.+Z$`)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithTool('users, roles and sessions with the real tool, through Kafka (e2e: wptool serve --mock, a real broker)', () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-sessions-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    const db = new SvtWpAgentNextFakeDbClient()
    const states: EpicWpAgentState[] = []
    const problems: string[] = []
    let agent: SvtWpAgentNextTestAgent | undefined
    let client: ClientKafka
    let stateConsumer: Consumer

    /** One request through the ClientKafka, with the header svt_userId when a user is given. */
    async function request(type: string, data: Record<string, unknown> = {}, user?: number, ms = 30_000): Promise<SvtWpAgentNextReply> {
        const value = JSON.stringify({ type, data: { wpMachineName: MACHINE, ...data } })
        const headers = user === undefined ? {} : { svt_userId: String(user) }
        const reply = await firstValueFrom(
            client.send<SvtWpAgentNextReply>(SvtWpAgentNextKafka.TopicName.Request, { value, headers }).pipe(timeout(ms)),
        )
        problems.push(...svtWpAgentNextReplyProblems(type, reply).map((text) => `${type}: ${text}`))
        return reply
    }

    /** A command; with the `sessionId` of an exclusive session (#459) when one is given. */
    const command = (name: string, user: number, params?: Record<string, unknown>, sessionId?: number) =>
        request('ExecuteCommand', { command: name, ...(params ? { params } : {}), ...(sessionId === undefined ? {} : { sessionId }) }, user)

    /** The id of the session of a reply of OpenSession or TakeOverSession. */
    const sessionIdOf = (reply: SvtWpAgentNextReply) => (reply.data as SvtWpAgentNextKafka.SessionReplyMessageData).session.id
    const NEEDS_ID = /: a request for that session carries its sessionId\. To work by hand, take it over \(TakeOverSession\)$/

    /** A step: the request, its status (and message), and a state event after it that fits `check`. */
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

    /** Starts an agent on the fake DB and waits until it answers GetState over Kafka. */
    async function startAgent(env: Record<string, string>): Promise<SvtWpAgentNextTestAgent> {
        const started = await SvtWpAgentNextTestAgent.start(MACHINE, db, env)
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            if (await request('GetState', {}, undefined, 1000).catch(() => null)) {
                return started
            }
        }
        throw new Error(`The agent of ${MACHINE} did not answer GetState within 30 s`)
    }

    beforeAll(async () => {
        db.setMachine(MACHINE, fakeWpMachineOperatingData())
        db.setUser(fakeUser({ id: A, login: 'ann.example', name: 'Ann Example', role: SvtUserRole.Developer }))
        db.setUser(fakeUser({ id: B, login: 'ben.example', name: 'Ben Example', role: SvtUserRole.User }))
        db.setUser(fakeUser({ id: C, login: 'cid.example', name: 'Cid Example', role: SvtUserRole.Expert }))

        stateConsumer = kafka.consumer({ groupId: `svt-wp-agent-next-sessions-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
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
            client: { clientId: `svt-wp-agent-next-sessions-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-wp-agent-next-sessions-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtWpAgentNextKafka.TopicName.Request)
        await client.connect()
        const deadline = Date.now() + 30_000
        while (client.getConsumerAssignments()[SvtWpAgentNextKafka.TopicName.RequestReply] === undefined && Date.now() < deadline) {
            await sleep(50)
        }

        agent = await startAgent(TOOL_ENV)
        await vi.waitFor(() => {
            expect(agent?.state.current.tool.running).toBe(true)
            expect(agent?.commands.everWorked).toBe(true)
            expect(agent?.state.current.machine).not.toBeNull()
        }, { timeout: 30_000, interval: 100 })
    }, 180_000)

    afterAll(async () => {
        await agent?.stop().catch(() => undefined)
        await client?.close()
        await stateConsumer?.disconnect()
    })

    afterEach(() => {
        expect(problems).toEqual([])
    })

    it('A holds the machine; B is refused; C takes over; A is locked out; C moves and closes; the read during a session',
        { timeout: 120_000 },
        async () => {
            // A opens a session, connects and moves. Probing is exclusive (#459): A's requests carry its id.
            const probing = sessionIdOf(await step(request('OpenSession', { process: 'Probing' }, A), { status: 'Success' },
                (state) => state.session?.userId === A && state.session.userName === 'Ann Example'))
            await step(request('Connect', { sessionId: probing }, A), { status: 'Success' }, (state) => state.connection.connected)
            await step(command('MoveChuckWide', A, undefined, probing), { status: 'Success' },
                (state) => state.lastResult?.command === 'MoveChuckWide' && state.lastResult.userId === A)

            // B (role User): 423 for a function of its level (MoveChuckToOffAxis: User) and for OpenSession, 403 for a raw
            // command (MoveChuckWide: Expert, and every raw command since #464; role comes before session) and for
            // TakeOverSession; nothing of it runs.
            const heldByA = { code: 423, message: expect.stringMatching(HELD_BY('Ann Example', 'Probing')) as unknown }
            expect((await request('MoveChuckToOffAxis', {}, B)).error).toMatchObject(heldByA)
            expect((await command('MoveChuckOffAxis', B)).error)
                .toEqual({
                    code: 403,
                    message: 'MoveChuckOffAxis needs the role Expert; user 22 has the role User: ask a user with the role Expert or higher',
                })
            expect((await command('MoveChuckWide', B)).error)
                .toEqual({
                    code: 403,
                    message: 'MoveChuckWide needs the role Expert; user 22 has the role User: ask a user with the role Expert or higher',
                })
            expect((await request('OpenSession', {}, B)).error).toMatchObject(heldByA)
            expect((await request('TakeOverSession', {}, B)).error).toEqual({
                code: 403,
                message: 'TakeOverSession needs the role Expert; user 22 has the role User: ask a user with the role Expert or higher',
            })
            // No header: 401.
            expect((await request('ExecuteCommand', { command: 'MoveChuckWide' })).error)
                .toEqual({ code: 401, message: 'ExecuteCommand needs a user: send the header svt_userId' })

            // C (role Expert) takes over: one step in the DB, and A's next move gets 423.
            const repair = sessionIdOf(await step(request('TakeOverSession', { process: 'Repair' }, C), { status: 'Success' },
                (state) => state.session?.userId === C && state.session.process === 'Repair'))
            expect(db.sessions.filter(({ closeReason }) => closeReason === 'TakenOver')).toEqual([
                expect.objectContaining({ userId: A, closedByUserId: C }),
            ])
            expect((await command('MoveChuckWide', A, undefined, probing)).error)
                .toMatchObject({ code: 423, message: expect.stringMatching(HELD_BY('Cid Example', 'Repair')) })
            await step(command('MoveChuckWide', C, undefined, repair), { status: 'Success' }, (state) => state.lastResult?.userId === C)

            // The read during a session: facts.readAt moves on by itself (ShowStatus every second here).
            const readAt = agent!.state.current.facts?.readAt
            await vi.waitFor(() => {
                expect(agent!.state.current.facts?.readAt).not.toBe(readAt)
                expect(agent!.state.current.facts?.after).toBe('ShowStatus')
            }, { timeout: 10_000, interval: 100 })
            const later = agent!.state.current.facts?.readAt
            await vi.waitFor(() => expect(agent!.state.current.facts?.readAt).not.toBe(later), { timeout: 10_000, interval: 100 })
            expect(states.some((state) => state.facts?.readAt === later)).toBe(true)

            // C closes: the session is gone, the connection stays, and facts.readAt stands still.
            await step(request('CloseSession', { sessionId: repair }, C), { status: 'Success' },
                (state) => state.session === null && state.connection.connected)
            await sleep(500)
            const still = agent!.state.current.facts?.readAt
            await sleep(3000)
            expect(agent!.state.current.facts?.readAt).toBe(still)
            expect(agent!.state.current.connection.connected).toBe(true)
            expect(db.openSession(MACHINE)).toBeNull()
        })

    it('manual and exclusive sessions (#459): two clients of one user, the id of an exclusive session, the take-over by hand',
        { timeout: 120_000 },
        async () => {
            // A manual session: every client of A works in it with no id; a second OpenSession gets it as it is.
            const manual = sessionIdOf(await step(request('OpenSession', {}, A), { status: 'Success' },
                (state) => state.session?.userId === A && state.session.process === 'Manual'))
            expect(sessionIdOf(await request('OpenSession', {}, A))).toBe(manual)
            await step(command('MoveChuckWide', A), { status: 'Success' }, (state) => state.lastResult?.userId === A)
            await step(command('MoveChuckWide', A, undefined, manual), { status: 'Success' }, (state) => state.lastResult?.userId === A)
            await step(request('CloseSession', {}, A), { status: 'Success' }, (state) => state.session === null)

            // An exclusive session refuses a manual command and a manual CloseSession of the same user, and takes them with its id.
            const measurement = sessionIdOf(await step(request('OpenSession', { process: 'Measurement 1' }, A), { status: 'Success' },
                (state) => state.session?.process === 'Measurement 1'))
            expect((await request('OpenSession', { process: 'Measurement 1' }, A)).error)
                .toMatchObject({ code: 423, message: expect.stringMatching(/: wait until that session is closed, or take it over/) })
            expect((await command('MoveChuckWide', A)).error).toMatchObject({ code: 423, message: expect.stringMatching(NEEDS_ID) })
            expect((await request('CloseSession', {}, A)).error).toMatchObject({ code: 423, message: expect.stringMatching(NEEDS_ID) })
            await step(command('MoveChuckWide', A, undefined, measurement), { status: 'Success' },
                (state) => state.lastResult?.userId === A)
            await step(request('CloseSession', { sessionId: measurement }, A), { status: 'Success' }, (state) => state.session === null)

            // The take-over by hand: a new manual session; the old id is refused, a manual request passes.
            const old = sessionIdOf(await step(request('OpenSession', { process: 'Measurement 1' }, A), { status: 'Success' },
                (state) => state.session?.process === 'Measurement 1'))
            const byHand = sessionIdOf(await step(request('TakeOverSession', {}, A), { status: 'Success' },
                (state) => state.session?.process === 'Manual'))
            expect(byHand).not.toBe(old)
            expect((await command('MoveChuckWide', A, undefined, old)).error).toMatchObject({
                code: 423,
                message: expect.stringContaining(`Session ${old} is not the open session: the machine is held by Ann Example (Manual)`),
            })
            await step(command('MoveChuckWide', A), { status: 'Success' }, (state) => state.lastResult?.userId === A)
            await step(request('CloseSession', {}, A), { status: 'Success' }, (state) => state.session === null)
        })

    it('closes the open session with AgentRestart at a clean stop', { timeout: 120_000 }, async () => {
        await step(request('OpenSession', {}, C), { status: 'Success' }, (state) => state.session?.userId === C)
        const open = db.openSession(MACHINE)

        await agent!.stop()
        agent = undefined

        expect(db.openSession(MACHINE)).toBeNull()
        expect(db.sessions.find(({ id }) => id === open?.id)).toMatchObject({ closeReason: 'AgentRestart', closedByUserId: null })
        await vi.waitFor(() => expect(states.at(-1)?.session).toBeNull(), { timeout: 10_000, interval: 50 })
    })

    it('closes the session of its last run (AgentRestart) when it starts after a kill', { timeout: 120_000 }, async () => {
        await agent?.stop()
        // A session that a killed agent left open.
        const left = fakeWpAgentSession({ id: 4711, wpMachineId: 1, userId: A, process: 'Probing' })
        db.setMachine(MACHINE, fakeWpMachineOperatingData({ session: left }))

        agent = await startAgent({})

        await vi.waitFor(() => expect(db.openSession(MACHINE)).toBeNull(), { timeout: 30_000, interval: 100 })
        expect(db.requests.filter(({ type, data }) => type === 'CloseWpAgentSession' && data['sessionId'] === 4711)).toEqual([{
            type: 'CloseWpAgentSession',
            data: { wpMachineId: 1, sessionId: 4711, reason: 'AgentRestart' },
            options: {},
        }])
        expect(agent.state.current.session).toBeNull()
        await vi.waitFor(() => expect(agent?.state.current.db.ok).toBe(true), { timeout: 10_000, interval: 100 })
        await step(request('OpenSession', {}, B), { status: 'Success' }, (state) => state.session?.userId === B)
    })

})
