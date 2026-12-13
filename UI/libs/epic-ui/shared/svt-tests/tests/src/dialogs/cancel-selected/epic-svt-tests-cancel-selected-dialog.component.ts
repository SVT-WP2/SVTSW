import { Component, inject } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { EpicMatDialogModule } from 'epic-ui/common/components'

import { EpicSvtTestsCancelSelectedDialog } from './epic-svt-tests-cancel-selected-dialog.models'

import Dialog = EpicSvtTestsCancelSelectedDialog


/**
 * Asks once before "Cancel selected" (#491): `Cancel 6 waiting tests and abort 2 running tests?`. It closes with `true`
 * on the confirm button.
 */
@Component({
    selector: 'epic-svt-tests-cancel-selected-dialog',
    templateUrl: './epic-svt-tests-cancel-selected-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        EpicMatDialogModule,
    ],
})
export class EpicSvtTestsCancelSelectedDialogComponent {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

    readonly question = Dialog.questionOf(this.dialogData)

}
