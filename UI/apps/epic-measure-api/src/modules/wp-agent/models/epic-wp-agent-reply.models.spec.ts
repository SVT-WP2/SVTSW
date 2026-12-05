// @vitest-environment node
import { BadRequestException, HttpException, InternalServerErrorException } from '@nestjs/common'
import { EpicWpAgentReplyStatus } from 'svt-ts-types'

import { epicWpAgentTestReply } from '../testing'

import { epicWpAgentMachineKey, readEpicWpAgentMachineName } from './epic-wp-agent-machine-name.models'
import { epicWpAgentReplyData, epicWpAgentReplyError } from './epic-wp-agent-reply.models'


describe('epicWpAgentReplyError', () => {

    it.each([
        [EpicWpAgentReplyStatus.BadRequest, 400, 'Bad Request'],
        [EpicWpAgentReplyStatus.Unauthorized, 403, 'Forbidden'],
        [EpicWpAgentReplyStatus.Forbidden, 403, 'Forbidden'],
        [EpicWpAgentReplyStatus.NotFound, 404, 'Not Found'],
        [EpicWpAgentReplyStatus.Conflict, 409, 'Conflict'],
        [EpicWpAgentReplyStatus.Locked, 423, 'Locked'],
        [EpicWpAgentReplyStatus.Unavailable, 503, 'Service Unavailable'],
        [EpicWpAgentReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
        ['SomethingNew', 500, 'Internal Server Error'],
    ])('makes %s a %i with the usual error body and the message of the agent', (status, code, error) => {
        const exception = epicWpAgentReplyError(status, 'What the agent said')

        expect(exception.getStatus()).toBe(code)
        expect(exception.getResponse()).toEqual({ message: 'What the agent said', error, statusCode: code })
    })

    it('never makes a 401: the UI sends every 401 to the log-in page', () => {
        const codes = Object.values(EpicWpAgentReplyStatus).map((status) => epicWpAgentReplyError(status, 'x').getStatus())

        expect(codes).not.toContain(401)
    })

})

describe('epicWpAgentReplyData', () => {

    it('gives the data of a Success', () => {
        const reply = epicWpAgentTestReply('GetCommands', EpicWpAgentReplyStatus.Success, { toolVersion: null, commands: [] })

        expect(epicWpAgentReplyData(reply, 'CERN WP')).toEqual({ toolVersion: null, commands: [] })
    })

    it('throws the HTTP error of another status, with the text of the agent', () => {
        const text = 'Wafer probe machine CERN WP is held by session 7'
        const reply = epicWpAgentTestReply('OpenSession', EpicWpAgentReplyStatus.Locked, null, text)

        let thrown: unknown
        try {
            epicWpAgentReplyData(reply, 'CERN WP')
        }
        catch (error) {
            thrown = error
        }

        expect(thrown).toBeInstanceOf(HttpException)
        expect((thrown as HttpException).getStatus()).toBe(423)
        expect((thrown as HttpException).message).toBe('Wafer probe machine CERN WP is held by session 7')
    })

    it('names the status when the agent gave no message', () => {
        const reply = epicWpAgentTestReply('OpenSession', EpicWpAgentReplyStatus.Conflict, null)

        expect(() => epicWpAgentReplyData(reply, 'CERN WP')).toThrow('The WP agent of CERN WP answered Conflict')
    })

    it('makes a reply that is no envelope, and a Success without data, a 500', () => {
        const success = epicWpAgentTestReply('GetState', EpicWpAgentReplyStatus.Success, null)

        expect(() => epicWpAgentReplyData(null, 'CERN WP')).toThrow(InternalServerErrorException)
        expect(() => epicWpAgentReplyData('text' as never, 'CERN WP'))
            .toThrow('The WP agent of CERN WP sent a reply that the BFF cannot read')
        expect(() => epicWpAgentReplyData(success, 'CERN WP')).toThrow(InternalServerErrorException)
    })

})

describe('readEpicWpAgentMachineName', () => {

    it('trims the name', () => {
        expect(readEpicWpAgentMachineName('  CERN WP ')).toBe('CERN WP')
        expect(readEpicWpAgentMachineName('x'.repeat(100))).toHaveLength(100)
    })

    it('refuses a name that is empty after trimming, or longer than 100 characters, with 400', () => {
        expect(() => readEpicWpAgentMachineName('   ')).toThrow(BadRequestException)
        expect(() => readEpicWpAgentMachineName('x'.repeat(101))).toThrow(
            'wpMachineName must be the name of a machine: 1 to 100 characters after trimming',
        )
        expect(() => readEpicWpAgentMachineName(undefined)).toThrow(BadRequestException)
    })

    it('keys a machine as the agent compares names: trimmed, without case', () => {
        expect(epicWpAgentMachineKey(' CERN WP ')).toBe(epicWpAgentMachineKey('cern wp'))
    })

})
