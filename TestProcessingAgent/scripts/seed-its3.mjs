#!/usr/bin/env node
// seed-its3.mjs: sets up the ITS3 family in a database from a catalogue of the ITS3 test tool, through the DB agent, and
// prints the ids (#499). A tool for a person without the UI: node scripts/seed-its3.mjs --help. What it makes, and how
// to use it with the simulated setup: TestProcessingAgent/docs/runtime-and-deployment.md, "A simulated ITS3 setup". Not
// in the image.

import { parseSeedIts3Args, SEED_ITS3_HELP } from './lib/arguments.mjs'
import { ITS3_CATALOGUE, readCatalogue, seedIts3, setupIdLines } from './lib/its3-family.mjs'
import { exitWith, made, runSeed } from './lib/seed.mjs'


function templatesText(config) {
    return config.templates
        .map((template) => `${template.id} ${template.dutType} ${made(template.created)}${template.enabled ? '' : ' (switched off)'}`)
        .join(', ')
}

function printText(result) {
    console.log(`Catalogue: ${result.catalogue} (family ${result.family})`)
    if (result.setup) {
        const { setup } = result
        console.log('Test setup:')
        console.log(`  ${setup.id}  "${setup.name}"  ${made(setup.created)}, location ${setup.generalLocation}`)
        for (const config of setup.configurations) {
            const role = config.id === setup.defaultConfigId ? ', the default' : ''
            console.log(`       configuration ${config.id}  "${config.name}"  ${made(config.created)}${role} (${config.file})`)
        }
    }
    else {
        console.log('Test setup: none (--no-setup)')
    }
    console.log(`Test types (each configuration with a template for ${result.dutTypes.join(' and ')}):`)
    for (const type of result.testTypes) {
        const only = type.standinCases ? ': only for a simulated setup' : ''
        console.log(`  ${type.id}  "${type.name}" (${type.family} ${type.familyTestType})  ${made(type.created)}${only}`)
        for (const config of type.configurations) {
            console.log(`       configuration ${config.id}  "${config.name}"  ${made(config.created)}, templates ${templatesText(config)}`)
        }
    }
    if (result.tests.length > 0) {
        console.log(`New tests on ${result.tests[0].device}, each with the setup configuration of the catalogue:`)
        for (const test of result.tests) {
            console.log(`  test ${test.testId}  ${test.testType}: ${test.config}  (setup configuration ${test.testSetupConfigId})`)
        }
        console.log('Queue them (from SVTSupervisor/): node scripts/supervisor.mjs run --tests '
            + `${result.tests.map((test) => test.testId).join(',')} --user <id>`)
    }
    for (const line of setupIdLines(result)) {
        console.log(line)
    }
    for (const warning of result.warnings) {
        console.error(`Warning: ${warning}`)
    }
}

exitWith(runSeed(process.argv.slice(2), {
    parse: parseSeedIts3Args,
    help: SEED_ITS3_HELP,
    prepare: (options) => readCatalogue(options.catalogue ?? ITS3_CATALOGUE, {
        name: options.name,
        withStandinCases: options.withStandinCases,
    }),
    seed: seedIts3,
    print: printText,
}))
