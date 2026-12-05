// @vitest-environment node
import { firstValueFrom } from 'rxjs'
import { EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest, isEpicWpDie } from 'svt-ts-types'

import { EpicDbAgentWpProjectsService } from './epic-db-agent-wp-projects.service'


const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'Project #1 B',
    asicFamilyType: 'BABYMOSS',
    orientation: 'South',
    alignmentDie: '12, -3',
    homeDie: '3.3',
    alignmentProjectName: ' Align Project B ',
    local2GlobalMap: '{}',
}

const UPDATE_LENGTH_TEXT = 'data.update: alignmentProjectName must be 1 to 100 characters long'

describe('EpicDbAgentWpProjectsService (the mock DB agent)', () => {

    let service: EpicDbAgentWpProjectsService

    beforeEach(() => {
        service = new EpicDbAgentWpProjectsService()
    })

    it('has dies col,row only and made-up alignment projects, one of them its own project', async () => {
        const projects = await firstValueFrom(service.getAll())

        expect(projects.every(project => isEpicWpDie(project.alignmentDie))).toBe(true)
        expect(projects.some(project => project.alignmentProjectName === project.name)).toBe(true)
        expect(new Set(projects.map(project => project.name)).size).toBe(projects.length)
    })

    it('answers UpdateWaferProbeProject with the project as stored: the written die, the trimmed name, the same machine', async () => {
        const reply = await firstValueFrom(service.update(1, UPDATE))

        expect(reply).toMatchObject({
            type: 'UpdateWaferProbeProjectReply',
            status: 'Success',
            data: {
                entity: {
                    ...UPDATE, id: 1, wpMachineId: 1, waferTypeId: 1, alignmentDie: '12,-3', alignmentProjectName: 'Align Project B',
                },
            },
        })
        expect(await firstValueFrom(service.getOneById(1))).toEqual(reply.data.entity)
        expect((await firstValueFrom(service.update(1, { ...UPDATE, alignmentProjectName: null }))).data.entity.alignmentProjectName)
            .toBeNull()
    })

    it('refuses as the DB agent does, in its order: the name length, the die, the project, the unique name', async () => {
        const refusal = async (id: number, update: EpicWpProjectUpdateRequest) => {
            const { status, error } = await firstValueFrom(service.update(id, update))
            return { status, message: error?.message }
        }

        expect(await refusal(999, { ...UPDATE, alignmentProjectName: '  ', alignmentDie: '1.1' }))
            .toEqual({ status: 'BadRequest', message: UPDATE_LENGTH_TEXT })
        expect(await refusal(1, { ...UPDATE, alignmentProjectName: 'x'.repeat(101) }))
            .toEqual({ status: 'BadRequest', message: UPDATE_LENGTH_TEXT })
        expect(await refusal(999, { ...UPDATE, alignmentDie: '1.1' }))
            .toEqual({ status: 'BadRequest', message: 'data.update.alignmentDie must be two integers "col,row", for example "-1,1"' })
        expect(await refusal(999, { ...UPDATE, name: 'Project #2' }))
            .toEqual({ status: 'NotFound', message: 'Wafer probe project 999 not found' })
        expect(await refusal(1, { ...UPDATE, name: 'Project #2' }))
            .toEqual({ status: 'BadRequest', message: 'Failed entry creation: an entry with the same unique value already exists' })
        expect((await firstValueFrom(service.getOneById(1)))?.name).toBe('Project #1')
    })

    it('answers CreateWaferProbeProject with the same rules; a blank alignment project is not set', async () => {
        const create: EpicWpProjectCreateRequest = { ...UPDATE, wpMachineId: 1, waferTypeId: 1, name: 'Project #4' }

        expect((await firstValueFrom(service.create(create))).data.entity)
            .toMatchObject({ id: 4, alignmentDie: '12,-3', alignmentProjectName: 'Align Project B' })
        expect((await firstValueFrom(service.create({ ...create, name: 'Project #5', alignmentProjectName: '  ' }))).data.entity)
            .toMatchObject({ id: 5, alignmentProjectName: null })
        expect(await firstValueFrom(service.create({ ...create, name: 'Project #6', alignmentDie: '1.1' }))).toMatchObject({
            status: 'BadRequest', error: { message: 'data.create.alignmentDie must be two integers "col,row", for example "-1,1"' },
        })
        const tooLong = await firstValueFrom(service.create({ ...create, name: 'Project #6', alignmentProjectName: 'x'.repeat(101) }))
        expect(tooLong).toMatchObject({
            status: 'BadRequest', error: { message: 'data.create: alignmentProjectName must be 1 to 100 characters long' },
        })
        expect(await firstValueFrom(service.create(create))).toMatchObject({ status: 'BadRequest' })
        expect(await firstValueFrom(service.getAll())).toHaveLength(5)
    })

})
