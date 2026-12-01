import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicWpMachineTakeOverDialogComponent } from '../../dialogs'
import { EpicWpMachineTakeOverDialog } from '../../models'

import Dialog = EpicWpMachineTakeOverDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicWpMachineTakeOverDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /** Asks whether to take the machine from the user who holds it; `true` when the person confirmed. */
    openDialog(data: Dialog.Data): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicWpMachineTakeOverDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicWpMachineTakeOverDialogComponent,
            data,
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((confirmed) => confirmed === true),
            )
    }

}
