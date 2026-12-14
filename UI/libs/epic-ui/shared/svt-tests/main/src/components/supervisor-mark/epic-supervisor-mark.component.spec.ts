import { ComponentRef } from '@angular/core'
import { TestBed } from '@angular/core/testing'

import { EpicSupervisorMarkComponent } from './epic-supervisor-mark.component'


describe('EpicSupervisorMarkComponent (#490)', () => {

    let ref: ComponentRef<EpicSupervisorMarkComponent>
    let element: HTMLElement

    function show(down: boolean): void {
        ref.setInput('down', down)
        ref.changeDetectorRef.detectChanges()
    }

    beforeEach(() => {
        const fixture = TestBed.createComponent(EpicSupervisorMarkComponent)
        ref = fixture.componentRef
        element = fixture.nativeElement as HTMLElement
    })

    it('says that the Supervisor does not run, while the page knows it', () => {
        show(true)

        const mark = element.querySelector('[data-test="supervisor-not-running"]')
        expect(mark?.textContent).toContain('The Supervisor does not run')
        expect(ref.instance.Texts.notRunningTooltip).toBe('The Supervisor does not run: Run and Cancel do not work now, and the tests in '
            + 'the queues wait. Abort of a running test still works.')
    })

    it('shows nothing while a Supervisor runs, or before the page knows', () => {
        show(false)

        expect(element.querySelector('[data-test="supervisor-not-running"]')).toBeNull()
    })

})
