import { provideHttpClient } from '@angular/common/http'
import { signal, WritableSignal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { provideTranslateService } from '@ngx-translate/core'
import { EpicWafersApiClient, EpicWpProbeCardsApiClient } from 'epic-ui/api'
import { EpicEnumsFacade } from 'epic-ui/shared'
import { of, throwError } from 'rxjs'

import { EpicWpMachineCommandConfirmDialog, EpicWpMachineSetupDialog } from '../models'

import { EpicWpMachineCommandConfirmDialogComponent } from './wp-machine-command-confirm'
import { EpicWpMachineSetupDialogComponent } from './wp-machine-setup'

import Dialog = EpicWpMachineSetupDialog


const WAFERS = [{ id: 24, serialNumber: 'W-0024' }, { id: 25, serialNumber: 'W-0025' }]
const PROBE_CARDS = [{ id: 3, name: 'Probe Card #3' }]
const ORIENTATIONS = ['North', 'East', 'South', 'West']

function textOf(target: Element | null): string | null {
    return target ? (target.textContent ?? '').replace(/\s+/g, ' ').trim() : null
}

describe('the dialogs of the page of a WP machine', () => {

    let fixture: ComponentFixture<EpicWpMachineSetupDialogComponent>
    let disabledReason: WritableSignal<string | null>
    let record: ReturnType<typeof vi.fn>
    const dialogRef = { close: vi.fn() }
    const wafersApi = { fetchAll: vi.fn(() => of(WAFERS)) }
    const probeCardsApi = { fetchAll: vi.fn(() => of(PROBE_CARDS)) }
    const enumsFacade = { fetchByEnumName: vi.fn(() => of(ORIENTATIONS)) }

    const button = (name: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`[data-test="${name}"]`)!
    const text = (name: string) => textOf((fixture.nativeElement as HTMLElement).querySelector(`[data-test="${name}"]`))

    function open(kind: Dialog.Data['kind'], current: Dialog.Request | null = null): void {
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideNoopAnimations(),
                provideTranslateService(),
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { kind, machineName: 'CERN WP', current, disabledReason, record } satisfies Dialog.Data,
                },
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: EpicWafersApiClient, useValue: wafersApi },
                { provide: EpicWpProbeCardsApiClient, useValue: probeCardsApi },
                { provide: EpicEnumsFacade, useValue: enumsFacade },
            ],
        })
        fixture = TestBed.createComponent(EpicWpMachineSetupDialogComponent)
        fixture.detectChanges()
    }

    beforeEach(() => {
        vi.clearAllMocks()
        disabledReason = signal(null)
        record = vi.fn(() => Promise.resolve({ ok: true, value: null }))
    })

    describe('the loaded wafer', () => {

        it('says that it records only, and lists the wafers and the orientations', () => {
            open('wafer')
            expect(text('setup-note'))
                .toBe('epic-info This records what is on the machine. It moves nothing. Recording a wafer resets its alignment.')
            expect(fixture.componentInstance.options()).toEqual([{ id: 24, label: 'W-0024' }, { id: 25, label: 'W-0025' }])
            expect(fixture.componentInstance.orientations()).toEqual(ORIENTATIONS)
            expect(enumsFacade.fetchByEnumName).toHaveBeenCalledWith('waferMapOrientation')
        })

        it('Record needs a wafer and its orientation; then it sends them and closes', async () => {
            open('wafer')
            expect(button('setup-record').disabled).toBe(true)
            fixture.componentInstance.idControl.setValue(25)
            fixture.detectChanges()
            expect(button('setup-record').disabled).toBe(true)
            fixture.componentInstance.orientationControl.setValue('East')
            fixture.detectChanges()
            expect(button('setup-record').disabled).toBe(false)

            await fixture.componentInstance.onRecord()
            expect(record).toHaveBeenCalledWith({ id: 25, orientation: 'East' })
            expect(dialogRef.close).toHaveBeenCalledWith(true)
        })

        it('starts from what the state records', () => {
            open('wafer', { id: 24, orientation: 'West' })
            expect(fixture.componentInstance.idControl.value).toBe(24)
            expect(fixture.componentInstance.orientationControl.value).toBe('West')
        })

        it('Record as unloaded sends no wafer', async () => {
            open('wafer', { id: 24, orientation: 'West' })
            expect(textOf(button('setup-nothing'))).toBe('Record as unloaded')
            button('setup-nothing').click()
            await fixture.whenStable()
            expect(record).toHaveBeenCalledWith({ id: null, orientation: null })
            expect(dialogRef.close).toHaveBeenCalledWith(true)
        })

        it('Record as unloaded is disabled while no wafer is recorded (the DB agent refuses to unload nothing)', async () => {
            open('wafer')
            expect(button('setup-nothing').disabled).toBe(true)
            button('setup-nothing').click()
            await fixture.whenStable()
            expect(record).not.toHaveBeenCalled()
        })

        it('an error of the agent is shown, and the dialog stays open', async () => {
            record.mockResolvedValue({ ok: false, message: 'orientation is required with a wafer: North, East, South or West' })
            open('wafer', { id: 24, orientation: 'West' })
            await fixture.componentInstance.onRecord()
            fixture.detectChanges()
            expect(text('setup-error')).toBe('epic-info orientation is required with a wafer: North, East, South or West')
            expect(dialogRef.close).not.toHaveBeenCalled()
            expect(button('setup-record').disabled).toBe(false)
        })

        it('disabled with the reason while it cannot record (another user, a command that runs)', async () => {
            disabledReason.set('Held by Mock Operator')
            open('wafer', { id: 24, orientation: 'West' })
            expect(text('setup-disabled')).toBe('epic-info Held by Mock Operator')
            expect(button('setup-record').disabled).toBe(true)
            expect(button('setup-nothing').disabled).toBe(true)
            await fixture.componentInstance.onRecord()
            expect(record).not.toHaveBeenCalled()

            disabledReason.set(null)
            fixture.detectChanges()
            expect(button('setup-record').disabled).toBe(false)
        })

        it('a list that cannot be read says so', () => {
            wafersApi.fetchAll.mockReturnValueOnce(throwError(() => new Error('down')))
            open('wafer')
            expect(text('setup-load-error')).toBe('epic-info The list of the wafers could not be read')
        })

    })

    describe('the probe card', () => {

        it('lists the probe cards; the orientation is optional', async () => {
            open('probeCard')
            expect(fixture.componentInstance.options()).toEqual([{ id: 3, label: 'Probe Card #3' }])
            expect(button('setup-nothing').disabled).toBe(true)
            fixture.componentInstance.idControl.setValue(3)
            fixture.detectChanges()
            expect(button('setup-record').disabled).toBe(false)
            await fixture.componentInstance.onRecord()
            expect(record).toHaveBeenCalledWith({ id: 3, orientation: null })
        })

        it('Record as removed sends none; disabled while none is recorded', async () => {
            open('probeCard', { id: 3, orientation: 'North' })
            expect(textOf(button('setup-nothing'))).toBe('Record as removed')
            expect(button('setup-nothing').disabled).toBe(false)
            await fixture.componentInstance.onRecordNothing()
            expect(record).toHaveBeenCalledWith({ id: null, orientation: null })
        })

    })

    describe('EpicWpMachineCommandConfirmDialogComponent', () => {

        it('names the command and says why it asks', () => {
            TestBed.configureTestingModule({
                providers: [
                    provideNoopAnimations(),
                    provideTranslateService(),
                    {
                        provide: MAT_DIALOG_DATA,
                        useValue: {
                            machineName: 'CERN WP',
                            command: 'MoveChuckXY',
                            summary: 'Move the chuck in X and Y',
                            reasons: ['It is a command of the level Developer.', 'It moves the chuck.'],
                        } satisfies EpicWpMachineCommandConfirmDialog.Data,
                    },
                ],
            })
            const confirm = TestBed.createComponent(EpicWpMachineCommandConfirmDialogComponent)
            confirm.detectChanges()
            const root = confirm.nativeElement as HTMLElement
            expect(textOf(root.querySelector('[data-test="confirm-summary"]'))).toBe('MoveChuckXY: Move the chuck in X and Y')
            expect(Array.from(root.querySelectorAll('[data-test="confirm-reason"]')).map(textOf))
                .toEqual(['It is a command of the level Developer.', 'It moves the chuck.'])
            expect(textOf(root.querySelector('[data-test="confirm-run"]'))).toBe('Run MoveChuckXY')
        })

    })

})
