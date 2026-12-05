import { EpicWpAgentStateFacts, EpicWpAgentStateOperationProgress } from 'svt-ts-types'

import { SvtWpAgentNextToolCommand, SvtWpAgentNextToolDescribe } from '../commands'

import {
    badRequest,
    checkSvtWpAgentNextMockParams,
    checkSvtWpAgentNextMockSentioText,
    SvtWpAgentNextMockToolCode,
    SvtWpAgentNextMockToolError,
} from './svt-wp-agent-next-mock-params'


/** A reply of the simulated tool, as the tool writes it (the `id` aside): a `Success` with `data`, or an `Error`. */
export type SvtWpAgentNextMockToolReply =
    | { status: 'Success'; data: Record<string, unknown> }
    | { status: 'Error'; error: { code: SvtWpAgentNextMockToolCode; message: string } }

/** The machine facts as the tool gives them in `data.facts`: the facts of the state without `readAt` and `after`. */
export type SvtWpAgentNextMockFacts = Omit<EpicWpAgentStateFacts, 'readAt' | 'after'>

/** The command that runs ended because the tool "ended" (`_Mock toolCrash`, `RestartTool`): its reply is lost. */
export class SvtWpAgentNextMockToolEnded extends Error {

    constructor() {
        super('The tool ended during the command')
        this.name = 'SvtWpAgentNextMockToolEnded'
    }

}

export type SvtWpAgentNextMockRunOptions = {
    /** A `progress` event of the tool for this command. */
    onProgress?: (progress: EpicWpAgentStateOperationProgress) => void
}

// The values of the tool's simulator (`WPTool/wptool/simulator.py`): the start, the tables, the die map.
const START_AREA = 'OffAxisCamera'
const PROBING = 'Probing'
const AREA_AFTER: Readonly<Record<string, string>> = {
    MoveChuckOffAxis: 'OffAxisCamera',
    MoveChuckWide: PROBING,
    MoveChuckCenter: PROBING,
    MoveChuckHome: PROBING,
}
const IN_CONTACT = 'In Contact'
const IN_SEPARATION = 'In Separation'
const IN_DEFAULT = 'In Default'
const HINT_SEPARATED: Readonly<Record<string, string>> = { OffAxisCamera: IN_DEFAULT, Probing: IN_SEPARATION }
const CENTER_XY = [0, 0] as const
const HOME_XY = [1000, -2000] as const
const DIE_PITCH_UM = [3000, 2500] as const
const CONTACT_HEIGHT_UM = 10000
const SEPARATION_GAP_UM = 200
const FOCUS_UM = 15300
const PTPA_SHIFT_UM = [0.35, -0.2, 0.1] as const
const FIND_HOME_SHIFT_UM = [0.25, -0.15, 0.05] as const
/** The die map of the simulator with the shared package: columns -6 to 3, rows -4 to 13 (180 dies). */
const DIE_RANGE = { colMin: -6, colMax: 3, rowMin: -4, rowMax: 13 } as const
// The fixed moves of the tool (`WPTool/wptool/commands/xy.py`, `heights.py`).
const CORNERS: Readonly<Record<string, readonly [number, number, string]>> = {
    MoveChuckTopLeft: [15, -10, 'Moved chuck to Top Left corner'],
    MoveChuckTopRight: [-15, -10, 'Moved chuck to Top Right corner'],
    MoveChuckBottomLeft: [15, 10, 'Chuck moved to bottom-left'],
    MoveChuckBottomRight: [-15, 10, 'Chuck moved to bottom-right'],
}
const SAFE_XYZ = [37500, 160000, 10377.7] as const

/** The tool's texts of a refusal (`WPTool/wptool/connection.py`, `checks/`). */
export const SVT_WP_AGENT_NEXT_MOCK_NOT_CONNECTED = 'Not connected to a machine: run Initialize first'

/** The parameters that go to SENTIO as text (`sentio_text` of the tool's registry; `describe` does not say it). */
const SENTIO_TEXT: Readonly<Record<string, readonly string[]>> = {
    OpenProject: ['projectName'],
    InitProbing: ['projectName', 'alignmentProject'],
    MoveChuckRowColumn: ['projectName'],
}

/** The command that goes to contact: the tool's contact check runs before it. */
const TO_CONTACT = ['MoveChuckContact']

