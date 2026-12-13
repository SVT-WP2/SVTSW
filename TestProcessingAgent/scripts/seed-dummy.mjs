#!/usr/bin/env node
// seed-dummy.mjs: sets up the Dummy family in a database through the DB agent, and prints the ids (#476). A tool for
// a person without the UI: node scripts/seed-dummy.mjs --help. What it makes, and how to use it with the agent:
// TestProcessingAgent/docs/runtime-and-deployment.md, "The scripts". Not in the image.

import { parseSeedDummyArgs, ScriptArgumentsError, SEED_DUMMY_HELP } from './lib/arguments.mjs'
import { DUMMY_SETUP_CONFIG_FILE, DUMMY_TEST_TYPES, dummyConfigBody, readDummyExample } from './lib/dummy-family.mjs'
import { DB_AGENT_REQUEST_TOPIC, ScriptKafka, ScriptKafkaError } from './lib/kafka.mjs'


/** A request that the DB agent refused, or a reply that the script cannot use. */
class SeedError extends Error {}

const NO_DB_AGENT = 'start the DB agent (Dev/README.md), and check --broker'

/** The client of the DB agent: one request, its data on Success, else a SeedError that quotes the refusal. */
function dbAgent(kafka, options) {
    return async (type, data, userId = null) => {
        const reply = await kafka.request(
            DB_AGENT_REQUEST_TOPIC,
            { type, data },
            { userId, timeoutMs: options.timeoutMs, noReply: `the DB agent does not answer: ${NO_DB_AGENT}` },
        )
        if (reply.status !== 'Success') {
            throw new SeedError(`The DB agent refused ${type} (${reply.status}: ${reply.error?.message})`)
        }
        return reply.data
    }
}

/** The test setups "<name> 1" ... "<name> <n>": found by their name, or made with their first configuration. */
async function seedSetups(db, options, setupBody, warnings) {
    const { items } = await db('GetAllSvtTestSetups', {})
    const setups = []
    for (let number = 1; number <= options.setups; number += 1) {
        const name = `${options.name} ${number}`
        const same = items.filter((setup) => setup.name === name).sort((a, b) => a.id - b.id)
        if (same.length > 1) {
            warnings.push(`${same.length} test setups are named "${name}" (ids ${same.map((setup) => setup.id).join(', ')}): the script uses ${same[0].id}`)
        }
        if (same.length > 0) {
            setups.push({ number, name, id: same[0].id, created: false, setupConfigId: same[0].defaultConfigId, generalLocation: same[0].generalLocation })
            continue
        }
        const { entity } = await db('CreateSvtTestSetup', {
            create: {
                name,
                generalLocation: options.location,
                defaultConfig: {
                    name: `${name} configuration`,
                    configBody: setupBody,
                    note: `The Dummy setup: TestTools/Dummy/examples/${DUMMY_SETUP_CONFIG_FILE} (made by seed-dummy.mjs)`,
                },
            },
        })
        setups.push({ number, name, id: entity.id, created: true, setupConfigId: entity.defaultConfigId, generalLocation: entity.generalLocation })
    }
    return setups
}

/** The test types of the Dummy family with their configurations and a template each: what is missing is made. */
async function seedTestTypes(db, options, warnings) {
    const { items } = await db('GetAllSvtTestTypes', {})
    const result = []
    for (const type of DUMMY_TEST_TYPES) {
        const found = items.find((item) => item.name === type.name)
        const [first] = type.configs
        let testTypeId
        if (found) {
            testTypeId = found.id
            if (found.family !== type.family || found.familyTestType !== type.familyTestType) {
                warnings.push(
                    `The test type "${type.name}" (id ${found.id}) has family ${JSON.stringify(found.family)} and familyTestType `
                    + `${JSON.stringify(found.familyTestType)}, not "${type.family}" and "${type.familyTestType}": no agent runs its `
                    + 'tests as the Dummy family. Change them with UpdateSvtTestType, or give the test type another name',
                )
            }
        }
        else {
            const { entity } = await db('CreateSvtTestType', {
                create: {
                    name: type.name,
                    dutTypes: [options.dutType],
                    family: type.family,
                    familyTestType: type.familyTestType,
                    testTypeConfig: { name: first.name, configBody: dummyConfigBody(first), note: first.note },
                },
            })
            testTypeId = entity.id
        }
        const existing = (await db('GetAllSvtTestTypeConfigs', { filter: { testTypeId } })).items
        const templates = (await db('GetAllSvtTestTemplates', { filter: { dutTypes: [options.dutType] } })).items
        const configs = []
        for (const config of type.configs) {
            const madeWithType = !found && config === first
            let configId = existing.find((item) => item.name === config.name)?.id
            let created = madeWithType
            if (configId === undefined) {
                const { entity } = await db('CreateSvtTestTypeConfig', {
                    create: { testTypeId, name: config.name, configBody: dummyConfigBody(config), note: config.note },
                })
                configId = entity.id
                created = true
            }
            let template = templates.find((item) => item.testTypeConfigId === configId)
            let templateCreated = false
            if (!template) {
                template = (await db('CreateSvtTestTemplate', {
                    create: { isEnabled: true, dutType: options.dutType, testTypeConfigId: configId },
                })).entity
                templateCreated = true
            }
            if (!template.isEnabled) {
                warnings.push(`The template ${template.id} (${options.dutType}, "${config.name}") is switched off: the UI does not offer it`)
            }
            configs.push({ name: config.name, id: configId, created, templateId: template.id, templateCreated, templateEnabled: template.isEnabled })
        }
        result.push({ name: type.name, id: testTypeId, created: !found, family: type.family, familyTestType: type.familyTestType, configs })
    }
    return result
}

