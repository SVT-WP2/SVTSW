// What seed-its3.mjs puts into a database for the ITS3 family (#499), and how: a catalogue of the ITS3 test tool
// (TestTools/ITS3/examples/catalogue.json, #498, or the copy of the ITS3 team) names the setup configurations and the
// test types with their configurations, each by its file. The body of a configuration is the text of its file, as it
// is (comments and all): the script never parses it, and the database keeps it byte for byte (D8 of #469). The
// catalogue itself is JSON and is read. What the catalogue says: TestTools/ITS3/README.md, "The tests of today".

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { SeedError } from './seed.mjs'


/** The catalogue of this repository: every test of today's ITS3 script, on the simulated setup. */
export const ITS3_CATALOGUE = fileURLToPath(new URL('../../../TestTools/ITS3/examples/catalogue.json', import.meta.url))

/** The variable of Dev/.env (and of the server's .env) that gives the service of the simulated setup its id. */
export const ITS3_SETUP_ENV = 'SVT_TEST_SETUP_ID_ITS3_SIM'

/** The longest name of a setup, a test type and their configurations: the columns of the DB are varchar(100). */
export const NAME_MAX = 100

/**
 * The catalogue and the text of every file that it names, checked: `{ file, family, setup: { name, configurations },
 * testTypes }`. A setup configuration is `{ name, shortName, file, body, default, note }` (`name` built with
 * configurationName from the name of the setup: `--name`, or `setup.name` of the catalogue); a test type is `{ name,
 * familyTestType, standinCases, configurations }`, a configuration of it `{ name, file, body, note, setupConfiguration }`
 * (the built name of its setup configuration). The block standinCases is read only with `withStandinCases`. A catalogue
 * that is not right, a file that it names and that cannot be read, or a name that is too long: a SeedError, before
 * anything is sent.
 */
