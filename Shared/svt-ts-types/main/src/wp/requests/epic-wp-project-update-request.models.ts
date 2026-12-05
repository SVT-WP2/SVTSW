/**
 * Body of `PUT /api/wp-projects/:id` (an `Expert` and the roles above it): every member is required. The machine and
 * the wafer type of a project cannot be changed, so they are no members.
 */
export type EpicWpProjectUpdateRequest = {
    name: string
    /** Enum value of `asicFamilyType` (see the enums endpoint). */
    asicFamilyType: string
    /** Enum value of `waferMapOrientation` (see the enums endpoint). */
    orientation: string
    /** A die, `col,row` (`EPIC_WP_DIE_PATTERN`); stored in the written form (`12, -3` as `12,-3`). */
    alignmentDie: string
    homeDie: string
    /** The SENTIO project that is open while the wafer is aligned: 1 to 100 characters after trimming, or `null` (not set). */
    alignmentProjectName: string | null
    /** Stringified JSON. */
    local2GlobalMap: string
}
