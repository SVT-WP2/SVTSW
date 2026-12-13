import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicSvtTestCancelDialog, EpicSvtTestCancelDialogComponent } from '../dialogs'

import Dialog = EpicSvtTestCancelDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicSvtTestCancelDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /** Asks "Cancel test <n>?" (a waiting test); `true` when the person confirmed. */
    ask(testId: number): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicSvtTestCancelDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicSvtTestCancelDialogComponent,
            { testId },
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((confirmed) => confirmed === true),
            )
    }

}
