// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'
import { EpicSvtTestResultStatus, EpicTestProcessingState } from 'svt-ts-types'
import { Mock } from 'vitest'

import { SvtTestProcessingAgentConfig } from '../../config'
import { shapeOfState, shapeOfStateEvent } from '../contract'
import { SvtTestProcessingAgentInstanceService, SvtTestProcessingAgentKafkaProducer } from '../kafka'

import { SvtTestProcessingAgentStatePublisher } from './svt-test-processing-agent-state-publisher.service'
import { SvtTestProcessingAgentStateService } from './svt-test-processing-agent-state.service'


const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, version: '0.1.0', stateIntervalMs: 5000 }
const configService = {
    get: (key: keyof SvtTestProcessingAgentConfig) => config[key],
} as unknown as ConfigService<SvtTestProcessingAgentConfig, true>

const flush = () => new Promise((resolve) => setImmediate(resolve))

const FOUND = { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: '2026-12-12T10:00:00.000Z' }

describe('SvtTestProcessingAgentStateService', () => {

    it('starts with every key of the document, in the order of the contract, and what later tickets fill empty', () => {
        const state = new SvtTestProcessingAgentStateService(configService).snapshot(new Date('2026-12-12T14:00:00.000Z'))

        expect(shapeOfState.problems(state, 'state')).toEqual([])

        expect(Object.keys(state)).toEqual(['testSetupId', 'seq', 'sentAt', 'agent', 'db', 'setup', 'tools', 'current', 'last'])
        expect(state).toEqual({
            testSetupId: 7,
            seq: 0,
            sentAt: '2026-12-12T14:00:00.000Z',
            agent: { version: '0.1.0', startedAt: expect.any(String) as string },
            db: { reachable: false, checkedAt: null, lastError: null },
            setup: { found: false, name: null, generalLocation: null, readAt: null },
            tools: [],
            current: null,
            last: null,
        } satisfies EpicTestProcessingState)
    })

    it('gives seq 0 in GetState before the first event, grows it by one with every event, and GetState makes none', () => {
        const service = new SvtTestProcessingAgentStateService(configService)

        expect(service.snapshot().seq).toBe(0)
        expect(service.seq).toBe(0)
        expect(service.nextEvent().seq).toBe(1)
        expect(service.nextEvent().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.nextEvent().seq).toBe(3)
    })

    it('tells its listeners of a real change only; db.checkedAt and setup.readAt alone are no real change', () => {
        const service = new SvtTestProcessingAgentStateService(configService)
        const listener = vi.fn()
        service.onChange(listener)

        expect(service.update({ db: { reachable: false, checkedAt: null, lastError: null } })).toBe(false)
        expect(service.update({ db: { reachable: false, checkedAt: '2026-12-12T14:00:00.000Z', lastError: null } })).toBe(false)
        expect(listener).not.toHaveBeenCalled()
        expect(service.snapshot().db.checkedAt).toBe('2026-12-12T14:00:00.000Z')

        expect(service.update({ db: { reachable: true, checkedAt: '2026-12-12T14:00:05.000Z', lastError: null }, setup: FOUND })).toBe(true)
        expect(listener).toHaveBeenCalledTimes(1)

        // A read that found the same as before: only the two times change.
        const again = {
            db: { reachable: true, checkedAt: '2026-12-12T14:00:35.000Z', lastError: null },
            setup: { ...FOUND, readAt: '2026-12-12T14:00:35.000Z' },
        }
        expect(service.update(again)).toBe(false)
        expect(listener).toHaveBeenCalledTimes(1)
        const later = '2026-12-12T14:00:35.000Z'
        expect(service.snapshot()).toMatchObject({ db: { checkedAt: later }, setup: { readAt: later } })

        expect(service.update({ setup: { ...FOUND, name: 'Dummy bench 2' } })).toBe(true)
        expect(listener).toHaveBeenCalledTimes(2)
    })

    it('counts a change of any other key as a real change: tools, current, last', () => {
        const service = new SvtTestProcessingAgentStateService(configService)
        const listener = vi.fn()
        service.onChange(listener)

        const finishedAt = '2026-12-12T09:59:00.000Z'
        service.update({ tools: [{ family: 'Dummy', tool: 'dummy-tool', version: '0.1.0', ok: true, error: null, testTypes: [] }] })
        service.update({ last: { testId: 122, resultStatus: EpicSvtTestResultStatus.Success, message: null, finishedAt } })
        service.update({ last: { testId: 122, resultStatus: EpicSvtTestResultStatus.Success, message: null, finishedAt } })

        expect(listener).toHaveBeenCalledTimes(2)
        expect(shapeOfState.problems(service.snapshot(), 'state')).toEqual([])
    })

    it('keeps its document apart from the objects of a change and of a snapshot', () => {
        const service = new SvtTestProcessingAgentStateService(configService)
        const setup = { ...FOUND }
        service.update({ setup })
        setup.name = 'changed'
        service.snapshot().setup.generalLocation = 'elsewhere'

        expect(service.snapshot().setup).toEqual(FOUND)
        expect(service.current.setup).toEqual(FOUND)
    })

    it('goes on telling the other listeners when one of them throws, and logs it', () => {
        const service = new SvtTestProcessingAgentStateService(configService)
        const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        const second = vi.fn()
        service.onChange(() => {
            throw new Error('listener broke')
        })
        service.onChange(second)

        expect(service.update({ setup: FOUND })).toBe(true)
        expect(second).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith('A listener of the state failed', expect.stringContaining('listener broke'))
        error.mockRestore()
    })

})

