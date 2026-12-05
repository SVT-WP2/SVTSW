import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { map, Observable } from 'rxjs'

import { EpicWpMachineAlignDialogComponent } from '../../dialogs'
import { EpicWpMachineAlignDialog } from '../../models'

import Dialog = EpicWpMachineAlignDialog
import DialogSize = MatDialogHelpers.DialogSize


@Injectable({ providedIn: 'root' })
export class EpicWpMachineAlignDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)

    /**
     * Opens the dialog of the alignment of the loaded wafer (#463); `true` when it sent `AlignLoadedWafer` (through
     * `data.align`), `false` when it was closed without.
     */
    openDialog(data: Dialog.Data): Observable<boolean> {
        return MatDialogHelpers.openDialog<EpicWpMachineAlignDialogComponent, Dialog.Data, boolean>(
            this.dialog,
            EpicWpMachineAlignDialogComponent,
            data,
            MatDialogHelpers.getDefaultConfig(DialogSize.Medium),
        )
            .afterClosed()
            .pipe(
                map((sent) => sent === true),
            )
    }

}
