import { Component, inject } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { EpicMatDialogModule } from 'epic-ui/common/components'

import { EpicWpMachineCommandConfirmDialog } from '../../models'

import Dialog = EpicWpMachineCommandConfirmDialog


/**
 * Asks before a command is sent that moves the chuck or changes the machine at the level `Developer`, and before
 * `RestartTool` (#437); it names the command. The texts are shown as text (the shared confirm dialog renders its message
 * as HTML). It closes with `true` on **Run**.
 */
@Component({
    selector: 'epic-wp-machine-command-confirm-dialog',
    templateUrl: './epic-wp-machine-command-confirm-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        EpicMatDialogModule,
    ],
})
export class EpicWpMachineCommandConfirmDialogComponent {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

}
