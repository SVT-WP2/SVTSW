import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute } from '@angular/router'
import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    EpicWpMachineAgentFacade,
    EpicWpMachineCommandConfirmDialog,
    EpicWpMachineCommandConfirmDialogService,
    EpicWpMachineSetupDialog,
    EpicWpMachineSetupDialogService,
    EpicWpMachineTakeOverDialogService,
} from 'epic-ui/shared/wp'
import { of } from 'rxjs'
import { EpicWpAgentCommand, EpicWpAgentState } from 'svt-ts-types'

import { EpicWpMachineDetailsPageComponent } from './epic-wp-machine-details-page.component'


const COMMANDS = EpicWpAgentMock.getCommands()

function command(name: string): EpicWpAgentCommand {
    return COMMANDS.find((item) => item.name === name)
}

/**
 * The wiring of the page (#437): which command asks first, and what the setup dialog gets. The components and the
 * dialogs have their own specs; here the template is left out and the facade and the dialog services are fakes.
 */
describe('EpicWpMachineDetailsPageComponent', () => {

    let page: EpicWpMachineDetailsPageComponent
    let confirmed: boolean
    let confirmData: EpicWpMachineCommandConfirmDialog.Data[]
    let setupData: EpicWpMachineSetupDialog.Data[]

    const facade = {
        machine: signal({ id: 1, name: 'CERN WP' }),
        state: signal<EpicWpAgentState | null>(null),
        start: vi.fn(),
        execute: vi.fn(() => Promise.resolve({ ok: true, value: null })),
        recordSetup: vi.fn(() => Promise.resolve({ ok: true, value: null })),
        whyCannotRun: vi.fn(() => null),
        whySetupCannotRun: vi.fn((kind: string) => (kind === 'probeCard' ? 'Needs the role Expert' : null)),
    }
    const confirmDialog = {
        openDialog: vi.fn((data: EpicWpMachineCommandConfirmDialog.Data) => {
            confirmData.push(data)
            return of(confirmed)
        }),
    }
    const setupDialog = {
        openDialog: vi.fn((data: EpicWpMachineSetupDialog.Data) => {
            setupData.push(data)
            return of(false)
        }),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        confirmed = true
        confirmData = []
        setupData = []
        facade.state.set(EpicWpAgentMock.newState({
            setup: { wafer: { id: 24, orientation: 'West', loadId: 7 }, probeCard: null },
        }))
        TestBed.configureTestingModule({
            providers: [
                { provide: ActivatedRoute, useValue: { snapshot: { params: { wpMachineId: '1' } } } },
                { provide: EpicWpMachineCommandConfirmDialogService, useValue: confirmDialog },
                { provide: EpicWpMachineSetupDialogService, useValue: setupDialog },
                { provide: EpicWpMachineTakeOverDialogService, useValue: { openDialog: vi.fn() } },
            ],
        })
        TestBed.overrideComponent(EpicWpMachineDetailsPageComponent, {
            set: { template: '', imports: [], providers: [{ provide: EpicWpMachineAgentFacade, useValue: facade }] },
        })
        page = TestBed.createComponent(EpicWpMachineDetailsPageComponent).componentInstance
    })

    describe('a command of the panel', () => {

        it('is sent at once, with its parameters, when it needs no confirmation', () => {
            page.onRun({ command: command('MoveChuckWide'), params: {} })
            page.onRun({ command: command('InitProbing'), params: { projectName: 'P1', alignmentProject: 'P1' } })
            expect(confirmDialog.openDialog).not.toHaveBeenCalled()
            expect(facade.execute.mock.calls).toEqual([
                ['MoveChuckWide', {}],
                ['InitProbing', { projectName: 'P1', alignmentProject: 'P1' }],
            ])
        })

        it('a Developer move asks first, naming the command; Run sends it with its parameters', () => {
            page.onRun({ command: command('MoveChuckXY'), params: { x: 1, y: 2, position: 'Zero' } })
            expect(confirmData).toEqual([{
                machineName: 'CERN WP',
                command: 'MoveChuckXY',
                summary: command('MoveChuckXY').summary,
                reasons: ['It is a command of the level Developer.', 'It moves the chuck.'],
            }])
            expect(facade.execute).toHaveBeenCalledWith('MoveChuckXY', { x: 1, y: 2, position: 'Zero' })
        })

        it('Cancel sends nothing; RestartTool asks too', () => {
            confirmed = false
            page.onRun({ command: command('MoveChuckZ'), params: { z: 100 } })
            page.onRun({ command: command('RestartTool'), params: {} })
            expect(confirmData.map((data) => data.command)).toEqual(['MoveChuckZ', 'RestartTool'])
            expect(facade.execute).not.toHaveBeenCalled()
        })

    })

    describe('Change of the setup', () => {

        it('the wafer: the dialog starts from the recorded wafer, follows the reason, and records through the facade', async () => {
            page.onChangeSetup('wafer')
            const [data] = setupData
            expect(data).toMatchObject({ kind: 'wafer', machineName: 'CERN WP', current: { id: 24, orientation: 'West' } })
            expect(data.disabledReason()).toBeNull()
            await data.record({ id: 25, orientation: 'North' })
            expect(facade.recordSetup).toHaveBeenCalledWith('wafer', { id: 25, orientation: 'North' })
        })

        it('the probe card: nothing recorded yet, its own reason, its own kind', async () => {
            page.onChangeSetup('probeCard')
            const [data] = setupData
            expect(data).toMatchObject({ kind: 'probeCard', current: null })
            expect(data.disabledReason()).toBe('Needs the role Expert')
            await data.record({ id: null, orientation: null })
            expect(facade.recordSetup).toHaveBeenCalledWith('probeCard', { id: null, orientation: null })
        })

    })

})
