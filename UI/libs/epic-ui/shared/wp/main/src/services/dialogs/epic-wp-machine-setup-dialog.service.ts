import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicWpMachineSetupDialogComponent } from '../../dialogs'
import { EpicWpMachineSetupDialog } from '../../models'

import Dialog = EpicWpMachineSetupDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicWpMachineSetupDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /**
     * Opens the dialog that records the loaded wafer or the installed probe card (`data.kind`); `true` when it recorded.
     * The dialog sends through `data.record` and stays open on an error.
     */
    openDialog(data: Dialog.Data): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicWpMachineSetupDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicWpMachineSetupDialogComponent,
            data,
            MatDialogHelpers.getDefaultConfig(DialogSize.Small),
        )
            .afterClosed()
            .pipe(
                map((recorded) => recorded === true),
            )
    }

}
