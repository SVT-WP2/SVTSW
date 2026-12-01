// @vitest-environment node
import {
    readSvtWpAgentNextOldAgentHeartbeat,
    svtWpAgentNextIsHeartbeatOf,
    svtWpAgentNextOldAgentGroupId,
} from './svt-wp-agent-next-old-agent.models'


/** A heartbeat as `WPAgent/services/WPHeartbeat.py` sends it. */
function heartbeat(changes: Record<string, unknown> = {}): Buffer {
    return Buffer.from(JSON.stringify({
        timestamp: 1764590400.25,
        status: 'alive',
        waferAgentName: 'WPSIM_DEV',
        wpMachineId: 7,
        proberConnected: true,
        proberInitialized: true,
        appVersion: '1.2.3',
        ...changes,
    }))
}

function isOf(value: Buffer, machineName = 'WPSIM', machineId: number | null = 3): boolean {
    const read = readSvtWpAgentNextOldAgentHeartbeat(value)
    return read !== null && svtWpAgentNextIsHeartbeatOf(read, machineName, machineId)
}

describe('the heartbeats of the old WPAgent', () => {

    it('match by the id of the machine record', () => {
        expect(isOf(heartbeat({ waferAgentName: 'SOMETHING ELSE', wpMachineId: 3 }))).toBe(true)
        expect(isOf(heartbeat({ waferAgentName: null, wpMachineId: 3 }))).toBe(true)
        // Without a record (the DB was never read) only the name counts.
        expect(isOf(heartbeat({ waferAgentName: 'SOMETHING ELSE', wpMachineId: 3 }), 'WPSIM', null)).toBe(false)
    })

    it('match by the machine name, trimmed and without case', () => {
        expect(isOf(heartbeat({ waferAgentName: 'WPSIM', wpMachineId: null }))).toBe(true)
        expect(isOf(heartbeat({ waferAgentName: ' wpsim ', wpMachineId: null }))).toBe(true)
        expect(isOf(heartbeat({ waferAgentName: 'WpSim', wpMachineId: 9 }), 'wpsim')).toBe(true)
    })

    it('match by the machine name followed by _DEV (the old agent on the dev broker)', () => {
        expect(isOf(heartbeat({ waferAgentName: 'WPSIM_DEV', wpMachineId: null }))).toBe(true)
        expect(isOf(heartbeat({ waferAgentName: 'wpsim_dev', wpMachineId: 0 }))).toBe(true)
    })

    it('do not match another machine', () => {
        expect(isOf(heartbeat({ waferAgentName: 'WPOTHER', wpMachineId: 8 }))).toBe(false)
        expect(isOf(heartbeat({ waferAgentName: 'WPOTHER_DEV', wpMachineId: null }))).toBe(false)
        expect(isOf(heartbeat({ waferAgentName: 'WPSIM_DEV_2', wpMachineId: '3' }))).toBe(false)
        expect(isOf(heartbeat({ waferAgentName: 'DEV_WPSIM', wpMachineId: 4 }))).toBe(false)
        expect(isOf(heartbeat({ waferAgentName: 42 }))).toBe(false)
        expect(isOf(heartbeat({ waferAgentName: undefined, wpMachineId: undefined }))).toBe(false)
    })

    it('skip a record that cannot be read', () => {
        expect(readSvtWpAgentNextOldAgentHeartbeat(null)).toBeNull()
        expect(readSvtWpAgentNextOldAgentHeartbeat(Buffer.from('not json'))).toBeNull()
        expect(readSvtWpAgentNextOldAgentHeartbeat(Buffer.from('"WPSIM"'))).toBeNull()
        expect(readSvtWpAgentNextOldAgentHeartbeat(Buffer.from('null'))).toBeNull()
        expect(readSvtWpAgentNextOldAgentHeartbeat(Buffer.from('[{"waferAgentName":"WPSIM"}]'))).toBeNull()
        expect(readSvtWpAgentNextOldAgentHeartbeat(heartbeat())).toEqual({ waferAgentName: 'WPSIM_DEV', wpMachineId: 7 })
    })

    it('are read by a consumer group that is new each time', () => {
        const first = svtWpAgentNextOldAgentGroupId('WPSim')
        const second = svtWpAgentNextOldAgentGroupId('WPSim')
        expect(first).toMatch(/^svt-wp-agent-next\.wpsim\.old-agent\.[0-9a-f]{8}$/)
        expect(second).toMatch(/^svt-wp-agent-next\.wpsim\.old-agent\.[0-9a-f]{8}$/)
        expect(first).not.toBe(second)
    })

})