/** How long a command takes, in seconds, before the factor of the speed. */
const SECONDS = { command: 0.3, long: 5, initProbingStep: 1 }

const ORIENTATIONS = ['North', 'East', 'South', 'West']
const NEW_FORM = /notch([ewns])_arrow([ewns])/
const LETTERS: Readonly<Record<string, string>> = { E: 'East', W: 'West', N: 'North', S: 'South' }
const OLD_FORM_WORDS = ['east', 'west', 'north', 'south']

/** A failure that SENTIO would give (a die that is not on the map): the tool makes it a 500 `<command> failed: ...`. */
class SimulatorError extends Error {
}

/**
 * The machine of the mock: a small imitation of the tool with its simulator (`WPTool/wptool/simulator.py` and the
 * engine), in memory. It does not have to match the simulator value for value; it follows its tables and its texts.
 *
 * - **Start:** not connected. The chuck at home (1000, -2000) in the off-axis area (`OffAxisCamera`), Z hint
 *   `In Default`, contact height 10000 and separation gap 200 (z 9800), no project (`""`), die (0, 0) (index 46 of 180),
 *   PTPA off. The machine keeps its state while connections come and go, as a prober does.
 * - **A command** runs as in the tool's engine: the parameters against the tool's schema (400), the rules of the request
 *   (400), the connection (503), the separation check before a command that moves the chuck (409), the contact check
 *   before `MoveChuckContact` (409). Then it takes its time (0.3 s; 5 s with `long`; `InitProbing` 1 s per step with a
 *   progress of each; all times the speed), changes the machine and answers with the tool's data and its `facts`.
 * - **The test hooks** of `_Mock`: {@link failNext}, {@link hangNext}, {@link dropConnection}, {@link restore}, and
 *   {@link endTool} for a tool that ends.
 *
 * A tool command that the mock does not know (a new command of the tool) succeeds and changes nothing.
 */
export class SvtWpAgentNextMockMachine {

    readonly toolName: string
    readonly toolVersion: string

    connected = false
    /** What the tool was asked to connect to; it stays known after a disconnect, as in the tool. */
    target: { address: string; port: number } | null = null
    /** The machine went away (`_Mock dropConnection`): a connect answers 503 "not reachable" until {@link restore}. */
    gone = false

    x: number = HOME_XY[0]
    y: number = HOME_XY[1]
    z = CONTACT_HEIGHT_UM - SEPARATION_GAP_UM
    area = START_AREA
    atContact = false
    /** After `MoveChuckZ`, until the next contact or separation. */
    zMoved = false
    contactHeight = CONTACT_HEIGHT_UM
    readonly separationGap = SEPARATION_GAP_UM
    overtravelGap = 0
    overtravelEnabled = false
    ptpaEnabled = false
    project = ''
    col = 0
    row = 0
    aligned = false

    private readonly commands: Map<string, SvtWpAgentNextToolCommand>
    private readonly waits = new Set<{ timer: NodeJS.Timeout; reject: (error: Error) => void }>()
    private pendingFailure: { code: SvtWpAgentNextMockToolCode; message: string } | null = null
    private pendingHangSeconds: number | null = null

    constructor(describe: SvtWpAgentNextToolDescribe, private readonly speed = 1) {
        this.toolName = describe.tool
        this.toolVersion = describe.version
        this.commands = new Map(describe.commands.map((command) => [command.name, command]))
    }

    /** The command that the next tool command fails with, once. */
    failNext(code: SvtWpAgentNextMockToolCode, message: string): void {
        this.pendingFailure = { code, message }
    }

    /** The next tool command waits this many seconds (not times the speed) before it runs, once. */
    hangNext(seconds: number): void {
        this.pendingHangSeconds = seconds
    }

    get pending(): { failNext: boolean; hangNext: boolean } {
        return { failNext: this.pendingFailure !== null, hangNext: this.pendingHangSeconds !== null }
    }

    /** The machine is lost: the connection ends, and a connect answers 503 until {@link restore}. */
    dropConnection(): void {
        this.gone = true
        this.connected = false
    }

    /** The machine is back (the connection stays closed: only a new one works), and a pending failure or hang is gone. */
    restore(): void {
        this.gone = false
        this.pendingFailure = null
        this.pendingHangSeconds = null
    }

