import { Component, computed, input } from '@angular/core'
import { MatCardModule } from '@angular/material/card'
import { MatProgressBar } from '@angular/material/progress-bar'
import { MatTooltip } from '@angular/material/tooltip'
import { EpicLabelModule } from 'epic-ui/common/components'
import { EpicTestProcessingSetupState } from 'svt-ts-types'

import { EpicSvtTestSetupsGrid, EpicTestProcessingLive } from '../../models'


/**
 * The agent of one test setup on its details page (#479, D7 of #470): whether an agent serves it, its version and since
 * when it runs, its tools with their test types, the test in flight with its progress, and the last test with its
 * result. It shows the state that the page gives it (from its facade); it has no button.
 */
@Component({
    selector: 'epic-svt-test-setup-agent-panel',
    templateUrl: 'epic-svt-test-setup-agent-panel.component.html',
    imports: [
        MatCardModule,
        MatProgressBar,
        MatTooltip,
        EpicLabelModule,
    ],
})
export class EpicSvtTestSetupAgentPanelComponent {

    /** The state of the setup as the BFF has it; `null` or nothing for a setup that no agent has served since its start. */
    readonly setupState = input<EpicTestProcessingSetupState | null | undefined>(null)
    /** The page knows the states of the agents (`statesKnown` of the facade); before, a setup without a state is "…". */
    readonly known = input(true)

    readonly panel = computed(() => EpicTestProcessingLive.agentPanelOf(this.setupState(), this.known()))
    readonly summaryLabel = computed(() => EpicSvtTestSetupsGrid.getAgentLabelConfig(this.panel().summary))

}
