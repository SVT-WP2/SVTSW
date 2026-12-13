import { EpicSvtDutEntityName } from '../enums'

import { EpicSvtTestSetupConfig } from './epic-svt-test-setup-config.models'
import { EpicSvtTestSetup } from './epic-svt-test-setup.models'
import { EpicSvtTestTypeConfig } from './epic-svt-test-type-config.models'
import { EpicSvtTestType } from './epic-svt-test-type.models'
import { EpicSvtTest } from './epic-svt-test.models'


/** A test type configuration as the list gives it, with its body: the text of the column, JSON or JSON5, unchanged. */
export type EpicSvtTestTypeConfigWithBody = EpicSvtTestTypeConfig & {
    configBody: string
}

/** A test setup configuration as the list gives it, with its body: the text of the column, JSON or JSON5, unchanged. */
export type EpicSvtTestSetupConfigWithBody = EpicSvtTestSetupConfig & {
    configBody: string
}

/** The device under test of a test, with what the agent of a test setup needs to know of it. */
export type EpicSvtTestProcessingDut = {
    /** The kind of the device, as `test.dutEntityName`; `null` when the device rows of the test are missing. */
    entityName: EpicSvtDutEntityName | null
    /** The id of the device, as `test.dutId`; `null` when the device rows of the test are missing. */
    id: number | null
    /** The serial number of the device; `null` when the device is not found. */
    serialNumber: string | null
    /**
     * The DUT type of the device: the family type of an ASIC, the family type of the ASIC of a chip, the block type
     * of a chip block. `null` when the device is not found.
     */
    type: string | null
}

/**
 * Everything about one test that the agent of a test setup needs to run it (`GetSvtTestProcessingData`), read in one
 * snapshot. Each part has the form of an item of the list message of its entity; the two configurations also carry
 * their bodies.
 */
export type EpicSvtTestProcessingData = {
    /** The test as the DB agent serves it (`EpicSvtTestEntity` of the Kafka contract: no synthetic `status`). */
    test: Omit<EpicSvtTest, 'status'>
    testTypeConfig: EpicSvtTestTypeConfigWithBody
    /** The test type of `testTypeConfig`, with `family` and `familyTestType`. */
    testType: EpicSvtTestType
    testSetupConfig: EpicSvtTestSetupConfigWithBody
    /** The test setup of `testSetupConfig`. */
    testSetup: EpicSvtTestSetup
    dut: EpicSvtTestProcessingDut
}