    /**
     * The tool ends: the command that runs rejects with {@link SvtWpAgentNextMockToolEnded} (the machine keeps what it
     * did so far), and the connection of that tool process is gone.
     */
    endTool(): void {
        this.connected = false
        for (const wait of [...this.waits]) {
            clearTimeout(wait.timer)
            this.waits.delete(wait)
            wait.reject(new SvtWpAgentNextMockToolEnded())
        }
    }

    /** The Z hint, as SENTIO reports it. */
    get hint(): string {
        if (this.atContact) {
            return IN_CONTACT
        }
        if (this.zMoved) {
            return IN_DEFAULT
        }
        return HINT_SEPARATED[this.area] ?? IN_DEFAULT
    }

    /** The machine facts as the tool reads them, in the order of the state document. */
    facts(): SvtWpAgentNextMockFacts {
        return {
            x: this.x,
            y: this.y,
            z: this.z,
            chuckZPositionState: this.hint,
            currentWorkingArea: this.area.replace(/Camera$/, ''),
            cameraMountPoint: this.area,
            waferMapDiePosition: { colIndex: this.col, rowIndex: this.row },
            dieIndex: (this.row - DIE_RANGE.rowMin) * (DIE_RANGE.colMax - DIE_RANGE.colMin + 1) + (this.col - DIE_RANGE.colMin),
            totalDiesNumber: (DIE_RANGE.colMax - DIE_RANGE.colMin + 1) * (DIE_RANGE.rowMax - DIE_RANGE.rowMin + 1),
            projectName: this.project,
            errors: [],
        }
    }

    /**
     * Runs one command of the tool and answers as the tool does. Rejects only with {@link SvtWpAgentNextMockToolEnded}
     * when the tool ends during the command.
     */
    async run(
        name: string,
        params: Record<string, unknown>,
        options: SvtWpAgentNextMockRunOptions = {},
    ): Promise<SvtWpAgentNextMockToolReply> {
        try {
            const checked = this.check(name, params)
            const failure = this.pendingFailure
            const hangSeconds = this.pendingHangSeconds
            this.pendingFailure = null
            this.pendingHangSeconds = null
            if (hangSeconds !== null) {
                await this.wait(hangSeconds * 1000)
            }
            if (failure) {
                await this.wait(this.ms(SECONDS.command))
                throw new SvtWpAgentNextMockToolError(failure.code, failure.message)
            }
            const data = await this.execute(name, checked, options)
            return { status: 'Success', data }
        }
        catch (error) {
            if (error instanceof SvtWpAgentNextMockToolError) {
                return { status: 'Error', error: { code: error.code, message: error.message } }
            }
            if (error instanceof SimulatorError) {
                return { status: 'Error', error: { code: 500, message: `${name} failed: ${error.message}` } }
            }
            throw error
        }
    }

    /** The checks of the tool's engine, in its order: the command, the parameters, the request, the connection, the machine. */
    private check(name: string, params: Record<string, unknown>): Record<string, unknown> {
        const spec = this.commands.get(name)
        if (!spec) {
            throw new SvtWpAgentNextMockToolError(404, `Unknown command: ${name}`)
        }
        const checked = checkSvtWpAgentNextMockParams(name, spec.params, params, SENTIO_TEXT[name] ?? [])
        this.precheck(name, checked)
        if (spec.needsConnection && !this.connected) {
            throw new SvtWpAgentNextMockToolError(503, SVT_WP_AGENT_NEXT_MOCK_NOT_CONNECTED)
        }
        if (spec.movesChuck) {
            this.checkSeparation()
        }
        if (TO_CONTACT.includes(name)) {
            this.checkContact()
        }
        return checked
    }

