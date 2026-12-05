import {
    SvtUser,
    SvtUserRole,
    EpicWafer,
    EpicWpAgentSession,
    EpicWpAgentWaferAlignment,
    EpicWpMachine,
    EpicWpMachineOperatingData,
    EpicWpProject,
} from 'svt-ts-types'
import {
    EpicKafkaReplyStatus,
    SvtDbAgentKafkaUsers,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWpAgent,
    SvtDbAgentKafkaWpMachines,
    SvtDbAgentKafkaWpProjects,
} from 'svt-ts-types/kafka'

import {
    SVT_WP_AGENT_NEXT_DB_NOT_READY,
    SvtWpAgentNextDbClient,
    SvtWpAgentNextDbReply,
    SvtWpAgentNextDbRequestOptions,
} from '../svt-wp-agent-next-db-client'


/** One request that the fake got. */
export type SvtWpAgentNextFakeDbRequest = {
    type: string
    data: Record<string, unknown>
    options: SvtWpAgentNextDbRequestOptions
}

/** A row of `WaferLoadedInMachine` that the fake wrote (#427: the history of the loads). */
export type SvtWpAgentNextFakeDbLoad = {
    id: number
    wpMachineId: number
    waferId: number
    orientation: string | null
    status: 'Loaded' | 'Unloaded'
    userId: number | null
}

/** The values of the enum `waferMapOrientation` of the DB. */
const ORIENTATIONS: readonly string[] = ['North', 'South', 'East', 'West']
/** The largest id of a PostgreSQL `integer`. */
const MAX_INT = 2147483647

/** How the fake answers: a reply, a promise of one, or an error (a rejection: no reply). */
export type SvtWpAgentNextFakeDbAnswer = (request: SvtWpAgentNextFakeDbRequest) => SvtWpAgentNextDbReply | Promise<SvtWpAgentNextDbReply>

/**
 * A client of the DB agent in memory, for tests and for the specs that need a broker but no DB agent. It records every
 * request. `ready` false makes it reject as the real client does before it can send; setting it back to true tells the
 * listeners of `onReady`, as the real client does when its consumer gets its partition. The machines that
 * `GetWpMachineOperatingData` knows are set with {@link setMachine}, the users that `GetAllUsers` knows with
 * {@link setUser}; any other type is answered by {@link answer}, else `BadRequest Unknown request type`.
 *
 * The sessions (#432) follow the rules of the DB agent (#427, `DbAgentNext/docs/messages.md` §3.19), with its texts:
 * `OpenWpAgentSession` needs the header, opens one session per machine, and with `takeOver` closes the open one
 * (`TakenOver`) in the same step; `CloseWpAgentSession` closes the open session only. Every session that the fake
 * opened or closed is in {@link sessions}. A function of {@link answer} for these types replaces the rules.
 *
 * The setup and the alignments (#433) follow the rules of #427 too, with its texts: `UpdateWpMachineLoadedWafer` writes a
 * new load (a new load id, also for the same wafer; the alignment of the load before is left behind) or an unload,
 * `UpdateWpMachineInstalledProbeCard` installs or removes a probe card (removing none is a success), and
 * `AddWpAgentWaferAlignment` records an alignment of the current load; all three behind the guard of the open session.
 * Every positive id is a wafer and a probe card, but those in {@link missingWafers} and {@link missingProbeCards}. The
 * loads are in {@link loads}, the alignments in {@link alignments}.
 *
 * The functions (#462) read a WP project and a wafer by id: `GetAllWaferProbeProjects` gives the projects of
 * {@link projects}, `GetAllWafers` every wafer that exists, of the wafer type of {@link waferTypes} (1 when it has none
 * there); both by the filter `ids`, as the DB agent.
 */
export class SvtWpAgentNextFakeDbClient extends SvtWpAgentNextDbClient {

