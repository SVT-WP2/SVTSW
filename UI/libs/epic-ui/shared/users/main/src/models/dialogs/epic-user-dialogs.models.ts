import { SvtUser } from 'svt-ts-types'


/** The data of the dialogs of the users page. */
export namespace EpicUserDialogs {

    export type UpdateData = {
        user: SvtUser
        /** The own user: the role cannot be changed. */
        isOwnUser: boolean
    }

    export type PasswordData = {
        user: SvtUser
    }

    export type SwitchOffData = {
        user: SvtUser
    }

}
