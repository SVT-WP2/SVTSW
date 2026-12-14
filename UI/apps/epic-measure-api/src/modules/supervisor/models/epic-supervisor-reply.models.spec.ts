// @vitest-environment node
import { HttpException, InternalServerErrorException } from '@nestjs/common'
import { EpicSupervisorReplyStatus, EpicSupervisorTestOutcome } from 'svt-ts-types'

import { epicSupervisorTestReply, epicSupervisorTestResult } from '../testing'

import {
    epicSupervisorReplyData,
    epicSupervisorReplyError,
    EpicSupervisorNoReplyError,
    readEpicSupervisorTestResults,
} from './epic-supervisor-reply.models'


describe('epicSupervisorReplyError', () => {

    it.each([
        [EpicSupervisorReplyStatus.BadRequest, 400, 'Bad Request'],
        [EpicSupervisorReplyStatus.Unauthorized, 403, 'Forbidden'],
        [EpicSupervisorReplyStatus.Forbidden, 403, 'Forbidden'],
        [EpicSupervisorReplyStatus.NotFound, 404, 'Not Found'],
        [EpicSupervisorReplyStatus.Conflict, 409, 'Conflict'],
        [EpicSupervisorReplyStatus.Locked, 423, 'Locked'],
        [EpicSupervisorReplyStatus.Unavailable, 503, 'Service Unavailable'],
        [EpicSupervisorReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
        ['SomethingNew', 500, 'Internal Server Error'],
    ])('makes %s a %i with the usual error body and the message of the Supervisor', (status, code, error) => {
        const exception = epicSupervisorReplyError(status, 'What the Supervisor said')

        expect(exception.getStatus()).toBe(code)
        expect(exception.getResponse()).toEqual({ message: 'What the Supervisor said', error, statusCode: code })
    })

    it('never makes a 401: the UI sends every 401 to the log-in page', () => {
        const codes = Object.values(EpicSupervisorReplyStatus).map((status) => epicSupervisorReplyError(status, 'x').getStatus())

        expect(codes).not.toContain(401)
    })

})

describe('epicSupervisorReplyData', () => {

    it('gives the data of a Success', () => {
        const items = [epicSupervisorTestResult(4, EpicSupervisorTestOutcome.Queued)]
        const reply = epicSupervisorTestReply('RunTests', EpicSupervisorReplyStatus.Success, { items })

        expect(epicSupervisorReplyData(reply)).toEqual({ items })
    })

    it('throws the HTTP error of another status, with the text of the Supervisor unchanged', () => {
        const text = 'RunTests needs the role User; user 7 has the role Guest: ask a user with the role User or higher'
        const reply = epicSupervisorTestReply('RunTests', EpicSupervisorReplyStatus.Forbidden, null, text)

        let thrown: unknown
        try {
            epicSupervisorReplyData(reply)
        }
        catch (error) {
            thrown = error
        }

        expect(thrown).toBeInstanceOf(HttpException)
        expect((thrown as HttpException).getStatus()).toBe(403)
        expect((thrown as HttpException).message).toBe(text)
    })

    it('names the status when the Supervisor gave no message', () => {
        const reply = epicSupervisorTestReply('CancelTests', EpicSupervisorReplyStatus.Unavailable, null)

        expect(() => epicSupervisorReplyData(reply)).toThrow('The Supervisor answered Unavailable')
    })

    it('makes a reply that is no envelope, and a Success without data, a 500', () => {
        const success = epicSupervisorTestReply('GetState', EpicSupervisorReplyStatus.Success, null)

        expect(() => epicSupervisorReplyData(null)).toThrow(InternalServerErrorException)
        expect(() => epicSupervisorReplyData('text' as never)).toThrow('The Supervisor sent a reply that the BFF cannot read')
        expect(() => epicSupervisorReplyData(success)).toThrow(InternalServerErrorException)
    })

})

describe('readEpicSupervisorTestResults', () => {

    const NOT_IN_DB = 'Test 999 is not in the database: check the id of the test'

    it('gives the items of the Supervisor as they are: the same array, each item unchanged, also a key it does not know', () => {
        const items = [
            epicSupervisorTestResult(4, EpicSupervisorTestOutcome.Queued),
            { ...epicSupervisorTestResult(5, EpicSupervisorTestOutcome.Refused, 2, 'Test 5 runs already'), later: true },
            epicSupervisorTestResult(999, EpicSupervisorTestOutcome.Refused, null, NOT_IN_DB),
        ]

        const read = readEpicSupervisorTestResults({ items })

        expect(read).toBe(items)
        expect(read).toEqual([
            { testId: 4, outcome: 'queued', testSetupId: 1, message: null },
            { testId: 5, outcome: 'refused', testSetupId: 2, message: 'Test 5 runs already', later: true },
            { testId: 999, outcome: 'refused', testSetupId: null, message: NOT_IN_DB },
        ])
        expect(readEpicSupervisorTestResults({ items: [] })).toEqual([])
    })

    it.each([
        ['no data', null],
        ['no items', {}],
        ['items that are no list', { items: { testId: 1 } }],
        ['an item that is no object', { items: [4] }],
        ['an item that is a list', { items: [[4, 'queued']] }],
        ['an item without a number testId', { items: [{ testId: '4', outcome: 'queued', testSetupId: 1, message: null }] }],
        ['an item without a text outcome', { items: [{ testId: 4, testSetupId: 1, message: null }] }],
        ['a null item', { items: [null] }],
    ])('reads nothing from %s', (_name, data) => {
        expect(readEpicSupervisorTestResults(data)).toBeNull()
    })

})

describe('EpicSupervisorNoReplyError', () => {

    it('says that the Supervisor does not answer', () => {
        expect(new EpicSupervisorNoReplyError(15_000).message).toBe('The Supervisor does not answer')
    })

})