    readonly requests: SvtWpAgentNextFakeDbRequest[] = []
    /** The sessions that the fake opened or closed, as the DB has them now (an open one has `closedAt: null`). */
    readonly sessions: EpicWpAgentSession[] = []
    /** The loads and unloads that the fake wrote, in their order. */
    readonly loads: SvtWpAgentNextFakeDbLoad[] = []
    /** The alignments that the fake wrote, in their order. */
    readonly alignments: EpicWpAgentWaferAlignment[] = []
    /** Wafers and probe cards that do not exist in this DB. */
    readonly missingWafers = new Set<number>()
    readonly missingProbeCards = new Set<number>()
    /** The WP projects of this DB, by id (#462). */
    readonly projects = new Map<number, EpicWpProject>()
    /** The wafer type of a wafer by its id (#462); a wafer that is not here has the wafer type 1. */
    readonly waferTypes = new Map<number, number>()
    private nextSessionId = 100
    private nextLoadId = 700
    private nextAlignmentId = 50
    private readyNow = true
    private readonly machines = new Map<string, EpicWpMachineOperatingData>()
    private readonly users = new Map<number, SvtUser>()
    private readonly answers = new Map<string, SvtWpAgentNextFakeDbAnswer>()
    private readonly heldBack = new Map<string, (() => void)[]>()

    /** False: every request rejects with `The DB client is not ready`. */
    get ready(): boolean {
        return this.readyNow
    }

    set ready(ready: boolean) {
        const became = ready && !this.readyNow
        this.readyNow = ready
        if (became) {
            this.notifyReady()
        }
    }

    override get isReady(): boolean {
        return this.readyNow
    }

    /** The operating data of a machine by its name (compared without case); `null` removes it. */
    setMachine(name: string, data: EpicWpMachineOperatingData | null): void {
        if (data === null) {
            this.machines.delete(name.toLowerCase())
        }
        else {
            this.machines.set(name.toLowerCase(), structuredClone(data))
        }
    }

    /** The operating data of a machine by its name, as the fake has it now (a copy), or `null`. */
    machine(name: string): EpicWpMachineOperatingData | null {
        const data = this.machines.get(name.toLowerCase())
        return data ? structuredClone(data) : null
    }

    /** The open session of a machine by its name, as the fake has it now (a copy), or `null`. */
    openSession(name: string): EpicWpAgentSession | null {
        return this.machine(name)?.session ?? null
    }

    /** A user that `GetAllUsers` gives (by the filter `ids`, or all of them); `removeUser` takes it away. */
    setUser(user: SvtUser): void {
        this.users.set(user.id, structuredClone(user))
    }

    removeUser(id: number): void {
        this.users.delete(id)
    }

    /** Answers every request of this type with the function, instead of the default answer. */
    answer(type: string, answer: SvtWpAgentNextFakeDbAnswer): void {
        this.answers.set(type, answer)
    }

    /** Answers the requests of this type by the default answer again (after {@link answer} or {@link hang}). */
    answerByRules(type: string): void {
        this.answers.delete(type)
    }

    /**
     * Requests of this type wait (the DB agent is slow) until {@link release}, then get the answer that they would have
     * got then: the rules of the fake act at that moment, as the DB agent does when it handles the request.
     */
    holdBack(type: string): void {
        if (!this.heldBack.has(type)) {
            this.heldBack.set(type, [])
        }
    }

    /** Answers the requests of this type that were held back, in their order, and holds back no more. */
    release(type: string): void {
        const waiting = this.heldBack.get(type) ?? []
        this.heldBack.delete(type)
        for (const answer of waiting) {
            answer()
        }
    }

    /** The number of requests of this type that wait for {@link release}. */
    heldBackCount(type: string): number {
        return this.heldBack.get(type)?.length ?? 0
    }

    /** Requests of this type never get a reply (as a DB agent that hangs; the real client would time out). */
    hang(type: string): void {
        this.answers.set(type, () => new Promise<never>(() => undefined))
    }

    request(type: string, data: Record<string, unknown>, options: SvtWpAgentNextDbRequestOptions = {}): Promise<SvtWpAgentNextDbReply> {
        const request = { type, data: structuredClone(data), options: { ...options } }
        this.requests.push(request)
        if (!this.ready) {
            return Promise.reject(new Error(SVT_WP_AGENT_NEXT_DB_NOT_READY))
        }
        const waiting = this.heldBack.get(type)
        if (waiting) {
            return new Promise<SvtWpAgentNextDbReply>((resolve, reject) => {
                waiting.push(() => {
                    this.answerNow(request).then(resolve, reject)
                })
            })
        }
        return this.answerNow(request)
    }

