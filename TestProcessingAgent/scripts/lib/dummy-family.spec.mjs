import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { DUMMY_SETUP_CONFIG_FILE, DUMMY_TEST_TYPES, dummyConfigBody, readDummyExample } from './dummy-family.mjs'


describe('the Dummy family of seed-dummy.mjs', () => {

    it('has the two test types of the Dummy tool, VoltageSweep and SelfCheck, of the family Dummy', () => {
        expect(DUMMY_TEST_TYPES.map((type) => [type.name, type.family, type.familyTestType])).toEqual([
            ['Dummy voltage sweep', 'Dummy', 'VoltageSweep'],
            ['Dummy self check', 'Dummy', 'SelfCheck'],
        ])
    })

    it('has the good sweep and one configuration for each switch of the tool, from its example files', () => {
        const files = DUMMY_TEST_TYPES.flatMap((type) => type.configs.map((config) => config.file)).filter(Boolean)
        expect(files).toEqual([
            'test-config-voltage-sweep.json',
            'test-config-voltage-sweep-partial.json',
            'test-config-voltage-sweep-fails.json',
            'test-config-voltage-sweep-breaks.json',
            'test-config-voltage-sweep-hangs.json',
            'test-config-voltage-sweep-crashes.json',
            'test-config-voltage-sweep-refused.json',
            'test-config-self-check.json',
        ])
    })

    it('gives every configuration a name of its own within its test type, a note, and a body that is JSON', () => {
        for (const type of DUMMY_TEST_TYPES) {
            const names = type.configs.map((config) => config.name)
            expect(new Set(names).size).toBe(names.length)
            for (const config of type.configs) {
                expect(config.note.length).toBeGreaterThan(0)
                expect(() => JSON.parse(dummyConfigBody(config))).not.toThrow()
            }
        }
    })

    it('reads the example files of TestTools/Dummy/examples byte for byte', () => {
        const url = new URL('../../../TestTools/Dummy/examples/setup-config.json5', import.meta.url)
        expect(readDummyExample(DUMMY_SETUP_CONFIG_FILE)).toBe(readFileSync(url, 'utf8'))
        expect(readDummyExample(DUMMY_SETUP_CONFIG_FILE)).toContain('powerSupply')
    })

})
