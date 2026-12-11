import { provideHttpClient } from '@angular/common/http'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentState,
    EpicWpAgentStateSession,
    EpicWpMachine,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from '../models'

import { EpicWpMachineAgentHeaderComponent } from './wp-machine-agent-header'
import { EpicWpMachineAgentSessionComponent } from './wp-machine-agent-session'
import { EpicWpMachineAgentStateComponent } from './wp-machine-agent-state'


// The specs run in UTC (vitest.config.ts).
const T0 = '2026-12-01T10:00:00.000Z'
const ME: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const MACHINE = { id: 1, name: 'CERN WP', serialNumber: 'C 3451', generalLocation: 'CERN' } as EpicWpMachine
const MINE: EpicWpAgentStateSession = { id: 8, userId: ME.id, userName: ME.name, process: 'Manual', openedAt: T0 }
const OTHERS: EpicWpAgentStateSession = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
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

function text(fixture: ComponentFixture<unknown>, name: string): string | null {
    const element = (fixture.nativeElement as HTMLElement).querySelector(`[data-test="${name}"]`)
    if (!element) {
        return null
    }
    // The text of each node, so that the texts of two elements side by side do not run together.
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const parts: string[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        parts.push(node.textContent ?? '')
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function button(fixture: ComponentFixture<unknown>, name: string): HTMLButtonElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`button[data-test="${name}"]`)
}

