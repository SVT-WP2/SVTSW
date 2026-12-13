import { provideHttpClient } from '@angular/common/http'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentFunction,
    EpicWpAgentHint,
    EpicWpAgentMachineState,
    EpicWpAgentState,
} from 'svt-ts-types'

import { EpicWpMachineAgentFunctionRun, EpicWpMachineAgentFunctionsComponent } from './wp-machine-agent-functions'


const T0 = '2026-12-01T10:00:00.000Z'
const USER: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const CONNECTED = { connected: true, address: '192.0.2.10', port: 35555, since: T0, addressChanged: false, lastError: null }
const WAFER = { wafer: { id: 24, orientation: 'West', loadId: 7 }, probeCard: null }
const ALIGNMENT = { loadId: 7, alignedAt: T0, projectName: 'P1', alignmentProject: 'A1', die: { col: -1, row: 1 }, userId: 3 }
const F = EpicWpAgentFunction
const OPEN_PROJECT_WARNING = 'No project seems to be open on the machine. The agent reads it again before it moves, and refuses the move '
    + 'without one.'

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: EpicWpAgentMock.newState(change, T0) }
}

describe('EpicWpMachineAgentFunctionsComponent (#463)', () => {

    let fixture: ComponentFixture<EpicWpMachineAgentFunctionsComponent>
    let runs: EpicWpMachineAgentFunctionRun[]

    const root = () => fixture.nativeElement as HTMLElement
    const rowOf = (fn: EpicWpAgentFunction) => root().querySelector<HTMLElement>(`[data-test="function-${fn}"]`)
    const textIn = (target: Element | null, name: string) =>
        (target?.querySelector(`[data-test="${name}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim() || null
    const buttonOf = (fn: EpicWpAgentFunction) => rowOf(fn)?.querySelector<HTMLButtonElement>('button[data-test="function-run"]') ?? null

    function render(inputs: Record<string, unknown>): void {
        fixture = TestBed.createComponent(EpicWpMachineAgentFunctionsComponent)
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value)
        }
        fixture.detectChanges()
        runs = []
        fixture.componentInstance.run.subscribe((value) => runs.push(value))
    }

    function type(name: string, value: string): void {
        const input = root().querySelector<HTMLInputElement>(`[data-test="${name}"]`)!
        input.value = value
        input.dispatchEvent(new Event('input'))
        fixture.detectChanges()
    }

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideNoopAnimations()] })
    })

    it('a User sees the three moves and none of the functions of an Expert', () => {
        render({ agent: online({ connection: CONNECTED }), me: USER })

        const groups = [...root().querySelectorAll('[data-test^="function-group-"]')].map((group) => group.textContent?.trim())
        expect(groups).toEqual(['Load and unload'])
        expect([...root().querySelectorAll('[data-test="function-label"]')].map((label) => label.textContent?.trim()))
            .toEqual(['To separation', 'To the off-axis side', 'To the safe position'])
        for (const fn of [F.AlignLoadedWafer, F.MoveChuckToProbingArea, F.MoveToDie, F.Contact]) {
            expect(rowOf(fn)).toBeNull()
        }
        expect(buttonOf(F.MoveChuckToSafePosition)?.disabled).toBe(false)
    })

    it('an Expert sees every function; one that cannot run is disabled with its reason next to it', () => {
        render({ agent: online({ connection: CONNECTED }), me: EXPERT })

        expect(textIn(rowOf(F.MoveChuckToSeparation), 'function-reason')).toBeNull()
        expect(textIn(rowOf(F.AlignLoadedWafer), 'function-reason')).toBe('No wafer is recorded as loaded')
        expect(buttonOf(F.AlignLoadedWafer)?.disabled).toBe(true)
        expect(textIn(rowOf(F.Contact), 'function-reason')).toBe('No wafer is recorded as loaded')
        expect(textIn(rowOf(F.AlignLoadedWafer), 'function-summary')).toContain('Align the loaded wafer with a WP project of the DB')
        expect(textIn(rowOf(F.AlignLoadedWafer), 'mark-long')).toBe('takes long')
    })

    it('no user: says that the role has no function', () => {
        render({ agent: online(), me: null })

        expect(textIn(root(), 'functions-none')).toBe('epic-info Your role has no function of the machine')
    })

    it('the open project: a warning next to each function that needs one, which stays enabled', () => {
        const hints = [EpicWpAgentHint.OpenProject]
        render({ agent: online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT, hints }), me: EXPERT })

        expect(textIn(rowOf(F.MoveChuckToSafePosition), 'function-hint')).toBe(OPEN_PROJECT_WARNING)
        expect(buttonOf(F.MoveChuckToSafePosition)?.disabled).toBe(false)
        expect(textIn(rowOf(F.Contact), 'function-hint')).toBe(OPEN_PROJECT_WARNING)
        expect(textIn(rowOf(F.AlignLoadedWafer), 'function-hint')).toBeNull()
    })

    it('sends what each function asks for: nothing, the project (the dialog), a confirmation', () => {
        render({ agent: online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT }), me: EXPERT })

        buttonOf(F.MoveChuckToSafePosition)?.click()
        buttonOf(F.AlignLoadedWafer)?.click()
        buttonOf(F.Contact)?.click()

        expect(runs).toEqual([
            { fn: F.MoveChuckToSafePosition, ask: 'nothing', request: {} },
            { fn: F.AlignLoadedWafer, ask: 'project', request: {} },
            { fn: F.Contact, ask: 'confirm', request: {} },
        ])
    })

    it('To a die: col and row in place, or a label; Move waits for a whole die', () => {
        render({ agent: online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT }), me: EXPERT })
        expect(buttonOf(F.MoveToDie)?.disabled).toBe(true)

        type('die-col', '-1')
        expect(buttonOf(F.MoveToDie)?.disabled).toBe(true)
        type('die-row', '1')
        expect(buttonOf(F.MoveToDie)?.disabled).toBe(false)
        buttonOf(F.MoveToDie)?.click()

        fixture.componentInstance.dieForm.controls.by.setValue('label')
        fixture.detectChanges()
        expect(root().querySelector('[data-test="die-col"]')).toBeNull()
        expect(buttonOf(F.MoveToDie)?.disabled).toBe(true)
        type('die-label', 'A1')
        buttonOf(F.MoveToDie)?.click()

        expect(runs).toEqual([
            { fn: F.MoveToDie, ask: 'die', request: { col: -1, row: 1 } },
            { fn: F.MoveToDie, ask: 'die', request: { label: 'A1' } },
        ])
    })

    it('a function whose request is on its way is busy', () => {
        render({ agent: online({ connection: CONNECTED }), me: USER, sending: new Set([F.MoveChuckToOffAxis]) })

        expect(buttonOf(F.MoveChuckToOffAxis)?.disabled).toBe(true)
        expect(buttonOf(F.MoveChuckToOffAxis)?.textContent).toContain('Sending')
        expect(buttonOf(F.MoveChuckToSeparation)?.disabled).toBe(false)
    })

})
