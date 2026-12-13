import {
    closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { EpicSvtTestResultStatus } from 'svt-ts-types'

import { SvtTestProcessingAgentCurrentFile, SvtTestProcessingAgentOutcome } from './svt-test-processing-agent-run.models'


/** The note of the test that runs, in the results folder (D14). */
export const SVT_TEST_PROCESSING_AGENT_CURRENT_FILE = 'current.json'
/** The file that a test tool writes into the output folder of every test that started (the tool contract). */
export const SVT_TEST_PROCESSING_AGENT_RESULT_FILE = 'result.json'

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const RESULT_STATUSES: readonly string[] = Object.values(EpicSvtTestResultStatus)
const MAX_ID = 2147483647

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The text of an error of the file system: its message (`EACCES: permission denied, open '/x'`). */
export function fileErrorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * An ISO 8601 date-time in UTC (`2026-12-12T10:00:00.000Z`) that is a real time: it reads back as the same date and time
 * (`2026-02-30T00:00:00Z` and `24:00:00` do not: JavaScript takes them as another day, and PostgreSQL refuses them).
 */
export function isSvtTestProcessingAgentDateTime(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE_TIME.test(value)) {
        return false
    }
    const time = Date.parse(value)
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}

/** A date-time of a tool, as the agent records it: in the form `toISOString` gives; `fallback` when it is not a real time. */
export function svtTestProcessingAgentDateTimeOf(value: unknown, fallback: string): string {
    return isSvtTestProcessingAgentDateTime(value) ? new Date(value).toISOString() : fallback
}

/** A result status of the DB (`SUCCESS`, `PARTIAL_SUCCESS`, `FAILURE`, `ERROR`, `CANCELLED`). */
export function isSvtTestProcessingAgentResultStatus(value: unknown): value is EpicSvtTestResultStatus {
    return typeof value === 'string' && RESULT_STATUSES.includes(value)
}

/** The output folder of a test (D11): `<results dir>/test-<testId>`. */
export function svtTestProcessingAgentOutputDirOf(resultsDir: string, testId: number): string {
    return join(resultsDir, `test-${testId}`)
}

/**
 * The check of `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR` at the start: the folder is made when it is missing, and a file
 * is written into it and removed. Throws an error that names the variable when that fails: the start ends there.
 */
export function prepareSvtTestProcessingAgentResultsDir(resultsDir: string): void {
    const probe = join(resultsDir, `.write-check-${process.pid}`)
    try {
        mkdirSync(resultsDir, { recursive: true })
        writeFileSync(probe, 'svt-test-processing-agent\n')
        rmSync(probe, { force: true })
    }
    catch (error) {
        throw new Error(
            `SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: the agent cannot write the folder ${resultsDir} (${fileErrorText(error)}). `
            + 'Give it a folder that the user of the agent can write',
        )
    }
}

/**
 * Whether the output folder of a test can take a new test: `free` when it does not exist or is empty, `used` when it
 * is a folder with something in it, or not a folder. Throws an error of the file system when it cannot be read.
 */
export function svtTestProcessingAgentOutputDirState(outputDir: string): 'free' | 'used' {
    let isFolder: boolean
    try {
        isFolder = statSync(outputDir).isDirectory()
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return 'free'
        }
        throw error
    }
    return isFolder && readdirSync(outputDir).length === 0 ? 'free' : 'used'
}

/** Writes a file and forces its bytes to the disk (`fsync`) before it returns. Throws when either fails. */
function writeSvtTestProcessingAgentFileToDisk(path: string, text: string): void {
    const fd = openSync(path, 'w')
    try {
        writeFileSync(fd, text)
        fsyncSync(fd)
    }
    finally {
        closeSync(fd)
    }
}

/**
 * Forces the names of a folder to the disk, so that a file made, renamed or removed in it stays so after a power cut: on
 * Linux a name lives in its folder, and the `fsync` of the file does not keep it. Windows refuses the `fsync` of a
 * folder; there, and wherever it fails, it is skipped: the name is then as safe as without it.
 */
function syncSvtTestProcessingAgentFolder(folder: string): void {
    let fd: number
    try {
        fd = openSync(folder, 'r')
    }
    catch {
        return
    }
    try {
        fsyncSync(fd)
    }
    catch {
        // Skipped: see above.
    }
    finally {
        closeSync(fd)
    }
}

/**
 * Writes `current.json` (indented, UTF-8): to a side file first, then renamed, so that a reader never sees half of it.
 * When the rename fails (Windows: a scanner holds the file), the file is written directly. The file and its name are on
 * the disk when it returns (`fsync`): the start of a test is recorded after it, and a power cut must not lose the note
 * of a test whose start is in the DB. Throws when it cannot be written.
 */
export function writeSvtTestProcessingAgentCurrentFile(resultsDir: string, file: SvtTestProcessingAgentCurrentFile): void {
    const target = join(resultsDir, SVT_TEST_PROCESSING_AGENT_CURRENT_FILE)
    const part = `${target}.part`
    const text = `${JSON.stringify(file, null, 2)}\n`
    writeSvtTestProcessingAgentFileToDisk(part, text)
    try {
        renameSync(part, target)
    }
    catch {
        writeSvtTestProcessingAgentFileToDisk(target, text)
        rmSync(part, { force: true })
    }
    syncSvtTestProcessingAgentFolder(resultsDir)
}

