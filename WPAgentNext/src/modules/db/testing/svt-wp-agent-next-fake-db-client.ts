import {
    EpicUser,
    EpicUserRole,
    EpicWpAgentSession,
    EpicWpAgentWaferAlignment,
    EpicWpMachine,
    EpicWpMachineOperatingData,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaUsers, SvtDbAgentKafkaWpAgent } from 'svt-ts-types/kafka'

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

/** How the fake answers: a reply, a promise of one, or an error (a rejection: no reply). */
export type SvtWpAgentNextFakeDbAnswer = (request: SvtWpAgentNextFakeDbRequest) => SvtWpAgentNextDbReply | Promise<SvtWpAgentNextDbReply>

/**
 * A client of the DB agent in memory, for tests and for the specs that need a broker but no DB agent. It records every
 * request. `ready` false makes it reject as the real client does before it can send; setting it back to true tells the
 * listeners of `onReady`, as the real client does when its consumer gets its partition. The machines that
 * `GetWpMachineOperatingData` knows are set with {@link setMachine}, the users that `GetAllUsers` knows with
 * {@link setUser}; any other type is answered by {@link answer}, else `BadRequest Unknown request type`.
 */
export class SvtWpAgentNextFakeDbClient extends SvtWpAgentNextDbClient {

    readonly requests: SvtWpAgentNextFakeDbRequest[] = []
    private readyNow = true
    private readonly machines = new Map<string, EpicWpMachineOperatingData>()
    private readonly users = new Map<number, EpicUser>()
    private readonly answers = new Map<string, SvtWpAgentNextFakeDbAnswer>()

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

    /** A user that `GetAllUsers` gives (by the filter `ids`, or all of them); `removeUser` takes it away. */
    setUser(user: EpicUser): void {
        this.users.set(user.id, structuredClone(user))
    }

    removeUser(id: number): void {
        this.users.delete(id)
    }

    /** Answers every request of this type with the function, instead of the default answer. */
    answer(type: string, answer: SvtWpAgentNextFakeDbAnswer): void {
        this.answers.set(type, answer)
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
        if (type === SvtDbAgentKafkaUsers.MessageType.GetAllUsers) {
            const ids = (data['filter'] as { ids?: number[] } | undefined)?.ids
            const items = [...this.users.values()].filter(({ id }) => !ids || ids.includes(id)).sort((a, b) => a.id - b.id)
            const page = { items: structuredClone(items), totalCount: items.length }
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, page))
        }
        return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.BadRequest, null, `Unknown request type: ${type}`))
    }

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
export function fakeUser(changes: Partial<EpicUser> = {}): EpicUser {
    return {
        id: 12,
        login: 'ada.example',
        name: 'Ada Example',
        role: EpicUserRole.Developer,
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
