// @vitest-environment node
import { DiscoveryService } from '@nestjs/core'
import { EpicTestProcessingPhase, SvtUserRole } from 'svt-ts-types'

import { SvtTestProcessingAgentAccess } from '../../access'
import { svtTestProcessingAgentReplyProblems } from '../../contract'
import { fakeUser, SvtTestProcessingAgentFakeDbClient } from '../../db/testing'
import { SvtTestProcessingAgentDispatcher, SvtTestProcessingAgentRequest, SvtTestProcessingAgentRequestError } from '../../dispatch'
import { SvtTestProcessingAgentRuns } from '../../run'
import { SvtTestProcessingAgentUsers } from '../../users'

import { SvtTestProcessingAgentTestsHandlers } from './svt-test-processing-agent-tests.handlers'


function request(type: string, data: Record<string, unknown>, userId: string | null | undefined): SvtTestProcessingAgentRequest {
    return { type, data: { testSetupId: 7, ...data }, userId, correlationId: 'c-1', receivedAt: new Date() }
}

/**
 * `StartTest` and `AbortTest` through the dispatcher: step 1 (the data) and step 2 (the user) of each, in that order, and
 * the hand-over to the run service (a fake here; `svt-test-processing-agent-runs.service.spec.ts` tests the rest). Every
 * reply is checked against the contract.
 */
describe('SvtTestProcessingAgentTestsHandlers', () => {

    let db: SvtTestProcessingAgentFakeDbClient
    let dispatcher: SvtTestProcessingAgentDispatcher
    let runs: { startTest: ReturnType<typeof vi.fn>; abortTest: ReturnType<typeof vi.fn> }

    beforeEach(() => {
        db = new SvtTestProcessingAgentFakeDbClient()
        db.setUser(fakeUser({ id: 12, role: SvtUserRole.User }))
        db.setUser(fakeUser({ id: 13, role: SvtUserRole.Admin, isActive: false }))
        runs = {
            startTest: vi.fn((testId: number) => Promise.resolve({ testId, acceptedAt: '2026-12-12T10:00:00.000Z' })),
            abortTest: vi.fn((testId: number) => ({ testId, phase: EpicTestProcessingPhase.Aborting })),
        }
        const access = new SvtTestProcessingAgentAccess(new SvtTestProcessingAgentUsers(db))
        const handlers = new SvtTestProcessingAgentTestsHandlers(access, runs as unknown as SvtTestProcessingAgentRuns)
        dispatcher = new SvtTestProcessingAgentDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        for (const definition of handlers.getHandlerDefinitions()) {
            dispatcher.register(definition)
        }
    })

    /** The reply to a request with this user header (`undefined`: none). */
    async function reply(type: string, data: Record<string, unknown>, userId: string | null | undefined) {
        const answer = await dispatcher.handle(request(type, data, userId))
        expect(svtTestProcessingAgentReplyProblems(type, answer)).toEqual([])
        return answer
    }

    it('registers StartTest and AbortTest', () => {
        expect(dispatcher.registeredTypes).toEqual(['AbortTest', 'StartTest'])
    })

    it('hands StartTest to the run service with the test and the id of the user, and answers its data', async () => {
        expect(await reply('StartTest', { testId: 123 }, '12')).toEqual({
            type: 'StartTestReply',
            status: 'Success',
            data: { testId: 123, acceptedAt: '2026-12-12T10:00:00.000Z' },
            error: { code: 0, message: '' },
        })
        expect(runs.startTest).toHaveBeenCalledWith(123, 12)
    })

    it('hands AbortTest to the run service, and answers the test and its phase', async () => {
        expect(await reply('AbortTest', { testId: 2147483647 }, '12')).toMatchObject({
            status: 'Success',
            data: { testId: 2147483647, phase: 'aborting' },
        })
        expect(runs.abortTest).toHaveBeenCalledWith(2147483647)
    })

    for (const type of ['StartTest', 'AbortTest']) {

        it(`${type}, step 1: 400 for a testId that is not an integer from 1 to 2147483647, before the user is looked at`, async () => {
            for (const testId of [undefined, null, 0, -1, 1.5, '5', 2147483648, [5], true]) {
                // No user header either: step 1 comes first.
                const answer = await reply(type, testId === undefined ? {} : { testId }, undefined)
                expect(answer, JSON.stringify(testId)).toEqual({
                    type: `${type}Reply`,
                    status: 'BadRequest',
                    data: null,
                    error: { code: 400, message: 'data.testId must be the id of a test: an integer from 1 to 2147483647' },
                })
            }
            expect(db.requests).toEqual([])
            expect(runs.startTest).not.toHaveBeenCalled()
            expect(runs.abortTest).not.toHaveBeenCalled()
        })

        it(`${type}, step 1: 400 for a key of data other than testSetupId and testId`, async () => {
            expect(await reply(type, { testId: 5, force: true }, undefined)).toMatchObject({
                status: 'BadRequest',
                error: { code: 400, message: `data has a key that ${type} does not take: force. Send only testSetupId and testId` },
            })
        })

        it(`${type}, step 2: the user must be known, switched on, with the role User at least; 503 when it cannot be checked`, async () => {
            const cases: [string | null | undefined, string, string][] = [
                [undefined, 'Unauthorized', `${type} needs a user: send the header svt_userId`],
                [null, 'Unauthorized', 'The header svt_userId must be a positive integer'],
                ['ada', 'Unauthorized', 'The header svt_userId must be a positive integer'],
                ['99', 'Unauthorized', 'Unknown user: 99'],
                ['13', 'Forbidden', 'User 13 is switched off'],
            ]
            for (const [userId, status, message] of cases) {
                expect(await reply(type, { testId: 5 }, userId), String(userId)).toMatchObject({ status, error: { message } })
            }
            db.ready = false
            expect(await reply(type, { testId: 5 }, '14')).toMatchObject({
                status: 'Unavailable',
                error: { code: 503, message: 'The DB agent does not answer: the user 14 cannot be checked' },
            })
            expect(runs.startTest).not.toHaveBeenCalled()
            expect(runs.abortTest).not.toHaveBeenCalled()
        })

    }

    it('answers a refusal of the run service with its status and message', async () => {
        runs.startTest.mockRejectedValue(new SvtTestProcessingAgentRequestError('Locked' as never, 'Test setup 7 runs test 5: wait until '
            + 'it has ended, or abort it'))
        runs.abortTest.mockImplementation(() => {
            throw new SvtTestProcessingAgentRequestError('Conflict' as never, 'Test 6 does not run on test setup 7')
        })

        expect(await reply('StartTest', { testId: 6 }, '12')).toMatchObject({ status: 'Locked', error: { code: 423 } })
        expect(await reply('AbortTest', { testId: 6 }, '12')).toMatchObject({ status: 'Conflict', error: { code: 409 } })
    })

})
