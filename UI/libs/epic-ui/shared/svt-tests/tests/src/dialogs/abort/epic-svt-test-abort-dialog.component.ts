import { Component, inject } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { EpicMatDialogModule } from 'epic-ui/common/components'

import { EpicSvtTestAbortDialog } from './epic-svt-test-abort-dialog.models'

import Dialog = EpicSvtTestAbortDialog


/** Asks "Abort test <n>?" before the abort of a test is sent. It closes with `true` on **Abort**. */
@Component({
    selector: 'epic-svt-test-abort-dialog',
    templateUrl: './epic-svt-test-abort-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        EpicMatDialogModule,
    ],
})
export class EpicSvtTestAbortDialogComponent {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

    readonly Texts = Dialog.TEXT

}
