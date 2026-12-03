import { TestBed } from '@angular/core/testing'
import { ActivatedRouteSnapshot, provideRouter, Router, RouterStateSnapshot, UrlTree } from '@angular/router'
import { EpicAuthAuthorization, EpicAuthService } from 'epic-ui/common/auth'
import { firstValueFrom, isObservable, Observable, of } from 'rxjs'
import { SvtAuthUser, SvtUserRole } from 'svt-ts-types'

import { AppRoleGuard } from './app-role.guard'


describe('AppRoleGuard', () => {

    let authorization: EpicAuthAuthorization

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                { provide: EpicAuthService, useValue: { authorize: () => of(authorization) } },
            ],
        })
    })

    function userOf(role: SvtUserRole): SvtAuthUser {
        return { id: 1, login: 'someone', name: 'Someone', role }
    }

    /** The answer of the guard for `minimum`, as a URL string when it redirects. */
    async function run(minimum: SvtUserRole, redirectTo?: string): Promise<true | string> {
        const guard = AppRoleGuard.canActivate(minimum, redirectTo)
        const result = TestBed.runInInjectionContext(() => guard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot))
        const value = isObservable(result) ? await firstValueFrom(result as Observable<boolean | UrlTree>) : await result
        if (value === true) {
            return true
        }
        return TestBed.inject(Router).serializeUrl(value as UrlTree)
    }

    it('lets the minimum role and the roles above it through', async () => {
        for (const role of [SvtUserRole.Developer, SvtUserRole.Admin]) {
            authorization = { isAuthorized: true, user: userOf(role) }

            expect(await run(SvtUserRole.Developer), role).toBe(true)
        }
    })

    it('sends a role below the minimum to /admin', async () => {
        for (const role of [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer]) {
            authorization = { isAuthorized: true, user: userOf(role) }

            expect(await run(SvtUserRole.Admin), role).toBe('/admin')
        }
    })

    it('takes another place to send a role below the minimum to', async () => {
        authorization = { isAuthorized: true, user: userOf(SvtUserRole.User) }

        expect(await run(SvtUserRole.Expert, '/wafers')).toBe('/wafers')
    })

    it('sends a user who is not logged in to the log-in page', async () => {
        authorization = { isAuthorized: false }

        expect(await run(SvtUserRole.User)).toBe('/auth/login')
    })

    it('refuses a role that it does not know', async () => {
        authorization = { isAuthorized: true, user: userOf('Root' as SvtUserRole) }

        expect(await run(SvtUserRole.User)).toBe('/admin')
    })

})