/** One new test of every configuration on each setup, on the device of --create-test. */
async function createTests(db, options, setups, testTypes) {
    const tests = []
    const device = `${options.createTestOn.dutEntityName}:${options.createTestOn.dutId}`
    for (const setup of setups) {
        if (setup.setupConfigId === null || setup.setupConfigId === undefined) {
            throw new SeedError(`The test setup ${setup.id} ("${setup.name}") has no default configuration: give it one in the UI first`)
        }
        for (const type of testTypes) {
            for (const config of type.configs) {
                const { entity } = await db('CreateSvtTest', {
                    create: { ...options.createTestOn, testTypeConfigId: config.id, testSetupConfigId: setup.setupConfigId },
                }, options.userId)
                tests.push({ testId: entity.id, testSetupId: setup.id, device, testType: type.name, testTypeConfigId: config.id, config: config.name })
            }
        }
    }
    return tests
}

function made(created) {
    return created ? 'created' : 'found'
}

function printText(result) {
    console.log('Test setups:')
    for (const setup of result.setups) {
        console.log(`  ${setup.id}  "${setup.name}"  ${made(setup.created)}: configuration ${setup.setupConfigId}, location ${setup.generalLocation}`)
    }
    console.log(`Test types (each configuration with a template for the DUT type ${result.dutType}):`)
    for (const type of result.testTypes) {
        console.log(`  ${type.id}  "${type.name}" (${type.family} ${type.familyTestType})  ${made(type.created)}`)
        for (const config of type.configs) {
            const template = `template ${config.templateId} ${made(config.templateCreated)}${config.templateEnabled ? '' : ', switched off'}`
            console.log(`       configuration ${config.id}  "${config.name}"  ${made(config.created)}, ${template}`)
        }
    }
    if (result.tests.length > 0) {
        console.log(`New tests on ${result.tests[0].device} (start one: node scripts/run-test.mjs start --setup <setup> --test <test> --user <id>):`)
        for (const test of result.tests) {
            console.log(`  setup ${test.testSetupId}  test ${test.testId}  ${test.testType}: ${test.config}`)
        }
    }
    console.log('The ids of the setups, for Dev/.env (the services svt-test-processing-agent-dummy-<n>):')
    for (const [key, value] of Object.entries(result.env)) {
        console.log(`  ${key}=${value}`)
    }
    for (const warning of result.warnings) {
        console.error(`Warning: ${warning}`)
    }
}

async function main(argv) {
    let options
    try {
        options = parseSeedDummyArgs(argv)
    }
    catch (error) {
        if (error instanceof ScriptArgumentsError) {
            console.error(error.message)
            return 2
        }
        throw error
    }
    if (options.help) {
        console.log(SEED_DUMMY_HELP)
        return 0
    }
    const setupBody = readDummyExample(DUMMY_SETUP_CONFIG_FILE)
    const kafka = await ScriptKafka.connect(options.brokers, [
        { topic: DB_AGENT_REQUEST_TOPIC, missing: NO_DB_AGENT },
        { topic: `${DB_AGENT_REQUEST_TOPIC}.reply`, missing: NO_DB_AGENT },
    ])
    try {
        const db = dbAgent(kafka, options)
        const warnings = []
        const setups = await seedSetups(db, options, setupBody, warnings)
        const testTypes = await seedTestTypes(db, options, warnings)
        const tests = options.createTestOn ? await createTests(db, options, setups, testTypes) : []
        const env = Object.fromEntries(setups.map((setup) => [`SVT_TEST_SETUP_ID_DUMMY_${setup.number}`, setup.id]))
        const result = { setups, testTypes, dutType: options.dutType, tests, env, warnings }
        if (options.json) {
            console.log(JSON.stringify(result, null, 2))
        }
        else {
            printText(result)
        }
        return 0
    }
    catch (error) {
        // Said at once: the close below may take a few seconds when the broker is slow or gone.
        if (error instanceof SeedError || error instanceof ScriptKafkaError) {
            console.error(error.message)
            return 1
        }
        throw error
    }
    finally {
        await kafka.close()
    }
}

main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
        console.error(error instanceof SeedError || error instanceof ScriptKafkaError ? error.message : error)
        process.exit(1)
    },
)
