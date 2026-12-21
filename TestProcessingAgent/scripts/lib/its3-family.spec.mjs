import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { isSimulatedCatalogue, ITS3_CATALOGUE, ITS3_SETUP_ENV, readCatalogue, seedIts3, setupIdLines } from './its3-family.mjs'
import { SeedError } from './seed.mjs'


/** The catalogue of TestTools/ITS3/examples, read here apart from the script, and the text of one of its files. */
const RAW = JSON.parse(readFileSync(ITS3_CATALOGUE, 'utf8'))
const EXAMPLES = new URL('../../../TestTools/ITS3/examples/', import.meta.url)
const example = (file) => readFileSync(new URL(file, EXAMPLES), 'utf8')
const DUT_TYPES = ['MOSAIX', 'BABYMOSAIX']
const SETUP = 'ITS3 simulated setup'

/**
 * The DB agent in memory, as DbAgentNext/docs/messages.md says for the messages of the seed: the ids of each table
 * count from 1 in the order of the inserts; the name of a setup configuration is unique in the whole table, that of a
 * test type too, that of a test type configuration in its test type; a list item has no body. `db` is the client of the
 * script; `sent` every request, as it was sent.
 */
class FakeDbAgent {

    setups = []
    setupConfigs = []
    types = []
    typeConfigs = []
    templates = []
    tests = []
    sent = []

    db = async (type, data, userId = null) => {
        this.sent.push({ type, data: structuredClone(data), userId })
        return structuredClone(this[type](data, userId))
    }

    /** The requests since `from`, as [type, data]. */
    messages(from = 0) {
        return this.sent.slice(from).map(({ type, data }) => [type, data])
    }

    GetAllSvtTestSetups() {
        return list(this.setups)
    }

    CreateSvtTestSetup({ create }) {
        refuseTwice(this.setupConfigs, create.defaultConfig.name, 'CreateSvtTestSetup')
        const setup = { id: this.setups.length + 1, name: create.name, defaultConfigId: null, generalLocation: create.generalLocation }
        this.setups.push(setup)
        setup.defaultConfigId = this.addSetupConfig({ setupId: setup.id, ...create.defaultConfig }).id
        return { entity: setup }
    }

    GetAllSvtTestSetupConfigs({ filter } = {}) {
        return list(this.setupConfigs.filter((config) => filter?.setupId === undefined || config.setupId === filter.setupId).map(withoutBody))
    }

    GetSvtTestSetupConfigBody({ id }) {
        return { entity: { id, configBody: this.setupConfigs.find((config) => config.id === id).configBody } }
    }

    CreateSvtTestSetupConfig({ create }) {
        refuseTwice(this.setupConfigs, create.name, 'CreateSvtTestSetupConfig')
        return { entity: withoutBody(this.addSetupConfig(create)) }
    }

    GetAllSvtTestTypes() {
        return list(this.types)
    }

    CreateSvtTestType({ create }) {
        refuseTwice(this.types, create.name, 'CreateSvtTestType')
        const type = { id: this.types.length + 1, name: create.name, dutTypes: create.dutTypes, family: create.family, familyTestType: create.familyTestType }
        this.types.push(type)
        this.addTypeConfig({ testTypeId: type.id, ...create.testTypeConfig })
        return { entity: type }
    }

    GetAllSvtTestTypeConfigs({ filter }) {
        return list(this.typeConfigs.filter((config) => config.testTypeId === filter.testTypeId).map(withoutBody))
    }

    GetSvtTestTypeConfigBody({ id }) {
        return { entity: { id, configBody: this.typeConfigs.find((config) => config.id === id).configBody } }
    }

    CreateSvtTestTypeConfig({ create }) {
        refuseTwice(this.typeConfigs.filter((config) => config.testTypeId === create.testTypeId), create.name, 'CreateSvtTestTypeConfig')
        return { entity: withoutBody(this.addTypeConfig(create)) }
    }

    GetAllSvtTestTemplates({ filter }) {
        return list(this.templates.filter((template) => filter.dutTypes.includes(template.dutType)))
    }

