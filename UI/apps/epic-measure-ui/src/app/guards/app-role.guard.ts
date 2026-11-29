import { inject } from '@angular/core'
import { CanActivateFn, Router, UrlTree } from '@angular/router'
import { EpicAuthRoles, EpicAuthService } from 'epic-ui/common/auth'
import { map, Observable } from 'rxjs'


/**
 * A route for some roles only: `canActivate: [AppRoleGuard.canActivate(SvtUserRole.Admin)]`. A user below the
 * minimum role (User < Expert < Developer < Admin) goes to `redirectTo` (`/admin` by default), a user who is not logged
 * in to the log-in page. The check is `EpicAuthRoles.hasRole`, as for the parts of a page that a role does not see. The
 * SPA only hides what a role may not use: the BFF refuses it (`403`).
 */
export namespace AppRoleGuard {

    export const DEFAULT_REDIRECT = '/admin'

    export function canActivate(minimum: EpicAuthRoles.Role, redirectTo: string = DEFAULT_REDIRECT): CanActivateFn {
        return (): Observable<boolean | UrlTree> => {
            const epicAuthService = inject(EpicAuthService)
            const router = inject(Router)

            return epicAuthService.authorize()
                .pipe(
                    map(({ isAuthorized, user }) => {
                        if (!isAuthorized || !user) {
                            return router.createUrlTree(['/auth/login'])
                        }
                        return EpicAuthRoles.hasRole(user, minimum) ? true : router.parseUrl(redirectTo)
                    }),
                )
        }
    }

}
