import { EventEmitter } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { MatDialog } from '@angular/material/dialog'
import { provideMockActions } from '@ngrx/effects/testing'
import { Action } from '@ngrx/store'
import { MockStore, provideMockStore } from '@ngrx/store/testing'
import { EpicNotificationService } from 'epic-ui/common/components'
import { Subject } from 'rxjs'
import { EpicWpProject } from 'svt-ts-types'

import { EpicWpProjectAdminUpdateDialog, EpicWpProjectAdminUpdateForm } from '../../models'
import { EpicWpProjectsActions, EpicWpProjectsStore } from '../../store'

import { EpicWpProjectAdminUpdateDialogService } from './epic-wp-project-admin-update-dialog.service'

import Form = EpicWpProjectAdminUpdateForm
import StoreActions = EpicWpProjectsActions


const MAP = '{"field":"value"}'

const PROJECT: EpicWpProject = {
    id: 1,
    wpMachineId: 1,
    waferTypeId: 2,
    name: 'Project #1',
    asicFamilyType: 'BABYMOSS',
    orientation: 'North',
    alignmentDie: '1.1',
    homeDie: '3.3',
    alignmentProjectName: null,
    local2GlobalMap: MAP,
}

describe('EpicWpProjectAdminUpdateDialogService', () => {

    let actions$: Subject<Action>
    let dispatch: ReturnType<typeof vi.fn>
    let dialog: { open: ReturnType<typeof vi.fn> }
    let dialogRef: {
        componentInstance: {
            submit$: EventEmitter<Form.FormData>
            destroyed$: Subject<void>
            isProcessing: boolean
            processingError: string | null
        }
        close: ReturnType<typeof vi.fn>
    }
    let service: EpicWpProjectAdminUpdateDialogService

    beforeEach(() => {
        actions$ = new Subject<Action>()
        dialogRef = {
            componentInstance: { submit$: new EventEmitter(), destroyed$: new Subject(), isProcessing: false, processingError: null },
            close: vi.fn(),
        }
        dialog = { open: vi.fn(() => dialogRef) }
        const state = EpicWpProjectsStore.reducer(
            EpicWpProjectsStore.defaultState,
            StoreActions.fetchAllSuccessAction({ entities: [PROJECT] }),
        )
        TestBed.configureTestingModule({
            providers: [
                provideMockActions(() => actions$),
                provideMockStore({ initialState: { [EpicWpProjectsStore.FEATURE_NAME]: state } }),
                { provide: MatDialog, useValue: dialog },
                { provide: EpicNotificationService, useValue: { doneMessage: vi.fn(), error: vi.fn() } },
            ],
        })
        dispatch = vi.fn()
        TestBed.inject(MockStore).dispatch = dispatch
        service = TestBed.inject(EpicWpProjectAdminUpdateDialogService)
    })

    /** The data that the dialog was opened with. */
    const dialogData = () => dialog.open.mock.calls[0][1].data as EpicWpProjectAdminUpdateDialog.Data

    /** Submits the form with these values, and gives the action that the service dispatched (the map is read async). */
    async function submit(formData: Form.FormData): Promise<Action> {
        dialogRef.componentInstance.submit$.emit(formData)
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalled())
        return dispatch.mock.calls[0][0] as Action
    }

    it('Edit: opens the form of the row in the mode Edit, and sends the update of that project, not a create', async () => {
        service.openDialog(1, { isEdit: true })

        expect(dialogData()).toMatchObject({ formData: { name: 'Project #1', alignmentDie: '1.1' }, isClone: false, isEdit: true })
        expect(EpicWpProjectAdminUpdateDialog.getFormMode(dialogData())).toBe(Form.FormMode.Edit)

        const action = await submit({ ...Form.toFormData(PROJECT), alignmentDie: '-1,1', alignmentProjectName: ' Align Project A ' })

        expect(action).toEqual(StoreActions.updateRequestAction({
            id: 1,
            update: {
                name: 'Project #1',
                asicFamilyType: 'BABYMOSS',
                orientation: 'North',
                alignmentDie: '-1,1',
                homeDie: '3.3',
                alignmentProjectName: 'Align Project A',
                local2GlobalMap: MAP,
            },
        }))
        expect(dialogRef.componentInstance.isProcessing).toBe(true)
    })

    it('Clone: sends a create with the machine and the wafer type', async () => {
        service.openDialog(1, { isClone: true })

        expect(EpicWpProjectAdminUpdateDialog.getFormMode(dialogData())).toBe(Form.FormMode.Create)
        const action = await submit({ ...Form.toFormData(PROJECT), name: 'Project #1 copy', alignmentDie: '1,1' })

        expect(action).toMatchObject({
            type: StoreActions.createRequestAction.type,
            create: { wpMachineId: 1, waferTypeId: 2, name: 'Project #1 copy' },
        })
    })

    it('an id without Edit or Clone opens the details, read only', () => {
        service.openDialog(1)

        expect(dialogData()).toMatchObject({ isClone: false, isEdit: false })
        expect(EpicWpProjectAdminUpdateDialog.getFormMode(dialogData())).toBe(Form.FormMode.Details)
    })

    it('closes the dialog when the update is done, and keeps it open with the text of the refusal', () => {
        service.openDialog(1, { isEdit: true })

        actions$.next(StoreActions.updateErrorAction({ error: { message: 'Wafer probe project 1 not found' } as Error }))
        expect(dialogRef.componentInstance.processingError).toBe('Wafer probe project 1 not found')
        expect(dialogRef.close).not.toHaveBeenCalled()

        actions$.next(StoreActions.updateSuccessAction({ entity: PROJECT }))
        expect(dialogRef.close).toHaveBeenCalled()
    })

})
