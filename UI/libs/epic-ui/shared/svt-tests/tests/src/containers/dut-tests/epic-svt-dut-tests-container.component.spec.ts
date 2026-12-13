import { Component, EventEmitter, Input, Output, signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { MatTooltip } from '@angular/material/tooltip'
import { By } from '@angular/platform-browser'
import { EpicSupervisorApiClient } from 'epic-ui/api'
import { EpicSupervisorMock } from 'epic-ui/api/__mock__'
import { EpicAuthService } from 'epic-ui/common/auth'
import { EpicNotificationService } from 'epic-ui/common/components'
import { EpicSupervisorFacade, EpicTestProcessingFacade } from 'epic-ui/shared/svt-tests'
import { BehaviorSubject, EMPTY, of, Subject } from 'rxjs'
import {
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestsResult,
    EpicSvtDutEntityName,
    EpicSvtTestStatus,
    SvtAuthUser,
} from 'svt-ts-types'

import { EpicSvtDutTestsListComponent, EpicSvtTestsSelectionBarComponent } from '../../components'
import { EpicSvtTestsGrid, EpicSvtTestsSelection } from '../../models'
import {
    EpicSvtDutTestsDataSource,
    EpicSvtTestAbortDialogService,
    EpicSvtTestCancelDialogService,
    EpicSvtTestsCancelSelectedDialogService,
    EpicSvtTestsListFilterDataSource,
} from '../../services'

import { EpicSvtDutTestsContainerComponent } from './epic-svt-dut-tests-container.component'


describe('EpicSvtDutTestsContainerComponent: several tests at once (#491)', () => {

    let fixture: ComponentFixture<EpicSvtDutTestsContainerComponent>
    let container: EpicSvtDutTestsContainerComponent
    let clearSelection: ReturnType<typeof vi.fn>

    const supervisor = {
        sending: signal(new Set<number>()),
        placeByTestId: signal(new Map()),
        setupById: signal(new Map()),
        down: signal(false),
        known: signal(true),
        online: signal(true),
        calling: signal(false),
        testChanged$: EMPTY,
        run: vi.fn(),
        cancel: vi.fn(),
        rowRead: vi.fn(),
    }
    const processing = {
        runningByTestId: signal(new Map()),
        lastByTestId: signal(new Map()),
        sending: signal(new Set<number>()),
        streamDown: signal(false),
        testChanged$: EMPTY,
        connect: vi.fn(),
    }
    const answer = new Subject<boolean>()
    const cancelSelectedDialog = { ask: vi.fn(() => answer.asObservable()) }

    function runClick(testIds: number[], pickedIds: number[]): EpicSvtTestsSelection.Click {
        return { button: { label: '', testIds, disabled: false, tooltip: '' }, pickedIds }
    }

    function cancelClick(
        testIds: number[], waitingIds: number[], runningIds: number[], pickedIds = testIds,
    ): EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton> {
        return { button: { label: '', testIds, waitingIds, runningIds, disabled: false, tooltip: '' }, pickedIds }
    }

    beforeEach(() => {
        vi.clearAllMocks()
        TestBed.overrideComponent(EpicSvtDutTestsListComponent, { set: { template: '', imports: [] } })
        TestBed.overrideComponent(EpicSvtDutTestsContainerComponent, {
            set: {
                template: '<epic-svt-dut-tests-list [entitiesList]="[]" [selectionContext]="selectionContext()"/>',
                imports: [EpicSvtDutTestsListComponent],
                providers: [
                    {
                        provide: EpicSvtDutTestsDataSource,
                        useValue: {
                            data$: of([]), loadingProcessing$: of({}), setFilter: vi.fn(), disconnect: vi.fn(), hasRow: () => false,
                        },
                    },
                    { provide: EpicSvtTestsListFilterDataSource, useValue: { data$: of(null), load: vi.fn(), disconnect: vi.fn() } },
                    { provide: EpicTestProcessingFacade, useValue: processing },
                    { provide: EpicSupervisorFacade, useValue: supervisor },
                ],
            },
        })
        TestBed.configureTestingModule({
            providers: [
                { provide: EpicAuthService, useValue: { user$: new BehaviorSubject<SvtAuthUser | null>(null) } },
                { provide: EpicSvtTestsCancelSelectedDialogService, useValue: cancelSelectedDialog },
                { provide: EpicSvtTestCancelDialogService, useValue: { ask: vi.fn() } },
                { provide: EpicSvtTestAbortDialogService, useValue: { ask: vi.fn() } },
            ],
        })
        fixture = TestBed.createComponent(EpicSvtDutTestsContainerComponent)
        fixture.componentRef.setInput('dutEntityName', EpicSvtDutEntityName.Asic)
        fixture.componentRef.setInput('dutId', 1)
        fixture.detectChanges()
        container = fixture.componentInstance
        clearSelection = vi.fn()
        container.list()!.clearSelection = clearSelection
    })

    it('runs the picked tests with one call, and lets go of the picks of the click after the answer', async () => {
        const items = [{ testId: 3, outcome: EpicSupervisorTestOutcome.Queued, testSetupId: 1, message: null }]
        supervisor.run.mockResolvedValue({ ok: true, items })

        container.onRunSelected(runClick([3, 7], [3, 7, 9]))
        await vi.waitFor(() => expect(clearSelection).toHaveBeenCalledTimes(1))

        expect(supervisor.run.mock.calls).toEqual([[[3, 7]]])
        expect(clearSelection.mock.calls).toEqual([[[3, 7, 9]]])
    })

    it('keeps the picks when the whole request is refused: the person can try again', async () => {
        supervisor.run.mockResolvedValue({ ok: false, message: 'The Supervisor does not run: tests cannot be queued or cancelled now' })

        container.onRunSelected(runClick([3, 7], [3, 7]))
        await vi.waitFor(() => expect(supervisor.run).toHaveBeenCalledTimes(1))
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(clearSelection).not.toHaveBeenCalled()
    })

    it('asks once with the two counts before "Cancel selected", then cancels all with one call and lets go of the picks', async () => {
        supervisor.cancel.mockResolvedValue({ ok: true, items: [] })

        container.onCancelSelected(cancelClick([4, 5, 6], [4, 5], [6]))
        expect(cancelSelectedDialog.ask.mock.calls).toEqual([[2, 1]])
        expect(supervisor.cancel).not.toHaveBeenCalled()
        answer.next(true)
        await vi.waitFor(() => expect(clearSelection).toHaveBeenCalledTimes(1))

        expect(supervisor.cancel.mock.calls).toEqual([[[4, 5, 6]]])
        expect(clearSelection.mock.calls).toEqual([[[4, 5, 6]]])
    })

    it('sends nothing when the person keeps the tests', () => {
        container.onCancelSelected(cancelClick([4], [4], []))
        answer.next(false)

        expect(supervisor.cancel).not.toHaveBeenCalled()
        expect(clearSelection).not.toHaveBeenCalled()
    })

    it('gives the list the state of the calls and of the Supervisor', () => {
        const list = container.list()!
        expect(list.selectionContext()).toEqual({ calling: false, supervisor: 'online' })

        supervisor.calling.set(true)
        supervisor.online.set(false)
        fixture.detectChanges()
        expect(list.selectionContext()).toEqual({ calling: true, supervisor: 'down' })

        supervisor.calling.set(false)
        supervisor.online.set(true)
    })

})


/** The grid of the list without the grid (jsdom draws none): the inputs that the list gives it, and its events. */
@Component({
    selector: 'ag-grid-angular',
    template: '',
})
class AgGridStubComponent {

    @Input() columnDefs: unknown
    @Input() gridOptions: unknown
    @Input() rowSelection: unknown
    @Input() rowData: unknown
    @Output() gridReady = new EventEmitter<unknown>()
    @Output() selectionChanged = new EventEmitter<unknown>()
    @Output() rowDataUpdated = new EventEmitter<unknown>()
    @Output() rowClicked = new EventEmitter<unknown>()
    @Output() cellEvent$ = new EventEmitter<unknown>()

}

function testRow(id: number, status: EpicSvtTestStatus): EpicSvtTestsGrid.RowEntity {
    return {
        id,
        dutEntityName: EpicSvtDutEntityName.Asic,
        dutId: 1,
        testTypeConfigId: 1,
        testSetupConfigId: 1,
        createdAt: '2026-12-13T08:00:00.000Z',
        startedAt: null,
        finishedAt: null,
        pathToResult: null,
        testResultStatus: null,
        resultMessage: null,
        status,
        createdByUserId: 2,
        createdByUserName: 'Operator',
        queuedAt: null,
        queuedByUserId: null,
        queuedByUserName: null,
        testType: null,
        testTypeConfig: null,
        testSetup: null,
        testSetupConfig: null,
    }
}

describe('EpicSvtDutTestsContainerComponent: the bar while a call takes long (SHOULD-1 of the review of #491)', () => {

    const ON_ITS_WAY = 'A request is on its way: wait for its answer'
    const received: EpicSupervisorStateReceived = {
        online: true, receivedAt: '2026-12-13T08:00:00.000Z', state: EpicSupervisorMock.newState(),
    }
    const processing = {
        runningByTestId: signal(new Map()),
        lastByTestId: signal(new Map()),
        sending: signal(new Set<number>()),
        streamDown: signal(false),
        supervisor: signal<EpicSupervisorStateReceived | null>(received),
        supervisorKnown: signal(true),
        supervisor$: EMPTY,
        testChanged$: EMPTY,
        connect: vi.fn(),
    }
    const supervisorApi = { fetchState: vi.fn(), runTests: vi.fn(), cancelTests: vi.fn() }
    const notifications = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }

    let fixture: ComponentFixture<EpicSvtDutTestsContainerComponent>

    /** The label, the state and the tooltip of a button of the bar, as a person meets them. */
    function shown(dataTest: 'selection-run' | 'selection-cancel'): { label: string; disabled: boolean; tooltip: string } {
        fixture.detectChanges()
        const element = fixture.nativeElement as HTMLElement
        const button = element.querySelector<HTMLButtonElement>(`[data-test="${dataTest}"]`)!
        const tooltip = fixture.debugElement.query(By.css(`[data-test="${dataTest}-tooltip"]`)).injector.get(MatTooltip).message
        return { label: element.querySelector(`[data-test="${dataTest}-label"]`)!.textContent.trim(), disabled: button.disabled, tooltip }
    }

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        TestBed.overrideComponent(EpicSvtDutTestsListComponent, {
            set: { imports: [AgGridStubComponent, EpicSvtTestsSelectionBarComponent] },
        })
        TestBed.overrideComponent(EpicSvtDutTestsContainerComponent, {
            set: {
                // the list as the container puts it, with `canRun` set: the role is the spec of the lists
                template: `<epic-svt-dut-tests-list [entitiesList]="[]"
                                                     [live]="live()"
                                                     [canRun]="true"
                                                     [selectionContext]="selectionContext()"
                                                     (runSelected$)="onRunSelected($event)"/>`,
                imports: [EpicSvtDutTestsListComponent],
                providers: [
                    {
                        provide: EpicSvtDutTestsDataSource,
                        useValue: {
                            data$: of([]), loadingProcessing$: of({}), setFilter: vi.fn(), disconnect: vi.fn(), hasRow: () => false,
                        },
                    },
                    { provide: EpicSvtTestsListFilterDataSource, useValue: { data$: of(null), load: vi.fn(), disconnect: vi.fn() } },
                    { provide: EpicTestProcessingFacade, useValue: processing },
                    // the real facade of the Supervisor: it puts the tests of a call into `sending` at once
                    EpicSupervisorFacade,
                ],
            },
        })
        TestBed.configureTestingModule({
            providers: [
                { provide: EpicSupervisorApiClient, useValue: supervisorApi },
                { provide: EpicNotificationService, useValue: notifications },
                { provide: EpicAuthService, useValue: { user$: new BehaviorSubject<SvtAuthUser | null>(null) } },
                { provide: EpicSvtTestsCancelSelectedDialogService, useValue: { ask: vi.fn() } },
                { provide: EpicSvtTestCancelDialogService, useValue: { ask: vi.fn() } },
                { provide: EpicSvtTestAbortDialogService, useValue: { ask: vi.fn() } },
            ],
        })
        fixture = TestBed.createComponent(EpicSvtDutTestsContainerComponent)
        fixture.componentRef.setInput('dutEntityName', EpicSvtDutEntityName.Asic)
        fixture.componentRef.setInput('dutId', 1)
        fixture.detectChanges()
    })

    afterEach(() => {
        TestBed.resetTestingModule()
        vi.useRealTimers()
    })

    it('keeps the count of the picked tests and says that a request is on its way, on both buttons, until the answer', async () => {
        const answer$ = new Subject<EpicSupervisorTestsResult>()
        supervisorApi.runTests.mockReturnValue(answer$)
        const list = fixture.componentInstance.list()!
        list.selectedRows.set([
            testRow(3, EpicSvtTestStatus.Pending), testRow(7, EpicSvtTestStatus.Pending), testRow(5, EpicSvtTestStatus.Queued),
        ])
        expect(shown('selection-run')).toMatchObject({ label: 'Run selected (2)', disabled: false })

        ;(fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-test="selection-run"]')!.click()
        // the call takes long: the BFF waits up to 15 s for the Supervisor
        vi.advanceTimersByTime(10_000)

        expect(supervisorApi.runTests.mock.calls).toEqual([[[3, 7]]])
        expect(shown('selection-run')).toEqual({ label: 'Run selected (2)', disabled: true, tooltip: ON_ITS_WAY })
        expect(shown('selection-cancel')).toEqual({ label: 'Cancel selected (1)', disabled: true, tooltip: ON_ITS_WAY })

        const items = [3, 7].map((testId) => ({ testId, outcome: EpicSupervisorTestOutcome.Queued, testSetupId: 1, message: null }))
        answer$.next({ items })
        answer$.complete()
        await vi.waitFor(() => expect(notifications.success).toHaveBeenCalledWith('2 tests are in the queue', 'Run 2 tests', false))

        // the picks of the click are let go (the list has no grid here, so it holds no other pick)
        expect(shown('selection-run'))
            .toMatchObject({ label: 'Run selected (0)', disabled: true, tooltip: 'Pick Pending tests to run them' })
    })

})
