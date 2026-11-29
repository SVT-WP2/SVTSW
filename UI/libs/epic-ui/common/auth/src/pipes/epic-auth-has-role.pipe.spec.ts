import { ChangeDetectionStrategy, Component, signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { BehaviorSubject } from 'rxjs'
import { SvtAuthUser, SvtUserRole } from 'svt-ts-types'

import { EpicAuthRoles } from '../models'
import { EpicAuthService } from '../services'

import { EpicAuthHasRolePipe } from './epic-auth-has-role.pipe'


/** `OnPush`: only the signal of the user (read by the pipe) and the signal `role` make the template run again. */
@Component({
    template: `
        @if ('Admin' | epicHasRole) {
            <section class="admin">Users</section>
        }
        @if (role() | epicHasRole) {
            <p class="minimum">For the role of the host</p>
        } @else {
            <p class="below">Not for this role</p>
        }
        <button [disabled]="!('Expert' | epicHasRole)">Edit</button>
    `,
    imports: [EpicAuthHasRolePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class EpicAuthHasRoleHostComponent {

    readonly role = signal<EpicAuthRoles.Role>(SvtUserRole.Expert)

}

describe('EpicAuthHasRolePipe', () => {

    let user$: BehaviorSubject<SvtAuthUser | null>
    let fixture: ComponentFixture<EpicAuthHasRoleHostComponent>

    function userOf(role: SvtUserRole): SvtAuthUser {
        return { id: 1, login: 'someone', name: 'Someone', role }
    }

    function page(): HTMLElement {
        return fixture.nativeElement as HTMLElement
    }

    /** The classes of the sections and paragraphs on the page, after change detection. */
    function shown(): string[] {
        fixture.detectChanges()
        return [...page().querySelectorAll('section, p')].map((element) => element.className)
    }

    function isEditDisabled(): boolean {
        fixture.detectChanges()
        return page().querySelector('button')!.disabled
    }

    beforeEach(() => {
        user$ = new BehaviorSubject<SvtAuthUser | null>(null)
        TestBed.configureTestingModule({
            providers: [{ provide: EpicAuthService, useValue: { user$ } }],
        })
        fixture = TestBed.createComponent(EpicAuthHasRoleHostComponent)
    })

    it('is true for the minimum role and the roles above it, false below it', () => {
        const expected: [SvtUserRole, string[], boolean][] = [
            [SvtUserRole.User, ['below'], true],
            [SvtUserRole.Expert, ['minimum'], false],
            [SvtUserRole.Developer, ['minimum'], false],
            [SvtUserRole.Admin, ['admin', 'minimum'], false],
        ]
        for (const [role, classes, disabled] of expected) {
            user$.next(userOf(role))
            expect(shown(), role).toEqual(classes)
            expect(isEditDisabled(), role).toBe(disabled)
        }
    })

    it('is false without a logged-in user', () => {
        expect(shown()).toEqual(['below'])
        expect(isEditDisabled()).toBe(true)
    })

    it('follows the logged-in user, also with OnPush: a log-in, a new own role, a log-out', () => {
        expect(shown()).toEqual(['below'])

        user$.next(userOf(SvtUserRole.Admin))
        expect(shown()).toEqual(['admin', 'minimum'])

        user$.next(userOf(SvtUserRole.User))
        expect(shown()).toEqual(['below'])

        user$.next(null)
        expect(shown()).toEqual(['below'])
    })

    it('follows a change of the role it is given', () => {
        user$.next(userOf(SvtUserRole.Developer))
        expect(shown()).toEqual(['minimum'])

        fixture.componentInstance.role.set('Admin')
        expect(shown()).toEqual(['below'])
    })

    it('keeps the shown part while the answer stays the same', () => {
        user$.next(userOf(SvtUserRole.Admin))
        shown()
        const section = page().querySelector('section')

        user$.next({ ...userOf(SvtUserRole.Admin), name: 'Someone else' })
        shown()

        expect(page().querySelector('section')).toBe(section)
    })

})