describe('the components of the page of a WP machine', () => {

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideNoopAnimations()] })
    })

    describe('EpicWpMachineAgentHeaderComponent', () => {

        const header = (inputs: Record<string, unknown>) => render(EpicWpMachineAgentHeaderComponent, {
            machine: MACHINE,
            me: ME,
            ...inputs,
        })

        it('the agent offline: the banner, every button disabled with the reason', () => {
            const fixture = header({ agent: { ...online(), online: false } })
            expect(text(fixture, 'offline-banner')).toBe('power_off The agent of CERN WP is not running')
            expect(text(fixture, 'agent-status')).toBe('agent offline')
            expect(button(fixture, 'connect')?.disabled).toBe(true)
            expect(fixture.componentInstance.buttons().connect.disabledReason).toBe('The agent is not running')
        })

        it('online and not connected: Connect, the machine and the versions, the simulator mark', () => {
            const fixture = header({ agent: online() })
            expect(text(fixture, 'offline-banner')).toBeNull()
            expect(text(fixture, 'machine-name')).toBe('CERN WP')
            expect(text(fixture, 'versions')).toBe('agent 0.1.0 · tool 0.1.0')
            expect(text(fixture, 'agent-status')).toBe('agent online')
            expect(text(fixture, 'connection')).toBe('not connected')
            expect(text(fixture, 'mark-simulator')).toBe('SIMULATOR')
            expect(button(fixture, 'connect')?.disabled).toBe(false)
            expect(button(fixture, 'reconnect')).toBeNull()
            expect(button(fixture, 'disconnect')).toBeNull()
        })

        it('not connected with the last error', () => {
            const lastError = 'The machine at 192.0.2.10:35555 is not reachable'
            const fixture = header({ agent: online({ connection: { ...state().connection, lastError } }) })
            expect(text(fixture, 'last-error')).toContain('The machine at 192.0.2.10:35555 is not reachable')
        })

        it('connected with the last error of a machine that does not answer', () => {
            const lastError = 'The machine does not answer since 2026-12-01T10:00:30.000Z'
            const fixture = header({ agent: online({ session: MINE, connection: { ...CONNECTED, lastError } }) })
            expect(text(fixture, 'connection')).toBe('connected to 192.0.2.10:35555 since 01.12.26 - 10:00:00')
            expect(text(fixture, 'last-error')).toBe(`epic-info ${lastError}`)
        })

        it('connected and held by me: Reconnect and Disconnect; the changed address', () => {
            const fixture = header({ agent: online({ session: MINE, connection: { ...CONNECTED, addressChanged: true } }) })
            expect(text(fixture, 'connection')).toBe('connected to 192.0.2.10:35555 since 01.12.26 - 10:00:00')
            expect(button(fixture, 'connect')).toBeNull()
            expect(button(fixture, 'reconnect')?.disabled).toBe(false)
            expect(button(fixture, 'disconnect')?.disabled).toBe(false)
            expect(text(fixture, 'address-changed')).toContain('The address of the machine changed in the DB: connect again to use it')
        })

        it('held by another user: the buttons are disabled', () => {
            const fixture = header({ agent: online({ session: OTHERS, connection: CONNECTED }) })
            expect(button(fixture, 'reconnect')?.disabled).toBe(true)
            expect(button(fixture, 'disconnect')?.disabled).toBe(true)
        })

        it('the buttons are the functions Connect and Disconnect (#463): they need no command list', () => {
            const fixture = header({ agent: online() })
            expect(button(fixture, 'connect')?.disabled).toBe(false)
            expect(fixture.componentInstance.buttons().connect.disabledReason).toBeNull()
            const running = header({ agent: online({ connection: CONNECTED, session: MINE, operation: {
                requestId: 'r1', command: 'AlignLoadedWafer', userId: ME.id, startedAt: T0, progress: null,
            } }) })
            expect(running.componentInstance.buttons().reconnect.disabledReason).toBe('AlignLoadedWafer is running')
            expect(running.componentInstance.buttons().disconnect.disabledReason).toBe('AlignLoadedWafer is running')
            expect(button(running, 'reconnect')?.disabled).toBe(true)
        })

        it('a button is busy while its function is on its way: Connect for Connect and Reconnect, Disconnect for itself', () => {
            const connecting = header({ agent: online(), sending: new Set(['Connect']) })
            expect(button(connecting, 'connect')?.disabled).toBe(true)
            expect(connecting.componentInstance.buttons().connect.disabledReason).toBeNull()

            const connected = { agent: online({ session: MINE, connection: CONNECTED }) }
            const reconnecting = header({ ...connected, sending: new Set(['Connect']) })
            expect(button(reconnecting, 'reconnect')?.disabled).toBe(true)
            expect(button(reconnecting, 'disconnect')?.disabled).toBe(false)
            const disconnecting = header({ ...connected, sending: new Set(['Disconnect']) })
            expect(button(disconnecting, 'reconnect')?.disabled).toBe(false)
            expect(button(disconnecting, 'disconnect')?.disabled).toBe(true)
        })

        it('the marks of what is wrong, the polling, and the failed command list', () => {
            const fixture = header({
                agent: online({
                    tool: { ...state().tool, running: false, lastExit: { code: 1, signal: null, at: T0 } },
                    db: { ok: false, lastError: null, checkedAt: T0 },
                    oldAgent: { active: true, seenAt: T0 },
                }),
                polling: true,
                commandsError: 'The WP agent of CERN WP does not answer',
            })
            expect(text(fixture, 'mark-toolNotRunning')).toBe('The tool is not running (it ended: exit code 1 at 01.12.26 - 10:00:00)')
            expect(text(fixture, 'mark-dbDown')).toBe('The DB agent does not answer')
            expect(text(fixture, 'mark-oldAgent')).toBe('An old WPAgent runs for this machine')
            expect(text(fixture, 'mark-streamDown')).toBe('No live stream: the page reads the state every 2 s')
            expect(text(fixture, 'commands-error')).toBe('epic-info The command list of the agent could not be read '
                + '(The WP agent of CERN WP does not answer): the page tries again with the next state')
            expect(button(fixture, 'connect')?.disabled).toBe(true)
        })

        it('the last command of this visit, with its warnings', () => {
            const activity: EpicWpMachineAgent.Activity = {
                requestId: 'r1',
                command: 'Connect',
                isFunction: true,
                userId: 4,
                sentHere: true,
                startedAt: T0,
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                code: null,
                message: 'Initialized 192.0.2.10:35555',
                warnings: ['SENTIO may be left in remote mode'],
                result: {},
                finishedAt: T0,
            }
            const fixture = header({ agent: online(), lastActivity: activity })
            expect(text(fixture, 'last-activity'))
                .toBe('Your last command: Connect: Success: Initialized 192.0.2.10:35555 SENTIO may be left in remote mode')
        })

        it('sends connect, reconnect and disconnect', () => {
            const notConnected = header({ agent: online() })
            const connect = vi.fn()
            notConnected.componentInstance.connect.subscribe(connect)
            button(notConnected, 'connect')?.click()
            expect(connect).toHaveBeenCalledTimes(1)

            const connected = header({ agent: online({ session: MINE, connection: CONNECTED }) })
            const reconnect = vi.fn()
            const disconnect = vi.fn()
            connected.componentInstance.reconnect.subscribe(reconnect)
            connected.componentInstance.disconnect.subscribe(disconnect)
            button(connected, 'reconnect')?.click()
            button(connected, 'disconnect')?.click()
            expect([reconnect.mock.calls.length, disconnect.mock.calls.length]).toEqual([1, 1])
        })

    })

    describe('EpicWpMachineAgentSessionComponent', () => {

        const panel = (inputs: Record<string, unknown>) => render(EpicWpMachineAgentSessionComponent, { me: ME, ...inputs })

        it('no session: Take control', () => {
            const fixture = panel({ agent: online() })
            expect(text(fixture, 'session-text')).toBe('Nobody holds the machine')
            expect(button(fixture, 'take-control')?.disabled).toBe(false)
            expect(button(fixture, 'release')).toBeNull()
            expect(button(fixture, 'take-over')).toBeNull()
        })

        it('mine: Release, disabled while a command runs', () => {
            const fixture = panel({ agent: online({ session: MINE }) })
            expect(text(fixture, 'session-text')).toBe('You hold the machine (Manual) since 01.12.26 - 10:00:00')
            expect(button(fixture, 'release')?.disabled).toBe(false)
            expect(button(fixture, 'take-control')).toBeNull()

            const running = { requestId: 'r1', command: 'RunPTPA', userId: ME.id, startedAt: T0, progress: null }
            const busy = panel({ agent: online({ session: MINE, operation: running }) })
            expect(button(busy, 'release')?.disabled).toBe(true)
        })

        it('another user\'s: no button for a User, Take over for an Expert', () => {
            const forUser = panel({ agent: online({ session: OTHERS }) })
            expect(text(forUser, 'session-text')).toBe('Held by Mock Operator (Manual) since 01.12.26 - 10:00:00')
            expect(button(forUser, 'take-over')).toBeNull()

            const forExpert = panel({ agent: online({ session: OTHERS }), me: EXPERT })
            expect(button(forExpert, 'take-over')?.disabled).toBe(false)
        })

        it('the notice, until it is dismissed', () => {
            const fixture = panel({ agent: online({ session: OTHERS }), notice: 'Mock Operator took over the machine' })
            expect(text(fixture, 'session-notice')).toContain('Mock Operator took over the machine')
            const dismiss = vi.fn()
            fixture.componentInstance.dismissNotice.subscribe(dismiss)
            button(fixture, 'dismiss-notice')?.click()
            expect(dismiss).toHaveBeenCalledTimes(1)
        })

        it('sends take control, release and take over', () => {
            const free = panel({ agent: online() })
            const takeControl = vi.fn()
            free.componentInstance.takeControl.subscribe(takeControl)
            button(free, 'take-control')?.click()
            expect(takeControl).toHaveBeenCalledTimes(1)

            const other = panel({ agent: online({ session: OTHERS }), me: EXPERT })
            const takeOver = vi.fn()
            other.componentInstance.takeOver.subscribe(takeOver)
            button(other, 'take-over')?.click()
            expect(takeOver).toHaveBeenCalledTimes(1)
        })

    })

    describe('EpicWpMachineAgentStateComponent', () => {

        const panel = (inputs: Record<string, unknown>) => render(EpicWpMachineAgentStateComponent, {
            now: Date.parse(T0) + 12_000,
            ...inputs,
        })

        it('no facts: "not read yet", the note, nothing recorded, nothing runs', () => {
            const fixture = panel({ state: state() })
            expect(text(fixture, 'facts-age')).toBe('not read yet')
            expect((fixture.nativeElement as HTMLElement).querySelectorAll('[data-test="fact"]')).toHaveLength(0)
            expect(text(fixture, 'last-copy-note'))
                .toBe('The values are the last copy. They are read again while somebody holds the machine.')
            expect(text(fixture, 'setup-0')).toBe('Wafer no wafer recorded')
            expect(text(fixture, 'setup-1')).toBe('Probe card none recorded')
            expect(text(fixture, 'setup-2')).toBe('Alignment not aligned')
            expect(text(fixture, 'operation')).toBe('no command runs')
            expect(text(fixture, 'last-result')).toBe('no command ended in this run of the agent')
        })

        it('the facts with their age, their errors, the setup, the alignment, the command and the last result', () => {
            const fixture = panel({
                state: state({
                    session: MINE,
                    facts: { ...EpicWpAgentMock.initialFacts(T0, 'MoveChuckWide'), errors: ['projectName: no project'] },
                    setup: { wafer: { id: 24, orientation: 'West', loadId: 1 }, probeCard: { id: 3, orientation: 'North' } },
                    alignment: { loadId: 1, alignedAt: T0, projectName: 'P', alignmentProject: 'A', die: { col: -1, row: 1 }, userId: 4 },
                    operation: {
                        requestId: 'r2',
                        command: 'RunPTPA',
                        userId: 4,
                        startedAt: T0,
                        progress: { step: 2, of: 5, what: 'Step 2' },
                    },
                    lastResult: {
                        requestId: 'r1',
                        command: 'MoveChuckWide',
                        userId: 4,
                        status: EpicWpAgentReplyStatus.Success,
                        code: 0,
                        message: 'Moved',
                        warnings: [],
                        finishedAt: T0,
                    },
                }),
                wafer: { id: 24, serialNumber: 'wafer-24' },
                probeCard: { id: 3, name: 'Probe Card #3' },
            })
            expect(text(fixture, 'facts-age')).toBe('read 12 s ago, after MoveChuckWide')
            expect((fixture.nativeElement as HTMLElement).querySelectorAll('[data-test="fact"]')).toHaveLength(7)
            expect(text(fixture, 'fact-errors')).toContain('projectName: no project')
            expect(text(fixture, 'last-copy-note')).toBeNull()
            expect(text(fixture, 'setup-0')).toBe('Wafer wafer-24, orientation West')
            expect(text(fixture, 'setup-1')).toBe('Probe card Probe Card #3, orientation North')
            expect(text(fixture, 'setup-2'))
                .toBe('Alignment aligned at 01.12.26 - 10:00:00 for the project P (alignment project A), die (-1, 1)')
            expect(text(fixture, 'operation')).toBe('RunPTPA since 01.12.26 - 10:00:00 step 2 of 5: Step 2')
            expect(text(fixture, 'last-result')).toBe('MoveChuckWide: Success Moved 01.12.26 - 10:00:00')
        })

        it('Read now: disabled with the reason, or sends', () => {
            const disabled = panel({ state: state(), readNowDisabledReason: 'The agent is not running' })
            expect(button(disabled, 'read-now')?.disabled).toBe(true)

            const enabled = panel({ state: state(), readNowDisabledReason: null })
            const readNow = vi.fn()
            enabled.componentInstance.readNow.subscribe(readNow)
            button(enabled, 'read-now')?.click()
            expect(readNow).toHaveBeenCalledTimes(1)
        })

        it('Read now: not there when the page hides it (below Expert, #464)', () => {
            const hidden = panel({ state: state(), showReadNow: false, readNowDisabledReason: null })
            expect(button(hidden, 'read-now')).toBeNull()
            expect(button(panel({ state: state() }), 'read-now')).not.toBeNull()
        })

    })

})
