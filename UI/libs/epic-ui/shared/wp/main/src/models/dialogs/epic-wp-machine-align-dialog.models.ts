import { Signal } from '@angular/core'
import { EpicWpProject, parseEpicWpDie } from 'svt-ts-types'


/**
 * The dialog of the alignment of the loaded wafer (#463): the WP projects of the machine that fit the loaded wafer, of
 * which an `Expert` picks one; **Align** sends `AlignLoadedWafer` with its id. The agent checks the project again.
 */
export namespace EpicWpMachineAlignDialog {

    export type Data = {
        machineName: string
        /** The id of the machine record: its projects are listed (`fetchWpMachineProjects`). */
        wpMachineId: number
        /** The loaded wafer of the state (`setup.wafer`): its id and its recorded orientation; `null` with no wafer recorded. */
        wafer: { id: number; orientation: string | null } | null
        /** Why the alignment cannot run now (`whyFunctionCannotRun`), or `null`; it may change while the dialog is open. */
        disabledReason: Signal<string | null>
        /** Sends `AlignLoadedWafer` with the picked project (the facade); the dialog closes at once, the activity panel follows it. */
        align: (wpProjectId: number) => void
    }

    /** One project of the list. */
    export type Row = {
        id: number
        name: string
        asicFamily: string
        /** The alignment die as the DB has it, or `-` with none. */
        alignmentDie: string
        /** The alignment project, or `-` with none. */
        alignmentProject: string
        /** It can be picked: it has a valid alignment die and an alignment project. */
        canPick: boolean
        /** What is missing, and that the project must be corrected; `null` for a project that can be picked. */
        problem: string | null
    }

    export const TEXT = {
        title: (machine: string) => `Align the loaded wafer of ${machine}`,
        note: 'The agent opens the project, aligns the wafer and finds home. It takes minutes: the progress shows in the activity '
            + 'panel. The agent checks the project again before it starts.',
        wafer: (serialNumber: string, orientation: string) => `The loaded wafer: ${serialNumber}, orientation ${orientation}`,
        noWafer: 'No wafer is recorded as loaded: record the loaded wafer first (Change in the state panel), then align it',
        noOrientation: 'The loaded wafer is recorded with no orientation: record the wafer again with its orientation, then align it',
        noProject: (machine: string, orientation: string) =>
            `No WP project of ${machine} is for the wafer type of the loaded wafer and the orientation ${orientation}. `
            + 'An Expert adds one on the projects page',
        nonePickable: 'No project can be picked: each one must be corrected on the projects page first',
        missing: (parts: string[]) => `Missing: ${parts.join(', ')}. Correct the project on the projects page`,
        missingDie: (value: string | null) => `a valid alignment die (${value === null ? 'none' : `"${value}"`})`,
        missingAlignmentProject: 'an alignment project',
        loadError: 'The WP projects or the loaded wafer could not be read',
        columns: { asicFamily: 'ASIC family', alignmentDie: 'Alignment die', alignmentProject: 'Alignment project' },
        notSet: '-',
        align: 'Align',
        cancel: 'Cancel',
    } as const

    /**
     * A project fits the loaded wafer: it is for the wafer type of the wafer, and for its recorded orientation (compared
     * after trimming, as the agent does; a wafer or a project with no orientation never fits). The column of the
     * orientation of a project may be `NULL` in the DB although `EpicWpProject` says `string`: such a project never fits.
     */
    export function fits(
        project: { waferTypeId: number; orientation: string | null },
        waferTypeId: number,
        orientation: string | null,
    ): boolean {
        const wanted = orientation?.trim()
        return project.waferTypeId === waferTypeId && !!wanted && project.orientation?.trim() === wanted
    }

    /**
     * The rows of the projects that fit, in the order of the list: each with its name, ASIC family, alignment die and
     * alignment project; one without a valid alignment die (`parseEpicWpDie`) or without an alignment project is listed
     * and cannot be picked, with what is missing.
     */
    export function rowsOf(projects: EpicWpProject[], waferTypeId: number, orientation: string | null): Row[] {
        return projects
            .filter((project) => fits(project, waferTypeId, orientation))
            .map((project) => {
                const missing: string[] = []
                if (!parseEpicWpDie(project.alignmentDie ?? '')) {
                    missing.push(TEXT.missingDie(project.alignmentDie))
                }
                const alignmentProject = project.alignmentProjectName?.trim() || null
                if (!alignmentProject) {
                    missing.push(TEXT.missingAlignmentProject)
                }
                return {
                    id: project.id,
                    name: project.name,
                    asicFamily: project.asicFamilyType,
                    alignmentDie: project.alignmentDie?.trim() || TEXT.notSet,
                    alignmentProject: alignmentProject ?? TEXT.notSet,
                    canPick: missing.length === 0,
                    problem: missing.length ? TEXT.missing(missing) : null,
                }
            })
    }

    /** The project that is picked at the start: the one project that can be picked, or none. */
    export function initialPickOf(rows: Row[]): number | null {
        const pickable = rows.filter((row) => row.canPick)
        return pickable.length === 1 ? pickable[0].id : null
    }

    /**
     * Why the dialog has no project to pick, or `null`: no wafer is recorded; the wafer has no orientation; no project of
     * this machine is for its wafer type and orientation; or every project that fits must be corrected first.
     */
    export function emptyReasonOf(wafer: Data['wafer'], rows: Row[], machineName: string): string | null {
        if (!wafer) {
            return TEXT.noWafer
        }
        const orientation = wafer.orientation?.trim()
        if (!orientation) {
            return TEXT.noOrientation
        }
        if (!rows.length) {
            return TEXT.noProject(machineName, orientation)
        }
        return rows.some((row) => row.canPick) ? null : TEXT.nonePickable
    }

    /** **Align** can be pressed: a project that can be picked is picked, and nothing holds the alignment back. */
    export function canAlign(rows: Row[], picked: number | null, disabledReason: string | null): boolean {
        return !disabledReason && rows.some((row) => row.id === picked && row.canPick)
    }

}
