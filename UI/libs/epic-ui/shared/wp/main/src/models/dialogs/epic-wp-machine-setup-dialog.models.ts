import { Signal } from '@angular/core'

import { EpicWpMachineAgent } from '../epic-wp-machine-agent.models'


/**
 * The dialog that records what is on a WP machine (#437): the loaded wafer (`SetLoadedWafer`) or the installed probe
 * card (`SetInstalledProbeCard`). It records only: the agent sends nothing to the machine.
 */
export namespace EpicWpMachineSetupDialog {

    /** What is recorded: an id and an orientation; `id: null` records that nothing is there (unloaded, removed). */
    export type Request = {
        id: number | null
        orientation: string | null
    }

    export type Data = {
        kind: EpicWpMachineAgent.SetupKind
        machineName: string
        /** What the state records now, to start from; `null` when nothing is recorded. */
        current: Request | null
        /** Why the dialog cannot record now (another user holds the machine, a command runs, …), or `null`; it may change while open. */
        disabledReason: Signal<string | null>
        /** Sends the request (the facade: it takes control first when no session is open). The dialog closes on `ok`. */
        record: (request: Request) => Promise<EpicWpMachineAgent.CallResult<unknown>>
    }

    /** An entry of the select: a wafer by its serial number, a probe card by its name. */
    export type Option = {
        id: number
        label: string
    }

    export const TEXT = {
        title: {
            wafer: (machine: string) => `Loaded wafer of ${machine}`,
            probeCard: (machine: string) => `Probe card of ${machine}`,
        },
        item: { wafer: 'Wafer', probeCard: 'Probe card' },
        note: {
            wafer: 'This records what is on the machine. It moves nothing. Recording a wafer resets its alignment.',
            probeCard: 'This records what is on the machine. It moves nothing.',
        },
        nothing: { wafer: 'Record as unloaded', probeCard: 'Record as removed' },
        orientation: 'Orientation',
        noOrientation: 'none',
        record: 'Record',
        cancel: 'Cancel',
        search: 'Search ...',
        listError: (what: string) => `The list of the ${what} could not be read`,
        orientationRequired: 'Required with a wafer',
    } as const

    /** The orientation is required with a wafer (the agent refuses a wafer without one); optional for a probe card. */
    export function isOrientationRequired(kind: EpicWpMachineAgent.SetupKind): boolean {
        return kind === 'wafer'
    }

    /** **Record** can be pressed: an entry is picked, and, for a wafer, an orientation. */
    export function canRecord(kind: EpicWpMachineAgent.SetupKind, id: number | null, orientation: string | null): boolean {
        return id !== null && (!isOrientationRequired(kind) || !!orientation)
    }

    /**
     * **Record as unloaded** / **Record as removed** can be pressed: the state records a wafer or a probe card now. With
     * none, there is nothing to take out (the DB agent refuses to unload a machine that has no wafer).
     */
    export function canRecordNothing(current: Request | null): boolean {
        return typeof current?.id === 'number'
    }

    /** The request of **Record** (`id` and the orientation, or `null` for none), or of **Record as unloaded/removed** (`nothing`). */
    export function requestOf(id: number | null, orientation: string | null, nothing = false): Request {
        if (nothing || id === null) {
            return { id: null, orientation: null }
        }
        return { id, orientation: orientation || null }
    }

}
