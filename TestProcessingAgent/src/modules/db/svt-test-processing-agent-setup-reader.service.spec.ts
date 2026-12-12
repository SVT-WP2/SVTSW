// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'
import { EpicTestProcessingState } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig } from '../../config'
import { shapeOfState, shapeOfStateEvent } from '../contract'
import { SvtTestProcessingAgentInstanceService, SvtTestProcessingAgentKafkaProducer } from '../kafka'
import { SvtTestProcessingAgentStatePublisher, SvtTestProcessingAgentStateService } from '../state'

import { stateOfTestSetups, SvtTestProcessingAgentSetupReader } from './svt-test-processing-agent-setup-reader.service'
import { dbReply, fakeTestSetup, SvtTestProcessingAgentFakeDbClient } from './testing'


const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, version: '0.1.0', stateIntervalMs: 5000, setupReadMs: 30_000 }
const configService = {
    get: (key: keyof SvtTestProcessingAgentConfig) => config[key],
} as unknown as ConfigService<SvtTestProcessingAgentConfig, true>
const REPLY = 'GetAllSvtTestSetupsReply'

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('stateOfTestSetups', () => {

    const at = '2026-12-12T10:00:00.000Z'
    const page = (items: unknown) => dbReply(REPLY, EpicKafkaReplyStatus.Success, { items, totalCount: 1 })

    it('maps the row of the setup: the DB answered, the setup is found with its name, location and the time of the read', () => {
        expect(stateOfTestSetups(page([fakeTestSetup({ id: 6 }), fakeTestSetup()]), 7, at)).toEqual({
            db: { reachable: true, checkedAt: at, lastError: null },
            setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: at },
        })
    })

    it('keeps an empty name as the DB has it', () => {
        expect(stateOfTestSetups(page([fakeTestSetup({ name: '' })]), 7, at)?.setup).toMatchObject({ found: true, name: '' })
    })

    it('maps a row without a name, or without a location (the DB allows NULL in both): found, with the null', () => {
        const db = { reachable: true, checkedAt: at, lastError: null }
        expect(stateOfTestSetups(page([fakeTestSetup({ name: null })]), 7, at)).toEqual({
            db,
            setup: { found: true, name: null, generalLocation: 'CERN', readAt: at },
        })
        expect(stateOfTestSetups(page([fakeTestSetup({ generalLocation: null })]), 7, at)).toEqual({
            db,
            setup: { found: true, name: 'Dummy bench 1', generalLocation: null, readAt: at },
        })
        expect(stateOfTestSetups(page([fakeTestSetup({ name: null, generalLocation: null })]), 7, at)).toEqual({
            db,
            setup: { found: true, name: null, generalLocation: null, readAt: at },
        })
    })

    it('maps a list without the setup: the DB answered, and the setup is not found', () => {
        expect(stateOfTestSetups(page([fakeTestSetup({ id: 8 })]), 7, at)).toEqual({
            db: { reachable: true, checkedAt: at, lastError: null },
            setup: { found: false, name: null, generalLocation: null, readAt: at },
        })
    })

    it('maps any other status to db.reachable false with the reason, and leaves the setup out', () => {
        expect(stateOfTestSetups(dbReply(REPLY, EpicKafkaReplyStatus.UnexpectedError, null, 'The DB does not answer'), 7, at)).toEqual({
            db: { reachable: false, checkedAt: at, lastError: 'The DB agent answered UnexpectedError: The DB does not answer' },
        })
        expect(stateOfTestSetups(dbReply(REPLY, EpicKafkaReplyStatus.BadRequest, null), 7, at)).toEqual({
            db: { reachable: false, checkedAt: at, lastError: 'The DB agent answered BadRequest' },
        })
    })

    it('does not read a Success without a list, or with a row of the setup that is not a test setup', () => {
        expect(stateOfTestSetups(dbReply(REPLY, EpicKafkaReplyStatus.Success, null), 7, at)).toBeNull()
        expect(stateOfTestSetups(page('none'), 7, at)).toBeNull()
        expect(stateOfTestSetups(page([{ id: 7, name: 5, generalLocation: 'CERN' }]), 7, at)).toBeNull()
        expect(stateOfTestSetups(page([{ id: 7, name: 'x', generalLocation: false }]), 7, at)).toBeNull()
        expect(stateOfTestSetups(page([{ id: 7, name: 'x' }]), 7, at)).toBeNull()
        expect(stateOfTestSetups(page([{ id: 7, generalLocation: 'CERN' }]), 7, at)).toBeNull()
    })

})