export function readCatalogue(path, { name = null, withStandinCases = false } = {}) {
    const file = resolve(path)
    let raw
    try {
        raw = JSON.parse(readFileSync(file, 'utf8'))
    }
    catch (error) {
        throw new SeedError(`The catalogue ${file} cannot be read: ${error.message}`)
    }
    const where = (key) => `The catalogue ${file}: ${key}`
    if (!isObject(raw)) {
        throw new SeedError(`${where('the file')} must hold a JSON object`)
    }
    const family = nameOf(raw.family, where('family'))
    const setup = raw.setup
    if (!isObject(setup)) {
        throw new SeedError(`${where('setup')} must be an object with name, configurationName and configurations`)
    }
    const setupName = name ?? nameOf(setup.name, where('setup.name'))
    if (setupName.length > NAME_MAX) {
        throw new SeedError(`The name of the setup "${setupName}" has ${setupName.length} characters: at most ${NAME_MAX}`)
    }
    if (typeof setup.configurationName !== 'string' || !setup.configurationName.includes('{name}')) {
        throw new SeedError(`${where('setup.configurationName')} must be a text with {name} (and {setup}), for example "{setup}: {name}"`)
    }
    const folder = dirname(file)
    const texts = new Map()
    const text = (path, key) => {
        if (typeof path !== 'string' || path.trim() === '') {
            throw new SeedError(`${where(key)} must name a file`)
        }
        const full = resolve(folder, path)
        if (!texts.has(full)) {
            try {
                texts.set(full, readFileSync(full, 'utf8'))
            }
            catch (error) {
                throw new SeedError(`${where(key)}: the file ${path} cannot be read (${error.code ?? error.message}): nothing was sent`)
            }
        }
        return texts.get(full)
    }

    const setupConfigs = listOf(setup.configurations, where('setup.configurations')).map((config, index) => {
        const key = `setup.configurations[${index}]`
        if (!isObject(config)) {
            throw new SeedError(`${where(key)} must be an object with name, file, default and note`)
        }
        const shortName = nameOf(config.name, where(`${key}.name`))
        const built = setup.configurationName.replaceAll('{setup}', setupName).replaceAll('{name}', shortName)
        if (built.trim() === '' || built.length > NAME_MAX) {
            throw new SeedError(
                `The setup configuration "${built}" (${key}, configurationName with the name of the setup "${setupName}") has `
                + `${built.length} characters: at most ${NAME_MAX}. Give a shorter --name`,
            )
        }
        if (typeof config.default !== 'boolean') {
            throw new SeedError(`${where(`${key}.default`)} must be true or false`)
        }
        return {
            name: built,
            shortName,
            file: config.file,
            body: text(config.file, `${key}.file`),
            default: config.default,
            note: noteOf(config.note, where(`${key}.note`)),
        }
    })
    unique(setupConfigs.map((config) => config.shortName), where('setup.configurations'), 'a setup configuration')
    unique(setupConfigs.map((config) => config.name), where('setup.configurations'), 'a setup configuration (built with configurationName)')
    if (setupConfigs.filter((config) => config.default).length !== 1) {
        throw new SeedError(`${where('setup.configurations')} must have exactly one configuration with "default": true`)
    }
    const builtName = new Map(setupConfigs.map((config) => [config.shortName, config.name]))

    const readTestTypes = (list, key, standinCases) => listOf(list, where(key)).map((type, index) => {
        const at = `${key}[${index}]`
        if (!isObject(type)) {
            throw new SeedError(`${where(at)} must be an object with name, familyTestType and configurations`)
        }
        const configurations = listOf(type.configurations, where(`${at}.configurations`)).map((config, number) => {
            const configAt = `${at}.configurations[${number}]`
            if (!isObject(config)) {
                throw new SeedError(`${where(configAt)} must be an object with name, file, setupConfiguration and note`)
            }
            const setupConfiguration = builtName.get(config.setupConfiguration)
            if (setupConfiguration === undefined) {
                throw new SeedError(
                    `${where(`${configAt}.setupConfiguration`)} must name a configuration of setup.configurations `
                    + `(${[...builtName.keys()].map((known) => `"${known}"`).join(', ')}), `
                    + `not ${JSON.stringify(config.setupConfiguration)}`,
                )
            }
            return {
                name: nameOf(config.name, where(`${configAt}.name`)),
                file: config.file,
                body: text(config.file, `${configAt}.file`),
                note: noteOf(config.note, where(`${configAt}.note`)),
                setupConfiguration,
            }
        })
        const testType = {
            name: nameOf(type.name, where(`${at}.name`)),
            familyTestType: nameOf(type.familyTestType, where(`${at}.familyTestType`)),
            standinCases,
            configurations,
        }
        unique(configurations.map((config) => config.name), where(`${at}.configurations`), `a configuration of "${testType.name}"`)
        return testType
    })

    const testTypes = readTestTypes(raw.testTypes, 'testTypes', false)
    if (withStandinCases) {
        if (!isObject(raw.standinCases)) {
            throw new SeedError(`${where('standinCases')} is missing: --with-standin-cases reads the cases of the stand-in there`)
        }
        testTypes.push(...readTestTypes(raw.standinCases.testTypes, 'standinCases.testTypes', true))
    }
    unique(testTypes.map((type) => type.name), where('testTypes'), 'a test type')
    return { file, family, setup: { name: setupName, configurations: setupConfigs }, testTypes }
}

/**
 * Puts the catalogue into the database through `db` (the client of the DB agent: `db(type, data, userId)`), in this
 * order, and returns what it made and found:
 *
 * 1. the setup (unless `noSetup`): found by its name, else `CreateSvtTestSetup` with the default configuration; every
 *    other configuration found by its name on that setup, else `CreateSvtTestSetupConfig`. The name of a setup
 *    configuration is unique in the whole database: one that another setup has ends the script before it makes
 *    anything;
 * 2. each test type: found by its name, else `CreateSvtTestType` with its first configuration; each configuration found
 *    by its name in the test type, else `CreateSvtTestTypeConfig`;
 * 3. a template of each configuration for each DUT type: found, else `CreateSvtTestTemplate`;
 * 4. with `createTestOn`: `CreateSvtTest` of each configuration on that device, with the setup configuration that the
 *    catalogue names for it, as the user `userId`.
 *
 * What is found is not changed. A body that differs from its file, a test type of another family, a test type without
 * a DUT type of `dutTypes`, a template that is switched off and another default configuration of the setup are
 * warnings.
 */
