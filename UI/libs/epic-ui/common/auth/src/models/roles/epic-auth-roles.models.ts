import { isSvtUserRoleAtLeast, SvtAuthUser, SvtUserRole } from 'svt-ts-types'


/**
 * The role checks of the SPA, to show or hide a part of the app. A role is a level (User < Expert < Developer < Admin):
 * a check names the lowest role that sees the part, as `@EpicRoles(minimum)` of the BFF does. They only hide: the BFF
 * refuses what a role may not use (`403`).
 *
 * - In a template: `@if ('Admin' | epicHasRole) { … }` (`EpicAuthHasRolePipe`), also with `@else`, or in a binding.
 * - For a list of tabs, menu entries or sections: `filterByRole`, with `minimumRole` on the restricted items.
 * - In code: `EpicAuthService.hasRole(minimum)` and `hasRole$(minimum)` for the logged-in user, or `hasRole` here.
 */
export namespace EpicAuthRoles {

    /** A role, as the enum or as its text (`'Admin'`): a template can name it without importing the enum. */
    export type Role = SvtUserRole | `${SvtUserRole}`

    /** What a check reads of a user: its role. */
    export type RoleHolder = Pick<SvtAuthUser, 'role'>

    /** An item that only `minimumRole` and the roles above it see. Without `minimumRole`, every user sees it. */
    export type Restricted = {
        minimumRole?: Role
    }

    /** True when `user` has `minimum` or a role above it; false without a user, or for a value that is no role. */
    export function hasRole(user: RoleHolder | null | undefined, minimum: Role): boolean {
        return !!user && isSvtUserRoleAtLeast(user.role, minimum as SvtUserRole)
    }

    /**
     * The items that `user` sees, in their order: every item without `minimumRole` (also without a user), and the
     * items whose `minimumRole` the user has.
     */
    export function filterByRole<T extends Restricted>(items: readonly T[], user: RoleHolder | null | undefined): T[] {
        return items.filter((item) => item.minimumRole === undefined || hasRole(user, item.minimumRole))
    }

}
