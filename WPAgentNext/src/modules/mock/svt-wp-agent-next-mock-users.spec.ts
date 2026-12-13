// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { svtWpAgentNextUserIdOf } from '../dispatch'

import { createSvtWpAgentNextMockConfig } from './svt-wp-agent-next-mock-config'
import { SvtWpAgentNextMockUsers } from './svt-wp-agent-next-mock-users'


describe('SvtWpAgentNextMockUsers', () => {

    it('makes every id an active Developer named User <id> by the default rule', () => {
        const users = SvtWpAgentNextMockUsers.byDefaultRule()
        expect(users.find(42)).toEqual({ id: 42, name: 'User 42', role: 'Developer', isActive: true })
        expect(users.description).toBe('every user id is an active Developer named User <id>')
    })

    it('reads the users of a file; an id that is not in it is unknown; isActive may be left out', () => {
        const users = SvtWpAgentNextMockUsers.fromJson({
            1: { name: ' Admin Example ', role: 'Admin' },
            4: { name: 'User Example', role: 'User', isActive: false },
        })
        expect(users.find(1)).toEqual({ id: 1, name: 'Admin Example', role: 'Admin', isActive: true })
        expect(users.find(4)).toEqual({ id: 4, name: 'User Example', role: 'User', isActive: false })
        expect(users.find(2)).toBeNull()
        expect(users.description).toBe('2 user(s) from the users file')
    })

    it('names the entry of a users file that is wrong', () => {
        expect(() => SvtWpAgentNextMockUsers.fromJson([])).toThrow('the users file must be an object of users by id')
        expect(() => SvtWpAgentNextMockUsers.fromJson({ abc: { name: 'x', role: 'User' } }))
            .toThrow('the users file: "abc" is not a user id (a positive integer up to 2147483647)')
        expect(() => SvtWpAgentNextMockUsers.fromJson({ 1: { name: '', role: 'User' } })).toThrow(
            'the users file, user 1: name must be a text that is not empty',
        )
        expect(() => SvtWpAgentNextMockUsers.fromJson({ 1: { name: 'x', role: 'Boss' } }))
            .toThrow('the users file, user 1: role must be one of User, Expert, Developer, Admin')
        expect(() => SvtWpAgentNextMockUsers.fromJson({ 1: { name: 'x', role: 'User', isActive: 'yes' } }))
            .toThrow('the users file, user 1: isActive must be true or false')
    })

    it('loads a file relative to the working directory, and says which file cannot be read', () => {
        const folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-users-'))
        try {
            const file = join(folder, 'users.json')
            writeFileSync(file, JSON.stringify({ 7: { name: 'Expert Example', role: 'Expert' } }))
            expect(SvtWpAgentNextMockUsers.load(file).find(7)?.role).toBe('Expert')
            expect(SvtWpAgentNextMockUsers.load(null).find(7)?.role).toBe('Developer')
            writeFileSync(file, '{ not json')
            expect(() => SvtWpAgentNextMockUsers.load(file)).toThrow(
                /^SVT_WP_AGENT_NEXT_MOCK_USERS: the users file .* cannot be read as JSON/,
            )
            expect(() => SvtWpAgentNextMockUsers.load(join(folder, 'missing.json'))).toThrow(/cannot be read as JSON/)
        }
        finally {
            rmSync(folder, { recursive: true, force: true })
        }
    })

    it('reads the header svt_userId as #432 does', () => {
        expect(svtWpAgentNextUserIdOf('42')).toBe(42)
        expect(svtWpAgentNextUserIdOf('2147483647')).toBe(2147483647)
        for (const header of ['', '0', '-1', '1.5', 'abc', '01', '2147483648', ' 2', '1e3']) {
            expect(svtWpAgentNextUserIdOf(header), header).toBeNull()
        }
    })

})

describe('createSvtWpAgentNextMockConfig', () => {

    const base = { SVT_WP_AGENT_NEXT_MACHINE_NAME: ' CERN WP ', SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9085' }

    it('is the config of the agent with toolMock true and the defaults of the mock', () => {
        expect(createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_TOOL_MOCK: 'false' })).toMatchObject({
            machineName: 'CERN WP',
            httpPort: 7686,
            stateIntervalMs: 5000,
            toolMock: true,
            mock: { machineId: 9001, usersFile: null, speed: 1 },
        })
    })

    it('takes the three variables of the mock; an empty one is absent', () => {
        expect(createSvtWpAgentNextMockConfig({
            ...base,
            SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID: '1',
            SVT_WP_AGENT_NEXT_MOCK_USERS: ' users.json ',
            SVT_WP_AGENT_NEXT_MOCK_SPEED: '0.05',
        }).mock).toEqual({ machineId: 1, usersFile: 'users.json', speed: 0.05 })
        expect(createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_MOCK_USERS: '', SVT_WP_AGENT_NEXT_MOCK_SPEED: ' ' }).mock)
            .toEqual({ machineId: 9001, usersFile: null, speed: 1 })
    })

    it('ends the start on a wrong value, naming the variable', () => {
        expect(() => createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID: '0' })).toThrow(
            /SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID/,
        )
        expect(() => createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID: '1.5' })).toThrow(
            /SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID/,
        )
        expect(() => createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_MOCK_SPEED: '0' })).toThrow(/SVT_WP_AGENT_NEXT_MOCK_SPEED/)
        expect(() => createSvtWpAgentNextMockConfig({ ...base, SVT_WP_AGENT_NEXT_MOCK_SPEED: 'fast' })).toThrow(
            /SVT_WP_AGENT_NEXT_MOCK_SPEED/,
        )
        expect(() => createSvtWpAgentNextMockConfig({ SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9085' })).toThrow(
            /SVT_WP_AGENT_NEXT_MACHINE_NAME/,
        )
    })

})
