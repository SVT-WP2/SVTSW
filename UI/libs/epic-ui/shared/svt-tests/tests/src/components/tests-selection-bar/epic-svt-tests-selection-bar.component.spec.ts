import { ComponentFixture, TestBed } from '@angular/core/testing'
import { MatTooltip } from '@angular/material/tooltip'
import { By } from '@angular/platform-browser'
import { EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtTestsLive, EpicSvtTestsSelection } from '../../models'

import { EpicSvtTestsSelectionBarComponent } from './epic-svt-tests-selection-bar.component'

import Selection = EpicSvtTestsSelection


const PICKED = [
    { id: 3, status: EpicSvtTestStatus.Pending, resultMessage: null },
    { id: 9, status: EpicSvtTestStatus.Queued, resultMessage: null },
    { id: 5, status: EpicSvtTestStatus.Running, resultMessage: null },
]

describe('EpicSvtTestsSelectionBarComponent (#491)', () => {

    let fixture: ComponentFixture<EpicSvtTestsSelectionBarComponent>

    function show(context: Selection.Context): void {
        fixture.componentRef.setInput('view', Selection.viewOf(PICKED, EpicSvtTestsLive.EMPTY_VIEW, context))
        fixture.detectChanges()
    }

    const button = (dataTest: string) => (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>(`[data-test="${dataTest}"]`)!

    /** The tooltip of the wrapper of a button: a disabled button shows none of its own. */
    const tooltipOf = (dataTest: string) => fixture.debugElement.query(By.css(`[data-test="${dataTest}"]`)).injector.get(MatTooltip).message

    beforeEach(() => {
        fixture = TestBed.createComponent(EpicSvtTestsSelectionBarComponent)
    })

    it('shows the two buttons with their counts, and gives the list the click with what each one sends', () => {
        const run: Selection.Button[] = []
        const cancel: Selection.CancelButton[] = []
        fixture.componentInstance.run$.subscribe((value) => run.push(value))
        fixture.componentInstance.cancel$.subscribe((value) => cancel.push(value))
        show({ calling: false, supervisor: 'online' })

        expect(button('selection-run-label').textContent?.trim()).toBe('Run selected (1)')
        expect(button('selection-cancel-label').textContent?.trim()).toBe('Cancel selected (2)')
        expect(tooltipOf('selection-run-tooltip')).toBe('Run the picked Pending tests: each one goes into the queue of its test setup')
        button('selection-run').click()
        button('selection-cancel').click()

        expect(run.map((item) => item.testIds)).toEqual([[3]])
        expect(cancel.map((item) => [item.waitingIds, item.runningIds])).toEqual([[[9], [5]]])
    })

    it('turns both off while a call runs and while no Supervisor runs, and says why in the tooltip', () => {
        show({ calling: true, supervisor: 'online' })
        expect([button('selection-run').disabled, button('selection-cancel').disabled]).toEqual([true, true])
        expect(tooltipOf('selection-run-tooltip')).toBe('A request is on its way: wait for its answer')

        show({ calling: false, supervisor: 'down' })
        expect([button('selection-run').disabled, button('selection-cancel').disabled]).toEqual([true, true])
        expect(tooltipOf('selection-cancel-tooltip')).toBe('The Supervisor does not run')

        show({ calling: false, supervisor: 'online' })
        expect([button('selection-run').disabled, button('selection-cancel').disabled]).toEqual([false, false])
    })

})
