import { randomUUID } from 'node:crypto'

import { Admin, Kafka, logLevel, Partitioners, Producer } from 'kafkajs'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpMachineOperatingData, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextHeartbeatConsumer } from '../../src/modules/old-agent'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The guard against the old WPAgent (#431) on a real broker: set `SVT_WP_AGENT_NEXT_E2E_KAFKA=1`, with the broker of
 * `.env.test`. The spec plays an old listener: it sends heartbeats in the form of `WPAgent/services/WPHeartbeat.py` on
 * `svt.wp-agent.heartbeat`, every 2 s. It deletes that topic before and after it runs, so that the broker is as a broker
 * without an old agent (the other specs then never wait the 6 s of the check).
 */
const describeWithBroker = process.env.SVT_WP_AGENT_NEXT_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const TOPIC = 'svt.wp-agent.heartbeat'
const USER = '12'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

describeWithBroker('the guard against the old WPAgent (e2e, a real broker)', { timeout: 120_000 }, () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-e2e-old-agent-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    const agents: SvtWpAgentNextTestAgent[] = []
    let admin: Admin
    let producer: Producer

    beforeAll(async () => {
        admin = kafka.admin()
        await admin.connect()
        await deleteTopic()
        producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, allowAutoTopicCreation: false })
        await producer.connect()
    }, 60_000)

    afterAll(async () => {
        await Promise.all(agents.map((agent) => agent.stop().catch(() => undefined)))
        await producer?.disconnect()
        await deleteTopic().catch(() => undefined)
        await admin?.disconnect()
    }, 60_000)

    async function topicExists(): Promise<boolean> {
        return (await admin.listTopics()).includes(TOPIC)
    }

    async function deleteTopic(): Promise<void> {
        if (await topicExists()) {
            await admin.deleteTopics({ topics: [TOPIC] })
        }
        await vi.waitFor(async () => expect(await topicExists()).toBe(false), { timeout: 30_000, interval: 250 })
    }

    /** An agent with the fake DB client (the record of the machine and the user 12), its tool ready, active, a session of 12. */
    async function startAgent(machineName: string): Promise<SvtWpAgentNextTestAgent> {
        const db = new SvtWpAgentNextFakeDbClient()
        db.setMachine(machineName, fakeWpMachineOperatingData())
        db.setUser(fakeUser())
        const agent = await SvtWpAgentNextTestAgent.start(machineName, db)
        agents.push(agent)
        await vi.waitFor(() => {
            expect(agent.role).toBe('active')
            expect(agent.state.current.tool.running).toBe(true)
            expect(agent.commands.everWorked).toBe(true)
        }, { timeout: 30_000, interval: 100 })
        await agent.openSession()
        return agent
    }

    async function command(agent: SvtWpAgentNextTestAgent, name: string): Promise<SvtWpAgentNextReply> {
        const reply = await agent.dispatcher.handle({
            type: SvtWpAgentNextKafka.MessageType.ExecuteCommand,
            data: { wpMachineName: agent.machineName, command: name },
            userId: USER,
            correlationId: null,
            receivedAt: new Date(),
        })
        expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.ExecuteCommand, reply)).toEqual([])
        return reply
    }

    /** A function (#462): since #464 the way to connect and to disconnect. */
    async function fn(agent: SvtWpAgentNextTestAgent, type: string): Promise<SvtWpAgentNextReply> {
        const reply = await agent.dispatcher.handle({
            type,
            data: { wpMachineName: agent.machineName },
            userId: USER,
            correlationId: null,
            receivedAt: new Date(),
        })
        expect(svtWpAgentNextReplyProblems(type, reply)).toEqual([])
        return reply
    }

    /** One heartbeat as the old agent sends it (its name on the dev broker has `_DEV`). */
    async function beat(machineName: string): Promise<void> {
        await producer.send({
            topic: TOPIC,
            messages: [{
                value: JSON.stringify({
                    timestamp: Date.now() / 1000,
                    status: 'alive',
                    waferAgentName: `${machineName}_DEV`,
                    wpMachineId: null,
                    proberConnected: false,
                    proberInitialized: false,
                    appVersion: 'e2e',
                }),
            }],
        })
    }

    it('never creates the topic of the heartbeats, and runs Connect while the broker has none', async () => {
        const agent = await startAgent(`WPE2E-OLD-A-${RUN}`)
        const heartbeats = agent.app.get(SvtWpAgentNextHeartbeatConsumer)
        await vi.waitFor(() => expect(heartbeats.topic).toBe('missing'), { timeout: 10_000, interval: 100 })

        expect((await fn(agent, 'Connect')).status).toBe('Success')
        expect((await fn(agent, 'Disconnect')).status).toBe('Success')
        await sleep(2000)
        expect(await topicExists()).toBe(false)

        await agent.stop()
        expect(await topicExists()).toBe(false)
    })

    it('refuses Connect and a move while an old listener sends heartbeats for the machine, and runs them 10 s after the last one',
        async () => {
            await admin.createTopics({ waitForLeaders: true, topics: [{ topic: TOPIC, numPartitions: 1 }] })
            const machineName = `WPE2E-OLD-B-${RUN}`
            const agent = await startAgent(machineName)
            const heartbeats = agent.app.get(SvtWpAgentNextHeartbeatConsumer)
            await vi.waitFor(() => expect(heartbeats.listeningSince).not.toBeNull(), { timeout: 20_000, interval: 100 })

            let last = 0
            const timer = setInterval(() => {
                last = Date.now()
                void beat(machineName)
            }, 2000)
            try {
                await vi.waitFor(() => expect(agent.state.current.oldAgent.active).toBe(true), { timeout: 20_000, interval: 100 })

                const running = new RegExp(`^An old WPAgent listener runs for ${machineName} \\(heartbeat \\d s ago\\): stop it first$`)
                const connect = failure(await fn(agent, 'Connect'))
                expect(connect).toMatchObject({ status: 'Conflict', code: 409 })
                expect(connect.message).toMatch(running)
                const move = failure(await command(agent, 'MoveChuckXY'))
                expect(move).toMatchObject({ status: 'Conflict', code: 409 })
                expect(move.message).toMatch(running)
                // A command that only reads is not touched.
                expect((await command(agent, 'ShowStatus')).status).toBe('Success')
            }
            finally {
                clearInterval(timer)
            }

            await vi.waitFor(() => expect(agent.state.current.oldAgent.active).toBe(false), { timeout: 20_000, interval: 100 })
            expect(Date.now() - last).toBeGreaterThanOrEqual(9500)
            expect((await fn(agent, 'Connect')).status).toBe('Success')
            expect((await fn(agent, 'Disconnect')).status).toBe('Success')
        })

})
