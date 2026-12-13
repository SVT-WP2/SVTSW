import { Component, input } from '@angular/core'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicIconMatOutlinedPipe, EpicLabelModule } from 'epic-ui/common/components'

import { EpicSupervisorLive } from '../../models'


/**
 * The small mark "The Supervisor does not run" next to a list of tests, while the page knows that no Supervisor runs
 * (`down` of `EpicSupervisorFacade`, given by the page, #490): Run and Cancel do not work then, and the tests in the
 * queues wait; Abort still works. Nothing while a Supervisor runs, and before the page knows.
 */
@Component({
    selector: 'epic-supervisor-mark',
    templateUrl: 'epic-supervisor-mark.component.html',
    imports: [
        EpicLabelModule,
        EpicIconMatOutlinedPipe,
        MatTooltip,
    ],
})
export class EpicSupervisorMarkComponent {

    /** The page knows that no Supervisor runs. */
    readonly down = input(false)

    readonly Texts = EpicSupervisorLive.TEXT

}
