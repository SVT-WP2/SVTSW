import { SvtUserRole } from '../enums'


/**
 * Body of `POST /api/users` (an Admin only). The BFF trims the login and puts it in lower case, hashes the password
 * and sends only the hash to the DB agent. A new user is active.
 */
export type SvtUserCreateRequest = {
    /** The login rule: `SVT_USER_LOGIN_PATTERN`, after trimming and lower-casing. */
    login: string
    name: string
    role: SvtUserRole
    /** `SVT_USER_PASSWORD_MIN_LENGTH` to `SVT_USER_PASSWORD_MAX_LENGTH` characters. */
    password: string
}
