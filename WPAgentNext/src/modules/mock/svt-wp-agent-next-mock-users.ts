import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { EpicUserRole } from 'svt-ts-types'


/** A user as the mock knows it: the parts of a user that the agent checks (#432). */
export type SvtWpAgentNextMockUser = {
    id: number
    name: string
    role: EpicUserRole
    isActive: boolean
}

/** The header `svt_userId`: a positive integer up to 2147483647 in plain decimal form (#432). */
export const SVT_WP_AGENT_NEXT_USER_ID = /^[1-9][0-9]{0,9}$/
const MAX_USER_ID = 2147483647

/** A user id of the header, or `null` when the text is not one. */
export function svtWpAgentNextUserIdOf(header: string): number | null {
    if (!SVT_WP_AGENT_NEXT_USER_ID.test(header)) {
        return null
    }
    const id = Number(header)
    return id <= MAX_USER_ID ? id : null
}

/**
 * The users of the mock: from a users file (`SVT_WP_AGENT_NEXT_MOCK_USERS`), or by the default rule: every user id is
 * an active user named `User <id>` with the role `Developer`. The file is
 * `{ "<user id>": { "name": "...", "role": "User", "isActive": true }, ... }`; `isActive` may be left out (true).
 */
export class SvtWpAgentNextMockUsers {

    private constructor(private readonly table: ReadonlyMap<number, SvtWpAgentNextMockUser> | null) {
    }

    /** Every id is an active `Developer` named `User <id>`. */
    static byDefaultRule(): SvtWpAgentNextMockUsers {
        return new SvtWpAgentNextMockUsers(null)
    }

    /** The users of a parsed users file. Throws an `Error` that names the first entry that is wrong. */
    static fromJson(value: unknown, source = 'the users file'): SvtWpAgentNextMockUsers {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
            throw new Error(`${source} must be an object of users by id`)
        }
        const table = new Map<number, SvtWpAgentNextMockUser>()
        for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
            const id = svtWpAgentNextUserIdOf(key)
            if (id === null) {
                throw new Error(`${source}: "${key}" is not a user id (a positive integer up to 2147483647)`)
            }
            table.set(id, readUser(id, entry, `${source}, user ${key}`))
        }
        return new SvtWpAgentNextMockUsers(table)
    }

    /** The users of a file (relative to the working directory), or the default rule without one. */
    static load(file: string | null): SvtWpAgentNextMockUsers {
        if (file === null) {
            return SvtWpAgentNextMockUsers.byDefaultRule()
        }
        const path = resolve(file)
        let value: unknown
        try {
            value = JSON.parse(readFileSync(path, 'utf8'))
        }
        catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            throw new Error(`SVT_WP_AGENT_NEXT_MOCK_USERS: the users file ${path} cannot be read as JSON (${reason})`)
        }
        return SvtWpAgentNextMockUsers.fromJson(value, `SVT_WP_AGENT_NEXT_MOCK_USERS (${path})`)
    }

    /** How the users are made, for the log: the number of users of the file, or the default rule. */
    get description(): string {
        return this.table === null
            ? 'every user id is an active Developer named User <id>'
            : `${this.table.size} user(s) from the users file`
    }

    /** The user of an id, or `null` for an unknown id. */
    find(id: number): SvtWpAgentNextMockUser | null {
        if (this.table === null) {
            return { id, name: `User ${id}`, role: EpicUserRole.Developer, isActive: true }
        }
        const user = this.table.get(id)
        return user ? { ...user } : null
    }

}

function readUser(id: number, value: unknown, path: string): SvtWpAgentNextMockUser {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${path} must be an object { name, role, isActive }`)
    }
    const entry = value as Record<string, unknown>
    const name = entry['name']
    if (typeof name !== 'string' || !name.trim()) {
        throw new Error(`${path}: name must be a text that is not empty`)
    }
    const role = entry['role']
    if (!(Object.values(EpicUserRole) as unknown[]).includes(role)) {
        throw new Error(`${path}: role must be one of ${Object.values(EpicUserRole).join(', ')}`)
    }
    const isActive = entry['isActive'] ?? true
    if (typeof isActive !== 'boolean') {
        throw new Error(`${path}: isActive must be true or false`)
    }
    return { id, name: name.trim(), role: role as EpicUserRole, isActive }
}
