// @vitest-environment node
import { fakeProcessingData } from '../db/testing'

import {
    cutSvtTestProcessingAgentResultMessage,
    readSvtTestProcessingAgentProcessingData,
    svtTestProcessingAgentOutcomeNotStored,
    svtTestProcessingAgentOutcomeOfReply,
    svtTestProcessingAgentOutcomeOfResultFile,
    svtTestProcessingAgentProgressOf,
    svtTestProcessingAgentResultMessageOf,
} from './svt-test-processing-agent-outcome'


const NOW = new Date('2026-12-12T10:00:09.000Z')

describe('the outcome of a test', () => {

    it('of a Success reply: its resultStatus, message and finishedAt; now when finishedAt is not a date-time', () => {
        const data = { resultStatus: 'FAILURE', message: 'VoltageSweep FAILURE: at step 7', finishedAt: '2026-12-12T10:00:01.500Z' }

        expect(svtTestProcessingAgentOutcomeOfReply({ status: 'Success', data }, NOW))
            .toEqual({ resultStatus: 'FAILURE', message: 'VoltageSweep FAILURE: at step 7', finishedAt: '2026-12-12T10:00:01.500Z' })
        const wrong = { ...data, finishedAt: '2026-13-45T99:00:00Z', message: 7 }
        expect(svtTestProcessingAgentOutcomeOfReply({ status: 'Success', data: wrong }, NOW))
            .toEqual({ resultStatus: 'FAILURE', message: null, finishedAt: NOW.toISOString() })
    })

    it('of a Success reply without a resultStatus that the DB knows: ERROR, the state of the setup unknown', () => {
        expect(svtTestProcessingAgentOutcomeOfReply({ status: 'Success', data: null }, NOW)).toEqual({
            resultStatus: 'ERROR',
            message: 'The tool replied with a result status that the agent does not know (none). The state of the setup is unknown: a '
                + 'person must look at it',
            finishedAt: NOW.toISOString(),
        })
    })

    it('of an Error reply: ERROR, <code>: <message>', () => {
        const error = { code: 409, message: 'The output folder is not empty' }
        expect(svtTestProcessingAgentOutcomeOfReply({ status: 'Error', error }, NOW))
            .toEqual({ resultStatus: 'ERROR', message: '409: The output folder is not empty', finishedAt: NOW.toISOString() })
    })

    it('of result.json: what it says, or ERROR when it is not there or cannot be read', () => {
        const read = { kind: 'outcome' as const, resultStatus: 'CANCELLED' as never, message: 'm', finishedAt: null }
        expect(svtTestProcessingAgentOutcomeOfResultFile(5, read, NOW))
            .toEqual({ resultStatus: 'CANCELLED', message: 'm', finishedAt: NOW.toISOString() })
        for (const read of [{ kind: 'none' as const }, { kind: 'unreadable' as const, why: 'it is not JSON' }]) {
            expect(svtTestProcessingAgentOutcomeOfResultFile(5, read, NOW)).toEqual({
                resultStatus: 'ERROR',
                message: 'The agent stopped during test 5. The state of the setup is unknown: a person must look at it',
                finishedAt: NOW.toISOString(),
            })
        }
    })

    it('takes the finishedAt of a reply in the form of toISOString, and now for one that is no real time', () => {
        const reply = (finishedAt: unknown) =>
            svtTestProcessingAgentOutcomeOfReply({ status: 'Success', data: { resultStatus: 'SUCCESS', finishedAt } }, NOW)
        expect(reply('2026-12-12T10:00:01Z').finishedAt).toBe('2026-12-12T10:00:01.000Z')
        expect(reply('2026-12-12T10:00:01.123456Z').finishedAt).toBe('2026-12-12T10:00:01.123Z')
        for (const wrong of ['2026-02-30T00:00:00.000Z', '2026-12-12T24:00:00.000Z', '2026-12-12T10:00:61Z', '2026-12-12 10:00:01', 5]) {
            expect(reply(wrong).finishedAt, String(wrong)).toBe(NOW.toISOString())
        }
    })

    it('makes a message one that a PostgreSQL text can hold: no NUL, no half of a character of two units', () => {
        expect(svtTestProcessingAgentResultMessageOf('a\u0000b\u0000')).toBe('ab')
        expect(svtTestProcessingAgentResultMessageOf('x\ud800y \udc00z 🙂')).toBe('x\ufffdy \ufffdz 🙂')
        expect(svtTestProcessingAgentResultMessageOf(`${'\u0000'.repeat(10)}${'x'.repeat(2005)}`)).toBe('x'.repeat(2000))
        expect(svtTestProcessingAgentResultMessageOf(null)).toBeNull()
    })

    it('keeps the refused outcome in the outcome that the agent records instead, cut so that the whole stays within 2000', () => {
        const refused = { resultStatus: 'FAILURE' as never, message: 'Run FAILURE: x', finishedAt: '2026-12-12T10:00:01.000Z' }
        const head = 'The outcome of test 5 could not be stored (the DB agent answered BadRequest: no): its files are in /data/test-5, '
            + 'and a person must look at them. It was '

        expect(svtTestProcessingAgentOutcomeNotStored(5, 'the DB agent answered BadRequest: no', '/data/test-5', refused, NOW))
            .toEqual({ resultStatus: 'ERROR', message: `${head}FAILURE: Run FAILURE: x`, finishedAt: NOW.toISOString() })
        const long = svtTestProcessingAgentOutcomeNotStored(5, 'the DB agent answered BadRequest: no', '/data/test-5', {
            ...refused,
            message: `${'y'.repeat(1990)}🙂🙂`,
        }, NOW)
        // The cut falls into the y: the text has 2000 units, the head as it is, and as much of the refused outcome as fits.
        expect(long.message).toBe(`${head}FAILURE: ${'y'.repeat(2000 - head.length - 'FAILURE: '.length)}`)
        const noMessage = svtTestProcessingAgentOutcomeNotStored(5, 'r'.repeat(1000), '/data/test-5', { ...refused, message: null }, NOW)
        expect(noMessage.message).toMatch(new RegExp('^The outcome of test 5 could not be stored \\(r{300}\\): .* It was FAILURE$'))
    })

    it('cuts a message to 2000 UTF-16 units, without half of a character', () => {
        expect(cutSvtTestProcessingAgentResultMessage(null)).toBeNull()
        expect(cutSvtTestProcessingAgentResultMessage('x'.repeat(2000))).toHaveLength(2000)
        expect(cutSvtTestProcessingAgentResultMessage('x'.repeat(2001))).toHaveLength(2000)
        expect(cutSvtTestProcessingAgentResultMessage(`${'x'.repeat(1999)}🙂`)).toBe('x'.repeat(1999))
    })

})

