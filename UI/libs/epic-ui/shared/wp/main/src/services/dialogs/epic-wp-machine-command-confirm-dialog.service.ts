import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicWpMachineCommandConfirmDialogComponent } from '../../dialogs'
import { EpicWpMachineCommandConfirmDialog } from '../../models'

import Dialog = EpicWpMachineCommandConfirmDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicWpMachineCommandConfirmDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /** Asks whether to send the command; `true` when the person confirmed. */
    openDialog(data: Dialog.Data): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicWpMachineCommandConfirmDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicWpMachineCommandConfirmDialogComponent,
            data,
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((confirmed) => confirmed === true),
            )
    }

}