    /** The rules of a request that need no machine (the prechecks of the tool's commands). */
    private precheck(name: string, params: Record<string, unknown>): void {
        switch (name) {
            case 'OpenProject':
                checkOrientationOf(params)
                return
            case 'InitProbing':
                checkOrientationOf(params)
                projectName(params['alignmentProject'], 'alignmentProject')
                return
            case 'MoveChuckRowColumn':
                dieRequest(params)
                return
            case 'MoveChuckXYPrecise':
                if ((params['abs_target_x'] === null) !== (params['abs_target_y'] === null)) {
                    throw badRequest('abs_target_x and abs_target_y come together: give both, or neither')
                }
                if (params['abs_target_x'] !== null && params['position'] !== 'Relative') {
                    throw badRequest(`abs_target_x and abs_target_y need position Relative, not ${String(params['position'])}`)
                }
                return
            case 'SetContactHeight': {
                const height = params['contactHeight'] as number
                if (!(height > 0)) {
                    throw badRequest(`Invalid value for 'contactHeight': ${height} is not above 0 (a contact height in µm)`)
                }
                return
            }
            default:
                return
        }
    }

    /** The separation check of the tool (`checks/separation.py`). */
    private checkSeparation(): void {
        const hint = this.hint
        if (hint === IN_SEPARATION) {
            return
        }
        if (hint !== IN_DEFAULT) {
            throw conflict(`The chuck is not in separation (SENTIO reports '${hint}'): run MoveChuckSeparation first`)
        }
        if (this.area === 'OffAxisCamera') {
            return
        }
        throw conflict(`The chuck is not in separation (SENTIO reports '${hint}' in ${this.area}): run MoveChuckSeparation first`)
    }

    /** The contact check of the tool (`checks/contact.py`). */
    private checkContact(): void {
        if (this.area !== PROBING) {
            throw conflict(`Contact only in the probing area (SENTIO reports '${this.area}'): run MoveChuckWide first`)
        }
    }

    private async execute(
        name: string,
        params: Record<string, unknown>,
        options: SvtWpAgentNextMockRunOptions,
    ): Promise<Record<string, unknown>> {
        if (name === 'InitProbing') {
            return this.initProbing(params, options)
        }
        const spec = this.commands.get(name)
        await this.wait(this.ms(spec?.long ? SECONDS.long : SECONDS.command))
        const corner = CORNERS[name]
        if (corner) {
            this.moveXY(corner[0], corner[1], 'Relative')
            return this.finish({ message: corner[2] })
        }
        switch (name) {
            case 'ShowStatus':
                return this.showStatus(params['facts'] !== false)
            case 'Initialize':
                return this.initialize(params)
            case 'Disconnect':
                return this.disconnect()
            case 'LocalMode':
                return this.finish({ message: 'Local mode' })
            case 'GetChuckPosition':
                return { message: `Chuck is ${this.hint}`, chuckPosition: this.hint }
            case 'GetChuckXY':
                return { message: `x=${fixed(this.x)}, y=${fixed(this.y)}`, x: this.x, y: this.y }
            case 'MoveChuckCenter':
                this.setXY(CENTER_XY[0], CENTER_XY[1])
                this.area = AREA_AFTER[name]
                return this.finish({ message: 'Moved chuck to Center' })
            case 'MoveChuckOffAxis':
                this.area = AREA_AFTER[name]
                return this.finish({ message: 'Probe station is in off-axis position' })
            case 'MoveChuckWide':
                this.area = AREA_AFTER[name]
                return this.finish({ message: 'Probe station is in wide position' })
            case 'MoveChuckHome':
                this.setXY(HOME_XY[0], HOME_XY[1])
                this.area = AREA_AFTER[name]
                return this.finish({ message: 'Chuck moved home' })
            case 'MoveChuckContact':
                this.goToContact()
                return this.finish({ message: 'Probe station is in contact' })
            case 'MoveChuckSeparation':
                this.goToSeparation()
                return this.finish({ message: 'Probe station is in separation' })
            case 'MoveChuckRowColumn':
                return this.moveToDie(params)
            case 'MoveChuckXY':
                this.moveXY(params['x'] as number, params['y'] as number, params['position'] as string)
                return this.finish({
                    message: `Moved chuck to x=${pythonFloat(params['x'] as number)}, y=${pythonFloat(params['y'] as number)}`,
                })
            case 'MoveChuckXYPrecise':
                return this.moveXYPrecise(params)
            case 'MoveChuckZ':
                this.moveZ(params['z'] as number)
                return this.finish({ message: `Moved chuck to z=${pythonFloat(params['z'] as number)}` })
            case 'MoveChuckSafePosition':
                this.area = 'OffAxisCamera'
                this.moveXY(SAFE_XYZ[0], SAFE_XYZ[1], 'Center')
                this.moveZ(SAFE_XYZ[2])
                return this.finish({
                    message: 'Probe station is in safe position',
                    position: { x: SAFE_XYZ[0], y: SAFE_XYZ[1], z: SAFE_XYZ[2] },
                })
            case 'SetContactHeight':
                return this.setContactHeight(params['contactHeight'] as number)
            case 'SetChuckOvertravel':
                this.overtravelEnabled = true
                this.overtravelGap = params['overtravelGap'] as number
                return this.finish({
                    message: 'SetOvertravel command successfully executed',
                    overtravelActive: this.overtravelEnabled,
                    overtravelGap: this.overtravelGap,
                })
            case 'DisableOvertravel':
                this.overtravelGap = 0
                this.overtravelEnabled = true
                return this.finish({
                    message: 'DisableOvertravel command successfully executed',
                    overtravelActive: this.overtravelEnabled,
                    overtravelGap: this.overtravelGap,
                })
            case 'OpenProject':
                return this.openProject(params)
            case 'AlignWafer':
                this.alignWafer(params['align_die_col'] as number, params['align_die_row'] as number)
                return this.finish({
                    message: `Wafer aligned using die at Col ${String(params['align_die_col'])}, Row ${String(params['align_die_row'])}, `
                        + `Subsite ${String(params['subsite'])}`,
                })
            case 'FindHome':
                return this.withCorrection('FindHome', FIND_HOME_SHIFT_UM)
            case 'RunPTPA':
                return this.withCorrection('RunPTPA', PTPA_SHIFT_UM)
            case 'AutoFocus':
                return this.finish({ message: 'Auto-focus command successfully executed', focus: FOCUS_UM })
            case 'SetPTPA':
                this.ptpaEnabled = params['enable'] === true
                return this.finish({ message: `PTPA ${this.ptpaEnabled ? 'enabled' : 'disabled'}` })
            default:
                // A command of the tool that the mock does not know: it succeeds and changes nothing.
                return this.connected
                    ? this.finish({ message: `${name}: done (the mock simulates no effect of it)` })
                    : { message: `${name}: done (the mock simulates no effect of it)` }
        }
    }

