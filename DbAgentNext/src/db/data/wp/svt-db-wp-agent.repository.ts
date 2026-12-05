import { IsolationLevel, raw } from '@mikro-orm/core'
import { EntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'

import { escapeLike } from '../common'

import { SVT_DB_UTC_NOW_SQL, SVT_DB_WP_AGENT_SESSION_TAKEN_OVER, SvtDbWpAgentSessionEntity } from './svt-db-wp-agent-session.entity'
import { SvtDbWpAgentWaferAlignmentEntity } from './svt-db-wp-agent-wafer-alignment.entity'
import { SvtDbWpMachineEntity } from './svt-db-wp-machine.entity'
import { SVT_DB_WP_WAFER_LOADED, SvtDbWpWaferLoadedInMachineEntity } from './svt-db-wp-wafer-loaded-in-machine.entity'


/**
 * The first key of the transaction-level advisory lock of a wafer probe machine (`pg_advisory_xact_lock(key, machineId)`,
 * `lockWpMachine`). The value has no meaning: it is the number of the ticket. The lock of two keys is in another key
 * space than the lock of one key of the users (`SVT_DB_USERS_UPDATE_LOCK`), so the two never meet.
 */
export const SVT_DB_WP_MACHINE_LOCK = 427

/** Why the guard of the open session refuses a write (`checkWpMachineSession`). The handler makes the text. */
export type SvtDbWpMachineSessionRefusal =
    /** The machine has an open session, and the request names none. `sessionId` is the open one. */
    | { outcome: 'heldBySession'; sessionId: number }
    /** The request names a session that is not the open session of the machine. `sessionId` is the named one. */
    | { outcome: 'notTheOpenSession'; sessionId: number }

export type SvtDbWpAgentSessionOpenInput = {
    machineId: number
    /** The owner: the user of the request. */
    userId: number
    process: string
    /** Close the open session (`TakenOver`) and open the new one, in one transaction. */
    takeOver: boolean
}

export type SvtDbWpAgentSessionOpenResult =
    | { outcome: 'opened'; session: SvtDbWpAgentSessionEntity }
    | { outcome: 'notFound' }
    /** No take-over was asked, and the machine has an open session: `sessionId`. */
    | { outcome: 'heldBySession'; sessionId: number }

export type SvtDbWpAgentSessionCloseInput = {
    machineId: number
    sessionId: number
    /** `Closed` or `AgentRestart`; `TakenOver` is written by a take-over only. */
    reason: string
    /** The user of the request; `null` without one. */
    closedByUserId: number | null
}

export type SvtDbWpAgentSessionCloseResult =
    | { outcome: 'closed'; session: SvtDbWpAgentSessionEntity }
    | { outcome: 'notFound' }
    | { outcome: 'notTheOpenSession'; sessionId: number }

export type SvtDbWpAgentWaferAlignmentAddInput = {
    machineId: number
    sessionId: number
    projectName: string
    alignmentProject: string
    alignDieCol: number
    alignDieRow: number
    /** The user of the request; `null` without one. */
    userId: number | null
}

export type SvtDbWpAgentWaferAlignmentAddResult =
    | { outcome: 'added'; alignment: SvtDbWpAgentWaferAlignmentEntity }
    | { outcome: 'notFound' }
    /** The machine has no current load (`findCurrentWaferLoadId`). */
    | { outcome: 'noLoad' }
    | SvtDbWpMachineSessionRefusal

/** What the WP agent needs to know about its machine, read together. */
export type SvtDbWpMachineOperatingData = {
    machine: SvtDbWpMachineEntity
    /** The current load of the machine (`findCurrentWaferLoadId`), or `null`. */
    loadedWaferLoadId: number | null
    /** The open session of the machine, or `null`. */
    session: SvtDbWpAgentSessionEntity | null
    /** The newest alignment of the current load, or `null`. */
    alignment: SvtDbWpAgentWaferAlignmentEntity | null
}

export type SvtDbWpMachineOperatingDataResult =
    | { outcome: 'found'; data: SvtDbWpMachineOperatingData }
    | { outcome: 'notFound' }
    /** More than one machine has the name, compared without case: their names. */
    | { outcome: 'ambiguous'; names: string[] }

/**
 * Takes the lock of one wafer probe machine for the rest of the transaction of `em`: the five writes of a machine's
 * session and setup (open, close, the two setup writes, the alignment) run one at a time per machine. The lock is
 * released at commit or rollback. Each of the five takes it first, as its only lock before the write, so two of them
 * cannot deadlock. `machineId` must be an integer of the range of the column (`int4`): the callers check that the
 * machine exists before they call.
 */
export async function lockWpMachine(em: EntityManager, machineId: number): Promise<void> {
    await em.execute('select pg_advisory_xact_lock(?, ?)', [SVT_DB_WP_MACHINE_LOCK, machineId])
}

/**
 * The guard of the open session (decision A11 of #425): while a session holds the machine, a write of its setup or
 * alignment must carry the id of that session. `null` lets the write go on:
 *
 * | The machine has | `sessionId` | Result |
 * |---|---|---|
 * | no open session | `null` | passes |
 * | no open session | a value | `notTheOpenSession` |
 * | an open session | `null` | `heldBySession` |
 * | an open session | another value | `notTheOpenSession` |
 * | an open session | its id | passes |
 *
 * Call it inside the transaction of the write, after `lockWpMachine`: it reads the open session from the database,
 * never from an entity loaded before the lock.
 */
export async function checkWpMachineSession(
    em: EntityManager,
    machineId: number,
    sessionId: number | null,
): Promise<SvtDbWpMachineSessionRefusal | null> {
    const open = await findOpenSession(em, machineId)
    if (open === null) {
        return sessionId === null ? null : { outcome: 'notTheOpenSession', sessionId }
    }
    if (sessionId === null) {
        return { outcome: 'heldBySession', sessionId: open.id }
    }
    return sessionId === open.id ? null : { outcome: 'notTheOpenSession', sessionId }
}

/** The open session of the machine, read from the database (`refresh`), or `null`. */
function findOpenSession(em: EntityManager, machineId: number): Promise<SvtDbWpAgentSessionEntity | null> {
    return em.findOne(SvtDbWpAgentSessionEntity, { machine: machineId, closedAt: null }, { refresh: true })
}

/**
 * The current load of a machine: `null` when no wafer is on its record. Else the row of `WaferLoadedInMachine` of
 * the machine with the highest `id` (its `date` has the day only): its `id` when it is a `Loaded` row of the wafer of
 * the record, else `null` (a wafer that was recorded before the history existed, or a history that does not fit).
 */
async function findCurrentWaferLoadId(em: EntityManager, machine: SvtDbWpMachineEntity): Promise<number | null> {
    if (!machine.loadedWafer) {
        return null
    }
    const newest = await em.findOne(
        SvtDbWpWaferLoadedInMachineEntity,
        { machine: machine.id },
        { orderBy: { id: 'desc' }, refresh: true },
    )
    const fits = newest !== null && newest.status === SVT_DB_WP_WAFER_LOADED && newest.wafer.id === machine.loadedWafer.id
    return fits ? newest.id : null
}

/** The newest alignment of a load, or `null`. */
function findAlignment(em: EntityManager, waferLoadId: number): Promise<SvtDbWpAgentWaferAlignmentEntity | null> {
    return em.findOne(SvtDbWpAgentWaferAlignmentEntity, { waferLoad: waferLoadId }, { orderBy: { id: 'desc' }, refresh: true })
}

/**
 * The sessions of the WP agent that hold a wafer probe machine, and the alignments of a loaded wafer (ticket #427). The
 * agent checks no role and decides nothing about who may hold a machine: it keeps the rows and the rules that keep
 * them consistent. Every write takes the lock of the machine first (`lockWpMachine`) and reads what it decides on
 * inside its transaction, after the lock. Times (`openedAt`, `closedAt`, `alignedAt`) are stamped by the database, in UTC.
 */
@Injectable()
export class SvtDbWpAgentRepository {

    constructor(private readonly em: EntityManager) {
    }

    /**
     * The machine with this name, compared without case, with its current load, its open session and the alignment of
     * the load. The four reads are one read-only transaction at `REPEATABLE READ`, so they see one snapshot: at the
     * default level each statement sees its own.
     */
    findOperatingData(name: string): Promise<SvtDbWpMachineOperatingDataResult> {
        return this.em.transactional(async (em): Promise<SvtDbWpMachineOperatingDataResult> => {
            const machines = await em.find(SvtDbWpMachineEntity, { name: { $ilike: escapeLike(name) } }, { orderBy: { id: 'asc' } })
            if (machines.length === 0) {
                return { outcome: 'notFound' }
            }
            if (machines.length > 1) {
                return { outcome: 'ambiguous', names: machines.map((machine) => machine.name) }
            }
            const machine = machines[0]
            const loadedWaferLoadId = await findCurrentWaferLoadId(em, machine)
            const session = await findOpenSession(em, machine.id)
            const alignment = loadedWaferLoadId === null ? null : await findAlignment(em, loadedWaferLoadId)
            return { outcome: 'found', data: { machine, loadedWaferLoadId, session, alignment } }
        }, { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true })
    }

    /**
     * Opens a session. An open session of the machine is refused (`heldBySession`), unless `takeOver`: then it is
     * closed (`TakenOver`, by the user of the request) and the new one is opened, in this order and in one
     * transaction (the unique index on the open sessions checks each statement).
     */
    openSession(input: SvtDbWpAgentSessionOpenInput): Promise<SvtDbWpAgentSessionOpenResult> {
        return this.em.transactional(async (em): Promise<SvtDbWpAgentSessionOpenResult> => {
            await lockWpMachine(em, input.machineId)
            if ((await em.count(SvtDbWpMachineEntity, { id: input.machineId })) === 0) {
                return { outcome: 'notFound' }
            }
            const open = await findOpenSession(em, input.machineId)
            if (open !== null) {
                if (!input.takeOver) {
                    return { outcome: 'heldBySession', sessionId: open.id }
                }
                await closeSessionRow(em, open.id, SVT_DB_WP_AGENT_SESSION_TAKEN_OVER, input.userId)
            }
            const id = await em.insert(SvtDbWpAgentSessionEntity, {
                machine: input.machineId,
                user: input.userId,
                process: input.process,
            })
            return { outcome: 'opened', session: await em.findOneOrFail(SvtDbWpAgentSessionEntity, { id }, { refresh: true }) }
        })
    }

    /** Closes the open session of the machine; any other session is refused (`notTheOpenSession`). */
    closeSession(input: SvtDbWpAgentSessionCloseInput): Promise<SvtDbWpAgentSessionCloseResult> {
        return this.em.transactional(async (em): Promise<SvtDbWpAgentSessionCloseResult> => {
            await lockWpMachine(em, input.machineId)
            if ((await em.count(SvtDbWpMachineEntity, { id: input.machineId })) === 0) {
                return { outcome: 'notFound' }
            }
            const open = await findOpenSession(em, input.machineId)
            if (open?.id !== input.sessionId) {
                return { outcome: 'notTheOpenSession', sessionId: input.sessionId }
            }
            await closeSessionRow(em, open.id, input.reason, input.closedByUserId)
            return { outcome: 'closed', session: await em.findOneOrFail(SvtDbWpAgentSessionEntity, { id: open.id }, { refresh: true }) }
        })
    }

    /**
     * Records an alignment of the current load of the machine, with the user of the request. The machine must have a
     * current load (`noLoad`), and the guard of the open session is the last check (`checkWpMachineSession`).
     */
    addWaferAlignment(input: SvtDbWpAgentWaferAlignmentAddInput): Promise<SvtDbWpAgentWaferAlignmentAddResult> {
        return this.em.transactional(async (em): Promise<SvtDbWpAgentWaferAlignmentAddResult> => {
            await lockWpMachine(em, input.machineId)
            const machine = await em.findOne(SvtDbWpMachineEntity, { id: input.machineId }, { refresh: true })
            if (!machine) {
                return { outcome: 'notFound' }
            }
            const waferLoadId = await findCurrentWaferLoadId(em, machine)
            if (waferLoadId === null) {
                return { outcome: 'noLoad' }
            }
            const refusal = await checkWpMachineSession(em, input.machineId, input.sessionId)
            if (refusal) {
                return refusal
            }
            const id = await em.insert(SvtDbWpAgentWaferAlignmentEntity, {
                waferLoad: waferLoadId,
                machine: input.machineId,
                projectName: input.projectName,
                alignmentProject: input.alignmentProject,
                alignDieCol: input.alignDieCol,
                alignDieRow: input.alignDieRow,
                alignedByUser: input.userId,
            })
            return { outcome: 'added', alignment: await em.findOneOrFail(SvtDbWpAgentWaferAlignmentEntity, { id }) }
        })
    }

}

/** Closes a session row now (the database's time in UTC, `SVT_DB_UTC_NOW_SQL`), with its reason and who closed it. */
async function closeSessionRow(em: EntityManager, id: number, reason: string, closedByUserId: number | null): Promise<void> {
    await em.nativeUpdate(SvtDbWpAgentSessionEntity, { id }, {
        closedAt: raw<Date>(SVT_DB_UTC_NOW_SQL),
        closeReason: reason,
        closedByUser: closedByUserId,
    })
}
