// @vitest-environment node
import { BadRequestException, HttpException, InternalServerErrorException } from '@nestjs/common'
import { EpicTestProcessingReplyStatus } from 'svt-ts-types'

import { epicTestProcessingTestReply } from '../testing'

import { EpicTestProcessingIdPipe, readEpicTestProcessingId } from './epic-test-processing-id.models'
import { epicTestProcessingReplyData, epicTestProcessingReplyError } from './epic-test-processing-reply.models'


describe('epicTestProcessingReplyError', () => {

    it.each([
        [EpicTestProcessingReplyStatus.BadRequest, 400, 'Bad Request'],
        [EpicTestProcessingReplyStatus.Unauthorized, 403, 'Forbidden'],
        [EpicTestProcessingReplyStatus.Forbidden, 403, 'Forbidden'],
        [EpicTestProcessingReplyStatus.NotFound, 404, 'Not Found'],
        [EpicTestProcessingReplyStatus.Conflict, 409, 'Conflict'],
        [EpicTestProcessingReplyStatus.Locked, 423, 'Locked'],
        [EpicTestProcessingReplyStatus.Unavailable, 503, 'Service Unavailable'],
        [EpicTestProcessingReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
        ['SomethingNew', 500, 'Internal Server Error'],
    ])('makes %s a %i with the usual error body and the message of the agent', (status, code, error) => {
        const exception = epicTestProcessingReplyError(status, 'What the agent said')

        expect(exception.getStatus()).toBe(code)
        expect(exception.getResponse()).toEqual({ message: 'What the agent said', error, statusCode: code })
    })

    it('never makes a 401: the UI sends every 401 to the log-in page', () => {
        const codes = Object.values(EpicTestProcessingReplyStatus).map((status) => epicTestProcessingReplyError(status, 'x').getStatus())

        expect(codes).not.toContain(401)
    })

})

describe('epicTestProcessingReplyData', () => {

    it('gives the data of a Success', () => {
        const reply = epicTestProcessingTestReply('AbortTest', EpicTestProcessingReplyStatus.Success, { testId: 4, phase: 'aborting' })

        expect(epicTestProcessingReplyData(reply, 1)).toEqual({ testId: 4, phase: 'aborting' })
    })

    it('throws the HTTP error of another status, with the text of the agent', () => {
        const text = 'Test 4 does not run on test setup 1: it has ended, or it was never started here. See the state of the setup'
        const reply = epicTestProcessingTestReply('AbortTest', EpicTestProcessingReplyStatus.Conflict, null, text)

        let thrown: unknown
        try {
            epicTestProcessingReplyData(reply, 1)
        }
        catch (error) {
            thrown = error
        }

        expect(thrown).toBeInstanceOf(HttpException)
        expect((thrown as HttpException).getStatus()).toBe(409)
        expect((thrown as HttpException).message).toBe(text)
    })

    it('names the status when the agent gave no message', () => {
        const reply = epicTestProcessingTestReply('AbortTest', EpicTestProcessingReplyStatus.Conflict, null)

        expect(() => epicTestProcessingReplyData(reply, 7)).toThrow('The agent of test setup 7 answered Conflict')
    })

    it('makes a reply that is no envelope, and a Success without data, a 500', () => {
        const success = epicTestProcessingTestReply('GetState', EpicTestProcessingReplyStatus.Success, null)

        expect(() => epicTestProcessingReplyData(null, 7)).toThrow(InternalServerErrorException)
        expect(() => epicTestProcessingReplyData('text' as never, 7))
            .toThrow('The agent of test setup 7 sent a reply that the BFF cannot read')
        expect(() => epicTestProcessingReplyData(success, 7)).toThrow(InternalServerErrorException)
    })

})

describe('readEpicTestProcessingId', () => {

    it('reads an integer from 1 to 2147483647', () => {
        expect(readEpicTestProcessingId('1', 'testId')).toBe(1)
        expect(readEpicTestProcessingId('2147483647', 'testId')).toBe(2147483647)
        expect(readEpicTestProcessingId('007', 'testId')).toBe(7)
    })

    it.each(['0', '2147483648', '99999999999', '-1', '+1', '1.5', '1e3', ' 1', '1 ', 'abc', '', '0x10'])(
        'refuses %j with 400',
        (value) => {
            expect(() => readEpicTestProcessingId(value, 'testId')).toThrow(BadRequestException)
        },
    )

    it('takes the number that the global ValidationPipe made of the text, when it is an integer from 1 to 2147483647', () => {
        expect(readEpicTestProcessingId(5, 'testId')).toBe(5)
        expect(readEpicTestProcessingId(2147483647, 'testId')).toBe(2147483647)
        for (const value of [0, -1, 1.5, Number.NaN, 2147483648, Number.POSITIVE_INFINITY]) {
            expect(() => readEpicTestProcessingId(value, 'testId')).toThrow(BadRequestException)
        }
    })

    it('refuses a value that is neither a text nor a number', () => {
        expect(() => readEpicTestProcessingId(undefined, 'testId')).toThrow(BadRequestException)
        expect(() => readEpicTestProcessingId(null, 'testId')).toThrow(BadRequestException)
        expect(() => readEpicTestProcessingId({}, 'testId')).toThrow(BadRequestException)
    })

    it('names the param in its 400, through the pipe', () => {
        const pipe = new EpicTestProcessingIdPipe()

        expect(() => pipe.transform('0', { type: 'param', data: 'testId' }))
            .toThrow('testId must be the id of a test: an integer from 1 to 2147483647')
        expect(() => pipe.transform('x', { type: 'param', data: 'testSetupId' }))
            .toThrow('testSetupId must be the id of a test setup: an integer from 1 to 2147483647')
        expect(pipe.transform('12', { type: 'param', data: 'testId' })).toBe(12)
    })

})
