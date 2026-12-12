import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ClientKafka } from '@nestjs/microservices'
import { Consumer, Kafka, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, timeout } from 'rxjs'
import { EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { shapeOfStateEvent, svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestMockAgent } from '../utils'


/**
 * The mock agent (#441) against a real broker: set `SVT_WP_AGENT_NEXT_E2E_KAFKA=1`, with the broker of `.env.test`
 * (`localhost:9185`). A NestJS `ClientKafka`, as the BFF will use one (#435), drives the mock through the flow of the
 * ticket at `SVT_WP_AGENT_NEXT_MOCK_SPEED=0.05`; every reply and every state event is checked against the types of the
 * contract, and a state event arrives after each step. No Python, no DB agent, no prober.
 */
const describeWithBroker = process.env.SVT_WP_AGENT_NEXT_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const MACHINE = `WPMOCK-E2E-${RUN}`
const OWNER = 11
const EXPERT = 12
const SECOND = 13
const USERS = {
    [OWNER]: { name: 'Developer Example', role: 'Developer' },
    [EXPERT]: { name: 'Expert Example', role: 'Expert' },
    [SECOND]: { name: 'User Example', role: 'User' },
}
const PROJECT = 'ER2_example_NotchW_ArrowW'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the mock agent over Kafka (e2e, a real broker)', () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-mock-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    const states: EpicWpAgentState[] = []
    const problems: string[] = []
    let folder: string
    let mock: SvtWpAgentNextTestMockAgent
    let client: ClientKafka
    let stateConsumer: Consumer

    beforeAll(async () => {
        folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-mock-e2e-'))
        const usersFile = join(folder, 'users.json')
        writeFileSync(usersFile, JSON.stringify(USERS))
        mock = await SvtWpAgentNextTestMockAgent.start(
            MACHINE,
            { SVT_WP_AGENT_NEXT_MOCK_SPEED: '0.05', SVT_WP_AGENT_NEXT_MOCK_USERS: usersFile },
        )

        stateConsumer = kafka.consumer({ groupId: `svt-wp-agent-next-mock-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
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
            client: { clientId: `svt-wp-agent-next-mock-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-wp-agent-next-mock-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtWpAgentNextKafka.TopicName.Request)
        await client.connect()
        const deadline = Date.now() + 30_000
        while (client.getConsumerAssignments()[SvtWpAgentNextKafka.TopicName.RequestReply] === undefined && Date.now() < deadline) {
            await sleep(50)
        }
        // The consumer of the mock starts at the end of the topic once it joined: ask until it answers.
        while (Date.now() < deadline) {
            const reply = await request('GetState', {}, undefined, 1000).catch(() => null)
            if (reply) {
                return
            }
        }
        throw new Error(`The mock of ${MACHINE} did not answer GetState within 30 s`)
    }, 120_000)

    afterAll(async () => {
        await client?.close()
        await stateConsumer?.disconnect()
        await mock?.stop()
        rmSync(folder, { recursive: true, force: true })
    })

    /** One request through the ClientKafka, with the header svt_userId when a user is given. */
    async function request(type: string, data: Record<string, unknown> = {}, user?: number, ms = 20_000): Promise<SvtWpAgentNextReply> {
        const value = JSON.stringify({ type, data: { wpMachineName: MACHINE, ...data } })
        const headers = user === undefined ? {} : { svt_userId: String(user) }
        const reply = await firstValueFrom(
            client.send<SvtWpAgentNextReply>(SvtWpAgentNextKafka.TopicName.Request, { value, headers }).pipe(timeout(ms)),
        )
        problems.push(...svtWpAgentNextReplyProblems(type, reply).map((problem) => `${type}: ${problem}`))
        return reply
    }

    /** A step: the request, its status, and a state event after it that fits `check`. */
    async function step(
        type: string,
        data: Record<string, unknown>,
        user: number | undefined,
        status: string,
        check: (state: EpicWpAgentState) => boolean = () => true,
    ): Promise<SvtWpAgentNextReply> {
        const before = states.length
        const reply = await request(type, data, user)
        expect({ type, command: data['command'], status: reply.status, message: reply.error.message }).toMatchObject({ status })
        const deadline = Date.now() + 10_000
        while (!states.slice(before).some(check) && Date.now() < deadline) {
            await sleep(20)
        }
        expect(states.slice(before).some(check), `a state event after ${type} ${String(data['command'] ?? '')}`).toBe(true)
        return reply
    }

    it('runs the flow of the ticket through a NestJS ClientKafka, with a state event after each step', async () => {
        const list = await request('GetCommands')
        expect(list.status).toBe('Success')
        const names = (list.data as { commands: { name: string }[] }).commands.map(({ name }) => name)
        expect(names).toEqual(expect.arrayContaining(['RestartTool', '_Mock']))
        // Initialize and Disconnect are the functions Connect and Disconnect since #464.
        expect(names).not.toContain('Initialize')
        expect(names).not.toContain('Disconnect')
        expect(await request('ExecuteCommand', { command: 'Initialize' }, OWNER))
            .toMatchObject({ status: 'NotFound', error: { code: 404, message: 'Unknown command: Initialize' } })

        await step(
            'OpenSession',
            {},
            OWNER,
            'Success',
            (state) => state.session?.userId === OWNER && state.session.userName === 'Developer Example',
        )
        await step('Connect', {}, OWNER, 'Success', (state) => state.connection.connected && state.facts !== null)
        await step('SetLoadedWafer', { waferId: 24, orientation: 'West' }, OWNER, 'Success', (state) => state.setup?.wafer?.loadId !== null)
        await step(
            'SetInstalledProbeCard',
            { probeCardId: 3, orientation: 'West' },
            OWNER,
            'Success',
            (state) => state.setup?.probeCard?.id === 3,
        )

        const before = states.length
        const initProbing = { command: 'InitProbing', params: { projectName: PROJECT, alignmentProject: PROJECT } }
        const aligned = (state: EpicWpAgentState) => state.alignment?.projectName === PROJECT && state.operation === null
        await step('ExecuteCommand', initProbing, OWNER, 'Success', aligned)
        const steps = states.slice(before).map((state) => state.operation?.progress?.step).filter((each) => each !== undefined)
        expect(new Set(steps).size).toBeGreaterThanOrEqual(5)
        expect(states.slice(before).some((state) => state.operation?.progress?.what === 'Find home')).toBe(true)

        await step('ExecuteCommand', { command: 'MoveChuckRowColumn', params: { col: 1, row: 2 } }, OWNER, 'Success',
            (state) => state.facts?.waferMapDiePosition?.colIndex === 1 && state.facts.waferMapDiePosition.rowIndex === 2)
        // The tool's contact check: a die move ends in the off-axis area; contact needs the probing area.
        await step('ExecuteCommand', { command: 'MoveChuckContact' }, OWNER, 'Conflict', (state) => state.lastResult?.code === 409)
        await step(
            'ExecuteCommand',
            { command: 'MoveChuckWide' },
            OWNER,
            'Success',
            (state) => state.facts?.currentWorkingArea === 'Probing',
        )
        await step(
            'ExecuteCommand',
            { command: 'MoveChuckContact' },
            OWNER,
            'Success',
            (state) => state.facts?.chuckZPositionState === 'In Contact',
        )
        await step(
            'ExecuteCommand',
            { command: 'MoveChuckSeparation' },
            OWNER,
            'Success',
            (state) => state.facts?.chuckZPositionState === 'In Separation',
        )

        const held = await request('OpenSession', {}, SECOND)
        expect(held).toMatchObject({ status: 'Locked', error: { code: 423 } })
        expect(held.error.message).toMatch(/^The machine is held by Developer Example \(Manual\) since /)

        const repair = await step('TakeOverSession', { process: 'Repair' }, EXPERT, 'Success', (state) => state.session?.userId === EXPERT)
        const old = await request('ExecuteCommand', { command: 'MoveChuckWide' }, OWNER)
        expect(old).toMatchObject({ status: 'Locked' })
        // Repair is exclusive (#459): a manual CloseSession of its owner is refused, one with its id closes it.
        const manual = await request('CloseSession', {}, EXPERT)
        expect(manual).toMatchObject({ status: 'Locked', error: { code: 423 } })
        expect(manual.error.message).toMatch(/: a request for that session carries its sessionId\. To work by hand, take it over/)
        const sessionId = (repair.data as SvtWpAgentNextKafka.TakeOverSessionReplyMessageData).session.id
        await step('CloseSession', { sessionId }, EXPERT, 'Success', (state) => state.session === null)

        expect(problems).toEqual([])
    })

    it('shows each action of _Mock in the state', async () => {
        await step('OpenSession', {}, OWNER, 'Success', (state) => state.session?.userId === OWNER)
        await step('Connect', { force: true }, OWNER, 'Success', (state) => state.connection.connected)

        await step('ExecuteCommand', { command: '_Mock', params: { action: 'dropConnection' } }, SECOND, 'Success',
            (state) => !state.connection.connected && state.connection.lastError === 'The connection to the machine was lost')
        const unreachable = await request('Connect', {}, OWNER)
        expect(unreachable).toMatchObject({ status: 'Unavailable', error: { message: 'The machine at 192.0.2.10:35555 is not reachable' } })
        await request('ExecuteCommand', { command: '_Mock', params: { action: 'restore' } }, SECOND)
        await step('Connect', {}, OWNER, 'Success', (state) => state.connection.connected)

        await step(
            'ExecuteCommand',
            { command: '_Mock', params: { action: 'oldAgent' } },
            SECOND,
            'Success',
            (state) => state.oldAgent.active,
        )
        await step('ExecuteCommand', { command: '_Mock', params: { action: 'dbDown' } }, SECOND, 'Success', (state) => !state.db.ok)
        await step('ExecuteCommand', { command: '_Mock', params: { action: 'setAddress', address: '192.0.2.11' } }, SECOND, 'Success',
            (state) => state.db.ok === false && state.machine?.address === '192.0.2.10')
        await step('ExecuteCommand', { command: '_Mock', params: { action: 'restore' } }, SECOND, 'Success',
            (state) => state.db.ok && !state.oldAgent.active && state.connection.addressChanged)

        await step(
            'ExecuteCommand',
            { command: '_Mock', params: { action: 'failNext', code: 500, message: 'The stage stuck' } },
            SECOND,
            'Success',
        )
        await step(
            'ExecuteCommand',
            { command: 'MoveChuckOffAxis' },
            OWNER,
            'UnexpectedError',
            (state) => state.lastResult?.message === 'The stage stuck',
        )

        // hangNext: the next tool command waits (1 s, not times the speed); it shows as a command that runs, a second
        // command meanwhile gets 409, and the reply of the first one comes after the wait.
        await step('ExecuteCommand', { command: '_Mock', params: { action: 'hangNext', seconds: 1 } }, SECOND, 'Success')
        const beforeHang = states.length
        const running = (state: EpicWpAgentState) => state.operation?.command === 'MoveChuckOffAxis'
        const hung = request('ExecuteCommand', { command: 'MoveChuckOffAxis' }, OWNER)
        const hangDeadline = Date.now() + 10_000
        while (!states.slice(beforeHang).some(running) && Date.now() < hangDeadline) {
            await sleep(20)
        }
        expect(states.slice(beforeHang).some(running), 'the command that waits is the operation of the state').toBe(true)
        const busy = await request('ExecuteCommand', { command: 'ShowStatus' }, OWNER)
        expect(busy).toMatchObject({ status: 'Conflict', error: { code: 409 } })
        expect(busy.error.message).toMatch(/^MoveChuckOffAxis is running since \S+: wait for it to end$/)
        expect(await hung).toMatchObject({ status: 'Success' })

        // The tool runs again after 3 s times the speed, not connected.
        await step(
            'ExecuteCommand',
            { command: '_Mock', params: { action: 'toolCrash' } },
            SECOND,
            'Success',
            (state) => !state.tool.running,
        )
        const before = states.length
        const restarted = (state: EpicWpAgentState) => state.tool.running && state.tool.restarts === 1
        const crashDeadline = Date.now() + 10_000
        while (!states.slice(before).some(restarted) && Date.now() < crashDeadline) {
            await sleep(20)
        }
        expect(states.slice(before).some(restarted), 'the tool runs again after toolCrash').toBe(true)
        expect(states.at(-1)?.connection.connected).toBe(false)
        await step('ExecuteCommand', { command: 'ShowStatus' }, OWNER, 'Success', (state) => state.lastResult?.command === 'ShowStatus')

        await request('CloseSession', {}, OWNER)
        expect(problems).toEqual([])
    })

})