    private answerNow(request: SvtWpAgentNextFakeDbRequest): Promise<SvtWpAgentNextDbReply> {
        const { type, data } = request
        const answer = this.answers.get(type)
        if (answer) {
            try {
                return Promise.resolve(answer(request))
            }
            catch (error) {
                return Promise.reject(error instanceof Error ? error : new Error(String(error)))
            }
        }
        if (type === SvtDbAgentKafkaWpAgent.MessageType.GetWpMachineOperatingData) {
            const name = String(data['wpMachineName'] ?? '').trim()
            const machine = this.machines.get(name.toLowerCase())
            return Promise.resolve(machine
                ? dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { entity: structuredClone(machine) })
                : dbReply(`${type}Reply`, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine '${name}' not found`))
        }
        if (type === SvtDbAgentKafkaWpAgent.MessageType.OpenWpAgentSession) {
            return Promise.resolve(this.open(request))
        }
        if (type === SvtDbAgentKafkaWpAgent.MessageType.CloseWpAgentSession) {
            return Promise.resolve(this.close(request))
        }
        if (type === SvtDbAgentKafkaWpMachines.MessageType.UpdateWpMachineLoadedWafer) {
            return Promise.resolve(this.loadWafer(request))
        }
        if (type === SvtDbAgentKafkaWpMachines.MessageType.UpdateWpMachineInstalledProbeCard) {
            return Promise.resolve(this.installProbeCard(request))
        }
        if (type === SvtDbAgentKafkaWpAgent.MessageType.AddWpAgentWaferAlignment) {
            return Promise.resolve(this.addAlignment(request))
        }
        if (type === SvtDbAgentKafkaWpProjects.MessageType.GetAllWpProjects) {
            const ids = idsOf(data)
            const items = [...this.projects.values()].filter(({ id }) => !ids || ids.includes(id)).sort((a, b) => a.id - b.id)
            const page = { items: structuredClone(items), totalCount: items.length }
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, page))
        }
        if (type === SvtDbAgentKafkaWafers.MessageType.GetAllWafers) {
            const items = (idsOf(data) ?? []).filter((id) => exists(id, this.missingWafers)).sort((a, b) => a - b)
                .map((id) => fakeWafer({ id, waferTypeId: this.waferTypes.get(id) ?? 1 }))
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { items, totalCount: items.length }))
        }
        if (type === SvtDbAgentKafkaUsers.MessageType.GetAllUsers) {
            const ids = (data['filter'] as { ids?: number[] } | undefined)?.ids
            const items = [...this.users.values()].filter(({ id }) => !ids || ids.includes(id)).sort((a, b) => a.id - b.id)
            const page = { items: structuredClone(items), totalCount: items.length }
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, page))
        }
        return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.BadRequest, null, `Unknown request type: ${type}`))
    }

    private open({ type, data, options }: SvtWpAgentNextFakeDbRequest): SvtWpAgentNextDbReply {
        const replyType = `${type}Reply`
        if (options.userId === undefined) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, `${type} needs the header svt_userId`)
        }
        const id = data['wpMachineId']
        const process = typeof data['process'] === 'string' ? data['process'].trim() : ''
        if (!Number.isInteger(id) || process.length < 1 || process.length > 50) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, 'The data of the request is wrong')
        }
        const machine = this.machineById(id as number)
        if (!machine) {
            return dbReply(replyType, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine ${String(id)} not found`)
        }
        const now = new Date().toISOString()
        if (machine.session) {
            if (data['takeOver'] !== true) {
                return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null,
                    `Wafer probe machine ${String(id)} is held by session ${machine.session.id}`)
            }
            this.keep({ ...machine.session, closedAt: now, closeReason: 'TakenOver', closedByUserId: options.userId })
        }
        const session: EpicWpAgentSession = {
            id: this.nextSessionId++,
            wpMachineId: id as number,
            userId: options.userId,
            process,
            openedAt: now,
            closedAt: null,
            closeReason: null,
            closedByUserId: null,
        }
        machine.session = { ...session }
        this.keep(session)
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { entity: { ...session } })
    }

    private close({ type, data, options }: SvtWpAgentNextFakeDbRequest): SvtWpAgentNextDbReply {
        const replyType = `${type}Reply`
        const id = data['wpMachineId']
        const sessionId = data['sessionId']
        const reason = data['reason']
        if (!Number.isInteger(id) || !Number.isInteger(sessionId) || (reason !== 'Closed' && reason !== 'AgentRestart')) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, 'The data of the request is wrong')
        }
        const machine = this.machineById(id as number)
        if (!machine) {
            return dbReply(replyType, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine ${String(id)} not found`)
        }
        const open = machine.session
        if (!open || open.id !== sessionId) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null,
                `Session ${String(sessionId)} is not the open session of wafer probe machine ${String(id)}`)
        }
        const closed: EpicWpAgentSession = {
            ...open,
            closedAt: new Date().toISOString(),
            closeReason: reason,
            closedByUserId: options.userId ?? null,
        }
        machine.session = null
        this.keep(closed)
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { entity: { ...closed } })
    }

    /** `UpdateWpMachineLoadedWafer` (#427, `DbAgentNext/docs/messages.md` §3.6): its checks in their order, the guard last. */
    private loadWafer({ type, data, options }: SvtWpAgentNextFakeDbRequest): SvtWpAgentNextDbReply {
        const replyType = `${type}Reply`
        const id = data['wpMachineId']
        const waferId = data['loadedWaferId'] ?? null
        const orientation = data['loadedWaferOrientation'] ?? null
        const sessionId = data['sessionId'] ?? null
        if (!Number.isInteger(id) || !optionalInteger(waferId) || !optionalInteger(sessionId)
            || (orientation !== null && typeof orientation !== 'string')) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, 'The data of the request is wrong')
        }
        const operating = this.machineById(id as number)
        if (!operating) {
            return dbReply(replyType, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine ${String(id)} not found`)
        }
        const machine = operating.machine
        if (waferId === null && machine.loadedWaferId === null) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, `No wafer is loaded in wafer probe machine ${machine.id}`)
        }
        if (waferId !== null) {
            const refused = orientation === null
                ? 'data.loadedWaferOrientation is required to load a wafer'
                : !ORIENTATIONS.includes(orientation)
                    ? `${String(orientation)} is not a value of the waferMapOrientation enum`
                    : !exists(waferId as number, this.missingWafers) ? `Wafer ${String(waferId)} does not exist` : null
            if (refused) {
                return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, refused)
            }
        }
        const guard = guardOf(operating, sessionId as number | null)
        if (guard) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, guard)
        }
        const userId = options.userId ?? null
        if (waferId === null) {
            this.loads.push({
                id: this.nextLoadId++,
                wpMachineId: machine.id,
                waferId: machine.loadedWaferId!,
                orientation: null,
                status: 'Unloaded',
                userId,
            })
            machine.loadedWaferId = null
            machine.loadedWaferOrientation = null
            operating.loadedWaferLoadId = null
        }
        else {
            const load: SvtWpAgentNextFakeDbLoad = {
                id: this.nextLoadId++,
                wpMachineId: machine.id,
                waferId: waferId as number,
                orientation: orientation!,
                status: 'Loaded',
                userId,
            }
            this.loads.push(load)
            machine.loadedWaferId = load.waferId
            machine.loadedWaferOrientation = load.orientation
            operating.loadedWaferLoadId = load.id
        }
        // The alignment belongs to a load: a new load, or none, leaves it behind.
        operating.alignment = null
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { entity: { ...machine } })
    }

    /** `UpdateWpMachineInstalledProbeCard` (#427, §3.6): removing a probe card when none is installed is a success. */
    private installProbeCard({ type, data }: SvtWpAgentNextFakeDbRequest): SvtWpAgentNextDbReply {
        const replyType = `${type}Reply`
        const id = data['wpMachineId']
        const probeCardId = data['installedProbeCardId'] ?? null
        const orientation = data['installedProbeCardOrientation'] ?? null
        const sessionId = data['sessionId'] ?? null
        if (!Number.isInteger(id) || !optionalInteger(probeCardId) || !optionalInteger(sessionId)
            || (orientation !== null && typeof orientation !== 'string')) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, 'The data of the request is wrong')
        }
        const operating = this.machineById(id as number)
        if (!operating) {
            return dbReply(replyType, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine ${String(id)} not found`)
        }
        if (probeCardId !== null) {
            const refused = orientation !== null && !ORIENTATIONS.includes(orientation)
                ? `${String(orientation)} is not a value of the waferMapOrientation enum`
                : !exists(probeCardId as number, this.missingProbeCards) ? `Probe card ${String(probeCardId)} does not exist` : null
            if (refused) {
                return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, refused)
            }
        }
        const guard = guardOf(operating, sessionId as number | null)
        if (guard) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, guard)
        }
        const machine = operating.machine
        machine.installedProbeCardId = probeCardId as number | null
        machine.installedProbeCardOrientation = probeCardId === null ? null : orientation
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { entity: { ...machine } })
    }

    /** `AddWpAgentWaferAlignment` (#427, §3.19): one row for the current load, behind the guard. */
    private addAlignment({ type, data, options }: SvtWpAgentNextFakeDbRequest): SvtWpAgentNextDbReply {
        const replyType = `${type}Reply`
        const id = data['wpMachineId']
        const sessionId = data['sessionId']
        const names = [data['projectName'], data['alignmentProject']]
        const die = [data['alignDieCol'], data['alignDieRow']]
        if (!Number.isInteger(id) || !Number.isInteger(sessionId)
            || !names.every((name) => typeof name === 'string' && name.length >= 1 && name.length <= 255)
            || !die.every((value) => Number.isInteger(value) && Math.abs(value as number) <= MAX_INT)) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, 'The data of the request is wrong')
        }
        const operating = this.machineById(id as number)
        if (!operating) {
            return dbReply(replyType, EpicKafkaReplyStatus.NotFound, null, `Wafer probe machine ${String(id)} not found`)
        }
        const loadId = operating.loadedWaferLoadId
        if (loadId === null) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null,
                `Wafer probe machine ${String(id)} has no loaded wafer with a load record: record the wafer again`)
        }
        const guard = guardOf(operating, sessionId as number)
        if (guard) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, guard)
        }
        const alignment: EpicWpAgentWaferAlignment = {
            id: this.nextAlignmentId++,
            wpMachineId: id as number,
            waferLoadId: loadId,
            projectName: names[0] as string,
            alignmentProject: names[1] as string,
            alignDieCol: die[0] as number,
            alignDieRow: die[1] as number,
            alignedAt: new Date().toISOString(),
            alignedByUserId: options.userId ?? null,
        }
        this.alignments.push({ ...alignment })
        operating.alignment = { ...alignment }
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { entity: { ...alignment } })
    }

    private machineById(id: number): EpicWpMachineOperatingData | null {
        return [...this.machines.values()].find(({ machine }) => machine.id === id) ?? null
    }

    /** Puts a session into {@link sessions}, or replaces the one with its id. */
    private keep(session: EpicWpAgentSession): void {
        const index = this.sessions.findIndex(({ id }) => id === session.id)
        if (index < 0) {
            this.sessions.push({ ...session })
        }
        else {
            this.sessions[index] = { ...session }
        }
    }

}

function optionalInteger(value: unknown): boolean {
    return value === null || Number.isInteger(value)
}

/** The filter `ids` of a list request, or `undefined` for none. */
function idsOf(data: Record<string, unknown>): number[] | undefined {
    return (data['filter'] as { ids?: number[] } | undefined)?.ids
}

function exists(id: number, missing: ReadonlySet<number>): boolean {
    return id >= 1 && id <= MAX_INT && !missing.has(id)
}

/**
 * The guard of the open session (#427, §3.19): `null` when the write may pass, else the text of the refusal. Without an
 * open session a write must carry no `sessionId`; with one it must carry its id.
 */
function guardOf(operating: EpicWpMachineOperatingData, sessionId: number | null): string | null {
    const open = operating.session
    const machineId = operating.machine.id
    if (open === null) {
        return sessionId === null ? null : `Session ${sessionId} is not the open session of wafer probe machine ${machineId}`
    }
    if (sessionId === null) {
        return `Wafer probe machine ${machineId} is held by session ${open.id}: the change must carry its sessionId`
    }
    return sessionId === open.id ? null : `Session ${sessionId} is not the open session of wafer probe machine ${machineId}`
}

/** A reply envelope of the DB agent. */
export function dbReply(type: string, status: EpicKafkaReplyStatus, data: Record<string, any> | null, message = ''): SvtWpAgentNextDbReply {
    return {
        type,
        status,
        data,
        error: { code: status === EpicKafkaReplyStatus.Success ? 0 : -1, message },
    }
}

/** A machine record as the DB agent gives it, with made-up values; the address is a documentation address. */
export function fakeWpMachine(changes: Partial<EpicWpMachine> = {}): EpicWpMachine {
    return {
        id: 1,
        name: 'WPSIM',
        serialNumber: 'SN-0001',
        hostName: '192.0.2.10',
        connectionType: 'TCP',
        connectionPort: 35555,
        generalLocation: 'CERN',
        software: 'Sentio',
        swVersion: '1.0',
        vendor: 'MPI',
        loadedWaferId: null,
        loadedWaferOrientation: null,
        installedProbeCardId: null,
        installedProbeCardOrientation: null,
        ...changes,
    }
}

/** A user as the DB agent gives it (`GetAllUsers`), with a made-up name. */
export function fakeUser(changes: Partial<SvtUser> = {}): SvtUser {
    return {
        id: 12,
        login: 'ada.example',
        name: 'Ada Example',
        role: SvtUserRole.Developer,
        isActive: true,
        createdAt: '2026-11-01T08:00:00.000Z',
        ...changes,
    }
}

/** A session row as the DB agent gives it. */
export function fakeWpAgentSession(changes: Partial<EpicWpAgentSession> = {}): EpicWpAgentSession {
    return {
        id: 88,
        wpMachineId: 1,
        userId: 12,
        process: 'Manual',
        openedAt: '2026-12-02T13:54:10.000Z',
        closedAt: null,
        closeReason: null,
        closedByUserId: null,
        ...changes,
    }
}

/** An alignment row as the DB agent gives it. */
export function fakeWpAgentWaferAlignment(changes: Partial<EpicWpAgentWaferAlignment> = {}): EpicWpAgentWaferAlignment {
    return {
        id: 5,
        wpMachineId: 1,
        waferLoadId: 612,
        projectName: 'ER2_example_NotchW_ArrowW',
        alignmentProject: 'ER2_example_align',
        alignDieCol: -1,
        alignDieRow: 1,
        alignedAt: '2026-12-02T13:58:40.000Z',
        alignedByUserId: 12,
        ...changes,
    }
}

/** The operating data of a machine: the record, the current load, the session and the alignment. */
export function fakeWpMachineOperatingData(changes: Partial<EpicWpMachineOperatingData> = {}): EpicWpMachineOperatingData {
    return {
        machine: fakeWpMachine(),
        loadedWaferLoadId: null,
        session: null,
        alignment: null,
        ...changes,
    }
}

/** A wafer as the DB agent gives it (`GetAllWafers`), with made-up values. */
export function fakeWafer(changes: Partial<EpicWafer> = {}): EpicWafer {
    return {
        id: 24,
        serialNumber: 'W-0024',
        batchNumber: 1,
        thinningDate: null,
        dicingDate: null,
        productionDate: null,
        waferTypeId: 1,
        generalLocation: null,
        ...changes,
    }
}

/**
 * A WP project as the DB agent gives it (`GetAllWaferProbeProjects`, with the fields of #461), with made-up values: of the
 * machine 1 and the wafer type 1, `West`, the alignment die `-1,1`, and an alignment project.
 */
export function fakeWpProject(changes: Partial<EpicWpProject> = {}): EpicWpProject {
    return {
        id: 7,
        wpMachineId: 1,
        waferTypeId: 1,
        name: 'ER2_example_NotchW_ArrowW',
        asicFamilyType: 'MOSAIX',
        orientation: 'West',
        alignmentDie: '-1,1',
        homeDie: '0,0',
        alignmentProjectName: 'ER2_example_align',
        local2GlobalMap: '{}',
        ...changes,
    }
}
