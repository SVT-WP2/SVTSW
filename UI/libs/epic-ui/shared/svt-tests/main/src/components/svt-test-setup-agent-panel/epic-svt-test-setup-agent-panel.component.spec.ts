import { ComponentRef } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { EpicSvtTestResultStatus, EpicTestProcessingSetupState } from 'svt-ts-types'

import { EpicSvtTestSetupAgentPanelComponent } from './epic-svt-test-setup-agent-panel.component'

import Mock = EpicTestProcessingMock


describe('EpicSvtTestSetupAgentPanelComponent', () => {

    let ref: ComponentRef<EpicSvtTestSetupAgentPanelComponent>
    let element: HTMLElement

    function show(setupState: EpicTestProcessingSetupState | null): void {
        ref.setInput('setupState', setupState)
        ref.changeDetectorRef.detectChanges()
    }

    const text = (dataTest: string) => element.querySelector(`[data-test="${dataTest}"]`)?.textContent?.replace(/\s+/g, ' ').trim()

    beforeEach(() => {
        const fixture = TestBed.createComponent(EpicSvtTestSetupAgentPanelComponent)
        ref = fixture.componentRef
        element = fixture.nativeElement as HTMLElement
    })

    it('says "No agent" and nothing more for a setup that no agent served', () => {
        show(null)

        expect(text('agent-summary')).toBe('No agent')
        expect(element.querySelector('[data-test="agent-tools"]')).toBeNull()
        expect(element.querySelector('[data-test="agent-current"]')).toBeNull()
        expect(element.querySelector('button')).toBeNull()
    })

    it('shows the agent, its tools with their test types, the test in flight and the last test', () => {
        show({
            testSetupId: 2,
            online: true,
            receivedAt: '2026-12-12T08:00:05.000Z',
            state: Mock.newState(2, {
                current: Mock.newCurrent(12),
                last: Mock.newLast(11, {
                    resultStatus: EpicSvtTestResultStatus.Error,
                    message: 'The agent stopped during test 11. The state of the setup is unknown: a person must look at it',
                }),
            }),
        })

        expect(text('agent-summary')).toBe('Runs test 12 (30 %)')
        expect(text('agent-version')).toBe('version 0.1.0, running since 12.12.26 - 08:00:00; last state 12.12.26 - 08:00:05')
        expect([...element.querySelectorAll('[data-test="agent-tool-test-type"]')].map((item) => item.textContent?.trim()))
            .toEqual(['SelfCheck', 'VoltageSweep'])
        expect(text('agent-current')).toContain('Test 12')
        expect(text('agent-current-progress')).toBe('step 3 of 10: 30 V')
        expect(element.querySelector('mat-progress-bar')).not.toBeNull()
        expect(text('agent-last')).toContain('Test 11')
        expect(element.querySelector('[data-test="agent-last-message"]')?.classList).toContain('epic-color-warning-300')
        expect(element.querySelector('button')).toBeNull()
    })

    it('shows an offline agent with its last state, without a test in flight', () => {
        const state = Mock.newState(3, { current: Mock.newCurrent(12) })
        show({ testSetupId: 3, online: false, receivedAt: '2026-12-12T08:00:05.000Z', state })

        expect(text('agent-summary')).toBe('Offline since 12.12.26 - 08:00:05')
        expect(element.querySelector('[data-test="agent-current"]')).toBeNull()
        expect(element.querySelectorAll('[data-test="agent-tool"]')).toHaveLength(1)
    })

})
