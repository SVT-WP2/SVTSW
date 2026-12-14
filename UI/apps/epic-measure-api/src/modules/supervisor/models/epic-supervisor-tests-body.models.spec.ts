// @vitest-environment node
import { BadRequestException, HttpException } from '@nestjs/common'

import { EpicSupervisorTestsBodyPipe } from './epic-supervisor-tests-body.models'


const TEST_IDS = 'testIds must be a list of 1 to 100 different test ids, each an integer from 1 to 2147483647'

describe('EpicSupervisorTestsBodyPipe', () => {

    const pipe = new EpicSupervisorTestsBodyPipe()

    /** What the pipe does to a body of the route, as NestJS calls it (`@Body()`, the metatype of the plain type). */
    function check(body: unknown): Promise<unknown> {
        return pipe.transform(body, { type: 'body', metatype: Object })
    }

    /** The messages of the `400` of a body. */
    async function refusal(body: unknown): Promise<string[]> {
        try {
            await check(body)
        }
        catch (error) {
            expect(error).toBeInstanceOf(BadRequestException)
            const response = (error as HttpException).getResponse() as { message: string[]; statusCode: number }
            expect(response.statusCode).toBe(400)
            return response.message
        }
        throw new Error(`The body ${JSON.stringify(body)} passed`)
    }

    it('takes 1 to 100 different integers from 1 to 2147483647, in their order', async () => {
        const hundred = Array.from({ length: 100 }, (_, index) => 100 - index)

        expect(await check({ testIds: [4] })).toEqual({ testIds: [4] })
        expect(await check({ testIds: [9, 1, 2147483647] })).toEqual({ testIds: [9, 1, 2147483647] })
        expect(await check({ testIds: hundred })).toEqual({ testIds: hundred })
    })

    it.each([
        ['no ids', { testIds: [] }],
        ['101 ids', { testIds: Array.from({ length: 101 }, (_, index) => index + 1) }],
        ['an id as a text', { testIds: ['4'] }],
        ['a text', { testIds: '4,5' }],
        ['a number', { testIds: 4 }],
        ['the same id twice', { testIds: [4, 5, 4] }],
        ['the id 0', { testIds: [0] }],
        ['a negative id', { testIds: [-1] }],
        ['an id above 2147483647', { testIds: [2147483648] }],
        ['a fraction', { testIds: [1.5] }],
        ['null in the list', { testIds: [null] }],
        ['null', { testIds: null }],
        ['no testIds', {}],
    ])('answers 400 for %s, with one message', async (_name, body) => {
        expect(await refusal(body)).toEqual([TEST_IDS])
    })

    it('answers 400 for another key, also next to good ids', async () => {
        expect(await refusal({ testIds: [4], force: true })).toEqual(['property force should not exist'])
        expect(await refusal({ ids: [4] })).toEqual(['property ids should not exist', TEST_IDS])
    })

    it('answers 400 for a body that is a list', async () => {
        expect(await refusal([1, 2])).toEqual(['property 0 should not exist', 'property 1 should not exist', TEST_IDS])
    })

})