describe('SvtTestProcessingAgentStatePublisher', () => {

    let sent: ProducerRecord[]
    let send: Mock<(record: ProducerRecord) => Promise<unknown>>
    let instance: SvtTestProcessingAgentInstanceService
    let state: SvtTestProcessingAgentStateService
    let publisher: SvtTestProcessingAgentStatePublisher

    beforeEach(() => {
        sent = []
        send = vi.fn((record: ProducerRecord) => (sent.push(record), Promise.resolve()))
        const producer = { send } as unknown as SvtTestProcessingAgentKafkaProducer
        instance = new SvtTestProcessingAgentInstanceService(configService)
        state = new SvtTestProcessingAgentStateService(configService)
        publisher = new SvtTestProcessingAgentStatePublisher(configService, state, producer, instance)
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        publisher.stop()
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** The records sent so far; the value of each one checked against the contract. */
    function events(): { key: unknown; value: { type: string; data: { state: EpicTestProcessingState } } }[] {
        return sent.map((record) => {
            const value = JSON.parse(String(record.messages[0].value)) as { type: string; data: { state: EpicTestProcessingState } }
            expect(shapeOfStateEvent.problems(value, 'event')).toEqual([])
            return { key: record.messages[0].key, value }
        })
    }

    it('sends one event when the instance becomes active: the setup id as a text as the key, TestSetupState as the type', async () => {
        instance.assigned([0])
        await flush()

        expect(sent.map((record) => record.topic)).toEqual(['svt.test-processing-agent.state'])
        expect(events()[0]).toEqual({
            key: '7',
            value: { type: 'TestSetupState', data: { state: expect.objectContaining({ testSetupId: 7, seq: 1 }) as unknown } },
        })
        expect(Object.keys(JSON.parse(String(sent[0].messages[0].value)) as object)).toEqual(['type', 'data'])
    })

    it('makes one event of all the changes of one turn of the event loop, and none of a change that changes nothing', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ setup: FOUND })
        state.update({ db: { reachable: true, checkedAt: '2026-12-12T10:00:00.000Z', lastError: null } })
        state.update({ setup: FOUND })
        await flush()
        state.update({ setup: FOUND })
        await flush()

        expect(events().map(({ value }) => value.data.state.seq)).toEqual([2])
        expect(events()[0].value.data.state).toMatchObject({ setup: { name: 'Dummy bench 1' }, db: { reachable: true } })
    })

    it('makes no second event for a change that the event of a tick already carried', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ setup: FOUND })
        publisher.publish()
        await flush()

        expect(events().map(({ value }) => [value.data.state.seq, value.data.state.setup.name])).toEqual([[2, 'Dummy bench 1']])
    })

    it('sends nothing while standby, neither a change nor a tick', async () => {
        vi.useFakeTimers()
        instance.assigned([])
        publisher.start()

        state.update({ setup: FOUND })
        await vi.advanceTimersByTimeAsync(20_000)

        expect(sent).toEqual([])
    })

    it('sends an event every interval, changed or not', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        const start = Date.now()
        instance.assigned([0])
        await flush()
        sent.length = 0
        publisher.start()

        await vi.advanceTimersByTimeAsync(15_000)

        expect(events().map(({ value }) => [value.data.state.seq, Date.parse(value.data.state.sentAt) - start])).toEqual([
            [2, 5000],
            [3, 10_000],
            [4, 15_000],
        ])
    })

    it('sends one event at a time, and after it one more with the document of that moment', async () => {
        let release!: () => void
        send.mockImplementationOnce((record) => {
            sent.push(record)
            return new Promise((resolve) => {
                release = () => resolve([])
            })
        })
        instance.assigned([0])
        await flush()
        state.update({ setup: FOUND })
        await flush()
        state.update({ setup: { ...FOUND, name: 'Dummy bench 2' } })
        await flush()
        expect(sent).toHaveLength(1)

        release()
        await flush()

        const seqAndName = events().map(({ value }) => [value.data.state.seq, value.data.state.setup.name])
        expect(seqAndName).toEqual([[1, null], [2, 'Dummy bench 2']])
    })

    it('drops an event that cannot be sent, says so once, and sends the next one', async () => {
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        send.mockRejectedValueOnce(new Error('broker away')).mockRejectedValueOnce(new Error('broker away'))
        instance.assigned([0])
        await flush()
        publisher.publish()
        await flush()
        publisher.publish()
        await flush()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledTimes(3)
        expect(events().map(({ value }) => value.data.state.seq)).toEqual([3])
    })

})
