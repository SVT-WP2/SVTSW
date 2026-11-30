// @vitest-environment node
import { readSvtWpAgentNextToolDescribe } from '../commands'

import describeDocument from './data/wptool-describe.json'
import { SvtWpAgentNextMockMachine, SvtWpAgentNextMockToolEnded, SvtWpAgentNextMockToolReply } from './svt-wp-agent-next-mock-machine'


const toolDescribe = readSvtWpAgentNextToolDescribe(describeDocument)
const FACT_KEYS = [
    'x', 'y', 'z', 'chuckZPositionState', 'currentWorkingArea', 'cameraMountPoint', 'waferMapDiePosition', 'dieIndex', 'totalDiesNumber',
    'projectName', 'errors',
]

/** A machine with no waits: speed 0. */
function machine(): SvtWpAgentNextMockMachine {
    return new SvtWpAgentNextMockMachine(toolDescribe, 0)
}

async function connected(): Promise<SvtWpAgentNextMockMachine> {
    const mock = machine()
    expect(await mock.run('Initialize', { address: '192.0.2.10', port: 35555 })).toMatchObject({ status: 'Success' })
    return mock
}

function data(reply: SvtWpAgentNextMockToolReply): Record<string, unknown> {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${reply.error.code} ${reply.error.message}`)
    }
    return reply.data
}

function error(reply: SvtWpAgentNextMockToolReply): { code: number; message: string } {
    if (reply.status !== 'Error') {
        throw new Error('Not an error')
    }
    return reply.error
}

describe('SvtWpAgentNextMockMachine', () => {

    afterEach(() => {
        vi.useRealTimers()
    })

    describe('the start and the connection', () => {

        it('starts not connected, and refuses a command that needs the connection with the tool\'s text', async () => {
            const mock = machine()
            expect(mock.connected).toBe(false)
            expect(error(await mock.run('MoveChuckWide', {}))).toEqual(
                { code: 503, message: 'Not connected to a machine: run Initialize first' },
            )
            expect(data(await mock.run('ShowStatus', {}))).toEqual({
                message: 'Tool: wp-tool 0.1.0 | Machine: none, not connected',
                machine: null,
                proberConnected: false,
            })
        })

        it('has the start values of the tool\'s simulator after Initialize, with the eleven facts', async () => {
            const reply = data(await machine().run('Initialize', { address: '192.0.2.10', port: 35555 }))
            expect(reply).toEqual({
                message: 'Initialized 192.0.2.10:35555',
                machine: { address: '192.0.2.10', port: 35555 },
                facts: {
                    x: 1000,
                    y: -2000,
                    z: 9800,
                    chuckZPositionState: 'In Default',
                    currentWorkingArea: 'OffAxis',
                    cameraMountPoint: 'OffAxisCamera',
                    waferMapDiePosition: { colIndex: 0, rowIndex: 0 },
                    dieIndex: 46,
                    totalDiesNumber: 180,
                    projectName: '',
                    errors: [],
                },
            })
            expect(Object.keys(reply['facts'] as object)).toEqual(FACT_KEYS)
        })

        it('answers a second Initialize to the same machine as the tool, and connects again with force', async () => {
            const mock = await connected()
            expect(data(await mock.run('Initialize', { address: '192.0.2.10', port: 35555 }))['message'])
                .toBe('Already connected to 192.0.2.10:35555. Use force=true to connect again.')
            expect(data(await mock.run('Initialize', { address: '192.0.2.10', port: 35555, force: true }))['message']).toBe(
                'Initialized 192.0.2.10:35555',
            )
        })

        it('disconnects with no facts, and keeps the state of the machine for the next connection', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            expect(data(await mock.run('Disconnect', {}))).toEqual({ message: 'Disconnected from 192.0.2.10:35555' })
            expect(data(await mock.run('Disconnect', {}))).toEqual({ message: 'Not connected' })
            const again = data(await mock.run('Initialize', { address: '192.0.2.10', port: 35555 }))
            expect(again['facts']).toMatchObject({ currentWorkingArea: 'Probing' })
        })

        it('answers a lost machine with the tool\'s 503 until it is restored', async () => {
            const mock = await connected()
            mock.dropConnection()
            expect(mock.connected).toBe(false)
            expect(error(await mock.run('Initialize', { address: '192.0.2.10', port: 35555 })))
                .toEqual({ code: 503, message: 'The machine at 192.0.2.10:35555 is not reachable' })
            mock.restore()
            expect(data(await mock.run('Initialize', { address: '192.0.2.10', port: 35555 }))['message']).toBe(
                'Initialized 192.0.2.10:35555',
            )
        })

        it('reads the facts with ShowStatus while connected, and only checks the connection with facts false', async () => {
            const mock = await connected()
            const status = data(await mock.run('ShowStatus', {}))
            expect(status['message']).toBe(
                'Tool: wp-tool 0.1.0 | Machine: 192.0.2.10:35555, connected | Chuck: In Default | Area: OffAxisCamera',
            )
            expect(status['facts']).toBeDefined()
            expect(data(await mock.run('ShowStatus', { facts: false }))).toEqual({
                message: 'Tool: wp-tool 0.1.0 | Machine: 192.0.2.10:35555, connected',
                machine: { address: '192.0.2.10', port: 35555 },
                proberConnected: true,
            })
        })

    })

    describe('the moves and their facts', () => {

        it('moves between the areas by the tables of the simulator', async () => {
            const mock = await connected()
            expect(data(await mock.run('MoveChuckWide', {}))).toMatchObject({
                message: 'Probe station is in wide position',
                facts: { chuckZPositionState: 'In Separation', currentWorkingArea: 'Probing', cameraMountPoint: 'Probing' },
            })
            expect(data(await mock.run('MoveChuckOffAxis', {}))).toMatchObject({
                message: 'Probe station is in off-axis position',
                facts: { chuckZPositionState: 'In Default', currentWorkingArea: 'OffAxis' },
            })
            expect(data(await mock.run('MoveChuckCenter', {}))).toMatchObject({ facts: { x: 0, y: 0, currentWorkingArea: 'Probing' } })
            expect(data(await mock.run('MoveChuckHome', {}))).toMatchObject({ message: 'Chuck moved home', facts: { x: 1000, y: -2000 } })
        })

        it('goes to contact and back to separation, with the heights of the simulator', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            expect(data(await mock.run('MoveChuckContact', {}))).toMatchObject({
                message: 'Probe station is in contact',
                facts: { chuckZPositionState: 'In Contact', z: 10000 },
            })
            expect(data(await mock.run('MoveChuckSeparation', {}))).toMatchObject({
                message: 'Probe station is in separation',
                facts: { chuckZPositionState: 'In Separation', z: 9800 },
            })
        })

        it('steps to a die at home plus (col × 3000, row × 2500), from the off-axis side', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            expect(data(await mock.run('MoveChuckRowColumn', { col: -1, row: 2 }))).toMatchObject({
                message: 'Moved to die col=-1, row=2',
                die: { col: -1, row: 2, subsite: 0 },
                facts: {
                    x: -2000,
                    y: 3000,
                    waferMapDiePosition: { colIndex: -1, rowIndex: 2 },
                    dieIndex: 65,
                    currentWorkingArea: 'OffAxis',
                },
            })
        })

        it('moves in X and Y: Zero, Relative, Center, the corners', async () => {
            const mock = await connected()
            expect(data(await mock.run('MoveChuckXY', { x: 100, y: 200, position: 'Zero' }))).toMatchObject({
                message: 'Moved chuck to x=100.0, y=200.0',
                facts: { x: 100, y: 200 },
            })
            expect(data(await mock.run('MoveChuckXY', { x: '10', y: -20.5, position: 'Relative' }))).toMatchObject(
                { facts: { x: 110, y: 179.5 } },
            )
            expect(data(await mock.run('MoveChuckXY', { x: 1, y: 2, position: 'Center' }))).toMatchObject({ facts: { x: 1, y: 2 } })
            expect(data(await mock.run('MoveChuckTopLeft', {}))).toMatchObject(
                { message: 'Moved chuck to Top Left corner', facts: { x: 16, y: -8 } },
            )
            expect(data(await mock.run('MoveChuckBottomRight', {}))).toMatchObject(
                { message: 'Chuck moved to bottom-right', facts: { x: 1, y: 2 } },
            )
        })

        it('reaches the target of a precise move at once', async () => {
            const mock = await connected()
            expect(data(await mock.run('MoveChuckXYPrecise', { x: 5, y: -5 }))).toMatchObject({
                message: 'x=1005.00, y=-2005.00, err=(+0.00,+0.00) µm, iter=0',
                x: 1005,
                y: -2005,
                reached: true,
                target: { x: 1005, y: -2005 },
            })
            expect(error(await mock.run('MoveChuckXYPrecise', { x: 1, y: 1, abs_target_x: 3 })))
                .toEqual({ code: 400, message: 'abs_target_x and abs_target_y come together: give both, or neither' })
        })

        it('shifts the position a little with PTPA and FindHome, and reports before and after', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            const ptpa = data(await mock.run('RunPTPA', {}))
            expect(ptpa).toMatchObject({
                before: { x: 1000, y: -2000, contactHeight: 10000 },
                correction: { dx: 0.35, dy: -0.2, dz: 0.1 },
            })
            expect(ptpa['message']).toBe('PTPA executed | before: x=1000.00, y=-2000.00, contact_height=10000.00 | after: x=1000.35, '
                + 'y=-2000.20, contact_height=10000.10 | correction: dx=0.35, dy=-0.20, d_contact_height=0.10')
            expect(data(await mock.run('FindHome', {}))).toMatchObject({ correction: { dx: 0.25, dy: -0.15, dz: 0.05 } })
        })

        it('changes the Z hint to In Default after MoveChuckZ, and the heights with the settings', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            expect(data(await mock.run('MoveChuckZ', { z: 9000 }))).toMatchObject(
                { message: 'Moved chuck to z=9000.0', facts: { z: 9000, chuckZPositionState: 'In Default' } },
            )
            await mock.run('MoveChuckSeparation', {})
            expect(data(await mock.run('SetContactHeight', { contactHeight: 12000 }))).toMatchObject({ contactHeight: 12000 })
            expect(data(await mock.run('SetChuckOvertravel', { overtravelGap: 30 }))).toMatchObject(
                { overtravelActive: true, overtravelGap: 30 },
            )
            expect(data(await mock.run('MoveChuckContact', {}))).toMatchObject({ facts: { z: 12030 } })
        })

        it('opens a project and reports it in the facts', async () => {
            const mock = await connected()
            expect(data(await mock.run('OpenProject', { projectName: ' ER2_example_NotchW_ArrowW ' }))).toMatchObject({
                message: 'Opened project: ER2_example_NotchW_ArrowW (orientation not checked)',
                orientationChecked: false,
                contactHeight: 10000,
                facts: { projectName: 'ER2_example_NotchW_ArrowW' },
            })
            expect(
                data(
                    await mock.run(
                        'OpenProject',
                        { projectName: 'ER2_example_NotchW_ArrowW', waferOrientation: 'west', probeCardOrientation: 'West' },
                    ),
                ),
            )
                .toMatchObject({ message: 'Opened project: ER2_example_NotchW_ArrowW', orientationChecked: true })
        })

        it('reads the position without facts with GetChuckXY and GetChuckPosition', async () => {
            const mock = await connected()
            expect(data(await mock.run('GetChuckXY', {}))).toEqual({ message: 'x=1000.00, y=-2000.00', x: 1000, y: -2000 })
            expect(data(await mock.run('GetChuckPosition', {}))).toEqual({ message: 'Chuck is In Default', chuckPosition: 'In Default' })
        })

        it('runs a command of the tool that it does not know, and changes nothing', async () => {
            const newer = readSvtWpAgentNextToolDescribe({
                ...describeDocument,
                commands: [
                    ...describeDocument.commands,
                    { ...describeDocument.commands[0], name: 'MeasureSomething', movesChuck: false, params: {} },
                ],
            })
            const mock = new SvtWpAgentNextMockMachine(newer, 0)
            await mock.run('Initialize', { address: '192.0.2.10', port: 35555 })
            const before = mock.facts()
            expect(data(await mock.run('MeasureSomething', {}))).toEqual({
                message: 'MeasureSomething: done (the mock simulates no effect of it)',
                facts: before,
            })
        })

    })

    describe('the refusals, with the tool\'s texts', () => {

        it('refuses a move when the chuck is not in separation (the separation check)', async () => {
            const mock = await connected()
            await mock.run('MoveChuckWide', {})
            await mock.run('MoveChuckContact', {})
            expect(error(await mock.run('MoveChuckOffAxis', {})))
                .toEqual(
                    { code: 409, message: 'The chuck is not in separation (SENTIO reports \'In Contact\'): run MoveChuckSeparation first' },
                )
            await mock.run('MoveChuckSeparation', {})
            await mock.run('MoveChuckZ', { z: 9000 })
            expect(error(await mock.run('MoveChuckOffAxis', {})))
                .toEqual(
                    {
                        code: 409,
                        message: 'The chuck is not in separation (SENTIO reports \'In Default\' in Probing): run MoveChuckSeparation first',
                    },
                )
        })

        it('refuses contact outside the probing area (the contact check)', async () => {
            const mock = await connected()
            expect(error(await mock.run('MoveChuckContact', {})))
                .toEqual(
                    { code: 409, message: 'Contact only in the probing area (SENTIO reports \'OffAxisCamera\'): run MoveChuckWide first' },
                )
        })

        it('refuses orientations that do not fit the project name (the orientation check)', async () => {
            const mock = await connected()
            const open = { projectName: 'ER2_x_NotchE_ArrowN', waferOrientation: 'West', probeCardOrientation: 'North' }
            expect(error(await mock.run('OpenProject', open))).toEqual({
                code: 400,
                message: 'Wafer orientation mismatch: Project \'ER2_x_NotchE_ArrowN\' requires wafer in East orientation, but wafer is '
                    + 'loaded in West orientation. Please reload wafer with correct orientation.',
            })
            const params = {
                projectName: 'ER2_x_Vertical_East',
                alignmentProject: 'ER2_x_align',
                waferOrientation: 'East',
                probeCardOrientation: 'West',
            }
            expect(error(await mock.run('InitProbing', params))).toEqual({
                code: 400,
                message: 'Probe card orientation mismatch: Project \'ER2_x_Vertical_East\' requires probe card in East orientation, but '
                    + 'probe card is installed in West orientation. Please reinstall probe card with correct orientation.',
            })
        })

        it('answers a die outside the map with the 500 of the simulator', async () => {
            const mock = await connected()
            expect(error(await mock.run('MoveChuckRowColumn', { col: 4, row: 0 }))).toEqual({
                code: 500,
                message: 'MoveChuckRowColumn failed: The die (4, 0) is not on the wafer map (columns -6 to 3, rows -4 to 13)',
            })
            expect(error(await mock.run('AlignWafer', { align_die_col: 0, align_die_row: -5 })))
                .toMatchObject({ code: 500, message: expect.stringContaining('The die (0, -5) is not on the wafer map') as string })
        })

        it('refuses a die move by the rules of the request, and a project that is not open', async () => {
            const mock = await connected()
            expect(error(await mock.run('MoveChuckRowColumn', { col: 1 }))).toEqual(
                { code: 400, message: 'col and row come together: give both, or a label' },
            )
            expect(error(await mock.run('MoveChuckRowColumn', {}))).toEqual(
                { code: 400, message: 'Must provide either (col, row) or label parameter' },
            )
            expect(error(await mock.run('MoveChuckRowColumn', { label: 'A1', projectName: 'ER2_x' })))
                .toEqual({ code: 400, message: 'The mock agent has no die maps: give col and row instead of the label \'A1\'' })
            expect(error(await mock.run('MoveChuckRowColumn', { col: 0, row: 0, projectName: 'ER2_x' })))
                .toEqual({ code: 409, message: 'projectName \'ER2_x\' is not the open project \'\': open it first (OpenProject)' })
        })

        it('refuses a wrong parameter with the tool\'s texts', async () => {
            const mock = await connected()
            expect(error(await mock.run('MoveChuckWide', { speed: 1 }))).toEqual(
                { code: 400, message: 'Unknown parameter \'speed\' for MoveChuckWide' },
            )
            expect(error(await mock.run('MoveChuckXY', { x: 1, y: 2 }))).toEqual(
                { code: 400, message: 'Missing required parameter \'position\' for MoveChuckXY' },
            )
            expect(error(await mock.run('MoveChuckXY', { x: 'far', y: 2, position: 'Zero' })))
                .toEqual({ code: 400, message: 'Invalid type for \'x\': expected number' })
            expect(error(await mock.run('MoveChuckXY', { x: 1, y: 2, position: 'Home' })))
                .toEqual({ code: 400, message: 'Invalid value for \'position\': Home (allowed: Zero, Relative, Center)' })
            expect(error(await mock.run('MoveChuckRowColumn', { col: 1.5, row: 2 }))).toEqual(
                { code: 400, message: 'Invalid type for \'col\': expected integer' },
            )
            expect(error(await mock.run('SetPTPA', { enable: 'maybe' }))).toEqual(
                { code: 400, message: 'Invalid type for \'enable\': expected boolean' },
            )
            expect(error(await mock.run('MoveChuckXYPrecise', { x: 1, y: 1, max_iterations: 101 })))
                .toEqual({ code: 400, message: 'Invalid value for \'max_iterations\': 101 is above the maximum 100' })
            expect(error(await mock.run('OpenProject', { projectName: 'a,b' })))
                .toEqual(
                    {
                        code: 400,
                        message: 'Invalid value for \'projectName\': a comma (SENTIO\'s separator of arguments) cannot be sent to SENTIO',
                    },
                )
            expect(error(await mock.run('OpenProject', { projectName: '  ' }))).toEqual(
                { code: 400, message: 'The parameter projectName must not be empty' },
            )
            expect(error(await mock.run('SetContactHeight', { contactHeight: 0 })))
                .toEqual({ code: 400, message: 'Invalid value for \'contactHeight\': 0 is not above 0 (a contact height in µm)' })
        })

        it('accepts the keys user and waferAgentName and ignores them, as the tool', async () => {
            const mock = await connected()
            expect(data(await mock.run('MoveChuckWide', { user: 'someone', waferAgentName: 'WPSIM' }))['message']).toBe(
                'Probe station is in wide position',
            )
        })

        it('refuses to set the contact height in the off-axis area', async () => {
            const mock = await connected()
            expect(error(await mock.run('SetContactHeight', { contactHeight: 9000 }))).toEqual({
                code: 400,
                message: 'Cannot set contact height at the off-axis camera (current area: OffAxisCamera). Move to the probing area first.',
            })
        })

    })

    describe('the durations and the hooks', () => {

        it('takes 0.3 s for a command and 5 s for a long one, times the speed', async () => {
            vi.useFakeTimers()
            const mock = new SvtWpAgentNextMockMachine(toolDescribe, 1)
            const connecting = mock.run('Initialize', { address: '192.0.2.10', port: 35555 })
            await vi.advanceTimersByTimeAsync(299)
            expect(mock.connected).toBe(false)
            await vi.advanceTimersByTimeAsync(1)
            expect(data(await connecting)['message']).toBe('Initialized 192.0.2.10:35555')

            let done = false
            const home = mock.run('FindHome', {}).then((reply) => {
                done = true
                return reply
            })
            await vi.advanceTimersByTimeAsync(4999)
            expect(done).toBe(false)
            await vi.advanceTimersByTimeAsync(1)
            expect(data(await home)['message']).toContain('Found home position')

            const fast = new SvtWpAgentNextMockMachine(toolDescribe, 0.1)
            const quick = fast.run('ShowStatus', {})
            await vi.advanceTimersByTimeAsync(30)
            expect(data(await quick)['message']).toContain('not connected')
        })

        it('runs InitProbing in 7 steps of 1 s, with a progress of each, and ends aligned in the probing area', async () => {
            vi.useFakeTimers()
            const mock = new SvtWpAgentNextMockMachine(toolDescribe, 1)
            mock.connected = true
            const progress: unknown[] = []
            const params = { projectName: 'ER2_x', alignmentProject: 'ER2_x', align_die_col: 2, align_die_row: 3 }
            const running = mock.run('InitProbing', params, { onProgress: (step) => progress.push(step) })
            await vi.advanceTimersByTimeAsync(0)
            expect(progress).toEqual([{ step: 1, of: 7, what: 'Go to separation' }])
            await vi.advanceTimersByTimeAsync(6000)
            expect(progress).toHaveLength(7)
            const reply = await Promise.race([running, Promise.resolve('running')])
            expect(reply).toBe('running')
            await vi.advanceTimersByTimeAsync(1000)
            expect(data(await running)).toMatchObject({
                message: 'Initialization complete (orientation not checked)',
                projectName: 'ER2_x',
                alignmentProject: 'ER2_x',
                alignDie: { col: 2, row: 3 },
                orientationChecked: false,
                facts: {
                    projectName: 'ER2_x',
                    chuckZPositionState: 'In Separation',
                    currentWorkingArea: 'Probing',
                    waferMapDiePosition: { colIndex: 2, rowIndex: 3 },
                },
            })
            expect(progress.map((step) => (step as { what: string }).what)).toEqual([
                'Go to separation', 'Open project ER2_x', 'Move to the off-axis area', 'Move to the center', 'Auto focus',
                'Align the wafer on die col=2, row=3', 'Find home',
            ])
            expect(mock.aligned).toBe(true)
        })

        it('runs InitProbing in 9 steps with an alignment project of its own, and says where it failed', async () => {
            const mock = await connected()
            const progress: { step: number; of: number; what: string | null }[] = []
            const params = { projectName: 'ER2_x', alignmentProject: 'ER2_x_align', align_die_col: 9, align_die_row: 1 }
            const reply = await mock.run('InitProbing', params, { onProgress: (step) => progress.push(step) })
            expect(error(reply)).toEqual({
                code: 500,
                message: 'InitProbing failed at step 7 of 9 (Align the wafer on die col=9, row=1): The die (9, 1) is not on the wafer map '
                    + '(columns -6 to 3, rows -4 to 13)',
            })
            expect(progress.map(({ step }) => step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
            expect(progress.at(-1)).toEqual({ step: 8, of: 9, what: 'Open project ER2_x again' })
            expect(mock.project).toBe('ER2_x')
        })

        it('fails the next command once with failNext, after its checks', async () => {
            const mock = await connected()
            mock.failNext(409, 'Another tool holds the machine')
            expect(error(await mock.run('MoveChuckWide', { bad: 1 }))).toMatchObject({ code: 400 })
            expect(mock.pending.failNext).toBe(true)
            expect(error(await mock.run('MoveChuckWide', {}))).toEqual({ code: 409, message: 'Another tool holds the machine' })
            expect(mock.facts().currentWorkingArea).toBe('OffAxis')
            expect(data(await mock.run('MoveChuckWide', {}))['message']).toBe('Probe station is in wide position')
        })

        it('makes the next command wait with hangNext, not times the speed', async () => {
            vi.useFakeTimers()
            const mock = new SvtWpAgentNextMockMachine(toolDescribe, 0.1)
            mock.connected = true
            mock.hangNext(25)
            let done = false
            const running = mock.run('MoveChuckWide', {}).then(() => {
                done = true
            })
            await vi.advanceTimersByTimeAsync(25_000)
            expect(done).toBe(false)
            await vi.advanceTimersByTimeAsync(30)
            await running
            expect(done).toBe(true)
        })

        it('clears a pending failure and a pending hang with restore', async () => {
            const mock = await connected()
            mock.failNext(500, 'x')
            mock.hangNext(10)
            mock.restore()
            expect(mock.pending).toEqual({ failNext: false, hangNext: false })
        })

        it('cuts the command that runs short when the tool ends, keeping what the machine did', async () => {
            vi.useFakeTimers()
            const mock = new SvtWpAgentNextMockMachine(toolDescribe, 1)
            mock.connected = true
            const running = mock.run('InitProbing', { projectName: 'ER2_x', alignmentProject: 'ER2_x' })
            const ended = expect(running).rejects.toBeInstanceOf(SvtWpAgentNextMockToolEnded)
            await vi.advanceTimersByTimeAsync(2500)
            mock.endTool()
            await ended
            expect(mock.project).toBe('ER2_x')
            expect(mock.connected).toBe(false)
        })

    })

})
