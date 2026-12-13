import { Signal } from '@angular/core'

import { EpicSvtTestTypeFamilyUpdateForm } from '../../forms'
import { EpicSvtTestTypeFamily } from '../../models'

import Form = EpicSvtTestTypeFamilyUpdateForm


export namespace EpicSvtTestTypeFamilyUpdateDialog {

    export type Data = {
        /** The name of the test type, for the title. */
        testTypeName: string
        /** The current family of the test type. */
        formData: Form.FormData
        /** What the online agents report, read once when the dialog opens (#479); empty until it arrives. */
        familyOffer?: Signal<EpicSvtTestTypeFamily.Offer>
    }

}
