import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { EpicWpProject, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { EpicWpProjectsApiClient } from './epic-wp-projects.api-client'


const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'Project #3',
    asicFamilyType: 'BABYMOSS',
    orientation: 'South',
    alignmentDie: '-1,1',
    homeDie: '3.3',
    alignmentProjectName: null,
    local2GlobalMap: '{}',
}

describe('EpicWpProjectsApiClient', () => {

    let client: EpicWpProjectsApiClient
    let http: HttpTestingController

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
        client = TestBed.inject(EpicWpProjectsApiClient)
        http = TestBed.inject(HttpTestingController)
    })

    afterEach(() => {
        http.verify()
    })

    it('update: PUT /api/wp-projects/:id with the seven keys, and answers with the project of the BFF', async () => {
        const stored: EpicWpProject = { id: 3, wpMachineId: 2, waferTypeId: 1, ...UPDATE }

        const answer = firstValueFrom(client.update(3, UPDATE))
        const request = http.expectOne('/api/wp-projects/3')
        request.flush(stored)

        expect(request.request.method).toBe('PUT')
        expect(request.request.body).toEqual(UPDATE)
        expect(await answer).toEqual(stored)
    })

    it('create: POST /api/wp-projects', () => {
        client.create({ ...UPDATE, wpMachineId: 2, waferTypeId: 1 }).subscribe()

        const request = http.expectOne('/api/wp-projects')
        expect(request.request.method).toBe('POST')
        expect(request.request.body).toEqual({ ...UPDATE, wpMachineId: 2, waferTypeId: 1 })
        request.flush({})
    })

})
