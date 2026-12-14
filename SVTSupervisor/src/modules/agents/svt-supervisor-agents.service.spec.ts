// @vitest-environment node
import { EventEmitter } from 'node:events'

import { Logger } from '@nestjs/common'
import { ConsumerRunConfig, KafkaMessage } from 'kafkajs'
import { MockInstance } from 'vitest'

import { newSvtSupervisorInstanceId, SvtSupervisorKafkaFactory } from '../kafka'

import {
    isOlderSvtSupervisorAgentState,
    readSvtSupervisorAgentState,
    SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS,
    SvtSupervisorAgent,
    SvtSupervisorAgentsSettings,
} from './svt-supervisor-agents.models'
import { SvtSupervisorAgents } from './svt-supervisor-agents.service'
import { fakeAgentState, fakeAgentStateEvent, fakeCurrentTest, fakeLastTest } from './testing'


const SETTINGS: SvtSupervisorAgentsSettings = { ...SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS, agentOnlineMs: 15_000, consumerRetryMs: 5_000 }
const STATE_TOPIC = 'svt.test-processing-agent.state'
/** The id of the run of the instance (`SVT_SUPERVISOR_INSTANCE_ID`). */
const INSTANCE = 'ab12cd34'

/** A kafkajs consumer without a broker: it keeps the `eachMessage` of `run` and plays a crash. */
class FakeConsumer extends EventEmitter {

    readonly events = { CRASH: 'consumer.crash' }
    readonly connect = vi.fn(() => Promise.resolve())
    readonly subscribe = vi.fn(() => Promise.resolve())
    readonly disconnect = vi.fn(() => Promise.resolve())
    readonly commitOffsets = vi.fn(() => Promise.resolve())
    runConfig?: ConsumerRunConfig

    constructor(readonly config: Record<string, unknown>) {
        super()
    }

    run(config: ConsumerRunConfig): Promise<void> {
        this.runConfig = config
        return Promise.resolve()
    }

    crash(restart: boolean): void {
        this.emit(this.events.CRASH, { payload: { error: new Error('crashed'), groupId: 'g', restart } })
    }

    /** Delivers a record as kafkajs does. */
    async deliver(value: string | null, key: string | null = null): Promise<void> {
        const message = { key: key === null ? null : Buffer.from(key), value: value === null ? null : Buffer.from(value), offset: '5' }
        await this.runConfig!.eachMessage!({ message } as never)
    }

}

const lines = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map(([line]) => String(line))

/** A record of the state topic with this value. */
function record(value: string | null, key: string | null = '1'): Pick<KafkaMessage, 'value' | 'key' | 'offset'> {
    return { key: key === null ? null : Buffer.from(key), value: value === null ? null : Buffer.from(value), offset: '7' }
}

