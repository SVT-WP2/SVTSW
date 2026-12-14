import { Component, inject } from '@angular/core'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { EpicMatDialogModule } from 'epic-ui/common/components'

import { EpicSvtTestCancelDialog } from './epic-svt-test-cancel-dialog.models'

import Dialog = EpicSvtTestCancelDialog


/** Asks "Cancel test <n>?" before a waiting test is taken out of the queue (#490). It closes with `true` on **Cancel the test**. */
@Component({
    selector: 'epic-svt-test-cancel-dialog',
    templateUrl: './epic-svt-test-cancel-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        EpicMatDialogModule,
    ],
})
export class EpicSvtTestCancelDialogComponent {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

    readonly Texts = Dialog.TEXT

}
