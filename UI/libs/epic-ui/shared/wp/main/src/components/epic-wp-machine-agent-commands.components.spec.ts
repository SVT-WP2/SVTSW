import { provideHttpClient } from '@angular/common/http'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentHint,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentState,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from '../models'

import { EpicWpMachineAgentActivityComponent } from './wp-machine-agent-activity'
import { EpicWpMachineAgentCommandRun, EpicWpMachineAgentCommandsComponent } from './wp-machine-agent-commands'
import { EpicWpMachineAgentStateComponent } from './wp-machine-agent-state'


// The specs run in UTC (vitest.config.ts).
const T0 = '2026-12-01T10:00:00.000Z'
const DEVELOPER: SvtAuthUser = { id: 2, login: 'developer', name: 'Mock Developer', role: SvtUserRole.Developer }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const CONNECTED = { connected: true, address: '192.0.2.10', port: 35555, since: T0, addressChanged: false, lastError: null }
const COMMANDS = EpicWpAgentMock.getCommands()

function state(change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    return EpicWpAgentMock.newState(change, T0)
}

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: state(change) }
}

function render<TComponent>(
    component: new (...args: never[]) => TComponent,
    inputs: Record<string, unknown>,
): ComponentFixture<TComponent> {
    const fixture = TestBed.createComponent(component)
    for (const [name, value] of Object.entries(inputs)) {
        fixture.componentRef.setInput(name, value)
    }
    fixture.detectChanges()
    return fixture
}

function element(fixture: ComponentFixture<unknown>, selector: string, root?: Element): HTMLElement | null {
    return (root ?? (fixture.nativeElement as HTMLElement)).querySelector<HTMLElement>(selector)
}

function textOf(target: Element | null): string | null {
    return target ? (target.textContent ?? '').replace(/\s+/g, ' ').trim() : null
}

/** The row of a command. */
function row(fixture: ComponentFixture<unknown>, name: string): HTMLElement {
    return element(fixture, `[data-test="command-${name}"]`)!
}

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    input.value = value
    input.dispatchEvent(new Event('input'))
}

