import type { Request } from 'express'
import { SvtAuthUser, SvtUser } from 'svt-ts-types'


/** An HTTP request after `EpicAuthGuard`: `user` is the logged-in user (absent on a public route). */
export type EpicAuthRequest = Request & {
    user?: SvtAuthUser
}

/** The user as the browser may see it: no hash, no `isActive`, no `createdAt`. */
export function toEpicAuthUser(user: Pick<SvtUser, 'id' | 'login' | 'name' | 'role'>): SvtAuthUser {
    return { id: user.id, login: user.login, name: user.name, role: user.role }
}
