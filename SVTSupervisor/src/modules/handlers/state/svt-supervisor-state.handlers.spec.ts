// @vitest-environment node
import { ConfigService } from '@nestjs/config'
import { DiscoveryService } from '@nestjs/core'
import { EpicSupervisorSetupPhase } from 'svt-ts-types'

import { SvtSupervisorConfig } from '../../../config'
import { svtSupervisorReplyProblems } from '../../contract'
import { SvtSupervisorDispatcher, SvtSupervisorRequest } from '../../dispatch'
import { SvtSupervisorStateService } from '../../state'

import { SvtSupervisorStateHandlers } from './svt-supervisor-state.handlers'


const config: Partial<SvtSupervisorConfig> = { version: '0.1.0' }
const configService = {
    get: (key: keyof SvtSupervisorConfig) => config[key],
} as unknown as ConfigService<SvtSupervisorConfig, true>

function request(type: string, userId?: string | null, data: unknown = {}): SvtSupervisorRequest {
    return { type, data, userId, correlationId: 'c-1', receivedAt: new Date() }
}

/** `GetState` through the dispatcher, as the consumer of requests hands it over; every reply checked against the contract. */
describe('SvtSupervisorStateHandlers', () => {

    let state: SvtSupervisorStateService
    let dispatcher: SvtSupervisorDispatcher

    beforeEach(() => {
        state = new SvtSupervisorStateService(configService)
        dispatcher = new SvtSupervisorDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        for (const definition of new SvtSupervisorStateHandlers(state).getHandlerDefinitions()) {
            dispatcher.register(definition)
        }
    })

    it('answers GetState with the state document of this moment, seq 0 before the first event, and makes no event', async () => {
        const listener = vi.fn()
        state.onChange(listener)

        const reply = await dispatcher.handle(request('GetState'))

        expect(svtSupervisorReplyProblems('GetState', reply)).toEqual([])
        expect(reply).toMatchObject({
            type: 'GetStateReply',
            status: 'Success',
            data: { state: { seq: 0, supervisor: { version: '0.1.0' }, setups: [] } },
        })
        expect(state.seq).toBe(0)
        expect(listener).not.toHaveBeenCalled()
    })

    it('gives the seq of the last event and the state of this moment', async () => {
        state.nextEvent()
        state.nextEvent()
        state.update({
            setups: [{
                testSetupId: 2,
                agent: { seen: true, online: true, lastSeenAt: '2026-12-13T10:00:00.000Z' },
                phase: EpicSupervisorSetupPhase.Running,
                testId: 33,
                waiting: 0,
                next: [],
                hold: null,
            }],
        })

        const reply = await dispatcher.handle(request('GetState'))

        expect(svtSupervisorReplyProblems('GetState', reply)).toEqual([])
        expect(reply.data).toMatchObject({ state: { seq: 2, setups: [{ testSetupId: 2, phase: 'running', testId: 33 }] } })
    })

    it('needs no user, ignores a wrong user header, and ignores the keys of its data', async () => {
        for (const userId of [undefined, null, 'ada']) {
            const reply = await dispatcher.handle(request('GetState', userId))
            expect(reply.status, String(userId)).toBe('Success')
        }
        expect((await dispatcher.handle(request('GetState', undefined, { testSetupId: 1, x: 2 }))).status).toBe('Success')
    })

    it('registers GetState only: RunTests and CancelTests are the handlers of tests/', () => {
        expect(dispatcher.registeredTypes).toEqual(['GetState'])
    })

})
