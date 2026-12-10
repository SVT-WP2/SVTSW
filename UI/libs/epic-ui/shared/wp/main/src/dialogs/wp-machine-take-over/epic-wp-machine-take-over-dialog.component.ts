import { Component, inject } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { EpicMatDialogModule } from 'epic-ui/common/components'

import { EpicWpMachineTakeOverDialog } from '../../models'

import Dialog = EpicWpMachineTakeOverDialog


/**
 * Asks before the machine is taken from another user, and names that user; or from a process of my own user (#459), and
 * names the process. The names are shown as text: the shared
 * confirm dialog of `epic-ui/common/components` renders its message as HTML, so a name must not go there. It closes
 * with `true` on "Take over".
 */
@Component({
    selector: 'epic-wp-machine-take-over-dialog',
    templateUrl: './epic-wp-machine-take-over-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        EpicMatDialogModule,
    ],
})
export class EpicWpMachineTakeOverDialogComponent {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

}