describe('the commands and the activity of the page of a WP machine', () => {

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideNoopAnimations()] })
    })

    describe('EpicWpMachineAgentCommandsComponent', () => {

        let runs: EpicWpMachineAgentCommandRun[]

        const panel = (inputs: Record<string, unknown>) => {
            const fixture = render(EpicWpMachineAgentCommandsComponent, { commands: COMMANDS, me: DEVELOPER, ...inputs })
            runs = []
            fixture.componentInstance.run.subscribe((value) => runs.push(value))
            return fixture
        }

        it('shows every command in its group, with its summary and marks', () => {
            const fixture = panel({ agent: online() })
            const groups = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[data-test^="group-"]'))
            expect(groups.map((group) => textOf(group))).toEqual([
                'Connection', 'Project and alignment', 'Chuck', 'Die', 'XY moves', 'Heights', 'Other', 'Testing',
            ])
            const xy = row(fixture, 'MoveChuckXY')
            expect(textOf(element(fixture, '[data-test="command-summary"]', xy))).toContain('Move the chuck in X and Y')
            expect(textOf(element(fixture, '[data-test="mark-level"]', xy))).toBe('Developer')
            expect(textOf(element(fixture, '[data-test="mark-movesChuck"]', xy))).toBe('moves the chuck')
            expect(element(fixture, '[data-test="mark-long"]', row(fixture, 'RunPTPA'))).not.toBeNull()
        })

        it('before Connect: the reason is shown next to a disabled command, not only as a tooltip', () => {
            const fixture = panel({ agent: online() })
            const wide = row(fixture, 'MoveChuckWide')
            expect(textOf(element(fixture, '[data-test="command-reason"]', wide))).toBe('Not connected: press Connect')
            expect((element(fixture, '[data-test="command-run"]', wide) as HTMLButtonElement).disabled).toBe(true)
            for (const name of ['ShowStatus', 'RestartTool', 'Echo']) {
                expect([name, element(fixture, '[data-test="command-reason"]', row(fixture, name))]).toEqual([name, null])
            }
        })

        it('an Expert sees every command; the Developer commands are disabled with "Needs the role Developer" (#464)', () => {
            const fixture = panel({ agent: online({ connection: CONNECTED }), me: EXPERT })
            const shown = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[data-test="command-name"]'))
            expect(shown.map((name) => textOf(name))).toEqual(COMMANDS.map((command) => command.name))
            for (const name of ['MoveChuckXY', 'RestartTool']) {
                expect(textOf(element(fixture, '[data-test="command-reason"]', row(fixture, name)))).toBe('Needs the role Developer')
                expect((element(fixture, '[data-test="command-run"]', row(fixture, name)) as HTMLButtonElement).disabled).toBe(true)
            }
            const separation = row(fixture, 'MoveChuckSeparation')
            expect(element(fixture, '[data-test="command-reason"]', separation)).toBeNull()
            expect((element(fixture, '[data-test="command-run"]', separation) as HTMLButtonElement).disabled).toBe(false)
        })

        it('a hint: a warning next to Run when the state has it too; the command stays enabled', () => {
            const fixture = panel({ agent: online({ connection: CONNECTED, hints: [EpicWpAgentHint.Separation] }) })
            const wide = row(fixture, 'MoveChuckWide')
            expect(textOf(element(fixture, '[data-test="command-hint"]', wide)))
                .toBe('The chuck does not seem to be in separation. The machine decides: the command may be refused.')
            expect((element(fixture, '[data-test="command-run"]', wide) as HTMLButtonElement).disabled).toBe(false)
            expect(element(fixture, '[data-test="command-hint"]', row(fixture, 'MoveChuckContact'))).toBeNull()
        })

        it('Run of a command without parameters sends it at once', () => {
            const fixture = panel({ agent: online() })
            element(fixture, '[data-test="command-run"]', row(fixture, 'RestartTool'))!.click()
            expect(runs.map((run) => [run.command.name, run.params])).toEqual([['RestartTool', {}]])
        })

        it('Run of a command with parameters opens its form; its Run sends them with the types of the schema', () => {
            const fixture = panel({ agent: online({ connection: CONNECTED }) })
            const xy = row(fixture, 'MoveChuckXY')
            element(fixture, '[data-test="command-run"]', xy)!.click()
            fixture.detectChanges()
            expect(runs).toEqual([])
            const form = element(fixture, 'epic-wp-machine-agent-command-form', xy)!
            expect(textOf(element(fixture, '[data-test="param-x"] mat-label', form))).toBe('x *')
            expect(textOf(element(fixture, '[data-test="param-x"] mat-hint', form))).toBe('µm')

            const run = element(fixture, '[data-test="form-run"]', form) as HTMLButtonElement
            run.click()
            expect(runs).toEqual([])

            type(element(fixture, '[data-test="param-x"] input', form) as HTMLInputElement, '-1500.5')
            type(element(fixture, '[data-test="param-y"] input', form) as HTMLInputElement, '200')
            const xyCommand = COMMANDS.find((item) => item.name === 'MoveChuckXY')!
            fixture.componentInstance.formOf(xyCommand).group.controls['position'].setValue('Zero')
            fixture.detectChanges()
            run.click()
            expect(runs.map((item) => [item.command.name, item.params]))
                .toEqual([['MoveChuckXY', { x: -1500.5, y: 200, position: 'Zero' }]])
            expect(typeof runs[0].params['x']).toBe('number')
        })

        it('the values of a form stay when it is closed and opened again', () => {
            const fixture = panel({ agent: online({ connection: CONNECTED }) })
            const z = row(fixture, 'MoveChuckZ')
            element(fixture, '[data-test="command-run"]', z)!.click()
            fixture.detectChanges()
            type(element(fixture, '[data-test="param-z"] input', z) as HTMLInputElement, '9800')
            element(fixture, '[data-test="form-close"]', z)!.click()
            fixture.detectChanges()
            expect(element(fixture, 'epic-wp-machine-agent-command-form', z)).toBeNull()

            element(fixture, '[data-test="command-run"]', z)!.click()
            fixture.detectChanges()
            expect((element(fixture, '[data-test="param-z"] input', z) as HTMLInputElement).value).toBe('9800')
        })

        it('a limit and a wrong JSON object show their error, and nothing is sent', () => {
            const fixture = panel({ agent: online({ connection: CONNECTED }) })
            const z = row(fixture, 'MoveChuckZ')
            element(fixture, '[data-test="command-run"]', z)!.click()
            fixture.detectChanges()
            type(element(fixture, '[data-test="param-z"] input', z) as HTMLInputElement, '-5')
            element(fixture, '[data-test="form-run"]', z)!.click()
            fixture.detectChanges()
            expect(textOf(element(fixture, '[data-test="param-z"] mat-error', z))).toBe('At least 0')

            const echo = row(fixture, 'Echo')
            element(fixture, '[data-test="command-run"]', echo)!.click()
            fixture.detectChanges()
            type(element(fixture, '[data-test="param-data"] textarea', echo) as HTMLTextAreaElement, '[1, 2]')
            element(fixture, '[data-test="form-run"]', echo)!.click()
            fixture.detectChanges()
            expect(textOf(element(fixture, '[data-test="param-data"] mat-error', echo))).toBe('A JSON object, for example {"key": 1}')
            expect(textOf(element(fixture, '[data-test="param-items"] mat-hint', echo))).toContain('(JSON, type array)')
            expect(runs).toEqual([])
        })

        it('a row is busy while its request is on its way', () => {
            const fixture = panel({ agent: online(), sending: new Set(['ShowStatus']) })
            const button = element(fixture, '[data-test="command-run"]', row(fixture, 'ShowStatus')) as HTMLButtonElement
            expect(button.disabled).toBe(true)
            expect(textOf(button)).toContain('Sending')
        })

        it('while the list cannot be read, the panel says so', () => {
            const fixture = panel({ agent: online(), commands: null, commandsError: 'The WP agent of CERN WP does not answer' })
            expect(textOf(element(fixture, '[data-test="commands-note"]'))).toBe(
                'epic-info The command list of the agent could not be read (The WP agent of CERN WP does not answer): '
                + 'the page tries again with the next state',
            )
            expect(element(fixture, '[data-test^="command-"]')).toBeNull()
        })

    })

    describe('EpicWpMachineAgentActivityComponent', () => {

        const entry = (change: Partial<EpicWpMachineAgent.Activity>): EpicWpMachineAgent.Activity => ({
            requestId: 'r1',
            command: 'ShowStatus',
            userId: DEVELOPER.id,
            sentHere: true,
            startedAt: T0,
            outcome: 'done',
            status: EpicWpAgentReplyStatus.Success,
            code: 0,
            message: 'The status was read',
            warnings: [],
            result: null,
            finishedAt: T0,
            ...change,
        })

        it('the running command of another user, with its progress', () => {
            const session = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
            const progress = { step: 3, of: 5, what: 'Step 3' }
            const operation = { requestId: 'x', command: 'InitProbing', userId: 99, startedAt: T0, progress }
            const fixture = render(EpicWpMachineAgentActivityComponent, { state: state({ session, operation }), me: DEVELOPER })
            expect(textOf(element(fixture, '[data-test="running-command"]'))).toBe('InitProbing')
            expect(textOf(element(fixture, '[data-test="running-who"]'))).toBe('by Mock Operator (user 99), since 01.12.26 - 10:00:00')
            expect(textOf(element(fixture, '[data-test="running-progress"]'))).toBe('step 3 of 5: Step 3')
            expect(element(fixture, 'mat-progress-bar')).not.toBeNull()
        })

        it('the entries, the newest first; opened: the warnings and the whole result as JSON', () => {
            const activity = [
                entry({ requestId: 'a', result: { message: 'The status was read', facts: { x: 1 } }, warnings: ['w1'] }),
                entry({
                    requestId: 'b',
                    command: 'MoveChuckWide',
                    sentHere: false,
                    userId: 12,
                    outcome: 'failed',
                    status: EpicWpAgentReplyStatus.Conflict,
                    code: 409,
                    message: 'The chuck is not in separation',
                }),
            ]
            const fixture = render(EpicWpMachineAgentActivityComponent, { activity, state: state(), me: DEVELOPER })
            const entries = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[data-test="activity-entry"]'))
            expect(entries.map((item) => textOf(element(fixture, '[data-test="entry-command"]', item))))
                .toEqual(['MoveChuckWide', 'ShowStatus'])
            expect(textOf(element(fixture, '[data-test="entry-outcome"]', entries[0]))).toBe('Conflict (409)')
            expect(textOf(element(fixture, '[data-test="entry-who"]', entries[0]))).toBe('by user 12')
            expect(textOf(element(fixture, '[data-test="entry-message"]', entries[0]))).toBe('The chuck is not in separation')
            expect(element(fixture, '[data-test="entry-toggle"]', entries[0])).toBeNull()

            element(fixture, '[data-test="entry-toggle"]', entries[1])!.click()
            fixture.detectChanges()
            expect(textOf(element(fixture, '[data-test="entry-warning"]', entries[1]))).toBe('w1')
            expect(JSON.parse(element(fixture, '[data-test="entry-result"]', entries[1])!.textContent))
                .toEqual({ message: 'The status was read', facts: { x: 1 } })
        })

        it('says so when nothing happened yet', () => {
            const fixture = render(EpicWpMachineAgentActivityComponent, { state: state(), me: DEVELOPER })
            expect(textOf(element(fixture, '[data-test="activity-empty"]'))).toBe('No command was sent or ended while this page is open')
        })

    })

    describe('EpicWpMachineAgentStateComponent: Change of the setup', () => {

        it('two Change buttons, disabled with the reason shown', () => {
            const fixture = render(EpicWpMachineAgentStateComponent, {
                state: state(),
                waferChangeDisabledReason: null,
                probeCardChangeDisabledReason: 'Held by Mock Operator',
            })
            const changes: string[] = []
            fixture.componentInstance.changeWafer.subscribe(() => changes.push('wafer'))
            fixture.componentInstance.changeProbeCard.subscribe(() => changes.push('probeCard'))
            const wafer = element(fixture, '[data-test="change-wafer"]') as HTMLButtonElement
            const probeCard = element(fixture, '[data-test="change-probeCard"]') as HTMLButtonElement
            expect(wafer.disabled).toBe(false)
            expect(probeCard.disabled).toBe(true)
            expect(textOf(element(fixture, '[data-test="change-reason-probeCard"]'))).toBe('Held by Mock Operator')
            expect(element(fixture, '[data-test="change-reason-wafer"]')).toBeNull()
            wafer.click()
            expect(changes).toEqual(['wafer'])
        })

    })

})
