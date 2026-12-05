import {
    EpicWpAgentStateAlignment,
    EpicWpAgentStateMachine,
    EpicWpAgentStateSetup,
    EpicWpAgentStateSetupProbeCard,
    EpicWpAgentStateSetupWafer,
} from 'svt-ts-types'


/** The values of the enum `waferMapOrientation` of the DB. */
export const SVT_WP_AGENT_NEXT_MOCK_ORIENTATIONS: readonly string[] = ['North', 'South', 'East', 'West']

/** The largest id of a PostgreSQL `integer`: a larger wafer or probe card id exists in no DB. */
const MAX_ID = 2147483647

/** An open or closed session, as the DB has it (the reason of a close aside). */
export type SvtWpAgentNextMockSession = {
    id: number
    userId: number
    process: string
    openedAt: string
}

/** What the DB agent answers `BadRequest` (its texts, `DbAgentNext/docs/messages.md`). */
export class SvtWpAgentNextMockDbError extends Error {

    constructor(message: string) {
        super(message)
        this.name = 'SvtWpAgentNextMockDbError'
    }

}

/**
 * The data of one machine that the real agent keeps in the DB, in the memory of the mock (all lost at a restart, as the
 * real agent closes its session at a restart): the machine record, the setup with a load id for each load, the sessions
 * and the alignments. It answers what the DB agent answers for the cases the mock meets: any positive integer is a
 * wafer or a probe card, an orientation is a value of `waferMapOrientation`, and a new load leaves the alignment
 * behind. The rules of the agent (users, roles, the session of the sender) are not here: the mock agent checks them
 * before it writes, as the real one does.
 */
export class SvtWpAgentNextMockDb {

    machine: EpicWpAgentStateMachine
    wafer: EpicWpAgentStateSetupWafer | null = null
    probeCard: EpicWpAgentStateSetupProbeCard | null = null
    session: SvtWpAgentNextMockSession | null = null
    private readonly alignments: EpicWpAgentStateAlignment[] = []
    private nextSessionId = 1
    private nextLoadId = 1

    constructor(machineId: number, address = '192.0.2.10', port = 35555) {
        this.machine = { id: machineId, address, port }
    }

    get setup(): EpicWpAgentStateSetup {
        return { wafer: this.wafer ? { ...this.wafer } : null, probeCard: this.probeCard ? { ...this.probeCard } : null }
    }

    /** The alignment of the current load, or `null`: the latest one recorded for it. */
    get alignment(): EpicWpAgentStateAlignment | null {
        const loadId = this.wafer?.loadId
        const found = [...this.alignments].reverse().find((alignment) => alignment.loadId === loadId)
        return found ? structuredClone(found) : null
    }

    /** `_Mock setAddress`: the record says another address or port. */
    setAddress(address: string | null, port: number | null): void {
        this.machine = { id: this.machine.id, address: address ?? this.machine.address, port: port ?? this.machine.port }
    }

    /** Opens a session for the user; with `takeOver`, the open one is closed (`TakenOver`) in the same step. */
    openSession(userId: number, process: string, takeOver: boolean, now = new Date()): SvtWpAgentNextMockSession {
        if (this.session && !takeOver) {
            throw new SvtWpAgentNextMockDbError(`Wafer probe machine ${this.machine.id} is held by session ${this.session.id}`)
        }
        this.session = { id: this.nextSessionId++, userId, process, openedAt: now.toISOString() }
        return { ...this.session }
    }

    /** Closes the open session; returns it as it was. */
    closeSession(sessionId: number): SvtWpAgentNextMockSession {
        const closed = this.session
        if (closed?.id !== sessionId) {
            throw new SvtWpAgentNextMockDbError(`Session ${sessionId} is not the open session of wafer probe machine ${this.machine.id}`)
        }
        this.session = null
        return { ...closed }
    }

    /** `UpdateWpMachineLoadedWafer`: a load gets a new load id; `null` unloads. */
    setLoadedWafer(waferId: number | null, orientation: string | null): void {
        if (waferId === null) {
            if (!this.wafer) {
                throw new SvtWpAgentNextMockDbError(`No wafer is loaded in wafer probe machine ${this.machine.id}`)
            }
            this.wafer = null
            return
        }
        if (orientation === null) {
            throw new SvtWpAgentNextMockDbError('data.loadedWaferOrientation is required to load a wafer')
        }
        checkOrientation(orientation)
        if (waferId < 1 || waferId > MAX_ID) {
            throw new SvtWpAgentNextMockDbError(`Wafer ${waferId} does not exist`)
        }
        this.wafer = { id: waferId, orientation, loadId: this.nextLoadId++ }
    }

    /** `UpdateWpMachineInstalledProbeCard`: `null` removes the card; removing none is a success. */
    setInstalledProbeCard(probeCardId: number | null, orientation: string | null): void {
        if (probeCardId === null) {
            this.probeCard = null
            return
        }
        if (orientation !== null) {
            checkOrientation(orientation)
        }
        if (probeCardId < 1 || probeCardId > MAX_ID) {
            throw new SvtWpAgentNextMockDbError(`Probe card ${probeCardId} does not exist`)
        }
        this.probeCard = { id: probeCardId, orientation }
    }

    /** `AddWpAgentWaferAlignment`: one row for the current load. */
    addAlignment(alignment: Omit<EpicWpAgentStateAlignment, 'loadId' | 'alignedAt'>, now = new Date()): EpicWpAgentStateAlignment {
        const loadId = this.wafer?.loadId
        if (loadId === undefined || loadId === null) {
            throw new SvtWpAgentNextMockDbError(
                `Wafer probe machine ${this.machine.id} has no loaded wafer with a load record: record the wafer again`,
            )
        }
        const row: EpicWpAgentStateAlignment = { loadId, alignedAt: now.toISOString(), ...structuredClone(alignment) }
        this.alignments.push(row)
        return structuredClone(row)
    }

}

function checkOrientation(orientation: string): void {
    if (!SVT_WP_AGENT_NEXT_MOCK_ORIENTATIONS.includes(orientation)) {
        throw new SvtWpAgentNextMockDbError(`${orientation} is not a value of the waferMapOrientation enum`)
    }
}
