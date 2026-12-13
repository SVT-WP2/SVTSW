import { HttpErrorResponse } from '@angular/common/http'
import { EventEmitter } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { MatDialog } from '@angular/material/dialog'
import { provideMockActions } from '@ngrx/effects/testing'
import { Action } from '@ngrx/store'
import { MockStore, provideMockStore } from '@ngrx/store/testing'
import { EpicTestProcessingApiClient } from 'epic-ui/api'
import { EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { EpicNotificationService } from 'epic-ui/common/components'
import { of, Subject } from 'rxjs'
import { EpicSvtTestType } from 'svt-ts-types'

import { EpicSvtTestTypeFamilyUpdateDialog } from '../dialogs'
import { EpicSvtTestTypeFamilyUpdateForm } from '../forms'
import { EpicSvtTestTypesActions, EpicSvtTestTypesStore } from '../store'

import { EpicSvtTestTypeFamilyUpdateDialogService } from './epic-svt-test-type-family-update-dialog.service'

import Form = EpicSvtTestTypeFamilyUpdateForm
import StoreActions = EpicSvtTestTypesActions


const SWEEP: EpicSvtTestType = { id: 3, name: 'Dummy voltage sweep', dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'VoltageSweep' }

describe('EpicSvtTestTypeFamilyUpdateDialogService', () => {

    let actions$: Subject<Action>
    let dispatch: ReturnType<typeof vi.fn>
    let dialog: { open: ReturnType<typeof vi.fn> }
    let notification: { doneMessage: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
    let dialogRef: {
        componentInstance: {
            submit$: EventEmitter<Form.FormData>
            destroyed$: Subject<void>
            isProcessing: boolean
            processingError: string | null
        }
        close: ReturnType<typeof vi.fn>
    }
    let service: EpicSvtTestTypeFamilyUpdateDialogService

    beforeEach(() => {
        actions$ = new Subject<Action>()
        dialogRef = {
            componentInstance: { submit$: new EventEmitter(), destroyed$: new Subject(), isProcessing: false, processingError: null },
            close: vi.fn(),
        }
        dialog = { open: vi.fn(() => dialogRef) }
        notification = { doneMessage: vi.fn(), error: vi.fn() }
        TestBed.configureTestingModule({
            providers: [
                provideMockActions(() => actions$),
                provideMockStore({ initialState: { [EpicSvtTestTypesStore.FEATURE_NAME]: EpicSvtTestTypesStore.defaultState } }),
                { provide: MatDialog, useValue: dialog },
                { provide: EpicNotificationService, useValue: notification },
                {
                    provide: EpicTestProcessingApiClient,
                    useValue: {
                        fetchSetups: () => of([{
                            testSetupId: 1,
                            online: true,
                            receivedAt: null,
                            state: EpicTestProcessingMock.newState(1),
                        }]),
                    },
                },
            ],
        })
        dispatch = vi.fn()
        TestBed.inject(MockStore).dispatch = dispatch
        service = TestBed.inject(EpicSvtTestTypeFamilyUpdateDialogService)
    })

    /** The data that the dialog was opened with. */
    const dialogData = () => dialog.open.mock.calls[0][1].data as EpicSvtTestTypeFamilyUpdateDialog.Data

    /** Saves the form with these values, and gives the actions that the service dispatched. */
    function save(formData: Form.FormData): Action[] {
        dialogRef.componentInstance.submit$.emit(formData)
        return dispatch.mock.calls.map(([action]) => action as Action)
    }

    it('opens the dialog filled with the current family and the name of the test type', () => {
        service.openDialog(SWEEP)

        expect(dialogData()).toMatchObject({
            testTypeName: 'Dummy voltage sweep',
            formData: { family: 'Dummy', familyTestType: 'VoltageSweep' },
        })
    })

    it('gives the dialog the offer of the agents online now, read once (#479)', () => {
        service.openDialog(SWEEP)

        expect(dialogData().familyOffer?.()).toEqual(new Map([['Dummy', ['SelfCheck', 'VoltageSweep']]]))
    })

    it('dispatches updateRequestAction of the store with the two fields only, trimmed', () => {
        service.openDialog(SWEEP)

        expect(save({ family: 'Dummy ', familyTestType: ' SelfCheck' })).toEqual([
            StoreActions.updateRequestAction({ id: 3, update: { family: 'Dummy', familyTestType: 'SelfCheck' } }),
        ])
        expect(dialogRef.componentInstance.isProcessing).toBe(true)
    })

    it('clears the family with two nulls when both fields are empty', () => {
        service.openDialog(SWEEP)

        expect(save({ family: '', familyTestType: null })).toEqual([
            StoreActions.updateRequestAction({ id: 3, update: { family: null, familyTestType: null } }),
        ])
    })

    it('closes the dialog when the store has the updated test type, and hands it over', () => {
        const onSuccess = vi.fn()
        service.openDialog(SWEEP, { onSuccess })
        save({ family: null, familyTestType: null })

        const cleared = { ...SWEEP, family: null, familyTestType: null }
        actions$.next(StoreActions.updateSuccessAction({ entity: cleared }))

        expect(onSuccess).toHaveBeenCalledWith(cleared)
        expect(dialogRef.close).toHaveBeenCalled()
        expect(notification.doneMessage).toHaveBeenCalled()
    })

    it('keeps the dialog open with the text of the refusal, and can send again', () => {
        service.openDialog(SWEEP)
        save({ family: 'Dummy', familyTestType: 'SelfCheck' })

        const error = new HttpErrorResponse({
            status: 404,
            error: { statusCode: 404, message: 'Test type 3 not found', error: 'Not Found' },
        })
        actions$.next(StoreActions.updateErrorAction({ error }))

        expect(dialogRef.componentInstance.processingError).toBe('Test type 3 not found')
        expect(dialogRef.componentInstance.isProcessing).toBe(false)
        expect(dialogRef.close).not.toHaveBeenCalled()

        expect(save({ family: 'Dummy', familyTestType: 'SelfCheck' })).toHaveLength(2)
    })

})

describe('EpicSvtTestTypesStore: an update', () => {

    it('replaces the test type with the one of the answer', () => {
        const state = EpicSvtTestTypesStore.reducer(
            EpicSvtTestTypesStore.defaultState,
            StoreActions.fetchAllSuccessAction({ testTypes: [SWEEP], testTypeConfigs: [] }),
        )

        const updated = EpicSvtTestTypesStore.reducer(
            state,
            StoreActions.updateSuccessAction({ entity: { ...SWEEP, family: null, familyTestType: null } }),
        )

        expect(updated.testTypes.entities[3]).toEqual({ ...SWEEP, family: null, familyTestType: null })
    })

})