    /** The end of a machine command: the facts go into the reply. */
    private finish(data: Record<string, unknown>): Record<string, unknown> {
        return { ...data, facts: this.facts() }
    }

    private where(): string {
        return this.target ? `${this.target.address}:${this.target.port}` : 'none'
    }

    private showStatus(withFacts: boolean): Record<string, unknown> {
        const connected = this.connected ? 'connected' : 'not connected'
        const message = `Tool: ${this.toolName} ${this.toolVersion} | Machine: ${this.where()}, ${connected}`
        const data: Record<string, unknown> = {
            message,
            machine: this.target ? { ...this.target } : null,
            proberConnected: this.connected,
        }
        if (!this.connected || !withFacts) {
            return data
        }
        const facts = this.facts()
        return { ...data, message: `${message} | Chuck: ${facts.chuckZPositionState} | Area: ${facts.cameraMountPoint}`, facts }
    }

    private initialize(params: Record<string, unknown>): Record<string, unknown> {
        const address = typeof params['address'] === 'string' ? params['address'].trim() : ''
        const port = typeof params['port'] === 'number' ? params['port'] : null
        if (!address || port === null) {
            throw badRequest('Initialize needs an address and a port: the machine has no config')
        }
        const target = { address, port }
        const text = `${address}:${port}`
        if (params['force'] !== true && this.connected && this.target?.address === address && this.target.port === port) {
            return this.finish({ message: `Already connected to ${text}. Use force=true to connect again.`, machine: target })
        }
        if (this.gone) {
            throw new SvtWpAgentNextMockToolError(503, `The machine at ${text} is not reachable`)
        }
        this.target = target
        this.connected = true
        return this.finish({ message: `Initialized ${text}`, machine: { ...target } })
    }

    private disconnect(): Record<string, unknown> {
        if (!this.connected) {
            return { message: 'Not connected' }
        }
        this.connected = false
        return { message: `Disconnected from ${this.where()}` }
    }

    private setXY(x: number, y: number): void {
        this.x = x
        this.y = y
    }

