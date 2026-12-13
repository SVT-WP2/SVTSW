import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicSvtTestTypeConfigsApiClient } from 'epic-ui/api'
import { firstValueFrom } from 'rxjs'
import { EpicSvtTestTypeCreateRequest, EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'

import { EpicSvtTestTypeConfigsApiClientMock } from './epic-svt-test-type-configs.api-client.mock'
import { EpicSvtTestTypesApiClientMock, EpicSvtTestTypesMock } from './epic-svt-test-types.api-client.mock'

import Mock = EpicSvtTestTypesMock


const CREATE: EpicSvtTestTypeCreateRequest = {
    name: 'Dummy voltage sweep',
    dutTypes: ['MOSAIX'],
    testTypeConfig: { name: 'Sweep 10 to 100 V', configBody: '{}', note: null },
}

describe('EpicSvtTestTypesApiClientMock', () => {

    let client: EpicSvtTestTypesApiClientMock

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                EpicSvtTestTypesApiClientMock,
                // as `provideMockData()` does: the test type mock makes its first config with the config mock
                { provide: EpicSvtTestTypeConfigsApiClient, useClass: EpicSvtTestTypeConfigsApiClientMock },
            ],
        })
        client = TestBed.inject(EpicSvtTestTypesApiClientMock)
    })

    const familyOf = async (id: number) => {
        const testType = (await firstValueFrom(client.fetchList())).find(item => item.id === id)
        return [testType?.family, testType?.familyTestType]
    }

    /** The error of a refused request: the status and the text of the DB agent in the body of the BFF. */
    async function refusalOf(request: Promise<unknown>): Promise<{ status: number; message: string }> {
        const error = await request.then(() => null, (reason: { status: number; error: { message: string } }) => reason)
        return { status: error?.status ?? 0, message: error?.error.message ?? '' }
    }

    it('creates a test type with its family, trimmed, or without one', async () => {
        expect(await firstValueFrom(client.create({ ...CREATE, family: ' Dummy', familyTestType: 'VoltageSweep ' })))
            .toMatchObject({ id: 5, family: 'Dummy', familyTestType: 'VoltageSweep' })
        expect(await firstValueFrom(client.create({ ...CREATE, name: 'No tool' })))
            .toMatchObject({ id: 6, family: null, familyTestType: null })
    })

    it('answers 400 with the texts of the DB agent for a create with one of the two only, a blank or a long text', async () => {
        const refusals: [Partial<EpicSvtTestTypeCreateRequest>, string][] = [
            [{ family: 'Dummy' }, Mock.CREATE_PAIR_TEXT],
            [{ family: null, familyTestType: 'VoltageSweep' }, Mock.CREATE_PAIR_TEXT],
            [{ family: '   ', familyTestType: 'VoltageSweep' }, `data.create: ${Mock.lengthText('family')}`],
            [{ family: 'Dummy', familyTestType: 'V'.repeat(101) }, `data.create: ${Mock.lengthText('familyTestType')}`],
        ]

        for (const [family, message] of refusals) {
            expect(await refusalOf(firstValueFrom(client.create({ ...CREATE, ...family }))), message).toEqual({ status: 400, message })
        }
        expect(await firstValueFrom(client.fetchList())).toHaveLength(4)
    })

    it('sets, keeps and clears the family of a test type; the DUT types stay', async () => {
        expect(await firstValueFrom(client.update(3, { family: 'Dummy ', familyTestType: ' SelfCheck' })))
            .toMatchObject({ id: 3, dutTypes: ['BABYMOSAIX'], family: 'Dummy', familyTestType: 'SelfCheck' })
        expect(await firstValueFrom(client.update(3, { dutTypes: ['MOSAIX'] })))
            .toMatchObject({ dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'SelfCheck' })
        expect(await firstValueFrom(client.update(3, { family: null, familyTestType: null })))
            .toMatchObject({ dutTypes: ['MOSAIX'], family: null, familyTestType: null })
    })

    it('answers 400 with the texts of the DB agent for an update with one of the two only, a null with a text, an empty '
        + 'body, a blank or a long text; 404 for an unknown id; changes nothing', async () => {
        const refusals: [EpicSvtTestTypeUpdateRequest, string][] = [
            [{ family: 'Other' }, Mock.UPDATE_PAIR_TEXT],
            [{ family: null, familyTestType: 'X' }, Mock.UPDATE_PAIR_TEXT],
            [{}, Mock.EMPTY_UPDATE_TEXT],
            [{ family: '   ', familyTestType: 'X' }, `data.update: ${Mock.lengthText('family')}`],
            [{ family: 'Dummy', familyTestType: 'S'.repeat(101) }, `data.update: ${Mock.lengthText('familyTestType')}`],
        ]

        for (const [request, message] of refusals) {
            expect(await refusalOf(firstValueFrom(client.update(1, request))), message).toEqual({ status: 400, message })
        }
        expect(await refusalOf(firstValueFrom(client.update(999, { family: 'Dummy', familyTestType: 'SelfCheck' }))))
            .toEqual({ status: 404, message: 'Test type 999 not found' })
        expect(await familyOf(1)).toEqual(['Dummy', 'VoltageSweep'])
    })

})
