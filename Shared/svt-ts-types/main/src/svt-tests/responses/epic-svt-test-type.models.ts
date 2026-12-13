/**
 * An SVT test type as the `/api/svt-test-types` endpoints return it.
 */
export type EpicSvtTestType = {
    id: number
    name: string
    /** Enum values of `dutType` (see the enums endpoint). */
    dutTypes: string[]
    /**
     * The test family whose tool runs this test type, as the tool names it in `describe` (for example `Dummy`).
     * `null` together with `familyTestType`: no agent of a test setup can run a test of this type.
     */
    family: string | null
    /** The name of the test type inside the tool of `family` (for example `VoltageSweep`); `null` together with it. */
    familyTestType: string | null
}