export async function seedIts3(db, options, catalogue) {
    const warnings = []
    const setup = options.noSetup ? null : await seedSetup(db, options, catalogue, warnings)
    const testTypes = await seedTestTypes(db, options, catalogue, warnings)
    await seedTemplates(db, options, testTypes, warnings)
    const tests = options.createTestOn ? await createTests(db, options, setup, testTypes) : []
    const simulated = isSimulatedCatalogue(catalogue.file)
    return {
        catalogue: catalogue.file,
        simulated,
        family: catalogue.family,
        setup,
        testTypes,
        dutTypes: options.dutTypes,
        tests,
        env: setup && simulated ? { [ITS3_SETUP_ENV]: setup.id } : {},
        warnings,
    }
}

/**
 * Whether the catalogue is the one of this repository: the documents of the simulated setup, which its3tool --mock
 * runs. Only then is the id of the setup a value of SVT_TEST_SETUP_ID_ITS3_SIM: a setup seeded from another catalogue
 * (the copy of the ITS3 team) is a real one, whose tests must never run on the stand-in.
 */
export function isSimulatedCatalogue(file) {
    return resolve(file) === resolve(ITS3_CATALOGUE)
}

/**
 * The lines that say the id of the setup: for the catalogue of this repository the line of Dev/.env of the service of
 * the simulated setup; for another catalogue the id only, and that the variable of the simulated setup is not for it.
 * None with --no-setup.
 */
export function setupIdLines(result) {
    if (!result.setup) {
        return []
    }
    if (result.simulated) {
        return [
            'The id of the setup, for Dev/.env (the service svt-test-processing-agent-its3-sim, which runs its3tool --mock):',
            ...Object.entries(result.env).map(([key, value]) => `  ${key}=${value}`),
        ]
    }
    return [
        `The id of the test setup "${result.setup.name}": ${result.setup.id}`,
        `It is not a value of ${ITS3_SETUP_ENV}: that variable is for the simulated setup only (its3tool --mock, the `
        + 'stand-in), whose tests never touch a setup. The agent of a real ITS3 setup gets the id in its own environment '
        + 'file on the computer of the setup (#500).',
    ]
}

const SEED_AGAIN = 'nothing can change a configuration, and the script leaves it as it is. To put the text of the file '
    + 'into the database, seed it under another name'