    private moveXY(x: number, y: number, position: string): void {
        if (position === 'Zero') {
            this.setXY(x, y)
        }
        else if (position === 'Relative') {
            this.setXY(this.x + x, this.y + y)
        }
        else {
            this.setXY(CENTER_XY[0] + x, CENTER_XY[1] + y)
        }
    }

    private moveZ(z: number): void {
        this.z = z
        this.atContact = false
        this.zMoved = true
    }

    private goToContact(): void {
        this.atContact = true
        this.zMoved = false
        this.z = this.contactHeight + (this.overtravelEnabled ? this.overtravelGap : 0)
    }

    private goToSeparation(): void {
        this.atContact = false
        this.zMoved = false
        this.z = this.contactHeight - this.separationGap
    }

    private stepToDie(col: number, row: number): void {
        if (col < DIE_RANGE.colMin || col > DIE_RANGE.colMax || row < DIE_RANGE.rowMin || row > DIE_RANGE.rowMax) {
            throw new SimulatorError(
                `The die (${col}, ${row}) is not on the wafer map (columns ${DIE_RANGE.colMin} to ${DIE_RANGE.colMax}, `
                + `rows ${DIE_RANGE.rowMin} to ${DIE_RANGE.rowMax})`,
            )
        }
        this.col = col
        this.row = row
        this.x = HOME_XY[0] + col * DIE_PITCH_UM[0]
        this.y = HOME_XY[1] + row * DIE_PITCH_UM[1]
    }

    private alignWafer(col: number, row: number): void {
        this.stepToDie(col, row)
        this.aligned = true
    }

    private moveToDie(params: Record<string, unknown>): Record<string, unknown> {
        const { col, row, project } = dieRequest(params)
        if (project !== null && !sameProject(this.project, project)) {
            throw conflict(`projectName '${project}' is not the open project '${this.project}': open it first (OpenProject)`)
        }
        // Every die move starts on the off-axis side, as the tool's.
        this.area = 'OffAxisCamera'
        this.stepToDie(col, row)
        return this.finish({ message: `Moved to die col=${col}, row=${row}`, die: { col, row, subsite: params['subsite'] } })
    }

    private moveXYPrecise(params: Record<string, unknown>): Record<string, unknown> {
        const x = params['x'] as number
        const y = params['y'] as number
        const position = params['position'] as string
        if (position === 'Center') {
            this.moveXY(x, y, 'Center')
            const message = 'Moved (unsupported reference \'Center\', no loop)'
            return this.finish({ message, x: null, y: null, error: null, iterations: 0, reached: null, target: null })
        }
        const absoluteX = params['abs_target_x'] as number | null
        const absoluteY = params['abs_target_y'] as number | null
        const target = absoluteX !== null && absoluteY !== null
            ? [absoluteX, absoluteY]
            : position === 'Zero' ? [x, y] : [this.x + x, this.y + y]
        // The simulator moves where it is sent: the first move reaches the target, with no correction.
        this.setXY(target[0], target[1])
        return this.finish({
            message: `x=${fixed(this.x)}, y=${fixed(this.y)}, err=(+0.00,+0.00) µm, iter=0`,
            x: this.x,
            y: this.y,
            error: { x: 0, y: 0 },
            iterations: 0,
            reached: true,
            target: { x: target[0], y: target[1] },
        })
    }

    private setContactHeight(height: number): Record<string, unknown> {
        if (this.area.toLowerCase().includes('offaxis')) {
            throw badRequest(
                `Cannot set contact height at the off-axis camera (current area: ${this.area}). Move to the probing area first.`,
            )
        }
        this.contactHeight = height
        return this.finish({ message: `Contact height set to ${fixed(height)} µm`, contactHeight: height })
    }

    private openProject(params: Record<string, unknown>): Record<string, unknown> {
        const project = projectName(params['projectName'])
        const checked = checkOrientation(project, orientation(params['waferOrientation']), orientation(params['probeCardOrientation']))
        this.project = project
        return this.finish({
            message: `Opened project: ${project}${checked ? '' : ' (orientation not checked)'}`,
            projectName: project,
            orientationChecked: checked,
            contactHeight: this.contactHeight,
        })
    }

