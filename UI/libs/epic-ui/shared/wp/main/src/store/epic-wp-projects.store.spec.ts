import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { provideMockActions } from '@ngrx/effects/testing'
import { Action } from '@ngrx/store'
import { provideMockStore } from '@ngrx/store/testing'
import { EpicWpProjectsApiClient } from 'epic-ui/api'
import { firstValueFrom, Observable, of, Subject, throwError } from 'rxjs'
import { EpicWpProject, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { EpicWpProjectsActions } from './actions'
import { EpicWpProjectsEffects } from './effects'
import { EpicWpProjectsStore } from './epic-wp-projects.store'

import StoreActions = EpicWpProjectsActions


const PROJECT: EpicWpProject = {
    id: 1,
    wpMachineId: 1,
    waferTypeId: 1,
    name: 'Project #1',
    asicFamilyType: 'BABYMOSS',
    orientation: 'North',
    alignmentDie: '1.1',
    homeDie: '3.3',
    alignmentProjectName: null,
    local2GlobalMap: '{}',
}

const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'Project #1 B',
    asicFamilyType: 'BABYMOSS',
    orientation: 'South',
    alignmentDie: '1,1',
    homeDie: '3.3',
    alignmentProjectName: 'Align Project A',
    local2GlobalMap: '{}',
}

const UPDATED: EpicWpProject = { ...PROJECT, ...UPDATE }

/** The state after the list of the projects was fetched. */
function fetchedState(): EpicWpProjectsStore.State {
    return EpicWpProjectsStore.reducer(
        EpicWpProjectsStore.defaultState,
        StoreActions.fetchAllSuccessAction({ entities: [PROJECT, { ...PROJECT, id: 2, name: 'Project #2' }] }),
    )
}

describe('EpicWpProjectsStore: the update', () => {

    it('marks the update as running, then puts the changed row in the place of the old one', () => {
        const running = EpicWpProjectsStore.reducer(fetchedState(), StoreActions.updateRequestAction({ id: 1, update: UPDATE }))
        expect(running.updateProcessing).toEqual({ processing: true, processingError: null })

        const done = EpicWpProjectsStore.reducer(running, StoreActions.updateSuccessAction({ entity: UPDATED }))

        expect(done.entities.ids).toEqual([1, 2])
        expect(done.entities.entities[1]).toEqual(UPDATED)
        expect(done.entities.entities[2]?.name).toBe('Project #2')
        expect(done.updateProcessing).toEqual({ processing: false, processingError: null })
        expect(done.isAllDataFetched).toBe(true)
    })

    it('keeps the row as it was on an error, and keeps the error', () => {
        const error = new Error('Wafer probe project 1 not found')

        const state = EpicWpProjectsStore.reducer(fetchedState(), StoreActions.updateErrorAction({ error }))

        expect(state.entities.entities[1]).toEqual(PROJECT)
        expect(state.updateProcessing).toEqual({ processing: false, processingError: error })
    })

})

describe('EpicWpProjectsEffects: the update', () => {

    let actions$: Subject<Action>
    let apiClient: { update: ReturnType<typeof vi.fn> }
    let effects: EpicWpProjectsEffects

    beforeEach(() => {
        actions$ = new Subject<Action>()
        apiClient = { update: vi.fn() }
        TestBed.configureTestingModule({
            providers: [
                EpicWpProjectsEffects,
                provideMockActions(() => actions$),
                provideMockStore(),
                { provide: EpicWpProjectsApiClient, useValue: apiClient },
            ],
        })
        effects = TestBed.inject(EpicWpProjectsEffects)
    })

    /** The next action of the update effect after the request action. */
    function nextAfter(action: Action): Promise<Action> {
        const updateRequest$ = (effects as unknown as { updateRequest$: Observable<Action> }).updateRequest$
        const next = firstValueFrom(updateRequest$)
        actions$.next(action)
        return next
    }

    it('sends the update of the project and answers with the project as the BFF returned it', async () => {
        apiClient.update.mockReturnValue(of(UPDATED))

        const action = await nextAfter(StoreActions.updateRequestAction({ id: 1, update: UPDATE }))

        expect(apiClient.update).toHaveBeenCalledWith(1, UPDATE)
        expect(action).toEqual(StoreActions.updateSuccessAction({ entity: UPDATED }))
    })

    it('answers a refusal of the BFF with the error action', async () => {
        const error = new HttpErrorResponse({ status: 403, statusText: 'Forbidden' })
        apiClient.update.mockReturnValue(throwError(() => error))

        const action = await nextAfter(StoreActions.updateRequestAction({ id: 1, update: UPDATE }))

        expect(action).toEqual(StoreActions.updateErrorAction({ error }))
    })

})