async function seedSetup(db, options, catalogue, warnings) {
    const { name, configurations } = catalogue.setup
    const same = (await db('GetAllSvtTestSetups', {})).items.filter((item) => item.name === name).sort((a, b) => a.id - b.id)
    if (same.length > 1) {
        const ids = same.map((item) => item.id).join(', ')
        warnings.push(`${same.length} test setups are named "${name}" (ids ${ids}): the script uses ${same[0].id}`)
    }
    const found = same[0] ?? null
    const existing = (await db('GetAllSvtTestSetupConfigs', {})).items
    for (const config of configurations) {
        const other = existing.find((item) => item.name === config.name && item.setupId !== found?.id)
        if (other) {
            throw new SeedError(
                `The test setup configuration "${config.name}" exists already (id ${other.id}) in the test setup ${other.setupId}, `
                + `not in "${name}"${found ? ` (id ${found.id})` : ''}: the name of a setup configuration is unique in the whole `
                + 'database. Nothing was made: seed with another --name',
            )
        }
    }
    const setup = { name, id: null, created: !found, generalLocation: null, defaultConfigId: null, configurations: [] }
    if (found) {
        Object.assign(setup, { id: found.id, generalLocation: found.generalLocation, defaultConfigId: found.defaultConfigId })
    }
    else {
        const first = configurations.find((config) => config.default)
        const { entity } = await db('CreateSvtTestSetup', {
            create: {
                name,
                generalLocation: options.location,
                defaultConfig: { name: first.name, configBody: first.body, note: first.note },
            },
        })
        Object.assign(setup, { id: entity.id, generalLocation: entity.generalLocation, defaultConfigId: entity.defaultConfigId })
    }
    for (const config of configurations) {
        const entry = { name: config.name, id: null, created: false, file: config.file, default: config.default }
        const there = existing.find((item) => item.name === config.name && item.setupId === setup.id)
        if (!found && config.default) {
            Object.assign(entry, { id: setup.defaultConfigId, created: true })
        }
        else if (there) {
            entry.id = there.id
            const { entity } = await db('GetSvtTestSetupConfigBody', { id: there.id })
            if (entity.configBody !== config.body) {
                warnings.push(`The test setup configuration "${config.name}" (id ${there.id}) is in the database with another text than `
                    + `${config.file}: ${SEED_AGAIN} (--name)`)
            }
        }
        else {
            const { entity } = await db('CreateSvtTestSetupConfig', {
                create: { setupId: setup.id, name: config.name, configBody: config.body, note: config.note },
            })
            Object.assign(entry, { id: entity.id, created: true })
        }
        setup.configurations.push(entry)
    }
    const first = setup.configurations.find((config) => config.default)
    if (found && found.defaultConfigId !== first.id) {
        warnings.push(`The default configuration of the test setup "${name}" (id ${setup.id}) is ${found.defaultConfigId}, `
            + `not "${first.name}" (id ${first.id}): the script leaves it (UpdateSvtTestSetup changes it), and the UI offers the `
            + 'default first')
    }
    return setup
}

async function seedTestTypes(db, options, catalogue, warnings) {
    const { items } = await db('GetAllSvtTestTypes', {})
    const result = []
    for (const type of catalogue.testTypes) {
        const found = items.find((item) => item.name === type.name)
        const [first] = type.configurations
        let testTypeId
        if (found) {
            testTypeId = found.id
            const leave = 'The script leaves it as it is: seed under another name (another name of the test type in the '
                + 'catalogue), or set its family in the UI'
            if (found.family !== catalogue.family) {
                warnings.push(
                    `The test type "${type.name}" (id ${found.id}) has the family ${JSON.stringify(found.family)} (its test type `
                    + `${JSON.stringify(found.familyTestType)}), not "${catalogue.family}": no agent runs its tests with the tool of the `
                    + `family ${catalogue.family}. ${leave}`,
                )
            }
            else if (found.familyTestType !== type.familyTestType) {
                warnings.push(
                    `The test type "${type.name}" (id ${found.id}) has the test type ${JSON.stringify(found.familyTestType)} of the `
                    + `family ${catalogue.family}, not "${type.familyTestType}": the agent runs its tests with that test type of `
                    + `the tool, not with the one of the catalogue. ${leave}`,
                )
            }
            const missing = options.dutTypes.filter((dutType) => !(found.dutTypes ?? []).includes(dutType))
            if (missing.length > 0) {
                warnings.push(`The test type "${type.name}" (id ${found.id}) has the DUT types ${JSON.stringify(found.dutTypes)}, `
                    + `without ${missing.join(', ')}: the script leaves them (UpdateSvtTestType adds one); the templates for them are `
                    + 'made all the same')
            }
        }
        else {
            const { entity } = await db('CreateSvtTestType', {
                create: {
                    name: type.name,
                    dutTypes: options.dutTypes,
                    family: catalogue.family,
                    familyTestType: type.familyTestType,
                    testTypeConfig: { name: first.name, configBody: first.body, note: first.note },
                },
            })
            testTypeId = entity.id
        }
        const existing = (await db('GetAllSvtTestTypeConfigs', { filter: { testTypeId } })).items
        const configs = []
        for (const config of type.configurations) {
            const there = existing.find((item) => item.name === config.name)
            const entry = {
                name: config.name,
                id: there?.id ?? null,
                created: false,
                file: config.file,
                setupConfiguration: config.setupConfiguration,
            }
            if (!found && config === first) {
                if (!there) {
                    throw new SeedError(`The test type "${type.name}" (id ${testTypeId}) was made, but its configuration "${first.name}" `
                        + 'is not in the list of its configurations: run the script again')
                }
                entry.created = true
            }
            else if (there) {
                const { entity } = await db('GetSvtTestTypeConfigBody', { id: there.id })
                if (entity.configBody !== config.body) {
                    warnings.push(`The configuration "${config.name}" (id ${there.id}) of the test type "${type.name}" is in the database `
                        + `with another text than ${config.file}: ${SEED_AGAIN} (another name of the configuration in the catalogue)`)
                }
            }
            else {
                const { entity } = await db('CreateSvtTestTypeConfig', {
                    create: { testTypeId, name: config.name, configBody: config.body, note: config.note },
                })
                Object.assign(entry, { id: entity.id, created: true })
            }
            configs.push(entry)
        }
        result.push({
            name: type.name,
            id: testTypeId,
            created: !found,
            family: found ? found.family : catalogue.family,
            familyTestType: found ? found.familyTestType : type.familyTestType,
            standinCases: type.standinCases,
            configurations: configs,
        })
    }
    return result
}

