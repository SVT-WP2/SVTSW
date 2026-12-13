// @vitest-environment node
import { ConfigService } from '@nestjs/config'
import { DiscoveryService } from '@nestjs/core'

import { SvtTestProcessingAgentConfig } from '../../../config'
import { svtTestProcessingAgentReplyProblems } from '../../contract'
import { SvtTestProcessingAgentDispatcher, SvtTestProcessingAgentRequest } from '../../dispatch'
import { SvtTestProcessingAgentStateService } from '../../state'

import { SvtTestProcessingAgentStateHandlers } from './svt-test-processing-agent-state.handlers'


const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, version: '0.1.0' }
const configService = {
    get: (key: keyof SvtTestProcessingAgentConfig) => config[key],
} as unknown as ConfigService<SvtTestProcessingAgentConfig, true>

function request(type: string, userId?: string | null): SvtTestProcessingAgentRequest {
    return { type, data: { testSetupId: 7 }, userId, correlationId: 'c-1', receivedAt: new Date() }
}

/** `GetState` through the dispatcher, as the consumer of requests hands it over; every reply checked against the contract. */
describe('SvtTestProcessingAgentStateHandlers', () => {

    let state: SvtTestProcessingAgentStateService
    let dispatcher: SvtTestProcessingAgentDispatcher

    beforeEach(() => {
        state = new SvtTestProcessingAgentStateService(configService)
        dispatcher = new SvtTestProcessingAgentDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        for (const definition of new SvtTestProcessingAgentStateHandlers(state).getHandlerDefinitions()) {
            dispatcher.register(definition)
        }
    })

    it('answers GetState with the state document of this moment, seq 0 before the first event, and makes no event', async () => {
        const listener = vi.fn()
        state.onChange(listener)

        const reply = await dispatcher.handle(request('GetState'))

        expect(svtTestProcessingAgentReplyProblems('GetState', reply)).toEqual([])
        expect(reply).toMatchObject({ type: 'GetStateReply', status: 'Success', data: { state: { testSetupId: 7, seq: 0 } } })
        expect(state.seq).toBe(0)
        expect(listener).not.toHaveBeenCalled()
    })

    it('gives the seq of the last event and the state of this moment', async () => {
        state.nextEvent()
        state.nextEvent()
        state.update({ setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: '2026-12-12T10:00:00.000Z' } })

        const reply = await dispatcher.handle(request('GetState'))

        expect(svtTestProcessingAgentReplyProblems('GetState', reply)).toEqual([])
        expect(reply.data).toMatchObject({ state: { seq: 2, setup: { found: true, name: 'Dummy bench 1' } } })
    })

    it('needs no user, and ignores a wrong user header', async () => {
        for (const userId of [undefined, null, 'ada']) {
            const reply = await dispatcher.handle(request('GetState', userId))
            expect(reply.status, String(userId)).toBe('Success')
        }
    })

    it('registers GetState only: StartTest and AbortTest are the group of tests/ (#475)', () => {
        expect(dispatcher.registeredTypes).toEqual(['GetState'])
    })

})