    CreateSvtTestTemplate({ create }) {
        const testTypeId = this.typeConfigs.find((config) => config.id === create.testTypeConfigId).testTypeId
        const template = { id: this.templates.length + 1, dutType: create.dutType, isEnabled: create.isEnabled, testTypeId, testTypeConfigId: create.testTypeConfigId }
        this.templates.push(template)
        return { entity: template }
    }

    CreateSvtTest({ create }, userId) {
        const test = { id: this.tests.length + 1, ...create, createdByUserId: userId }
        this.tests.push(test)
        return { entity: { id: test.id } }
    }

    addSetupConfig({ setupId, name, configBody, note = null }) {
        const config = { id: this.setupConfigs.length + 1, setupId, name, note, configBody }
        this.setupConfigs.push(config)
        return config
    }

    addTypeConfig({ testTypeId, name, configBody, note = null }) {
        const config = { id: this.typeConfigs.length + 1, testTypeId, name, note, configBody }
        this.typeConfigs.push(config)
        return config
    }

}

function list(items) {
    return { items, totalCount: items.length }
}

function withoutBody({ configBody: _body, ...item }) {
    return item
}

function refuseTwice(rows, name, type) {
    if (rows.some((row) => row.name === name)) {
        throw new SeedError(`The DB agent refused ${type} (BadRequest: the name "${name}" exists already)`)
    }
}

/** The options of seed-its3.mjs without the broker. */
function options(changes = {}) {
    return { location: 'CERN', dutTypes: DUT_TYPES, noSetup: false, createTestOn: null, userId: null, ...changes }
}

/**
 * What the seed must send to an empty DB agent for the catalogue of this repository, built here from the catalogue and
 * its files, in the order of the script: the setup, the test types with their configurations, the templates. The ids
 * are those of the fake (each table counts from 1).
 */
function messagesForAnEmptyDatabase({ name = SETUP, location = 'CERN', dutTypes = DUT_TYPES, setup = true, standin = false } = {}) {
    const messages = []
    if (setup) {
        const [first, ...others] = RAW.setup.configurations
        expect(first.default).toBe(true)
        messages.push(['GetAllSvtTestSetups', {}], ['GetAllSvtTestSetupConfigs', {}], ['CreateSvtTestSetup', {
            create: { name, generalLocation: location, defaultConfig: { name: `${name}: ${first.name}`, configBody: example(first.file), note: first.note } },
        }])
        for (const config of others) {
            messages.push(['CreateSvtTestSetupConfig', {
                create: { setupId: 1, name: `${name}: ${config.name}`, configBody: example(config.file), note: config.note },
            }])
        }
    }
    messages.push(['GetAllSvtTestTypes', {}])
    const configIds = []
    const types = [...RAW.testTypes, ...(standin ? RAW.standinCases.testTypes : [])]
    types.forEach((type, index) => {
        const testTypeId = index + 1
        const [first, ...others] = type.configurations
        messages.push(['CreateSvtTestType', {
            create: {
                name: type.name,
                dutTypes,
                family: 'ITS3',
                familyTestType: type.familyTestType,
                testTypeConfig: { name: first.name, configBody: example(first.file), note: first.note },
            },
        }], ['GetAllSvtTestTypeConfigs', { filter: { testTypeId } }])
        configIds.push(configIds.length + 1)
        for (const config of others) {
            messages.push(['CreateSvtTestTypeConfig', { create: { testTypeId, name: config.name, configBody: example(config.file), note: config.note } }])
            configIds.push(configIds.length + 1)
        }
    })
    messages.push(['GetAllSvtTestTemplates', { filter: { dutTypes } }])
    for (const testTypeConfigId of configIds) {
        for (const dutType of dutTypes) {
            messages.push(['CreateSvtTestTemplate', { create: { isEnabled: true, dutType, testTypeConfigId } }])
        }
    }
    return messages
}

