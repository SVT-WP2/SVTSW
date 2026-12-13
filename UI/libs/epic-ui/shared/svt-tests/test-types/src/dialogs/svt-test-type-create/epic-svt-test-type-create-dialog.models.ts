import { Signal } from '@angular/core'

import { EpicSvtTestTypeCreateForm } from '../../forms'
import { EpicSvtTestTypeFamily } from '../../models'

import Form = EpicSvtTestTypeCreateForm


export namespace EpicSvtTestTypeCreateDialog {

    export type Data = {
        formData?: Partial<Form.FormData>
        isClone?: boolean
        /** What the online agents report, read once when the dialog opens (#479); empty until it arrives. */
        familyOffer?: Signal<EpicSvtTestTypeFamily.Offer>
    }

}

