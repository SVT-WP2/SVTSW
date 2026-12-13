// @vitest-environment node
import { firstValueFrom, of } from 'rxjs'
import { EpicSvtTestTypeCreateRequest, EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { EpicDbAgentSvtTestTypeConfigsService } from './epic-db-agent-svt-test-type-configs.service'
import { EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS, EpicDbAgentSvtTestTypesService } from './epic-db-agent-svt-test-types.service'


const CREATE: EpicSvtTestTypeCreateRequest = {
    name: 'Sweep',
    dutTypes: ['MOSAIX'],
    testTypeConfig: { name: 'c', configBody: '{}', note: null },
}

const TEXTS = EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS

describe('EpicDbAgentSvtTestTypesService (the mock DB agent)', () => {

    let service: EpicDbAgentSvtTestTypesService
    let createConfig: ReturnType<typeof vi.fn>

    beforeEach(() => {
        createConfig = vi.fn(() => of({}))
        service = new EpicDbAgentSvtTestTypesService({ create: createConfig } as unknown as EpicDbAgentSvtTestTypeConfigsService)
    })

    const create = (request: EpicSvtTestTypeCreateRequest) => firstValueFrom(service.create(request))
    const update = (id: number, request: EpicSvtTestTypeUpdateRequest) => firstValueFrom(service.update(id, request))
    const familyOf = async (id: number) => {
        const testType = await firstValueFrom(service.getOneById(id))
        return [testType?.family, testType?.familyTestType]
    }

    it('has test types with a family and test types without one', async () => {
        const types = await firstValueFrom(service.getAll())

        expect(types.map(({ family, familyTestType }) => [family, familyTestType])).toEqual([
            ['Dummy', 'VoltageSweep'],
            ['Dummy', 'SelfCheck'],
            [null, null],
            [null, null],
        ])
    })

    it('creates a test type with its family, trimmed, or without one (absent or two nulls)', async () => {
        expect(await create({ ...CREATE, family: ' Dummy ', familyTestType: 'VoltageSweep ' })).toMatchObject({
            status: EpicKafkaReplyStatus.Success, data: { entity: { id: 5, family: 'Dummy', familyTestType: 'VoltageSweep' } },
        })
        expect(await create({ ...CREATE, name: 'Other' }))
            .toMatchObject({ data: { entity: { id: 6, family: null, familyTestType: null } } })
        expect(await create({ ...CREATE, name: 'Third', family: null, familyTestType: null }))
            .toMatchObject({ data: { entity: { id: 7, family: null, familyTestType: null } } })
    })

    it('refuses a create as the DB agent does: one of the two only, a blank or a long text; stores nothing', async () => {
        const refusals: [Partial<EpicSvtTestTypeCreateRequest>, string][] = [
            [{ family: 'Dummy' }, TEXTS.createPair],
            [{ family: null, familyTestType: 'VoltageSweep' }, TEXTS.createPair],
            [{ family: '   ', familyTestType: 'VoltageSweep' }, 'data.create: family must be 1 to 100 characters long'],
            [{ family: 'Dummy', familyTestType: 'x'.repeat(101) }, 'data.create: familyTestType must be 1 to 100 characters long'],
            [
                { family: '', familyTestType: ' ' },
                'data.create: family must be 1 to 100 characters long; familyTestType must be 1 to 100 characters long',
            ],
            [
                { family: 5 as unknown as string, familyTestType: 'X' },
                'data.create: family must be 1 to 100 characters long; family must be a string',
            ],
        ]

        for (const [family, message] of refusals) {
            expect(await create({ ...CREATE, ...family }), message).toEqual(expect.objectContaining({
                status: EpicKafkaReplyStatus.BadRequest, data: null, error: { message },
            }))
        }
        expect(await firstValueFrom(service.getAll())).toHaveLength(4)
        expect(createConfig).not.toHaveBeenCalled()
    })

    it('counts the characters after the trim: 100 characters and spaces around them are taken', async () => {
        const reply = await create({ ...CREATE, family: ` ${'D'.repeat(100)} `, familyTestType: '🧪'.repeat(100) })

        expect(reply.status).toBe(EpicKafkaReplyStatus.Success)
        expect(reply.data?.entity.family).toBe('D'.repeat(100))
    })

    it('sets, keeps and clears the family; the old form changes the DUT types only', async () => {
        const dutTypes = (await firstValueFrom(service.getOneById(3)))?.dutTypes

        expect(await update(3, { family: 'Dummy ', familyTestType: ' SelfCheck' }))
            .toMatchObject({ data: { entity: { id: 3, dutTypes, family: 'Dummy', familyTestType: 'SelfCheck' } } })
        expect(await update(3, { dutTypes: ['MOSAIX'] }))
            .toMatchObject({ data: { entity: { id: 3, dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'SelfCheck' } } })
        expect(await update(3, { family: null, familyTestType: null }))
            .toMatchObject({ data: { entity: { id: 3, dutTypes: ['MOSAIX'], family: null, familyTestType: null } } })
        expect(await familyOf(3)).toEqual([null, null])
    })

    it('refuses an update as the DB agent does: one of the two only, a null with a text, an empty body, a blank text; '
        + 'changes nothing', async () => {
        const refusals: [EpicSvtTestTypeUpdateRequest, string][] = [
            [{ family: 'Other' }, TEXTS.updatePair],
            [{ familyTestType: 'SelfCheck' }, TEXTS.updatePair],
            [{ family: null, familyTestType: 'X' }, TEXTS.updatePair],
            [{ dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: null }, TEXTS.updatePair],
            [{}, TEXTS.emptyUpdate],
            [{ dutTypes: null }, TEXTS.emptyUpdate],
            [{ family: '   ', familyTestType: 'X' }, 'data.update: family must be 1 to 100 characters long'],
            [{ family: 'Dummy', familyTestType: 'S'.repeat(101) }, 'data.update: familyTestType must be 1 to 100 characters long'],
        ]

        for (const [request, message] of refusals) {
            expect(await update(1, request), JSON.stringify(request)).toEqual(expect.objectContaining({
                status: EpicKafkaReplyStatus.BadRequest, data: null, error: { message },
            }))
        }
        expect(await familyOf(1)).toEqual(['Dummy', 'VoltageSweep'])
    })

    it('answers NotFound for an unknown test type, after the checks of the request', async () => {
        expect(await update(999, { family: 'Dummy', familyTestType: 'SelfCheck' })).toEqual(expect.objectContaining({
            status: EpicKafkaReplyStatus.NotFound, error: { message: 'Test type 999 not found' },
        }))
        expect(await update(999, {})).toMatchObject({ status: EpicKafkaReplyStatus.BadRequest })
    })

})