describe('SvtSupervisorAgents', () => {

    let consumers: FakeConsumer[]
    let clientIds: string[]
    let agents: SvtSupervisorAgents
    let log: MockInstance<Logger['log']>
    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
        consumers = []
        clientIds = []
        const factory = {
            create: (suffix: string) => {
                clientIds.push(`svt-supervisor${suffix}`)
                return {
                    consumer: (config: Record<string, unknown>) => {
                        const consumer = new FakeConsumer(config)
                        consumers.push(consumer)
                        return consumer
                    },
                }
            },
        } as unknown as SvtSupervisorKafkaFactory
        agents = new SvtSupervisorAgents(factory, SETTINGS, INSTANCE)
        log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    })

    afterEach(async () => {
        await agents.stop()
        for (const consumer of consumers) {
            expect(consumer.commitOffsets).not.toHaveBeenCalled()
        }
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    describe('the store', () => {

        it('keeps the state of an agent with the time it came, online, and tells the listeners of onState', () => {
            vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
            vi.setSystemTime(new Date('2026-12-13T10:00:01.000Z'))
            const heard: SvtSupervisorAgent[] = []
            agents.onState((agent) => heard.push(agent))

            const kept = agents.store(fakeAgentState(1))

            const expected = { testSetupId: 1, state: fakeAgentState(1), receivedAt: '2026-12-13T10:00:01.000Z', online: true }
            expect(kept).toEqual(expected)
            expect(heard).toEqual([expected])
            expect(agents.list()).toEqual([expected])
            expect(agents.agent(1)).toEqual(expected)
            expect(agents.agent(2)).toBeUndefined()
            expect(lines(log)).toContain('The agent of test setup 1 is seen')
        })

        it('tells the listeners of onState what it knew before: nothing first, then the last state and whether it was online', () => {
            vi.useFakeTimers()
            const heard: [number | null, boolean | null][] = []
            agents.onState((agent, previous) => heard.push([previous?.state.current?.testId ?? null, previous?.online ?? null]))

            agents.store(fakeAgentState(1, { current: fakeCurrentTest(33) }))
            agents.store(fakeAgentState(1, { seq: 2 }))
            vi.advanceTimersByTime(15_000)
            agents.store(fakeAgentState(1, { seq: 3 }))

            expect(heard).toEqual([[null, null], [33, true], [null, false]])
        })

        it('drops an older state of the same run of the agent, and takes the next one', () => {
            const listener = vi.fn()
            agents.onState(listener)
            agents.store(fakeAgentState(1, { seq: 5 }))

            expect(agents.store(fakeAgentState(1, { seq: 4, current: fakeCurrentTest(9) }))).toBeNull()
            expect(agents.agent(1)?.state.seq).toBe(5)
            expect(agents.store(fakeAgentState(1, { seq: 6 }))?.state.seq).toBe(6)
            expect(listener).toHaveBeenCalledTimes(2)
        })

        it('takes the first state of a new run of the agent, whatever its seq', () => {
            agents.store(fakeAgentState(1, { seq: 50 }))

            const restarted = fakeAgentState(1, { seq: 1, agent: { version: '0.1.0', startedAt: '2026-12-13T11:00:00.000Z' } })

            expect(agents.store(restarted)?.state.seq).toBe(1)
            expect(agents.agent(1)?.state.agent.startedAt).toBe('2026-12-13T11:00:00.000Z')
        })

        it('lists the setups sorted by id, as copies', () => {
            agents.store(fakeAgentState(3))
            agents.store(fakeAgentState(1))
            agents.store(fakeAgentState(2))

            const list = agents.list()
            list[0].state.seq = 99

            expect(list.map(({ testSetupId }) => testSetupId)).toEqual([1, 2, 3])
            expect(agents.agent(1)?.state.seq).toBe(1)
        })

        it('goes on telling the other listeners when one of them throws', () => {
            const second = vi.fn()
            agents.onState(() => {
                throw new Error('listener broke')
            })
            agents.onState(second)

            agents.store(fakeAgentState(1))

            expect(second).toHaveBeenCalledTimes(1)
        })

    })

    describe('online and offline', () => {

        beforeEach(() => {
            vi.useFakeTimers()
        })

        it('marks each setup offline 15 s after its last state, by its own timer: a state of B does not touch the timer of A', () => {
            const offline: number[] = []
            agents.onOffline((agent) => offline.push(agent.testSetupId))

            agents.store(fakeAgentState(1))
            vi.advanceTimersByTime(10_000)
            agents.store(fakeAgentState(2))
            vi.advanceTimersByTime(2_000)
            agents.store(fakeAgentState(2, { seq: 2 }))

            vi.advanceTimersByTime(2_999)
            expect(offline).toEqual([])
            expect(agents.agent(1)?.online).toBe(true)

            vi.advanceTimersByTime(1)
            expect(offline).toEqual([1])
            expect(agents.agent(1)?.online).toBe(false)
            expect(agents.agent(2)?.online).toBe(true)

            vi.advanceTimersByTime(11_999)
            expect(offline).toEqual([1])
            vi.advanceTimersByTime(1)
            expect(offline).toEqual([1, 2])
            expect(agents.list().map(({ online }) => online)).toEqual([false, false])
            expect(lines(warn)).toContain('The agent of test setup 1 sent no state for 15 s: it is offline')
        })

        it('starts the 15 s again with every state of the setup, and says once that it is online again', () => {
            const offline = vi.fn()
            agents.onOffline(offline)
            agents.store(fakeAgentState(1))
            for (let seq = 2; seq <= 5; seq++) {
                vi.advanceTimersByTime(5_000)
                agents.store(fakeAgentState(1, { seq }))
            }
            vi.advanceTimersByTime(14_999)
            expect(offline).not.toHaveBeenCalled()

            vi.advanceTimersByTime(1)
            expect(offline).toHaveBeenCalledTimes(1)
            vi.advanceTimersByTime(60_000)
            expect(offline).toHaveBeenCalledTimes(1)

            agents.store(fakeAgentState(1, { seq: 6 }))
            expect(agents.agent(1)?.online).toBe(true)
            expect(lines(log)).toContain('The agent of test setup 1 is online again')
        })

        it('does not start the 15 s again with a state that it drops', () => {
            const offline = vi.fn()
            agents.onOffline(offline)
            agents.store(fakeAgentState(1, { seq: 5 }))
            vi.advanceTimersByTime(10_000)

            agents.store(fakeAgentState(1, { seq: 4 }))
            vi.advanceTimersByTime(5_000)

            expect(offline).toHaveBeenCalledTimes(1)
        })

        it('takes a spec\'s own time', async () => {
            const quick = new SvtSupervisorAgents({ create: () => ({}) } as unknown as SvtSupervisorKafkaFactory, {
                ...SETTINGS,
                agentOnlineMs: 1000,
                consumerRetryMs: 100,
            }, INSTANCE)
            quick.store(fakeAgentState(1))
            vi.advanceTimersByTime(1000)

            expect(quick.agent(1)?.online).toBe(false)
            await quick.stop()
        })

        it('marks nothing offline after its stop: the timers are cleared, and the store stays', async () => {
            const offline = vi.fn()
            agents.onOffline(offline)
            agents.store(fakeAgentState(1))

            await agents.stop()
            vi.advanceTimersByTime(60_000)

            expect(offline).not.toHaveBeenCalled()
            expect(agents.agent(1)?.online).toBe(true)
        })

    })

    describe('a record of the state topic', () => {

        it('keeps the state of a TestSetupState event', () => {
            const state = fakeAgentState(4, { current: fakeCurrentTest(33) })

            expect(agents.receive(record(fakeAgentStateEvent(state), '4'))).toMatchObject({ testSetupId: 4, state })
        })

        it('logs and drops a record that is no state event of the contract, and never prints a raw key', () => {
            const state = fakeAgentState(1)
            const cases: [string | null, string | null][] = [
                ['not json', '1'],
                [null, '1'],
                [JSON.stringify({ type: 'WpMachineState', data: { state } }), '1'],
                [JSON.stringify({ type: 'TestSetupState', data: {} }), '1'],
                [JSON.stringify({ type: 'TestSetupState', data: { state: { ...state, testSetupId: '1' } } }), '1'],
                [JSON.stringify({ type: 'TestSetupState', data: { state: { ...state, testSetupId: 0 } } }), '0'],
                [JSON.stringify({ type: 'TestSetupState', data: { state: { ...state, seq: 1.5 } } }), '1'],
                [JSON.stringify({ type: 'TestSetupState', data: { state: { ...state, agent: null } } }), '1'],
                [JSON.stringify({ type: 'TestSetupState', data: { state: { ...state, current: { testId: 'x' } } } }), '1'],
                [JSON.stringify([1]), null],
                ['"text"', 'a\nFAKE LINE'],
            ]
            for (const [value, key] of cases) {
                warn.mockClear()
                expect(agents.receive(record(value, key)), String(value)).toBeNull()
                expect(lines(warn), String(value)).toEqual([
                    `A record of ${STATE_TOPIC} at offset 7 (key ${key === null ? 'none' : key.includes('\n') ? '<invalid key>' : key}) `
                    + 'is no state event of the contract: dropped',
                ])
            }
            expect(agents.list()).toEqual([])
        })

    })

    describe('the consumer', () => {

        it('reads the state topic from the end, in the group of the run of the instance, with fetches of at most 1 s, never '
            + 'commits, and keeps what it reads', async () => {
            agents.start()
            await vi.waitFor(() => expect(consumers[0]?.runConfig).toBeDefined())
            const [consumer] = consumers

            expect(clientIds).toEqual(['svt-supervisor-agents'])
            expect(consumer.config).toEqual({ groupId: 'svt-supervisor.agents-state.ab12cd34', maxWaitTimeInMs: 1000 })
            expect(agents.consumerGroupId).toBe('svt-supervisor.agents-state.ab12cd34')
            expect(consumer.subscribe).toHaveBeenCalledWith({ topics: [STATE_TOPIC], fromBeginning: false })
            expect(consumer.runConfig?.autoCommit).toBe(false)

            await consumer.deliver(fakeAgentStateEvent(fakeAgentState(2)), '2')
            expect(agents.agent(2)?.online).toBe(true)
        })

        it('has the group of the run of its instance: another run, another group', () => {
            const other = new SvtSupervisorAgents({} as SvtSupervisorKafkaFactory, SETTINGS, newSvtSupervisorInstanceId())

            expect(other.consumerGroupId).toMatch(/^svt-supervisor\.agents-state\.[0-9a-f]{8}$/)
            expect(other.consumerGroupId).not.toBe(agents.consumerGroupId)
        })

        it('never lets an error out of eachMessage', async () => {
            agents.start()
            await vi.waitFor(() => expect(consumers[0]?.runConfig).toBeDefined())
            agents.onState(() => {
                throw new Error('listener broke')
            })

            await expect(consumers[0].deliver(fakeAgentStateEvent(fakeAgentState(1)))).resolves.toBeUndefined()
        })

        it('tries again after a start that failed, and builds a new consumer after a crash that kafkajs does not restart', async () => {
            vi.useFakeTimers()
            let fail = true
            const factory = {
                create: () => ({
                    consumer: (config: Record<string, unknown>) => {
                        const consumer = new FakeConsumer(config)
                        if (fail) {
                            consumer.connect.mockRejectedValue(new Error('broker away'))
                        }
                        consumers.push(consumer)
                        return consumer
                    },
                }),
            } as unknown as SvtSupervisorKafkaFactory
            const watched = new SvtSupervisorAgents(factory, SETTINGS, INSTANCE)
            watched.start()
            await vi.advanceTimersByTimeAsync(0)
            expect(consumers).toHaveLength(1)
            expect(consumers[0].disconnect).toHaveBeenCalled()
            expect(lines(warn)).toEqual([expect.stringContaining('The consumer of the states of the agents could not start (broker away)')])

            fail = false
            await vi.advanceTimersByTimeAsync(5_000)
            expect(consumers).toHaveLength(2)
            expect(consumers[1].runConfig).toBeDefined()

            consumers[1].crash(true)
            await vi.advanceTimersByTimeAsync(10_000)
            expect(consumers).toHaveLength(2)

            consumers[1].crash(false)
            await vi.advanceTimersByTimeAsync(4_900)
            expect(consumers[1].disconnect).toHaveBeenCalled()
            expect(consumers).toHaveLength(2)
            await vi.advanceTimersByTimeAsync(200)
            expect(consumers).toHaveLength(3)
            expect(consumers[2].config).toEqual({ groupId: watched.consumerGroupId, maxWaitTimeInMs: 1000 })

            await watched.stop()
            expect(consumers[2].disconnect).toHaveBeenCalled()
        })

        it('leaves its group at the stop, and does not connect again', async () => {
            vi.useFakeTimers()
            agents.start()
            await vi.advanceTimersByTimeAsync(0)

            await agents.stop()
            await vi.advanceTimersByTimeAsync(60_000)

            expect(consumers).toHaveLength(1)
            expect(consumers[0].disconnect).toHaveBeenCalledTimes(1)
        })

    })

})