async function seedTemplates(db, options, testTypes, warnings) {
    const { items } = await db('GetAllSvtTestTemplates', { filter: { dutTypes: options.dutTypes } })
    for (const type of testTypes) {
        for (const config of type.configurations) {
            config.templates = []
            for (const dutType of options.dutTypes) {
                let template = items.find((item) => item.dutType === dutType && item.testTypeConfigId === config.id)
                const created = !template
                if (created) {
                    const create = { isEnabled: true, dutType, testTypeConfigId: config.id }
                    template = (await db('CreateSvtTestTemplate', { create })).entity
                }
                if (!template.isEnabled) {
                    warnings.push(`The template ${template.id} (${dutType}, "${type.name}": "${config.name}") is switched off: the UI `
                        + 'does not offer it')
                }
                config.templates.push({ dutType, id: template.id, created, enabled: template.isEnabled })
            }
        }
    }
}

async function createTests(db, options, setup, testTypes) {
    const device = `${options.createTestOn.dutEntityName}:${options.createTestOn.dutId}`
    const tests = []
    for (const type of testTypes) {
        for (const config of type.configurations) {
            const setupConfig = setup.configurations.find((item) => item.name === config.setupConfiguration)
            const { entity } = await db('CreateSvtTest', {
                create: { ...options.createTestOn, testTypeConfigId: config.id, testSetupConfigId: setupConfig.id },
            }, options.userId)
            tests.push({
                testId: entity.id,
                device,
                testType: type.name,
                config: config.name,
                testTypeConfigId: config.id,
                setupConfiguration: setupConfig.name,
                testSetupConfigId: setupConfig.id,
            })
        }
    }
    return tests
}

// HELPERS

function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A name of the catalogue: a text that is not empty, without spaces at its ends, at most NAME_MAX characters. */
function nameOf(value, where) {
    if (typeof value !== 'string' || value.trim() === '' || value !== value.trim() || value.length > NAME_MAX) {
        throw new SeedError(
            `${where} must be a name: a text of 1 to ${NAME_MAX} characters without spaces at its ends, not ${JSON.stringify(value)}`,
        )
    }
    return value
}

/** A note: a text (null when it is not given). */
function noteOf(value, where) {
    if (value === undefined || value === null) {
        return null
    }
    if (typeof value !== 'string') {
        throw new SeedError(`${where} must be a text`)
    }
    return value
}

function listOf(value, where) {
    if (!Array.isArray(value) || value.length === 0) {
        throw new SeedError(`${where} must be a list that is not empty`)
    }
    return value
}

function unique(names, where, what) {
    const twice = names.find((name, index) => names.indexOf(name) !== index)
    if (twice !== undefined) {
        throw new SeedError(`${where}: the name of ${what} "${twice}" comes twice: each name once`)
    }
}