/**
 * Removes `current.json`, also from the disk (`fsync` of the folder), so that a power cut does not bring back the note
 * of a test whose finish is recorded. A file that is not there is no error. Throws when it cannot be removed.
 */
export function removeSvtTestProcessingAgentCurrentFile(resultsDir: string): void {
    rmSync(join(resultsDir, SVT_TEST_PROCESSING_AGENT_CURRENT_FILE), { force: true })
    syncSvtTestProcessingAgentFolder(resultsDir)
}

/** What the start of the agent finds in `current.json`. */
export type SvtTestProcessingAgentCurrentFileRead =
    | { kind: 'none' }
    | { kind: 'file'; file: SvtTestProcessingAgentCurrentFile }
    | { kind: 'broken'; why: string }

/** Reads `current.json`: none, the note of a test, or why it cannot be read. */
export function readSvtTestProcessingAgentCurrentFile(resultsDir: string): SvtTestProcessingAgentCurrentFileRead {
    let text: string
    try {
        text = readFileSync(join(resultsDir, SVT_TEST_PROCESSING_AGENT_CURRENT_FILE), 'utf8')
    }
    catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'none' } : { kind: 'broken', why: fileErrorText(error) }
    }
    let value: unknown
    try {
        value = JSON.parse(text)
    }
    catch {
        return { kind: 'broken', why: 'it is not JSON' }
    }
    const why = currentFileProblem(value)
    return why ? { kind: 'broken', why } : { kind: 'file', file: value as SvtTestProcessingAgentCurrentFile }
}

function currentFileProblem(value: unknown): string | null {
    if (!isRecord(value)) {
        return 'it is not a JSON object'
    }
    const id = (key: string) => Number.isInteger(value[key]) && (value[key] as number) >= 1 && (value[key] as number) <= MAX_ID
    const text = (key: string) => typeof value[key] === 'string' && value[key] !== ''
    if (!id('testId') || !id('userId')) {
        return 'testId and userId must be ids'
    }
    if (!text('family') || !text('testType') || !text('outputDir')) {
        return 'family, testType and outputDir must be texts'
    }
    if (!isSvtTestProcessingAgentDateTime(value['acceptedAt'])) {
        return 'acceptedAt must be a date-time'
    }
    const abortLimitMs = value['abortLimitMs']
    if (abortLimitMs !== undefined && !(Number.isSafeInteger(abortLimitMs) && (abortLimitMs as number) >= 0)) {
        return 'abortLimitMs must be a whole number of milliseconds, 0 or more'
    }
    const outcome = value['outcome']
    if (outcome !== undefined && !isOutcome(outcome)) {
        return 'its outcome is not one that the agent wrote'
    }
    return null
}

function isOutcome(value: unknown): value is SvtTestProcessingAgentOutcome {
    return isRecord(value)
        && isSvtTestProcessingAgentResultStatus(value['resultStatus'])
        && (typeof value['message'] === 'string' || value['message'] === null)
        && isSvtTestProcessingAgentDateTime(value['finishedAt'])
}

/**
 * Renames a `current.json` that cannot be read to `current.broken-<time>.json` (the time without `:`, which Windows does
 * not take in a name), so that a person can look at it and the setup is free. Returns the new name; throws when the
 * rename fails.
 */
export function renameSvtTestProcessingAgentBrokenCurrentFile(resultsDir: string, now = new Date()): string {
    const name = `current.broken-${now.toISOString().replace(/[:.]/g, '-')}.json`
    renameSync(join(resultsDir, SVT_TEST_PROCESSING_AGENT_CURRENT_FILE), join(resultsDir, name))
    return name
}

/** What the agent finds of `result.json` in the output folder of a test. */
export type SvtTestProcessingAgentResultFileRead =
    | { kind: 'none' }
    | { kind: 'unreadable'; why: string }
    | { kind: 'outcome'; resultStatus: EpicSvtTestResultStatus; message: string | null; finishedAt: string | null }

/** Reads `result.json` of an output folder: the `resultStatus`, `message` and `finishedAt` that the tool wrote. */
export function readSvtTestProcessingAgentResultFile(outputDir: string): SvtTestProcessingAgentResultFileRead {
    let text: string
    try {
        text = readFileSync(join(outputDir, SVT_TEST_PROCESSING_AGENT_RESULT_FILE), 'utf8')
    }
    catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'none' } : { kind: 'unreadable', why: fileErrorText(error) }
    }
    let value: unknown
    try {
        value = JSON.parse(text)
    }
    catch {
        return { kind: 'unreadable', why: 'it is not JSON' }
    }
    if (!isRecord(value) || !isSvtTestProcessingAgentResultStatus(value['resultStatus'])) {
        return { kind: 'unreadable', why: 'it has no resultStatus that the agent knows' }
    }
    return {
        kind: 'outcome',
        resultStatus: value['resultStatus'],
        message: typeof value['message'] === 'string' ? value['message'] : null,
        finishedAt: isSvtTestProcessingAgentDateTime(value['finishedAt']) ? value['finishedAt'] : null,
    }
}
