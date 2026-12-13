import { Component, input } from '@angular/core'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicIconMatOutlinedPipe, EpicLabelModule } from 'epic-ui/common/components'

import { EpicTestProcessingLive } from '../../models'


/**
 * The small mark "No live updates" next to a list of tests or of test setups, while the stream of the agents is down
 * (`streamDown` of `EpicTestProcessingFacade`, given by the page). Nothing while the stream works or is connecting.
 */
@Component({
    selector: 'epic-test-processing-stream-mark',
    templateUrl: 'epic-test-processing-stream-mark.component.html',
    imports: [
        EpicLabelModule,
        EpicIconMatOutlinedPipe,
        MatTooltip,
    ],
})
export class EpicTestProcessingStreamMarkComponent {

    /** The stream of the agents is down. */
    readonly down = input(false)

    readonly Texts = EpicTestProcessingLive.TEXT

}