    private withCorrection(name: 'FindHome' | 'RunPTPA', shift: readonly [number, number, number]): Record<string, unknown> {
        const before = { x: this.x, y: this.y, contactHeight: this.contactHeight }
        this.x += shift[0]
        this.y += shift[1]
        this.contactHeight += shift[2]
        const after = { x: this.x, y: this.y, contactHeight: this.contactHeight }
        const correction = {
            dx: round3(after.x - before.x),
            dy: round3(after.y - before.y),
            dz: round3(after.contactHeight - before.contactHeight),
        }
        const height = name === 'FindHome' ? 'z' : 'contact_height'
        const delta = name === 'FindHome' ? 'dz' : 'd_contact_height'
        const message = `${name === 'FindHome' ? 'Found home position' : 'PTPA executed'} | `
            + `before: x=${fixed(before.x)}, y=${fixed(before.y)}, ${height}=${fixed(before.contactHeight)} | `
            + `after: x=${fixed(after.x)}, y=${fixed(after.y)}, ${height}=${fixed(after.contactHeight)} | `
            + `correction: dx=${fixed(correction.dx)}, dy=${fixed(correction.dy)}, ${delta}=${fixed(correction.dz)}`
        return this.finish({ message, before, after, correction })
    }

    /** `InitProbing`: the steps of the tool, each with its progress and 1 s (times the speed). */
    private async initProbing(params: Record<string, unknown>, options: SvtWpAgentNextMockRunOptions): Promise<Record<string, unknown>> {
        const project = projectName(params['projectName'])
        const alignment = projectName(params['alignmentProject'], 'alignmentProject')
        const checked = checkOrientation(project, orientation(params['waferOrientation']), orientation(params['probeCardOrientation']))
        const col = params['align_die_col'] as number
        const row = params['align_die_row'] as number
        const switched = alignment.toLowerCase() !== project.toLowerCase()
        const steps: [string, () => void][] = [
            ['Go to separation', () => this.goToSeparation()],
            [`Open project ${project}`, () => this.project = project],
            ['Move to the off-axis area', () => this.area = 'OffAxisCamera'],
            ['Move to the center', () => {
                this.setXY(CENTER_XY[0], CENTER_XY[1])
                this.area = PROBING
            }],
            ['Auto focus', () => undefined],
        ]
        if (switched) {
            steps.push([`Open the alignment project ${alignment}`, () => this.project = alignment])
        }
        steps.push([`Align the wafer on die col=${col}, row=${row}`, () => this.alignWafer(col, row)])
        const reopenStep = steps.length + 1
        const homeStep = switched ? reopenStep + 1 : reopenStep
        const step = async (number: number, what: string, run: () => void) => {
            options.onProgress?.({ step: number, of: homeStep, what })
            await this.wait(this.ms(SECONDS.initProbingStep))
            run()
        }
        let failure: string | null = null
        for (const [index, [what, run]] of steps.entries()) {
            try {
                await step(index + 1, what, run)
            }
            catch (error) {
                if (!(error instanceof SimulatorError)) {
                    throw error
                }
                failure = `InitProbing failed at step ${index + 1} of ${homeStep} (${what}): ${error.message}`
                break
            }
        }
        if (switched) {
            await step(reopenStep, `Open project ${project} again`, () => this.project = project)
        }
        if (failure) {
            throw new SvtWpAgentNextMockToolError(500, failure)
        }
        await step(homeStep, 'Find home', () => {
            this.x += FIND_HOME_SHIFT_UM[0]
            this.y += FIND_HOME_SHIFT_UM[1]
            this.contactHeight += FIND_HOME_SHIFT_UM[2]
        })
        let message = 'Initialization complete'
        if (switched) {
            message += `. Alignment was done with project '${alignment}'; project '${project}' is open again.`
        }
        if (!checked) {
            message += ' (orientation not checked)'
        }
        return this.finish({
            message,
            projectName: project,
            alignmentProject: alignment,
            alignDie: { col, row },
            orientationChecked: checked,
        })
    }

    private ms(seconds: number): number {
        return seconds * 1000 * this.speed
    }

    /** A wait that {@link endTool} cuts short. */
    private wait(ms: number): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            const wait = {
                timer: setTimeout(() => {
                    this.waits.delete(wait)
                    resolve()
                }, ms),
                reject,
            }
            this.waits.add(wait)
        })
    }

}