describe('SvtTestProcessingAgentSetupReader', () => {

    let db: SvtTestProcessingAgentFakeDbClient
    let sent: ProducerRecord[]
    let instance: SvtTestProcessingAgentInstanceService
    let state: SvtTestProcessingAgentStateService
    let publisher: SvtTestProcessingAgentStatePublisher
    let reader: SvtTestProcessingAgentSetupReader
    let warn: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
        db = new SvtTestProcessingAgentFakeDbClient()
        db.setSetup(fakeTestSetup())
        sent = []
        const send = vi.fn((record: ProducerRecord) => (sent.push(record), Promise.resolve()))
        const producer = { send } as unknown as SvtTestProcessingAgentKafkaProducer
        instance = new SvtTestProcessingAgentInstanceService(configService)
        state = new SvtTestProcessingAgentStateService(configService)
        publisher = new SvtTestProcessingAgentStatePublisher(configService, state, producer, instance)
        reader = new SvtTestProcessingAgentSetupReader(configService, db, state, instance)
        reader.onModuleInit()
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        reader.stop()
        publisher.stop()
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** The states of the events so far; each event, and the state of this moment, checked against the contract. */
    function events(): EpicTestProcessingState[] {
        type Event = { type: string; data: { state: EpicTestProcessingState } }
        const values = sent.map((record) => JSON.parse(String(record.messages[0].value)) as Event)
        for (const value of values) {
            expect(shapeOfStateEvent.problems(value, 'event')).toEqual([])
        }
        expect(shapeOfState.problems(state.snapshot(), 'state')).toEqual([])
        return values.map((value) => value.data.state)
    }

    const READ = { type: 'GetAllSvtTestSetups', data: { filter: { ids: [7] } }, options: {} }

    it('reads nothing and sends nothing while standby; reads its setup, with no header, and publishes once it is active', async () => {
        instance.assigned([])
        reader.readIfActive()
        await flush()
        expect(db.requests).toEqual([])
        expect(sent).toEqual([])

        instance.assigned([0])
        await flush()
        await flush()

        expect(db.requests).toEqual([READ])
        expect(state.snapshot()).toMatchObject({
            db: { reachable: true, lastError: null },
            setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN' },
        })
        expect(events().at(-1)).toMatchObject({ db: { reachable: true }, setup: { found: true, name: 'Dummy bench 1' } })
    })

    it('waits for the DB client when it becomes active before the client is ready, and reads once the client is ready', async () => {
        db.ready = false
        instance.assigned([0])
        await flush()
        expect(db.requests).toEqual([])
        expect(state.snapshot().db).toEqual({ reachable: false, checkedAt: null, lastError: null })

        db.ready = true
        await flush()
        await flush()

        expect(db.requests).toEqual([READ])
        expect(state.snapshot()).toMatchObject({ db: { reachable: true }, setup: { found: true } })
        expect(events().at(-1)).toMatchObject({ setup: { found: true } })
    })

    it('reads nothing when the DB client gets ready while the instance is standby', async () => {
        db.ready = false
        instance.assigned([])

        db.ready = true
        await flush()

        expect(db.requests).toEqual([])
    })

    it('reads every SETUP_READ_MS while active, one read at a time, and none after stop', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
        instance.assigned([0])
        await flush()
        reader.start()

        await vi.advanceTimersByTimeAsync(60_000)
        expect(db.requests).toHaveLength(3)

        db.hang('GetAllSvtTestSetups')
        await vi.advanceTimersByTimeAsync(90_000)
        expect(db.requests).toHaveLength(4)
        expect(reader.isReading).toBe(true)

        db.answerByRules('GetAllSvtTestSetups')
        reader.stop()
        await vi.advanceTimersByTimeAsync(90_000)
        expect(db.requests).toHaveLength(4)
    })

    it('shows a setup that is not in the DB as not found, and says so in the log about once a minute', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        db.removeSetup(7)
        instance.assigned([0])
        await flush()
        reader.start()

        expect(state.snapshot().setup).toEqual({ found: false, name: null, generalLocation: null, readAt: expect.any(String) as string })
        await vi.advanceTimersByTimeAsync(30_000)
        const said = () => warn.mock.calls.filter((call: unknown[]) => String(call[0]).startsWith('The DB has no test setup 7')).length
        expect(said()).toBe(1)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(said()).toBe(2)
        expect(db.requests).toHaveLength(3)
        expect(warn).toHaveBeenCalledWith(
            'The DB has no test setup 7: this instance runs, and runs no test until the setup is in the DB. '
            + 'Check SVT_TEST_PROCESSING_AGENT_SETUP_ID.',
        )
        events()
    })

    it('says it again at the read that comes 59 s after the first one, though the first one is not on the beat of the timer', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        db.removeSetup(7)
        const said = () => warn.mock.calls.filter((call: unknown[]) => String(call[0]).startsWith('The DB has no test setup 7')).length
        // The timer runs from the start; the client of the DB agent gets ready 1 s later: its read is the first one.
        db.ready = false
        instance.assigned([0])
        reader.start()
        await vi.advanceTimersByTimeAsync(1000)
        db.ready = true
        await flush()
        expect(said()).toBe(1)

        // The reads of the timer: at 30 s (29 s after the first: not yet) and at 60 s (59 s after it: said again).
        await vi.advanceTimersByTimeAsync(29_000)
        expect(said()).toBe(1)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(said()).toBe(2)
        // 30 s after that: not yet; 60 s after it: again.
        await vi.advanceTimersByTimeAsync(30_000)
        expect(said()).toBe(2)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(said()).toBe(3)
    })

    it('changes nothing and logs nothing for a read that was on its way when the instance gave its setup up', async () => {
        let answer!: (reply: ReturnType<typeof dbReply> | Error) => void
        db.answer('GetAllSvtTestSetups', () => new Promise((resolve, reject) => {
            answer = (reply) => reply instanceof Error ? reject(reply) : resolve(reply)
        }))
        instance.assigned([0])
        await flush()
        expect(reader.isReading).toBe(true)
        const before = state.snapshot()

        // The stop of the agent: the instance gives its setup up, then the reader stops.
        instance.stop()
        reader.stop()
        answer(new Error('The client of the DB agent was closed'))
        await flush()

        expect(state.snapshot()).toEqual({ ...before, sentAt: expect.any(String) as string })
        expect(warn.mock.calls.filter((call: unknown[]) => String(call[0]).startsWith('The read of test setup 7'))).toEqual([])
    })

    it('puts no answer of a read into the state when the instance became standby while it was on its way', async () => {
        let answer!: () => void
        db.answer('GetAllSvtTestSetups', (request) => new Promise((resolve) => {
            answer = () => {
                db.answerByRules('GetAllSvtTestSetups')
                void db.request(request.type, request.data).then(resolve)
            }
        }))
        instance.assigned([0])
        await flush()
        instance.assigned([])

        answer()
        await flush()
        await flush()

        expect(state.snapshot().setup).toEqual({ found: false, name: null, generalLocation: null, readAt: null })
        expect(state.snapshot().db).toEqual({ reachable: false, checkedAt: null, lastError: null })
    })

    it('reads again and shows the answer once the instance is active again after it gave its setup up', async () => {
        instance.assigned([0])
        await flush()
        instance.assigned([])
        instance.assigned([0])
        await flush()
        await flush()

        expect(state.snapshot().setup).toMatchObject({ found: true, name: 'Dummy bench 1' })
        events()
    })

    it('shows a new name with the next read, as a real change', async () => {
        instance.assigned([0])
        await flush()
        await flush()
        db.setSetup(fakeTestSetup({ name: 'Dummy bench 2', generalLocation: 'Prague' }))

        await expect(reader.read()).resolves.toEqual({
            kind: 'found',
            setup: { found: true, name: 'Dummy bench 2', generalLocation: 'Prague', readAt: expect.any(String) as string },
        })
        await flush()

        expect(events().at(-1)).toMatchObject({ setup: { name: 'Dummy bench 2', generalLocation: 'Prague' } })
    })

    it('makes no event for a read that found nothing new, but keeps its times for the next event', async () => {
        instance.assigned([0])
        await flush()
        await flush()
        const count = sent.length
        const before = state.snapshot()

        await new Promise((resolve) => setTimeout(resolve, 5))
        await reader.read()
        await flush()

        expect(sent).toHaveLength(count)
        const after = state.snapshot()
        expect(after.setup.readAt).not.toBe(before.setup.readAt)
        expect(after.db.checkedAt).not.toBe(before.db.checkedAt)
    })

    it('keeps the last setup when the DB agent does not answer, and says why in db', async () => {
        instance.assigned([0])
        await flush()
        await flush()
        const setup = state.snapshot().setup

        db.answer('GetAllSvtTestSetups', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
        await expect(reader.read()).resolves.toEqual({
            kind: 'failed',
            reason: 'The DB agent did not answer within 5000 ms',
            answered: false,
        })

        expect(state.snapshot()).toMatchObject({
            db: { reachable: false, lastError: 'The DB agent did not answer within 5000 ms' },
            setup,
        })
        expect(warn).toHaveBeenCalledWith('The read of test setup 7 from the DB failed: The DB agent did not answer within 5000 ms')
    })

    it('keeps the last setup when the DB agent answers another status, or data that the agent cannot read', async () => {
        instance.assigned([0])
        await flush()
        await flush()
        const setup = state.snapshot().setup

        db.answer('GetAllSvtTestSetups', () => dbReply(REPLY, EpicKafkaReplyStatus.UnexpectedError, null, 'Unexpected error'))
        await expect(reader.read()).resolves.toMatchObject({ kind: 'failed', answered: true })
        expect(state.snapshot()).toMatchObject({
            db: { reachable: false, lastError: 'The DB agent answered UnexpectedError: Unexpected error' },
            setup,
        })

        db.answer('GetAllSvtTestSetups', () => dbReply(REPLY, EpicKafkaReplyStatus.Success, { items: null }))
        await expect(reader.read()).resolves.toMatchObject({ kind: 'failed', answered: true })
        expect(state.snapshot()).toMatchObject({
            db: { reachable: false, lastError: 'The DB agent sent data that the agent cannot read' },
            setup,
        })

        db.answerByRules('GetAllSvtTestSetups')
        await reader.read()
        expect(state.snapshot().db).toMatchObject({ reachable: true, lastError: null })
    })

    it('says a found setup in the log once, and again after it was missing', async () => {
        const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        const found = () => log.mock.calls.filter(([line]) => line === 'Test setup 7 is in the DB').length

        await reader.read()
        await reader.read()
        expect(found()).toBe(1)

        db.removeSetup(7)
        await reader.read()
        db.setSetup(fakeTestSetup())
        await reader.read()
        expect(found()).toBe(2)
    })

})