const READS = ['GetAllSvtTestSetups', 'GetAllSvtTestSetupConfigs', 'GetSvtTestSetupConfigBody', 'GetAllSvtTestTypes', 'GetAllSvtTestTypeConfigs',
    'GetSvtTestTypeConfigBody', 'GetAllSvtTestTemplates']

describe('the catalogue of seed-its3.mjs', () => {

    it('reads the catalogue of TestTools/ITS3/examples and the text of every file that it names, byte for byte', () => {
        const catalogue = readCatalogue(ITS3_CATALOGUE)
        expect(catalogue.family).toBe('ITS3')
        expect(catalogue.setup.name).toBe(SETUP)
        expect(catalogue.setup.configurations.map((config) => [config.name, config.default])).toEqual([
            ['ITS3 simulated setup: Vertical card, SMU', true],
            ['ITS3 simulated setup: Vertical card, power supply', false],
            ['ITS3 simulated setup: DME with scope, power supply', false],
            ['ITS3 simulated setup: DME with scope, SMU', false],
            ['ITS3 simulated setup: Vertical card, impedance', false],
        ])
        expect(catalogue.testTypes.map((type) => [type.name, type.familyTestType, type.configurations.length])).toEqual([
            ['ITS3 wafer primary', 'Sequence', 1],
            ['ITS3 wafer tile', 'Sequence', 3],
            ['ITS3 ADC', 'Sequence', 1],
            ['ITS3 HS channels', 'Sequence', 3],
            ['ITS3 PRBS', 'Sequence', 3],
            ['ITS3 SBB crosstalk', 'Sequence', 1],
            ['ITS3 HS channel pattern', 'SingleTest', 2],
            ['ITS3 impedance', 'SingleTest', 2],
        ])
        for (const config of [...catalogue.setup.configurations, ...catalogue.testTypes.flatMap((type) => type.configurations)]) {
            expect(config.body).toBe(example(config.file))
            // A JSON5 text with its comments: the script never parses it.
            expect(config.body.trimStart().startsWith('{\n  //')).toBe(true)
        }
        expect(catalogue.testTypes.find((type) => type.name === 'ITS3 wafer tile').configurations.map((config) => config.setupConfiguration)).toEqual([
            'ITS3 simulated setup: Vertical card, SMU',
            'ITS3 simulated setup: Vertical card, SMU',
            'ITS3 simulated setup: Vertical card, power supply',
        ])
    })

    it('reads the cases of the stand-in only with --with-standin-cases', () => {
        expect(readCatalogue(ITS3_CATALOGUE).testTypes.some((type) => type.standinCases)).toBe(false)
        const catalogue = readCatalogue(ITS3_CATALOGUE, { withStandinCases: true })
        const cases = catalogue.testTypes.at(-1)
        expect([cases.name, cases.familyTestType, cases.standinCases, catalogue.testTypes.length]).toEqual(['ITS3 stand-in cases', 'Sequence', true, 9])
        expect(cases.configurations.map((config) => config.name)).toEqual([
            'Fails', 'Partly good', 'Breaks', 'Hangs', 'Ignores the interrupt', 'Crashes', 'No result line',
        ])
        for (const config of cases.configurations) {
            expect(config.note.startsWith('Only for a simulated setup (its3tool --mock)')).toBe(true)
            expect(config.body).toBe(example(config.file))
            expect(config.body).toContain('ONLY FOR A SIMULATED SETUP')
            expect(config.setupConfiguration).toBe('ITS3 simulated setup: Vertical card, SMU')
        }
    })

    it('builds the names of the setup configurations from --name, and refuses one that does not fit the column', () => {
        expect(readCatalogue(ITS3_CATALOGUE, { name: 'ITS3 bench' }).setup.configurations[1].name).toBe('ITS3 bench: Vertical card, power supply')
        expect(() => readCatalogue(ITS3_CATALOGUE, { name: 'x'.repeat(75) })).toThrow(
            /^The setup configuration "x{75}: Vertical card, power supply" \(setup.configurations\[1\], configurationName with the name of the setup "x{75}"\) has 104 characters: at most 100. Give a shorter --name$/,
        )
    })

})

