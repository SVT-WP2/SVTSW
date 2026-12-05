// @vitest-environment node
import { Logger } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { EpicWpAgentReplyStatus } from 'svt-ts-types'

import { SvtWpAgentNextDispatcher } from './svt-wp-agent-next-dispatcher.service'
import { SvtWpAgentNextRequest } from './svt-wp-agent-next-handler.models'
import { SvtWpAgentNextRequestError } from './svt-wp-agent-next-request-error'


function request(type: string, data: unknown = { wpMachineName: 'WPSIM' }): SvtWpAgentNextRequest {
    return { type, data: data as Record<string, unknown>, userId: '12', correlationId: 'c-1', receivedAt: new Date(0) }
}

describe('SvtWpAgentNextDispatcher', () => {

    const handle = vi.fn()
    let dispatcher: SvtWpAgentNextDispatcher

    beforeEach(() => {
        handle.mockReset()
        dispatcher = new SvtWpAgentNextDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        dispatcher.register({ type: 'GetState', replyType: 'GetStateReply', handle })
    })

    it('calls the handler with the data and the context of the request, and answers Success with its result', async () => {
        handle.mockResolvedValue({ state: { seq: 1 } })

        const reply = await dispatcher.handle(request('GetState'))

        expect(handle).toHaveBeenCalledWith({ wpMachineName: 'WPSIM' }, { userId: '12', correlationId: 'c-1', receivedAt: new Date(0) })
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

    it('answers data that is not an object with BadRequest 400', async () => {
        for (const data of [null, [], 'text', 5]) {
            expect(await dispatcher.handle(request('GetState', data)), JSON.stringify(data)).toEqual({
                type: 'GetStateReply',
                status: 'BadRequest',
                data: null,
                error: { code: 400, message: 'data must be an object' },
            })
        }
        expect(handle).not.toHaveBeenCalled()
    })

    it('answers a refusal of the handler with its status, the code of the status and its message', async () => {
        handle.mockRejectedValue(new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Locked, 'The machine is held by somebody'))

        expect(await dispatcher.handle(request('GetState'))).toEqual({
            type: 'GetStateReply',
            status: 'Locked',
            data: null,
            error: { code: 423, message: 'The machine is held by somebody' },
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
