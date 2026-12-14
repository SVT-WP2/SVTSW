import { Component, EventEmitter, input, Output } from '@angular/core'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicButtonModule, EpicIconComponent, EpicIconMatOutlinedPipe } from 'epic-ui/common/components'

import { EpicSvtTestsSelection } from '../../models'


/**
 * "Run selected (<k>)" and "Cancel selected (<k>)" above a list of tests (#491): the buttons of the picked rows, as the
 * list computes them (`EpicSvtTestsSelection.viewOf`). A button that is off says why in its tooltip. It gives the click
 * to the list; it sends nothing itself.
 */
@Component({
    selector: 'epic-svt-tests-selection-bar',
    templateUrl: 'epic-svt-tests-selection-bar.component.html',
    imports: [
        MatTooltip,
        EpicButtonModule,
        EpicIconComponent,
        EpicIconMatOutlinedPipe,
    ],
})
export class EpicSvtTestsSelectionBarComponent {

    /** Run selected: the button, with the ids that it sends. */
    @Output() run$ = new EventEmitter<EpicSvtTestsSelection.Button>()
    /** Cancel selected: the button, with the waiting and the running tests that it sends. */
    @Output() cancel$ = new EventEmitter<EpicSvtTestsSelection.CancelButton>()

    readonly view = input.required<EpicSvtTestsSelection.View>()

}