function conflict(message: string): SvtWpAgentNextMockToolError {
    return new SvtWpAgentNextMockToolError(409, message)
}

function checkOrientationOf(params: Record<string, unknown>): boolean {
    const project = projectName(params['projectName'])
    return checkOrientation(project, orientation(params['waferOrientation']), orientation(params['probeCardOrientation']))
}

/** A project name of a request, without spaces around it; empty is 400 (the tool's `project_name`). */
function projectName(value: unknown, parameter = 'projectName'): string {
    const text = typeof value === 'string' ? value : ''
    checkSvtWpAgentNextMockSentioText(parameter, text)
    const name = text.trim()
    if (!name) {
        throw badRequest(`The parameter ${parameter} must not be empty`)
    }
    return name
}

function orientation(value: unknown): string | null {
    return typeof value === 'string' && ORIENTATIONS.includes(value) ? value : null
}

/** (wafer, probe card) that a project name asks for, or `null` (the tool's `expected_orientations`). */
function expectedOrientations(project: string): [string, string] | null {
    const name = project.toLowerCase()
    const match = NEW_FORM.exec(name)
    if (match) {
        return [LETTERS[match[1].toUpperCase()], LETTERS[match[2].toUpperCase()]]
    }
    const word = OLD_FORM_WORDS.find((each) => name.includes(each))
    if (word) {
        const value = word.charAt(0).toUpperCase() + word.slice(1)
        return [value, value]
    }
    return null
}

/** The orientation check of the tool (`checks/orientation.py`): true when both were compared and fit; 400 on a mismatch. */
function checkOrientation(project: string, wafer: string | null, probeCard: string | null): boolean {
    if (wafer === null || probeCard === null) {
        return false
    }
    const expected = expectedOrientations(project)
    if (!expected) {
        return false
    }
    if (wafer.toLowerCase() !== expected[0].toLowerCase()) {
        throw badRequest(
            `Wafer orientation mismatch: Project '${project}' requires wafer in ${expected[0]} orientation, but wafer is loaded in `
            + `${wafer} orientation. Please reload wafer with correct orientation.`,
        )
    }
    if (probeCard.toLowerCase() !== expected[1].toLowerCase()) {
        throw badRequest(
            `Probe card orientation mismatch: Project '${project}' requires probe card in ${expected[1]} orientation, but probe card `
            + `is installed in ${probeCard} orientation. Please reinstall probe card with correct orientation.`,
        )
    }
    return true
}

/** The rules of a die move request (the tool's `die_request`); the mock has no die maps, so a label is refused. */
function dieRequest(params: Record<string, unknown>): { col: number; row: number; project: string | null } {
    const col = params['col'] as number | null
    const row = params['row'] as number | null
    const label = given(params['label'])
    const project = given(params['projectName'])
    if ((col === null) !== (row === null)) {
        throw badRequest('col and row come together: give both, or a label')
    }
    if (col === null && label === null) {
        throw badRequest('Must provide either (col, row) or label parameter')
    }
    if (col !== null && label !== null) {
        throw badRequest('Cannot provide both coordinates (col, row) and label. Choose one.')
    }
    if (label !== null) {
        if (project === null) {
            throw badRequest(
                'A label needs projectName: the die map is the one of the project\'s wafer type, and the tool remembers no open project',
            )
        }
        throw badRequest(`The mock agent has no die maps: give col and row instead of the label '${label}'`)
    }
    return { col: col!, row: row!, project }
}

function given(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** SENTIO's answer names the project (the tool's `same_project`): no case, no spaces around, no `.trex`. */
function sameProject(reported: string, project: string): boolean {
    const name = reported.trim().replace(/\.trex$/i, '').trim()
    return name.toLowerCase() === project.trim().toLowerCase()
}

/** A float as Python writes it: 100 as `100.0`. */
function pythonFloat(value: number): string {
    return Number.isInteger(value) && Math.abs(value) < 1e16 ? `${value}.0` : String(value)
}

/** `{:.2f}`. */
function fixed(value: number): string {
    return value.toFixed(2)
}

/** `round(value, 3)`, never -0. */
function round3(value: number): number {
    return Math.round(value * 1000) / 1000 + 0
}
