// @vitest-environment node
import { Logger } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { EpicSupervisorReplyStatus } from 'svt-ts-types'

import { SvtSupervisorDispatcher } from './svt-supervisor-dispatcher.service'
import { SvtSupervisorRequest } from './svt-supervisor-handler.models'
import { SvtSupervisorRequestError } from './svt-supervisor-request-error'


function request(type: string, data: unknown = {}): SvtSupervisorRequest {
    return { type, data, userId: '12', correlationId: 'c-1', receivedAt: new Date(0) }
}

describe('SvtSupervisorDispatcher', () => {

    const handle = vi.fn()
    let dispatcher: SvtSupervisorDispatcher

    beforeEach(() => {
        handle.mockReset()
        dispatcher = new SvtSupervisorDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        dispatcher.register({ type: 'GetState', replyType: 'GetStateReply', handle })
    })

    it('calls the handler with the data and the context of the request, and answers Success with its result', async () => {
        handle.mockResolvedValue({ state: { seq: 1 } })

        const reply = await dispatcher.handle(request('GetState'))

        expect(handle).toHaveBeenCalledWith(
            {},
            { type: 'GetState', userId: '12', correlationId: 'c-1', receivedAt: new Date(0) },
        )
        expect(reply).toEqual({ type: 'GetStateReply', status: 'Success', data: { state: { seq: 1 } }, error: { code: 0, message: '' } })
    })

    it('answers an unknown type with BadRequest 400 and the reply type <type>Reply', async () => {
        expect(await dispatcher.handle(request('ExecuteCommand'))).toEqual({
            type: 'ExecuteCommandReply',
            status: 'BadRequest',
            data: null,
            error: { code: 400, message: 'Unknown request type: ExecuteCommand' },
        })
    })

    it('answers a type of the contract as one it does not know while no handler is registered for it', async () => {
        for (const type of ['RunTests', 'CancelTests']) {
            expect(await dispatcher.handle(request(type, { testIds: [5] }))).toEqual({
                type: `${type}Reply`,
                status: 'BadRequest',
                data: null,
                error: { code: 400, message: `Unknown request type: ${type}` },
            })
        }
    })

    it('answers data that is not an object, or no data, with BadRequest 400', async () => {
        for (const data of [undefined, null, [], 'text', 5]) {
            expect(await dispatcher.handle({ ...request('GetState'), data }), String(JSON.stringify(data))).toEqual({
                type: 'GetStateReply',
                status: 'BadRequest',
                data: null,
                error: { code: 400, message: 'data must be an object' },
            })
        }
        expect(handle).not.toHaveBeenCalled()
    })

    it('answers a refusal of the handler with its status, the code of the status and its message', async () => {
        handle.mockRejectedValue(new SvtSupervisorRequestError(EpicSupervisorReplyStatus.Forbidden, 'User 12 is switched off'))

        expect(await dispatcher.handle(request('GetState'))).toEqual({
            type: 'GetStateReply',
            status: 'Forbidden',
            data: null,
            error: { code: 403, message: 'User 12 is switched off' },
        })
    })

    it('answers an error that the handler did not expect with UnexpectedError 500, and logs the real error only', async () => {
        const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        handle.mockRejectedValue(new Error('secret detail'))

        const reply = await dispatcher.handle(request('GetState'))

        expect(reply).toEqual({
            type: 'GetStateReply',
            status: 'UnexpectedError',
            data: null,
            error: { code: 500, message: 'Unexpected error while processing GetState' },
        })
        expect(error).toHaveBeenCalledWith('GetState failed', expect.stringContaining('secret detail'))
        error.mockRestore()
    })

    it('refuses two handlers for one type', () => {
        expect(() => dispatcher.register({ type: 'GetState', replyType: 'GetStateReply', handle }))
            .toThrow('Two handlers registered for message type GetState')
    })

})
