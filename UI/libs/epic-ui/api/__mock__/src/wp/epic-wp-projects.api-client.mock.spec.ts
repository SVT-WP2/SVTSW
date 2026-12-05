import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest, isEpicWpDie } from 'svt-ts-types'

import { EpicWpProjectsApiClientMock, EpicWpProjectsMock, getMockEpicWpProjectsList } from './epic-wp-projects.api-client.mock'


const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'Project #1 B',
    asicFamilyType: 'BABYMOSS',
    orientation: 'South',
    alignmentDie: ' 12 , -3 ',
    homeDie: '3.3',
    alignmentProjectName: ' Align Project B ',
    local2GlobalMap: '{}',
}

const DIE_TEXT = 'alignmentDie must be two integers "col,row", for example "-1,1"'

describe('EpicWpProjectsApiClientMock', () => {

    let client: EpicWpProjectsApiClientMock

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), EpicWpProjectsApiClientMock] })
        client = TestBed.inject(EpicWpProjectsApiClientMock)
    })

    it('has dies col,row, made-up alignment projects, a project that aligns on itself and one row from before the rule', () => {
        const projects = getMockEpicWpProjectsList()

        expect(projects.filter(project => !isEpicWpDie(project.alignmentDie)).map(project => project.alignmentDie)).toEqual(['1.1'])
        expect(projects.some(project => project.alignmentProjectName === project.name)).toBe(true)
        expect(projects.some(project => project.alignmentProjectName === null)).toBe(true)
        expect(new Set(projects.map(project => project.name)).size).toBe(projects.length)
    })

    it('changes the project: the die in its written form, the alignment project trimmed; the machine stays', async () => {
        const updated = await firstValueFrom(client.update(4, UPDATE))

        expect(updated).toEqual({
            ...UPDATE, id: 4, wpMachineId: 2, waferTypeId: 1, alignmentDie: '12,-3', alignmentProjectName: 'Align Project B',
        })
        expect((await firstValueFrom(client.fetchAll())).find(project => project.id === 4)).toEqual(updated)
        expect(await firstValueFrom(client.update(4, { ...UPDATE, alignmentProjectName: null })))
            .toMatchObject({ alignmentProjectName: null })
    })

    it('answers 404 for an unknown project, 400 for a text that is not a die, an alignment project name that is blank '
        + 'or too long, and a name of another project; changes nothing', async () => {
        const nameText = EpicWpProjectsMock.alignmentProjectNameText('data.update')

        await expect(firstValueFrom(client.update(999, UPDATE))).rejects.toMatchObject({
            status: 404, error: { message: EpicWpProjectsMock.notFoundText(999) },
        })
        await expect(firstValueFrom(client.update(1, { ...UPDATE, alignmentDie: '1.1' }))).rejects.toMatchObject({
            status: 400, error: { message: DIE_TEXT },
        })
        for (const alignmentProjectName of ['', '   ', 'x'.repeat(101)]) {
            await expect(firstValueFrom(client.update(1, { ...UPDATE, alignmentProjectName })), alignmentProjectName)
                .rejects.toMatchObject({ status: 400, error: { message: nameText } })
        }
        expect(await firstValueFrom(client.update(1, { ...UPDATE, alignmentProjectName: ` ${'x'.repeat(100)} ` })))
            .toMatchObject({ alignmentProjectName: 'x'.repeat(100) })
        await expect(firstValueFrom(client.update(1, { ...UPDATE, name: 'Project #2' }))).rejects.toMatchObject({
            status: 400, error: { message: EpicWpProjectsMock.UNIQUE_VIOLATION },
        })
        expect((await firstValueFrom(client.fetchAll())).filter(project => project.id !== 1))
            .toEqual(getMockEpicWpProjectsList().filter(project => project.id !== 1))
    })

    it('checks in the order of the BFF and the DB agent: the die, the alignment project, the project, the name', async () => {
        const nameText = EpicWpProjectsMock.alignmentProjectNameText('data.update')

        await expect(firstValueFrom(client.update(999, { ...UPDATE, alignmentDie: '1.1', alignmentProjectName: '' })))
            .rejects.toMatchObject({ status: 400, error: { message: DIE_TEXT } })
        await expect(firstValueFrom(client.update(999, { ...UPDATE, alignmentProjectName: '' })))
            .rejects.toMatchObject({ status: 400, error: { message: nameText } })
        await expect(firstValueFrom(client.update(999, { ...UPDATE, name: 'Project #2' })))
            .rejects.toMatchObject({ status: 404 })
    })

    it('creates a project with the same rules', async () => {
        const create: EpicWpProjectCreateRequest = { ...UPDATE, wpMachineId: 1, waferTypeId: 1, name: 'Project #5' }

        expect(await firstValueFrom(client.create(create)))
            .toMatchObject({ id: 5, alignmentDie: '12,-3', alignmentProjectName: 'Align Project B' })
        expect(await firstValueFrom(client.create({ ...create, name: 'Project #6', alignmentProjectName: undefined })))
            .toMatchObject({ id: 6, alignmentProjectName: null })
        await expect(firstValueFrom(client.create({ ...create, name: 'Project #7', alignmentDie: 'a,b' })))
            .rejects.toMatchObject({ status: 400, error: { message: DIE_TEXT } })
        expect(await firstValueFrom(client.create({ ...create, name: 'Project #8', alignmentProjectName: '  ' })))
            .toMatchObject({ alignmentProjectName: null })
        await expect(firstValueFrom(client.create({ ...create, name: 'Project #9', alignmentProjectName: 'x'.repeat(101) })))
            .rejects.toMatchObject({ status: 400, error: { message: EpicWpProjectsMock.alignmentProjectNameText('data.create') } })
        await expect(firstValueFrom(client.create({ ...create, name: 'Project #1' })))
            .rejects.toMatchObject({ status: 400, error: { message: EpicWpProjectsMock.UNIQUE_VIOLATION } })
    })

})
