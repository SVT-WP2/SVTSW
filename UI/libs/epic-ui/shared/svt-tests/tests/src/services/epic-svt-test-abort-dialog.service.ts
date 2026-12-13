import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicSvtTestAbortDialog, EpicSvtTestAbortDialogComponent } from '../dialogs'

import Dialog = EpicSvtTestAbortDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicSvtTestAbortDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /** Asks "Abort test <n>?"; `true` when the person confirmed. */
    ask(testId: number): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicSvtTestAbortDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicSvtTestAbortDialogComponent,
            { testId },
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((confirmed) => confirmed === true),
            )
    }

}
