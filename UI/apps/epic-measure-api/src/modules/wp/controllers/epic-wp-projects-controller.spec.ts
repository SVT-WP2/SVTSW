// @vitest-environment node
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { RequestMethod } from '@nestjs/common/enums'
import { of } from 'rxjs'
import { EpicWpProject, EpicWpProjectUpdateRequest, SvtUserRole } from 'svt-ts-types'

import { EpicAuthMetadata } from '../../auth'
import { EpicWpProjectsService } from '../services'

import { EpicWpProjectsController } from './epic-wp-projects-controller'


const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'NKF7_Test_E',
    asicFamilyType: 'NKF7',
    orientation: 'East',
    alignmentDie: '-1,1',
    homeDie: '5,2',
    alignmentProjectName: 'Align_Project_A',
    local2GlobalMap: '[]',
}

describe('EpicWpProjectsController', () => {

    /** The handlers of the controller, by name, as the decorators see them. */
    const handler = (name: keyof EpicWpProjectsController) =>
        Object.getOwnPropertyDescriptor(EpicWpProjectsController.prototype, name).value as object

    it('serves PUT /wp-projects/:id for an Expert and the roles above it', () => {
        const update = handler('update')

        expect(Reflect.getMetadata(PATH_METADATA, EpicWpProjectsController)).toBe('/wp-projects')
        expect(RequestMethod[Reflect.getMetadata(METHOD_METADATA, update) as RequestMethod]).toBe('PUT')
        expect(Reflect.getMetadata(PATH_METADATA, update)).toBe('/:id')
        expect(Reflect.getMetadata(EpicAuthMetadata.MINIMUM_ROLE, update)).toBe(SvtUserRole.Expert)
        expect(Reflect.getMetadata(EpicAuthMetadata.PUBLIC, update)).toBeUndefined()
    })

    it('puts no role rule on the list, the one project and the create: they stay as they are', () => {
        for (const name of ['getAll', 'getOne', 'create'] as const) {
            expect(Reflect.getMetadata(EpicAuthMetadata.MINIMUM_ROLE, handler(name)), name).toBeUndefined()
        }
        expect(Reflect.getMetadata(EpicAuthMetadata.MINIMUM_ROLE, EpicWpProjectsController)).toBeUndefined()
    })

    it('sends the update of the project of the route and answers with the project as the DB agent stored it', async () => {
        const stored: EpicWpProject = { id: 3, wpMachineId: 1, waferTypeId: 1, ...UPDATE }
        const service = { update: vi.fn(() => of(stored)) }

        const answer = await new EpicWpProjectsController(service as unknown as EpicWpProjectsService).update(3, UPDATE)

        expect(service.update).toHaveBeenCalledWith(3, UPDATE)
        expect(answer).toBe(stored)
    })

})
