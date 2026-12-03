import { Component, computed, inject, Signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { RouterOutlet } from '@angular/router'
import { EpicAuthRoles, EpicAuthService } from 'epic-ui/common/auth'
import { EpicNavTabs, EpicTabsModule } from 'epic-ui/common/components'
import { EpicLayoutLightModule } from 'epic-ui/common/layout'
import { BaseComponent } from 'epic-ui/utils'
import { SvtUserRole } from 'svt-ts-types'


/**
 * Every tab of the Administration area. A tab with `minimumRole` is for that role and the roles above it: "Users" for
 * an Admin only. The other tabs are open to every logged-in user (D13).
 */
export const EPIC_ADMIN_NAV_TABS: readonly (EpicNavTabs.NavTabInfo & EpicAuthRoles.Restricted)[] = [
    {
        routerLink: './general',
        label: 'General',
        routerLinkActiveOptions: { exact: false },
    },
    {
        routerLink: './svt-test',
        label: 'SVT Test',
        routerLinkActiveOptions: { exact: false },
    },
    {
        routerLink: './enums',
        label: 'Enums',
        routerLinkActiveOptions: { exact: false },
    },
    {
        routerLink: './tools',
        label: 'Tools',
        routerLinkActiveOptions: { exact: false },
    },
    {
        routerLink: './users',
        label: 'Users',
        routerLinkActiveOptions: { exact: false },
        minimumRole: SvtUserRole.Admin,
    },
]

/** The tabs of the Administration area that `user` sees, in their order. */
export function getEpicAdminNavTabs(user: EpicAuthRoles.RoleHolder | null | undefined): EpicNavTabs.NavTabInfo[] {
    return EpicAuthRoles.filterByRole(EPIC_ADMIN_NAV_TABS, user)
}

@Component({
    selector: 'epic-admin-page',
    templateUrl: 'epic-admin-page.component.html',
    imports: [
        RouterOutlet,
        EpicTabsModule,
        EpicLayoutLightModule,
    ],
})
export class EpicAdminPageComponent extends BaseComponent {

    readonly navTabs: Signal<EpicNavTabs.NavTabInfo[]>

    // DI
    private readonly epicAuthService = inject(EpicAuthService)

    constructor() {
        super()
        // The tabs follow the logged-in user: a new own role shows or hides "Users" at once.
        const user = toSignal(this.epicAuthService.user$, { initialValue: this.epicAuthService.user })
        this.navTabs = computed(() => getEpicAdminNavTabs(user()))
    }

}
