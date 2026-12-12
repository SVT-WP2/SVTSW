// What seed-dummy.mjs puts into the database for the Dummy family (#476): the test types, their configurations and
// the configuration of a setup. The bodies are the example files of the Dummy tool, as text (the database keeps the
// text byte for byte, and the agent never parses it: D8 of #469). TestTools/Dummy/README.md says what each switch does.

import { readFileSync } from 'node:fs'


/** The folder of the example files of the Dummy tool. */
export const DUMMY_EXAMPLES = new URL('../../../TestTools/Dummy/examples/', import.meta.url)

/** The file of the first configuration of a test setup. */
export const DUMMY_SETUP_CONFIG_FILE = 'setup-config.json5'

/**
 * The test types of the family Dummy, each with its configurations; the first one is made with the test type. `file`
 * is an example file of the tool, `body` a text of this script. The note says what the test does and how it ends.
 */
export const DUMMY_TEST_TYPES = [
    {
        name: 'Dummy voltage sweep',
        family: 'Dummy',
        familyTestType: 'VoltageSweep',
        configs: [
            {
                name: 'Sweep 10 to 100 V',
                file: 'test-config-voltage-sweep.json',
                note: '19 points in about 4 s: SUCCESS',
            },
            {
                name: 'Slow sweep 10 to 100 V',
                body: '{"startVoltage": 10, "stopVoltage": 100, "stepVoltage": 5, "settleSeconds": 1}',
                note: '19 points in about 19 s: time to watch the progress, to abort the test (CANCELLED) or to stop the agent',
            },
            {
                name: 'Sweep that skips two points',
                file: 'test-config-voltage-sweep-partial.json',
                note: 'switch skipSteps [3, 4]: PARTIAL_SUCCESS, 17 of 19 points',
            },
            {
                name: 'Sweep that fails',
                file: 'test-config-voltage-sweep-fails.json',
                note: 'switch failAtStep 7: the device fails, FAILURE',
            },
            {
                name: 'Sweep that breaks',
                file: 'test-config-voltage-sweep-breaks.json',
                note: 'switch errorAtStep 5: the voltmeter does not answer, ERROR',
            },
            {
                name: 'Sweep that hangs',
                file: 'test-config-voltage-sweep-hangs.json',
                note: 'switch hangAtStep 3: it waits an hour at step 3 and ignores the abort; the agent ends the tool '
                    + '15 s after an abort: ERROR, the state of the setup unknown',
            },
            {
                name: 'Sweep that crashes',
                file: 'test-config-voltage-sweep-crashes.json',
                note: 'switch crashAtStep 3: the tool ends without a reply, ERROR, the state of the setup unknown',
            },
            {
                name: 'Sweep that is refused',
                file: 'test-config-voltage-sweep-refused.json',
                note: 'stopVoltage 500 V is above maxVoltage of the setup: the tool refuses it, nothing runs, ERROR',
            },
        ],
    },
    {
        name: 'Dummy self check',
        family: 'Dummy',
        familyTestType: 'SelfCheck',
        configs: [
            {
                name: 'Self check',
                file: 'test-config-self-check.json',
                note: 'asks both instruments of the setup: SUCCESS',
            },
        ],
    },
]

/** The text of an example file of the Dummy tool, as it is. */
export function readDummyExample(file) {
    return readFileSync(new URL(file, DUMMY_EXAMPLES), 'utf8')
}

/** The body of a configuration of DUMMY_TEST_TYPES. */
export function dummyConfigBody(config) {
    return config.body ?? readDummyExample(config.file)
}
