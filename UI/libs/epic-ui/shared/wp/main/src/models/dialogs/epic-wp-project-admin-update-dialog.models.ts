import { EpicWpProjectAdminUpdateForm } from '../forms'

import Form = EpicWpProjectAdminUpdateForm


export namespace EpicWpProjectAdminUpdateDialog {

    /** No `formData`: a new project. With it: a clone (`isClone`), the change of it (`isEdit`), or else its details. */
    export type Data = {
        formData?: Partial<Form.FormData>
        isClone?: boolean
        isEdit?: boolean
    }

    export function getFormMode(data: Data): Form.FormMode {
        if (!data.formData || data.isClone) {
            return Form.FormMode.Create
        }
        return data.isEdit ? Form.FormMode.Edit : Form.FormMode.Details
    }

}
