// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'
import { svtWpAgentNextPipelineCommandList, SvtWpAgentNextPipelineHarness } from '../commands/pipeline/testing'
import { SvtWpAgentNextReply } from '../dispatch'
import describe_ from '../mock/data/wptool-describe.json'
import { toolSuccess } from '../tool/testing'

import { SvtWpAgentNextHeartbeatTopic } from './svt-wp-agent-next-heartbeat-consumer.service'
import { SvtWpAgentNextHeartbeatPort, SvtWpAgentNextOldAgentGuard } from './svt-wp-agent-next-old-agent-guard.service'
import { SvtWpAgentNextOldAgentHeartbeat } from './svt-wp-agent-next-old-agent.models'


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const MACHINE = SvtWpAgentNextPipelineHarness.MACHINE

/** The consumer of heartbeats without a broker: the spec sets what it knows and plays the heartbeats. */
class FakeHeartbeats implements SvtWpAgentNextHeartbeatPort {

    topic: SvtWpAgentNextHeartbeatTopic = 'present'
    listeningSince: number | null = null
    readonly start = vi.fn()
    readonly stop = vi.fn(() => Promise.resolve())
    private readonly listeners: ((heartbeat: SvtWpAgentNextOldAgentHeartbeat) => void)[] = []

    onHeartbeat(listener: (heartbeat: SvtWpAgentNextOldAgentHeartbeat) => void): () => void {
        this.listeners.push(listener)
        return () => undefined
    }

    beat(waferAgentName: unknown = `${MACHINE}_DEV`, wpMachineId: unknown = null): void {
        for (const listener of this.listeners) {
            listener({ waferAgentName, wpMachineId })
        }
    }

    /** In its group for `ms` already. */
    listening(ms = 6000): void {
        this.listeningSince = Date.now() - ms
    }

}

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

