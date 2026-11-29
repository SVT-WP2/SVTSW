import { SvtUserRole } from 'svt-ts-types'

import { EPIC_ADMIN_NAV_TABS, getEpicAdminNavTabs } from './epic-admin-page.component'


describe('getEpicAdminNavTabs', () => {

    const labels = (role: SvtUserRole | null) => getEpicAdminNavTabs(role ? { role } : null).map((tab) => tab.label)

    it('shows the tab Users to an Admin only', () => {
        expect(labels(SvtUserRole.Admin)).toEqual(['General', 'SVT Test', 'Enums', 'Tools', 'Users'])
        for (const role of [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, null]) {
            expect(labels(role), String(role)).toEqual(['General', 'SVT Test', 'Enums', 'Tools'])
        }
    })

    it('links the tab Users to ./users', () => {
        expect(getEpicAdminNavTabs({ role: SvtUserRole.Admin }).at(-1)?.routerLink).toBe('./users')
    })

    it('restricts the tab Users only: every other tab has no minimum role', () => {
        const restricted = EPIC_ADMIN_NAV_TABS.filter((tab) => tab.minimumRole !== undefined)
        expect(restricted.map((tab) => [tab.label, tab.minimumRole])).toEqual([['Users', SvtUserRole.Admin]])
    })

})
