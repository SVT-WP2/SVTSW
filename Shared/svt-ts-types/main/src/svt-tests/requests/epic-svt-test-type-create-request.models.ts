/**
 * The config created together with a new test type.
 */
export type EpicSvtTestTypeDefaultConfigCreateRequest = {
    name: string
    /** Config file content as plain text: JSON or JSON5. */
    configBody: string
    note: string | null
}

/**
 * Body of `POST /api/svt-test-types`, and `data.create` of `CreateSvtTestType`. The BFF route checks the type and the
 * length of `family` and `familyTestType` and passes them on; the DB agent checks that they come together.
 */
export type EpicSvtTestTypeCreateRequest = {
    name: string
    /** Enum values of `dutType` (see the enums endpoint). */
    dutTypes: string[]
    testTypeConfig: EpicSvtTestTypeDefaultConfigCreateRequest
    /**
     * The test family whose tool runs the test type: 1 to 100 characters, trimmed. Given together with
     * `familyTestType`, or neither (absent or `null`).
     */
    family?: string | null
    /** The name of the test type inside the tool of `family`: 1 to 100 characters, trimmed. */
    familyTestType?: string | null
}

/**
 * `data.update` of `UpdateSvtTestType`: `dutTypes`, or `family` and `familyTestType`, or all three; at least one key. A
 * key that is absent leaves its value as it is. Also the body of `PATCH /api/svt-test-types/:id`, which passes on what
 * it got (a body of the old form, `{ dutTypes }`, works as before).
 */
export type EpicSvtTestTypeUpdateRequest = {
    /** Enum values of `dutType` (see the enums endpoint): the list replaces the DUT types of the test type. */
    dutTypes?: string[]
    /** With `familyTestType`: two texts (1 to 100 characters, trimmed) set them, two `null`s clear them. */
    family?: string | null
    familyTestType?: string | null
}
