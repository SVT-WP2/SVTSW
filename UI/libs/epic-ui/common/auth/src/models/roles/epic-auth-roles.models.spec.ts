import { SvtUserRole } from 'svt-ts-types'

import { EpicAuthRoles } from './epic-auth-roles.models'


describe('EpicAuthRoles', () => {

    const LEVELS = [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, SvtUserRole.Admin]

    describe('hasRole', () => {

        it('is true for the minimum role and the roles above it, false below it', () => {
            for (const [level, role] of LEVELS.entries()) {
                for (const [minimumLevel, minimum] of LEVELS.entries()) {
                    expect(EpicAuthRoles.hasRole({ role }, minimum), `${role} at least ${minimum}`).toBe(level >= minimumLevel)
                }
            }
        })

        it('takes the minimum as the text of the role too', () => {
            expect(EpicAuthRoles.hasRole({ role: SvtUserRole.Admin }, 'Admin')).toBe(true)
            expect(EpicAuthRoles.hasRole({ role: SvtUserRole.Developer }, 'Admin')).toBe(false)
        })

        it('is false without a user, and for a value that is no role', () => {
            expect(EpicAuthRoles.hasRole(null, 'User')).toBe(false)
            expect(EpicAuthRoles.hasRole(undefined, 'User')).toBe(false)
            expect(EpicAuthRoles.hasRole({ role: 'SuperAdmin' as SvtUserRole }, 'User')).toBe(false)
        })

    })

    describe('filterByRole', () => {

        const items: { label: string; minimumRole?: EpicAuthRoles.Role }[] = [
            { label: 'General' },
            { label: 'Expert tools', minimumRole: SvtUserRole.Expert },
            { label: 'Logs' },
            { label: 'Users', minimumRole: 'Admin' },
        ]

        function labels(user: EpicAuthRoles.RoleHolder | null): string[] {
            return EpicAuthRoles.filterByRole(items, user).map((item) => item.label)
        }

        it('keeps the items without a minimum role and those whose role the user has, in their order', () => {
            expect(labels({ role: SvtUserRole.User })).toEqual(['General', 'Logs'])
            expect(labels({ role: SvtUserRole.Expert })).toEqual(['General', 'Expert tools', 'Logs'])
            expect(labels({ role: SvtUserRole.Developer })).toEqual(['General', 'Expert tools', 'Logs'])
            expect(labels({ role: SvtUserRole.Admin })).toEqual(['General', 'Expert tools', 'Logs', 'Users'])
        })

        it('keeps only the items without a minimum role when there is no user', () => {
            expect(labels(null)).toEqual(['General', 'Logs'])
        })

        it('returns a new array and leaves the items as they are', () => {
            const result = EpicAuthRoles.filterByRole(items, { role: SvtUserRole.Admin })
            expect(result).not.toBe(items)
            expect(result[3]).toBe(items[3])
        })

    })

})
