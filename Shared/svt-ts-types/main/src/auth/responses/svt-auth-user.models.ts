import { SvtUserRole } from '../../users'


/** The logged-in user as the browser sees it: the answer of `POST /api/auth/login` and `GET /api/auth/me`. */
export type SvtAuthUser = {
    id: number
    login: string
    name: string
    role: SvtUserRole
}