describe('the state of an agent as the Supervisor reads it', () => {

    it('takes the state of the contract, also with a current test and a last one', () => {
        expect(readSvtSupervisorAgentState(fakeAgentState(1))).toEqual(fakeAgentState(1))
        expect(readSvtSupervisorAgentState(fakeAgentState(2147483647, { current: fakeCurrentTest(1) }))).not.toBeNull()
        expect(readSvtSupervisorAgentState(fakeAgentState(1, { last: fakeLastTest(2147483647) }))).not.toBeNull()
    })

    it('refuses a current or a last test without an integer test id (#486 follows the test in both)', () => {
        for (const test of [{ testId: 'x' }, { testId: 0 }, {}, [], 'test']) {
            for (const key of ['current', 'last']) {
                expect(readSvtSupervisorAgentState({ ...fakeAgentState(1), [key]: test }), `${key} ${JSON.stringify(test)}`).toBeNull()
            }
        }
        const { last: _last, ...withoutLast } = fakeAgentState(1)
        expect(readSvtSupervisorAgentState(withoutLast)).toBeNull()
    })

    it('is older only in the same run of the agent with a lower seq', () => {
        const kept = fakeAgentState(1, { seq: 5 })
        const otherRun = { version: '0.1.0', startedAt: '2026-12-13T11:00:00.000Z' }

        expect(isOlderSvtSupervisorAgentState(fakeAgentState(1, { seq: 4 }), kept)).toBe(true)
        expect(isOlderSvtSupervisorAgentState(fakeAgentState(1, { seq: 5 }), kept)).toBe(false)
        expect(isOlderSvtSupervisorAgentState(fakeAgentState(1, { seq: 6 }), kept)).toBe(false)
        expect(isOlderSvtSupervisorAgentState(fakeAgentState(1, { seq: 1, agent: otherRun }), kept)).toBe(false)
    })

})
