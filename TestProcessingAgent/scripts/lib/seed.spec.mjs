import { afterEach, describe, expect, it, vi } from 'vitest'

import { ScriptArgumentsError } from './arguments.mjs'
import { DB_AGENT_REQUEST_TOPIC, ScriptKafkaError } from './kafka.mjs'
import { DB_AGENT_TOPICS, dbAgent, made, runSeed, SeedError } from './seed.mjs'


/** A ScriptKafka without a broker: `answer(message)` is the reply of the DB agent. */
function fakeKafka(answer) {
    const kafka = {
        requests: [],
        closed: false,
        request: async (topic, message, options) => {
            kafka.requests.push({ topic, message, options })
            return answer(message)
        },
        close: async () => {
            kafka.closed = true
        },
    }
    return kafka
}

const SUCCESS = (data) => ({ type: 'Reply', status: 'Success', data, error: { code: 0, message: '' } })

describe('the client of the DB agent', () => {

    it('sends { type, data } to the request topic of the DB agent with the user and the wait, and gives the data of a Success', async () => {
        const kafka = fakeKafka(() => SUCCESS({ items: [], totalCount: 0 }))
        const db = dbAgent(kafka, { timeoutMs: 7000 })
        expect(await db('GetAllSvtTestSetups', {})).toEqual({ items: [], totalCount: 0 })
        expect(await db('CreateSvtTest', { create: { dutId: 1 } }, 2)).toEqual({ items: [], totalCount: 0 })
        expect(kafka.requests.map(({ topic, message, options }) => [topic, message, options.userId, options.timeoutMs])).toEqual([
            [DB_AGENT_REQUEST_TOPIC, { type: 'GetAllSvtTestSetups', data: {} }, null, 7000],
            [DB_AGENT_REQUEST_TOPIC, { type: 'CreateSvtTest', data: { create: { dutId: 1 } } }, 2, 7000],
        ])
        expect(kafka.requests[0].options.noReply).toBe('the DB agent does not answer: start the DB agent (Dev/README.md), and check --broker')
    })

    it('turns a refusal into a SeedError that quotes it', async () => {
        const db = dbAgent(fakeKafka(() => ({ status: 'BadRequest', data: null, error: { code: -1, message: 'Test setup 9 does not exist' } })), {
            timeoutMs: 1000,
        })
        await expect(db('CreateSvtTestSetupConfig', {})).rejects.toThrow(
            new SeedError('The DB agent refused CreateSvtTestSetupConfig (BadRequest: Test setup 9 does not exist)'),
        )
        await expect(db('CreateSvtTestSetupConfig', {})).rejects.toBeInstanceOf(SeedError)
    })

    it('says created or found', () => {
        expect([made(true), made(false)]).toEqual(['created', 'found'])
    })

})

describe('the run of a seed script', () => {

    afterEach(() => {
        vi.restoreAllMocks()
    })

    /** runSeed with spies on the console: its exit code, what it printed, the fake broker. */
    async function run(argv, { parse = () => ({ help: false, brokers: ['192.0.2.10:9085'], timeoutMs: 1000, json: argv.includes('--json') }),
        prepare = () => 'prepared', seed = async () => ({ ids: [1] }), answer = () => SUCCESS({}) } = {}) {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const kafka = fakeKafka(answer)
        const connect = vi.fn(async () => kafka)
        const print = vi.fn()
        const code = await runSeed(argv, { parse, help: 'the help', prepare, seed, print, connect })
        const printed = { log: log.mock.calls.map((call) => call.join(' ')), error: error.mock.calls.map((call) => call.join(' ')) }
        vi.restoreAllMocks()
        return { code, ...printed, kafka, connect, print }
    }

    it('connects to the topics of the DB agent, seeds with the client of the DB agent, prints, and closes', async () => {
        let seen
        const done = await run([], {
            seed: async (db, options, prepared) => {
                seen = { prepared, data: await db('GetAllSvtTestTypes', {}) }
                return { made: 'everything' }
            },
            answer: () => SUCCESS({ items: [] }),
        })
        expect(done.code).toBe(0)
        expect(done.connect).toHaveBeenCalledWith(['192.0.2.10:9085'], DB_AGENT_TOPICS)
        expect(DB_AGENT_TOPICS.map((topic) => topic.topic)).toEqual(['svt.db-agent.request', 'svt.db-agent.request.reply'])
        expect(seen).toEqual({ prepared: 'prepared', data: { items: [] } })
        expect(done.print).toHaveBeenCalledWith({ made: 'everything' })
        expect(done.kafka.closed).toBe(true)
    })

    it('prints the result as JSON with --json', async () => {
        const done = await run(['--json'])
        expect(done.code).toBe(0)
        expect(done.print).not.toHaveBeenCalled()
        expect(JSON.parse(done.log.join('\n'))).toEqual({ ids: [1] })
    })

    it('ends with 2 for a wrong command line and 0 for --help, without the broker', async () => {
        const wrong = await run(['--x'], { parse: () => { throw new ScriptArgumentsError('Unknown option \'--x\'') } })
        expect([wrong.code, wrong.error]).toEqual([2, ['Unknown option \'--x\'']])
        const help = await run(['-h'], { parse: () => ({ help: true }) })
        expect([help.code, help.log]).toEqual([0, ['the help']])
        expect(wrong.connect).not.toHaveBeenCalled()
        expect(help.connect).not.toHaveBeenCalled()
    })

    it('ends with 1 before it connects when a file cannot be used', async () => {
        const done = await run([], { prepare: () => { throw new SeedError('The catalogue x cannot be read') } })
        expect([done.code, done.error]).toEqual([1, ['The catalogue x cannot be read']])
        expect(done.connect).not.toHaveBeenCalled()
    })

    it('ends with 1 for a refusal of the DB agent or a broker that goes away, and closes', async () => {
        for (const failure of [new SeedError('The DB agent refused CreateSvtTest (BadRequest: Asic 9 does not exist)'),
            new ScriptKafkaError('No reply to GetAllSvtTestSetups within 1 s')]) {
            const done = await run([], { seed: async () => { throw failure } })
            expect([done.code, done.error]).toEqual([1, [failure.message]])
            expect(done.kafka.closed).toBe(true)
        }
    })

})