describe('seed-its3.mjs and the DB agent', () => {

    const folders = []

    afterEach(() => {
        for (const folder of folders.splice(0)) {
            rmSync(folder, { recursive: true, force: true })
        }
    })

    /** A catalogue of its own in a new folder: `files` by their names (a name may hold a folder). */
    function catalogueOf(raw, files) {
        const folder = mkdtempSync(join(tmpdir(), 'svt-seed-its3-'))
        folders.push(folder)
        for (const [file, text] of Object.entries(files)) {
            mkdirSync(join(folder, file, '..'), { recursive: true })
            writeFileSync(join(folder, file), text, 'utf8')
        }
        writeFileSync(join(folder, 'catalogue.json'), JSON.stringify(raw), 'utf8')
        return join(folder, 'catalogue.json')
    }

    it('sends the messages that the catalogue gives, in order, with their payloads, to an empty database', async () => {
        const fake = new FakeDbAgent()
        const result = await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        expect(fake.messages()).toEqual(messagesForAnEmptyDatabase())
        expect(fake.sent.every((request) => request.userId === null)).toBe(true)
        // 1 setup with 5 configurations, 8 test types with 16 configurations, 2 templates each.
        expect([fake.setups.length, fake.setupConfigs.length, fake.types.length, fake.typeConfigs.length, fake.templates.length]).toEqual([1, 5, 8, 16, 32])
        expect(result.setup).toMatchObject({ id: 1, name: SETUP, created: true, generalLocation: 'CERN', defaultConfigId: 1 })
        expect(result.env).toEqual({ [ITS3_SETUP_ENV]: 1 })
        expect(ITS3_SETUP_ENV).toBe('SVT_TEST_SETUP_ID_ITS3_SIM')
        // The catalogue of this repository is the simulated setup: the line for Dev/.env.
        expect(result.simulated).toBe(true)
        expect(setupIdLines(result)).toEqual([
            'The id of the setup, for Dev/.env (the service svt-test-processing-agent-its3-sim, which runs its3tool --mock):',
            '  SVT_TEST_SETUP_ID_ITS3_SIM=1',
        ])
        expect(result.testTypes.every((type) => type.created && type.family === 'ITS3')).toBe(true)
        expect(result.testTypes.flatMap((type) => type.configurations.flatMap((config) => config.templates.map((template) => template.created))))
            .toEqual(Array(32).fill(true))
        expect(result.warnings).toEqual([])
        expect(result.tests).toEqual([])
    })

    it('finds everything by its name on a second run, makes nothing and says found', async () => {
        const fake = new FakeDbAgent()
        const first = await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        const from = fake.sent.length
        const second = await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        expect(fake.messages(from).map(([type]) => type).every((type) => READS.includes(type))).toBe(true)
        // The body of every configuration that was found is read, to compare it with its file.
        expect(fake.messages(from).filter(([type]) => type === 'GetSvtTestSetupConfigBody')).toHaveLength(5)
        expect(fake.messages(from).filter(([type]) => type === 'GetSvtTestTypeConfigBody')).toHaveLength(16)
        expect([fake.setups.length, fake.setupConfigs.length, fake.types.length, fake.typeConfigs.length, fake.templates.length]).toEqual([1, 5, 8, 16, 32])
        expect(second.setup.created).toBe(false)
        expect(second.setup.configurations.every((config) => !config.created)).toBe(true)
        expect(second.testTypes.every((type) => !type.created && type.configurations.every((config) => !config.created
            && config.templates.every((template) => !template.created)))).toBe(true)
        // The same ids.
        const ids = (result) => [result.setup.id, result.setup.configurations.map((config) => config.id),
            result.testTypes.map((type) => [type.id, type.configurations.map((config) => [config.id, config.templates.map((template) => template.id)])])]
        expect(ids(second)).toEqual(ids(first))
        expect(second.warnings).toEqual([])
    })

    it('warns when a body or a family differs, and changes nothing', async () => {
        const fake = new FakeDbAgent()
        await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        fake.setupConfigs[2].configBody = '{ "testSystem": "another" }'
        fake.typeConfigs[1].configBody = `${fake.typeConfigs[1].configBody}\n`
        fake.types[6].family = 'Dummy'
        fake.types[6].familyTestType = 'VoltageSweep'
        fake.types[7].familyTestType = 'Sequence'
        const from = fake.sent.length
        const result = await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        expect(fake.messages(from).map(([type]) => type).every((type) => READS.includes(type))).toBe(true)
        expect(result.warnings).toEqual([
            'The test setup configuration "ITS3 simulated setup: DME with scope, power supply" (id 3) is in the database with another text '
            + 'than setup-config-scope.json5: nothing can change a configuration, and the script leaves it as it is. To put the text of '
            + 'the file into the database, seed it under another name (--name)',
            'The configuration "Tile, full" (id 2) of the test type "ITS3 wafer tile" is in the database with another text than '
            + 'test-config-wafer-tile.json5: nothing can change a configuration, and the script leaves it as it is. To put the text of '
            + 'the file into the database, seed it under another name (another name of the configuration in the catalogue)',
            'The test type "ITS3 HS channel pattern" (id 7) has the family "Dummy" (its test type "VoltageSweep"), not "ITS3": no '
            + 'agent runs its tests with the tool of the family ITS3. The script leaves it as it is: seed under another name '
            + '(another name of the test type in the catalogue), or set its family in the UI',
            'The test type "ITS3 impedance" (id 8) has the test type "Sequence" of the family ITS3, not "SingleTest": the agent '
            + 'runs its tests with that test type of the tool, not with the one of the catalogue. The script leaves it as it is: '
            + 'seed under another name (another name of the test type in the catalogue), or set its family in the UI',
        ])
        expect(result.testTypes[6]).toMatchObject({ family: 'Dummy', familyTestType: 'VoltageSweep', created: false })
        expect(fake.setupConfigs[2].configBody).toBe('{ "testSystem": "another" }')
    })

    it('warns about a test type without a DUT type, a template that is switched off and another default configuration', async () => {
        const fake = new FakeDbAgent()
        await seedIts3(fake.db, options({ dutTypes: ['MOSAIX'] }), readCatalogue(ITS3_CATALOGUE))
        fake.templates[0].isEnabled = false
        fake.setups[0].defaultConfigId = 2
        const result = await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        expect(result.warnings).toHaveLength(1 + 8 + 1)
        expect(result.warnings[0]).toBe('The default configuration of the test setup "ITS3 simulated setup" (id 1) is 2, not "ITS3 simulated setup: '
            + 'Vertical card, SMU" (id 1): the script leaves it (UpdateSvtTestSetup changes it), and the UI offers the default first')
        expect(result.warnings[1]).toBe('The test type "ITS3 wafer primary" (id 1) has the DUT types ["MOSAIX"], without BABYMOSAIX: the script '
            + 'leaves them (UpdateSvtTestType adds one); the templates for them are made all the same')
        expect(result.warnings.at(-1)).toBe('The template 1 (MOSAIX, "ITS3 wafer primary": "Primary") is switched off: the UI does not offer it')
        // The templates of BABYMOSAIX were made.
        expect(fake.templates.filter((template) => template.dutType === 'BABYMOSAIX')).toHaveLength(16)
    })

    it('makes only the test types, their configurations and the templates with --no-setup', async () => {
        const fake = new FakeDbAgent()
        const result = await seedIts3(fake.db, options({ noSetup: true }), readCatalogue(ITS3_CATALOGUE))
        expect(fake.messages()).toEqual(messagesForAnEmptyDatabase({ setup: false }))
        expect(fake.sent.some(({ type }) => type.includes('SvtTestSetup'))).toBe(false)
        expect([result.setup, result.env]).toEqual([null, {}])
        expect(setupIdLines(result)).toEqual([])
    })

    it('seeds another catalogue: its family, its names, its default configuration, and the text of each file as it is', async () => {
        const raw = {
            about: 'The copy of a team',
            family: 'ITS3',
            setup: {
                name: 'ITS3 bench of the team',
                configurationName: '{name} ({setup})',
                configurations: [
                    { name: 'Probe card A', file: 'setup-a.json5', default: false, note: 'A' },
                    { name: 'Probe card B', file: 'configs/setup-b.json5', default: true, note: 'B' },
                ],
            },
            testTypes: [{
                name: 'ITS3 primary of the team',
                familyTestType: 'Sequence',
                configurations: [
                    { name: 'Primary', file: 'primary.json5', setupConfiguration: 'Probe card A' },
                    { name: 'Primary, card B', file: 'primary.json5', setupConfiguration: 'Probe card B', note: 'on B' },
                ],
            }],
        }
        const files = {
            'setup-a.json5': '{\r\n  // the card A, with a line end of Windows\r\n  output: \'staging\',\r\n}\r\n',
            'configs/setup-b.json5': '{ "output": "local" }',
            'primary.json5': '// Primär\n{ sequence: "Configs/SequenceConfigs/wafer_primary_seq.json5", timeoutMinutes: 30, }\n',
        }
        const fake = new FakeDbAgent()
        const catalogue = readCatalogue(catalogueOf(raw, files), { name: 'Bench 2' })
        const result = await seedIts3(fake.db, options({ location: 'Prague', dutTypes: ['BABYMOSAIX'], createTestOn: { dutEntityName: 'Chip', dutId: 7 }, userId: 4 }), catalogue)
        expect(fake.messages()).toEqual([
            ['GetAllSvtTestSetups', {}],
            ['GetAllSvtTestSetupConfigs', {}],
            ['CreateSvtTestSetup', { create: { name: 'Bench 2', generalLocation: 'Prague', defaultConfig: {
                name: 'Probe card B (Bench 2)', configBody: files['configs/setup-b.json5'], note: 'B' } } }],
            ['CreateSvtTestSetupConfig', { create: { setupId: 1, name: 'Probe card A (Bench 2)', configBody: files['setup-a.json5'], note: 'A' } }],
            ['GetAllSvtTestTypes', {}],
            ['CreateSvtTestType', { create: { name: 'ITS3 primary of the team', dutTypes: ['BABYMOSAIX'], family: 'ITS3', familyTestType: 'Sequence',
                testTypeConfig: { name: 'Primary', configBody: files['primary.json5'], note: null } } }],
            ['GetAllSvtTestTypeConfigs', { filter: { testTypeId: 1 } }],
            ['CreateSvtTestTypeConfig', { create: { testTypeId: 1, name: 'Primary, card B', configBody: files['primary.json5'], note: 'on B' } }],
            ['GetAllSvtTestTemplates', { filter: { dutTypes: ['BABYMOSAIX'] } }],
            ['CreateSvtTestTemplate', { create: { isEnabled: true, dutType: 'BABYMOSAIX', testTypeConfigId: 1 } }],
            ['CreateSvtTestTemplate', { create: { isEnabled: true, dutType: 'BABYMOSAIX', testTypeConfigId: 2 } }],
            ['CreateSvtTest', { create: { dutEntityName: 'Chip', dutId: 7, testTypeConfigId: 1, testSetupConfigId: 2 } }],
            ['CreateSvtTest', { create: { dutEntityName: 'Chip', dutId: 7, testTypeConfigId: 2, testSetupConfigId: 1 } }],
        ])
        expect(result.setup.configurations.map((config) => [config.name, config.id, config.default])).toEqual([
            ['Probe card A (Bench 2)', 2, false],
            ['Probe card B (Bench 2)', 1, true],
        ])
        expect(result.catalogue).toBe(catalogue.file)
        // Another catalogue is a real setup: its id plainly, never as the id of the simulated setup.
        expect([result.simulated, result.env]).toEqual([false, {}])
        expect(setupIdLines(result)).toEqual([
            'The id of the test setup "Bench 2": 1',
            'It is not a value of SVT_TEST_SETUP_ID_ITS3_SIM: that variable is for the simulated setup only (its3tool --mock, the '
            + 'stand-in), whose tests never touch a setup. The agent of a real ITS3 setup gets the id in its own environment file '
            + 'on the computer of the setup (#500).',
        ])
        expect(setupIdLines(result).join('\n')).not.toContain('SVT_TEST_SETUP_ID_ITS3_SIM=')
    })

    it('takes only the catalogue of this repository for the simulated setup, also when the path is written another way', () => {
        expect(isSimulatedCatalogue(ITS3_CATALOGUE)).toBe(true)
        expect(isSimulatedCatalogue(join(ITS3_CATALOGUE, '..', '.', 'catalogue.json'))).toBe(true)
        // A copy, even unchanged, is the catalogue of a team: a real setup.
        expect(isSimulatedCatalogue(catalogueOf(RAW, {}))).toBe(false)
    })

    it('refuses a catalogue that is not right before anything is sent, with a message that names the key', () => {
        const raw = {
            family: 'ITS3',
            setup: { name: 'S', configurationName: '{setup}: {name}', configurations: [{ name: 'A', file: 'a.json5', default: true, note: 'A' }] },
            testTypes: [{ name: 'T', familyTestType: 'Sequence', configurations: [{ name: 'C', file: 'c.json5', setupConfiguration: 'A', note: 'C' }] }],
        }
        const refusal = (changed, files = { 'a.json5': '{}', 'c.json5': '{}' }) => {
            const file = catalogueOf(changed, files)
            try {
                readCatalogue(file)
            }
            catch (error) {
                expect(error).toBeInstanceOf(SeedError)
                return error.message.replace(file, '<catalogue>')
            }
            throw new Error('no SeedError')
        }
        expect(readCatalogue(catalogueOf(raw, { 'a.json5': '{}', 'c.json5': '{}' })).testTypes[0].configurations[0].setupConfiguration).toBe('S: A')
        expect(refusal(raw, { 'a.json5': '{}' })).toBe(
            'The catalogue <catalogue>: testTypes[0].configurations[0].file: the file c.json5 cannot be read (ENOENT): nothing was sent')
        const other = structuredClone(raw)
        other.testTypes[0].configurations[0].setupConfiguration = 'B'
        expect(refusal(other)).toBe('The catalogue <catalogue>: testTypes[0].configurations[0].setupConfiguration must name a configuration '
            + 'of setup.configurations ("A"), not "B"')
        const noDefault = structuredClone(raw)
        noDefault.setup.configurations[0].default = false
        expect(refusal(noDefault)).toBe('The catalogue <catalogue>: setup.configurations must have exactly one configuration with "default": true')
        const twice = structuredClone(raw)
        twice.testTypes[0].configurations.push(twice.testTypes[0].configurations[0])
        expect(refusal(twice)).toBe('The catalogue <catalogue>: testTypes[0].configurations: the name of a configuration of "T" "C" comes twice: '
            + 'each name once')
        expect(refusal({ ...raw, family: '' })).toBe('The catalogue <catalogue>: family must be a name: a text of 1 to 100 characters without '
            + 'spaces at its ends, not ""')
        expect(refusal({ ...raw, setup: { ...raw.setup, configurationName: '{setup}' } })).toBe('The catalogue <catalogue>: '
            + 'setup.configurationName must be a text with {name} (and {setup}), for example "{setup}: {name}"')
        // Without --with-standin-cases the block is not read; with it, it must be there.
        expect(() => readCatalogue(catalogueOf(raw, { 'a.json5': '{}', 'c.json5': '{}' }), { withStandinCases: true })).toThrow(
            /standinCases is missing: --with-standin-cases reads the cases of the stand-in there$/)
    })

    it('ends before it makes anything when another setup has the name of a setup configuration', async () => {
        const fake = new FakeDbAgent()
        fake.setups.push({ id: 1, name: 'Another setup', defaultConfigId: 1, generalLocation: 'CERN' })
        fake.addSetupConfig({ setupId: 1, name: 'ITS3 simulated setup: Vertical card, impedance', configBody: '{}' })
        await expect(seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))).rejects.toThrow(new SeedError(
            'The test setup configuration "ITS3 simulated setup: Vertical card, impedance" exists already (id 1) in the test setup 1, not in '
            + '"ITS3 simulated setup": the name of a setup configuration is unique in the whole database. Nothing was made: seed with another --name',
        ))
        expect(fake.messages().map(([type]) => type)).toEqual(['GetAllSvtTestSetups', 'GetAllSvtTestSetupConfigs'])
    })

    it('gives each test of --create-test the setup configuration that the catalogue names for it, as the user of --user', async () => {
        const fake = new FakeDbAgent()
        const result = await seedIts3(fake.db, options({ createTestOn: { dutEntityName: 'Asic', dutId: 12 }, userId: 2 }),
            readCatalogue(ITS3_CATALOGUE, { withStandinCases: true }))
        const creates = fake.sent.filter(({ type }) => type === 'CreateSvtTest')
        const configs = [...RAW.testTypes, ...RAW.standinCases.testTypes].flatMap((type) => type.configurations)
        expect(creates).toHaveLength(16 + 7)
        creates.forEach((request, index) => {
            const setupConfig = fake.setupConfigs.find((config) => config.id === request.data.create.testSetupConfigId)
            expect(setupConfig.name).toBe(`${SETUP}: ${configs[index].setupConfiguration}`)
            expect(fake.typeConfigs.find((config) => config.id === request.data.create.testTypeConfigId).name).toBe(configs[index].name)
            expect(request.data.create).toMatchObject({ dutEntityName: 'Asic', dutId: 12 })
            expect(request.userId).toBe(2)
        })
        // A test of the power supply, of a scope, of the impedance: not the default configuration of the setup.
        const byName = Object.fromEntries(result.tests.map((test) => [test.config, test.setupConfiguration]))
        expect(byName['Tile, HS ladder']).toBe('ITS3 simulated setup: Vertical card, power supply')
        expect(byName['PRBS, TXVDD sweep, scope']).toBe('ITS3 simulated setup: DME with scope, power supply')
        expect(byName['PRBS31, 5 Gbps, scope scan']).toBe('ITS3 simulated setup: DME with scope, SMU')
        expect(byName['Impedance, float']).toBe('ITS3 simulated setup: Vertical card, impedance')
        expect(byName.Primary).toBe('ITS3 simulated setup: Vertical card, SMU')
        expect(result.tests[0]).toEqual({
            testId: 1, device: 'Asic:12', testType: 'ITS3 wafer primary', config: 'Primary', testTypeConfigId: 1,
            setupConfiguration: 'ITS3 simulated setup: Vertical card, SMU', testSetupConfigId: 1,
        })
    })

    it('makes the test type of the stand-in cases with --with-standin-cases, and nothing of it without', async () => {
        const fake = new FakeDbAgent()
        await seedIts3(fake.db, options(), readCatalogue(ITS3_CATALOGUE))
        expect(JSON.stringify(fake.sent)).not.toContain('stand-in')
        const withCases = new FakeDbAgent()
        const result = await seedIts3(withCases.db, options(), readCatalogue(ITS3_CATALOGUE, { withStandinCases: true }))
        expect(withCases.messages()).toEqual(messagesForAnEmptyDatabase({ standin: true }))
        const cases = result.testTypes.at(-1)
        expect([cases.name, cases.family, cases.familyTestType, cases.standinCases, cases.configurations.length])
            .toEqual(['ITS3 stand-in cases', 'ITS3', 'Sequence', true, 7])
        // A second run with the option makes nothing new either.
        const from = withCases.sent.length
        await seedIts3(withCases.db, options(), readCatalogue(ITS3_CATALOGUE, { withStandinCases: true }))
        expect(withCases.messages(from).every(([type]) => READS.includes(type))).toBe(true)
    })

})
