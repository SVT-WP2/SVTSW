import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicSvtTestsCancelSelectedDialog, EpicSvtTestsCancelSelectedDialogComponent } from '../dialogs'

import Dialog = EpicSvtTestsCancelSelectedDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicSvtTestsCancelSelectedDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /** Asks "Cancel <n> waiting tests and abort <m> running tests?" once (#491); `true` when the person confirmed. */
    ask(waiting: number, running: number): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicSvtTestsCancelSelectedDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicSvtTestsCancelSelectedDialogComponent,
            { waiting, running },
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((confirmed) => confirmed === true),
            )
    }

}
