/**
 * A wafer-prober project as the `/api/wp-projects` endpoints return it.
 */
export type EpicWpProject = {
    id: number
    wpMachineId: number
    waferTypeId: number
    name: string
    /** Enum value of `asicFamilyType` (see the enums endpoint). */
    asicFamilyType: string
    /** Enum value of `waferMapOrientation` (see the enums endpoint). */
    orientation: string
    /**
     * The die of the alignment, `col,row` (`EPIC_WP_DIE_PATTERN`), as the DB agent stored it. A row written before the
     * rule may hold another text (`1.1`) or none (`null`): it is returned as it is stored, and the WP agent cannot align
     * with it (`parseEpicWpDie` gives `null`). A create and an update always store a die.
     */
    alignmentDie: string | null
    homeDie: string
    /**
     * The SENTIO project that is open while the wafer is aligned; a project that aligns on itself has its own `name`.
     * `null`: not set (the WP agent refuses to align with such a project).
     */
    alignmentProjectName: string | null
    /** Stringified JSON. */
    local2GlobalMap: string
}
