/**
 * Body of `POST /api/wp-projects`.
 */
export type EpicWpProjectCreateRequest = {
    wpMachineId: number
    waferTypeId: number
    name: string
    /** Enum value of `asicFamilyType` (see the enums endpoint). */
    asicFamilyType: string
    /** Enum value of `waferMapOrientation` (see the enums endpoint). */
    orientation: string
    /** A die, `col,row` (`EPIC_WP_DIE_PATTERN`); stored in the written form (`12, -3` as `12,-3`). */
    alignmentDie: string
    homeDie: string
    /**
     * The SENTIO project that is open while the wafer is aligned: 1 to 100 characters after trimming. Absent, `null`, an
     * empty or a blank text: not set (stored as `NULL`).
     */
    alignmentProjectName?: string | null
    /** Stringified JSON. */
    local2GlobalMap: string
}