describe('svtTestProcessingAgentProgressOf', () => {

    it('takes step, totalSteps, percent and message, with the time it came; a missing key or one of the wrong type is null', () => {
        expect(svtTestProcessingAgentProgressOf({ step: 2, totalSteps: 19, percent: 10.5, message: '15 V' }, NOW.toISOString()))
            .toEqual({ step: 2, totalSteps: 19, percent: 10.5, message: '15 V', at: NOW.toISOString() })
        expect(svtTestProcessingAgentProgressOf({ step: 1.5, totalSteps: '19', percent: Infinity, message: 3, extra: true }, 'now'))
            .toEqual({ step: null, totalSteps: null, percent: null, message: null, at: 'now' })
    })

})

describe('readSvtTestProcessingAgentProcessingData', () => {

    it('takes the entity of GetSvtTestProcessingData with every field that the agent reads, and nothing else', () => {
        const entity = fakeProcessingData()
        expect(readSvtTestProcessingAgentProcessingData({ entity })).toBe(entity)
        const broken: unknown[] = [
            null,
            { entity: null },
            { entity: { ...entity, dut: undefined } },
            { entity: { ...entity, testTypeConfig: { ...entity.testTypeConfig, configBody: { steps: 1 } } } },
            { entity: { ...entity, testSetup: { id: '7' } } },
            { entity: { ...entity, testType: { ...entity.testType, family: 5 } } },
        ]
        for (const data of broken) {
            expect(readSvtTestProcessingAgentProcessingData(data), JSON.stringify(data)?.slice(0, 80)).toBeNull()
        }
    })

})
