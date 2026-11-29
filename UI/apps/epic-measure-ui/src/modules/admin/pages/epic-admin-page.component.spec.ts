import { SvtUserRole } from 'svt-ts-types'

import { getEpicAdminNavTabs } from './epic-admin-page.component'


describe('getEpicAdminNavTabs', () => {

    const labels = (role: SvtUserRole | null) => getEpicAdminNavTabs(role).map((tab) => tab.label)

    it('shows the tab Users to an Admin only', () => {
        expect(labels(SvtUserRole.Admin)).toEqual(['General', 'SVT Test', 'Enums', 'Tools', 'Users'])
        for (const role of [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, null]) {
            expect(labels(role), String(role)).toEqual(['General', 'SVT Test', 'Enums', 'Tools'])
        }
    })

    it('links the tab Users to ./users', () => {
        expect(getEpicAdminNavTabs(SvtUserRole.Admin).at(-1)?.routerLink).toBe('./users')
    })

})
