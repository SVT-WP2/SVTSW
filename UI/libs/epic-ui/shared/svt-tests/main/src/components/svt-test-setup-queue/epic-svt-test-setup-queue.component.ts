import { Component, computed, EventEmitter, input, Output } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MatCardModule } from '@angular/material/card'
import { MatTooltip } from '@angular/material/tooltip'
import { RouterLink } from '@angular/router'
import { EpicButtonModule, EpicIconComponent } from 'epic-ui/common/components'
import { EpicSvtTestQueuePage } from 'svt-ts-types'

import { EpicSvtTestSetupQueue } from '../../models'


/**
 * The card "Queue" of the details page of a test setup (#489): its waiting tests in the order in which they run (the first
 * `EpicSvtTestSetupQueue.LIMIT`), with the place, the test, the device, when and by whom the run was requested. Since #491
 * one line of the Supervisor above the list (`Runs test <n>`, `Waits since <time>: <reason>`, ...) and, for the role
 * `User` (`canCancel`, which the page decides with `epicHasRole`), a Cancel per row. It shows the page of the queue that
 * the page read and gives it the click on Refresh and on Cancel; it reads nothing itself.
 */
@Component({
    selector: 'epic-svt-test-setup-queue',
    templateUrl: 'epic-svt-test-setup-queue.component.html',
    imports: [
        MatButton,
        MatCardModule,
        MatTooltip,
        RouterLink,
        EpicButtonModule,
        EpicIconComponent,
    ],
})
export class EpicSvtTestSetupQueueComponent {

    /** Refresh: the page reads the queue again. */
    @Output() refresh$ = new EventEmitter<void>()
    /** Cancel of a row: the page asks "Cancel test <n>?", then cancels the test through the Supervisor. */
    @Output() cancel$ = new EventEmitter<number>()

    /** The page of the queue of the setup; `null` before the first read. */
    readonly queue = input<EpicSvtTestQueuePage | null | undefined>(null)
    /** A read is on its way. */
    readonly loading = input(false)
    /** The text of the last read that failed; `null` when it worked. */
    readonly error = input<string | null | undefined>(null)
    /** The line of the Supervisor above the list; `null` for none. */
    readonly supervisorLine = input<EpicSvtTestSetupQueue.SupervisorLine | null>(null)
    /** The user may cancel tests (the role `User`): each row has a Cancel. */
    readonly canCancel = input(false)
    /** The tests whose Cancel is off: their request is on its way, or the Supervisor starts or runs them (`cancelOffIds`). */
    readonly sending = input<ReadonlySet<number>>(new Set())

    readonly view = computed(() => EpicSvtTestSetupQueue.viewOf(this.queue()))

    readonly Texts = EpicSvtTestSetupQueue.TEXT

}