describe('SvtWpAgentNextOldAgentGuard', () => {

    let harness: SvtWpAgentNextPipelineHarness
    let heartbeats: FakeHeartbeats
    let guard: SvtWpAgentNextOldAgentGuard
    /** How many real changes of the state there were: each one is a state event. */
    let changes: number

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    beforeEach(() => {
        harness = new SvtWpAgentNextPipelineHarness(LIST)
        heartbeats = new FakeHeartbeats()
        const configService = new ConfigService(harness.config) as ConfigService<SvtWpAgentNextConfig, true>
        guard = new SvtWpAgentNextOldAgentGuard(configService, harness.state, harness.requirements, harness.instance, heartbeats)
        guard.onModuleInit()
        changes = 0
        harness.state.onChange(() => {
            changes += 1
        })
    })

    afterEach(() => {
        guard.onApplicationShutdown()
        harness.instance.onApplicationShutdown()
        expect(harness.problems).toEqual([])
        vi.useRealTimers()
    })

    describe('the state', () => {

        it('oldAgent.active turns true with a heartbeat and false 10 s after the last one, each with one state event', () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'))

            heartbeats.beat()
            expect(harness.state.current.oldAgent).toEqual({ active: true, seenAt: '2026-12-01T10:00:00.000Z' })
            expect(changes).toBe(1)

            // The heartbeats every 2 s: seenAt follows, with no event of its own.
            for (let beat = 0; beat < 4; beat += 1) {
                vi.advanceTimersByTime(2000)
                heartbeats.beat()
            }
            expect(harness.state.current.oldAgent).toEqual({ active: true, seenAt: '2026-12-01T10:00:08.000Z' })
            expect(changes).toBe(1)

            vi.advanceTimersByTime(9999)
            expect(harness.state.current.oldAgent.active).toBe(true)
            vi.advanceTimersByTime(1)
            expect(harness.state.current.oldAgent).toEqual({ active: false, seenAt: '2026-12-01T10:00:08.000Z' })
            expect(changes).toBe(2)
        })

        it('counts only the heartbeats of this machine: by the id of its record, or by its name', () => {
            heartbeats.beat('WPOTHER', 9)
            heartbeats.beat('WPOTHER_DEV', null)
            expect(harness.state.current.oldAgent.active).toBe(false)

            // The record of the harness has the id 1 once the DB was read.
            harness.state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
            heartbeats.beat('ANOTHER NAME', 1)
            expect(harness.state.current.oldAgent.active).toBe(true)
        })

        it('starts the consumer of heartbeats when the instance becomes active, and stops it when it gives the machine up', () => {
            vi.useFakeTimers()
            harness.instance.left()
            harness.instance.assigned([0])
            expect(heartbeats.start).toHaveBeenCalledTimes(1)
            expect(heartbeats.stop).not.toHaveBeenCalled()

            // A restart of the consumer of requests that comes back within 30 s: it keeps listening.
            harness.instance.left()
            vi.advanceTimersByTime(29_000)
            expect(heartbeats.stop).not.toHaveBeenCalled()

            vi.advanceTimersByTime(1000)
            expect(heartbeats.stop).toHaveBeenCalledTimes(1)
        })

    })

    describe('the check noOldAgent', () => {

        const state = () => harness.state.current

        it('is 409 while an old listener for this machine sent a heartbeat in the last 10 s, also while the topic is missing', () => {
            vi.useFakeTimers()
            heartbeats.listening()
            heartbeats.beat()
            vi.advanceTimersByTime(3400)

            heartbeats.topic = 'missing'
            const refusal = guard.check(state())
            expect(refusal).toMatchObject({
                status: 'Conflict',
                message: `An old WPAgent listener runs for ${MACHINE} (heartbeat 3 s ago): stop it first`,
            })
        })

        it('is met while the broker has no topic of heartbeats', () => {
            heartbeats.topic = 'missing'
            heartbeats.listeningSince = null
            expect(guard.check(state())).toBeNull()
        })

        it('is 503 while the consumer has been in its group for less than 6 s, or is not in it', () => {
            heartbeats.listening(1500)
            expect(guard.check(state())).toMatchObject({
                status: 'Unavailable',
                message: 'The agent cannot tell yet whether an old WPAgent runs: try again in 5 s',
            })
            heartbeats.listening(5999)
            expect(guard.check(state())?.message).toBe('The agent cannot tell yet whether an old WPAgent runs: try again in 1 s')

            heartbeats.listeningSince = null
            expect(guard.check(state())?.message).toBe('The agent cannot tell yet whether an old WPAgent runs: try again in 6 s')
            heartbeats.topic = 'unknown'
            expect(guard.check(state())?.message).toBe('The agent cannot tell yet whether an old WPAgent runs: try again in 6 s')
        })

        it('is met after 6 s in the group without a heartbeat for this machine, and 10 s after the last one', () => {
            vi.useFakeTimers()
            heartbeats.listening(6000)
            expect(guard.check(state())).toBeNull()

            heartbeats.beat()
            expect(guard.check(state())?.status).toBe('Conflict')
            vi.advanceTimersByTime(10_000)
            expect(guard.check(state())).toBeNull()
        })

    })

    describe('the commands', () => {

        beforeEach(() => {
            harness.tool.answer = (command) => toolSuccess({ message: `${command} done` })
        })

        it('refuses Initialize and a command that changes the machine with every row of the table; ShowStatus is not touched', async () => {
            harness.connect()

            // An old listener runs: 409.
            heartbeats.listening()
            heartbeats.beat()
            const running = `An old WPAgent listener runs for ${MACHINE} (heartbeat 0 s ago): stop it first`
            expect(failure(await harness.send({ command: 'Initialize' }))).toEqual({ status: 'Conflict', code: 409, message: running })
            expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toEqual({ status: 'Conflict', code: 409, message: running })
            expect(harness.tool.requests).toEqual([])
            expect((await harness.send({ command: 'ShowStatus' })).status).toBe('Success')
            expect((await harness.send({ command: 'GetChuckXY' })).status).toBe('Success')
            expect(harness.tool.commands).toEqual(['ShowStatus', 'GetChuckXY'])
            expect(harness.slot.held).toBe(false)

            // It cannot tell yet: 503.
            harness.state.update({ oldAgent: { active: false, seenAt: harness.state.current.oldAgent.seenAt } })
            heartbeats.listening(2000)
            const notYet = 'The agent cannot tell yet whether an old WPAgent runs: try again in 4 s'
            expect(failure(await harness.send({ command: 'Initialize' }))).toEqual({ status: 'Unavailable', code: 503, message: notYet })
            expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toEqual({ status: 'Unavailable', code: 503, message: notYet })
            expect(harness.tool.commands).toEqual(['ShowStatus', 'GetChuckXY'])

            // The topic does not exist: met.
            heartbeats.topic = 'missing'
            heartbeats.listeningSince = null
            expect((await harness.send({ command: 'MoveChuckWide' })).status).toBe('Success')

            // In the group for 6 s, no heartbeat: met.
            heartbeats.topic = 'present'
            heartbeats.listening()
            expect((await harness.send({ command: 'Initialize' })).status).toBe('Success')
            expect(harness.tool.commands).toEqual(['ShowStatus', 'GetChuckXY', 'MoveChuckWide', 'Initialize'])
        })

        it('comes after machineRecord for Initialize and before connected for a tool command', async () => {
            heartbeats.listening()
            heartbeats.beat()

            // Initialize: the read of the record comes first.
            harness.db.setMachine(MACHINE, null)
            expect(failure(await harness.send({ command: 'Initialize' }))).toMatchObject({ code: 404 })
            // Not connected: the old agent is the reply, not "Not connected" (the read of no record ended the session).
            harness.holdSession()
            expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toMatchObject({ code: 409 })
            expect(harness.tool.requests).toEqual([])
        })

    })

})
