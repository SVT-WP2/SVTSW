import { EpicSvtTestProcessingData, EpicSvtTestProcessingDut, EpicSvtTestResultStatus, EpicTestProcessingProgress } from 'svt-ts-types'

import { SvtTestProcessingAgentToolProgress, SvtTestProcessingAgentToolReply } from '../tool'

import {
    isSvtTestProcessingAgentResultStatus,
    svtTestProcessingAgentDateTimeOf,
    SvtTestProcessingAgentResultFileRead,
} from './svt-test-processing-agent-results-folder'
import { SVT_TEST_PROCESSING_AGENT_RUN_TEXT as TEXT } from './svt-test-processing-agent-run-texts'
import { SvtTestProcessingAgentOutcome } from './svt-test-processing-agent-run.models'


/** The longest `resultMessage` that the DB agent takes (`UpdateSvtTestFinish`, #473). */
export const SVT_TEST_PROCESSING_AGENT_MAX_RESULT_MESSAGE = 2000

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A result message cut to at most 2000 characters, as the DB agent counts them (UTF-16 code units, the `length` of a
 * JavaScript text), without leaving half of a character of two units at the end.
 */
export function cutSvtTestProcessingAgentResultMessage(message: string | null): string | null {
    return message === null ? null : cutText(message, SVT_TEST_PROCESSING_AGENT_MAX_RESULT_MESSAGE)
}

/** A text cut to at most `units` UTF-16 units, without half of a character of two units at its end. */
function cutText(text: string, units: number): string {
    if (text.length <= units) {
        return text
    }
    const cut = text.slice(0, Math.max(0, units))
    const last = cut.charCodeAt(cut.length - 1)
    return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/** The longest answer of the DB agent that the text of an outcome that could not be stored quotes. */
const MAX_REFUSAL = 300

/**
 * The outcome that the agent records instead of one that the DB agent refused (`BadRequest`): `ERROR`, now, with the
 * refusal, where the files are, and the refused outcome (`<status>: <message>`), cut so that the whole text stays within
 * 2000 characters.
 */
export function svtTestProcessingAgentOutcomeNotStored(
    testId: number,
    why: string,
    outputDir: string,
    refused: SvtTestProcessingAgentOutcome,
    now = new Date(),
): SvtTestProcessingAgentOutcome {
    const refusal = cutText(why, MAX_REFUSAL)
    const room = SVT_TEST_PROCESSING_AGENT_MAX_RESULT_MESSAGE - TEXT.outcomeNotStored(testId, refusal, outputDir, '').length
    const original = cutText(`${refused.resultStatus}${refused.message === null ? '' : `: ${refused.message}`}`, room)
    const message = TEXT.outcomeNotStored(testId, refusal, outputDir, original)
    return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, message, now.toISOString())
}

/** A NUL, which a PostgreSQL `text` cannot hold, and half of a character of two UTF-16 units, which is no character. */
const NUL = String.fromCharCode(0)
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

/**
 * A result message as the DB can store it: without NUL, with half of a character of two units replaced by U+FFFD, cut
 * to 2000 units.
 */
export function svtTestProcessingAgentResultMessageOf(message: string | null): string | null {
    return message === null ? null : cutSvtTestProcessingAgentResultMessage(message.replaceAll(NUL, '').replace(LONE_SURROGATE, '\ufffd'))
}

/** An outcome with `finishedAt` now; its message is made one that the DB can store. */
export function svtTestProcessingAgentOutcome(
    resultStatus: EpicSvtTestResultStatus,
    message: string | null,
    finishedAt = new Date().toISOString(),
): SvtTestProcessingAgentOutcome {
    return { resultStatus, message: svtTestProcessingAgentResultMessageOf(message), finishedAt }
}

/**
 * The outcome of the reply of `RunTest`, by the rule of the tool contract (D9):
 *
 * - `Success`: `data.resultStatus` and `data.message`, `finishedAt` of the data when it is a real date-time (else now).
 *   A `resultStatus` that the DB does not know is `ERROR`, the state of the setup unknown.
 * - `Error`: `ERROR`, `<code>: <message>` of the reply (the tool refused the request: nothing ran).
 */
export function svtTestProcessingAgentOutcomeOfReply(
    reply: SvtTestProcessingAgentToolReply,
    now = new Date(),
): SvtTestProcessingAgentOutcome {
    if (reply.status === 'Error') {
        const message = TEXT.errorReply(reply.error.code, reply.error.message)
        return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, message, now.toISOString())
    }
    const data = isRecord(reply.data) ? reply.data : {}
    const message = typeof data['message'] === 'string' ? data['message'] : null
    const finishedAt = svtTestProcessingAgentDateTimeOf(data['finishedAt'], now.toISOString())
    const resultStatus = data['resultStatus']
    if (!isSvtTestProcessingAgentResultStatus(resultStatus)) {
        const text = TEXT.unknownResultStatus(JSON.stringify(resultStatus) ?? 'none', message)
        return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, text, finishedAt)
    }
    return svtTestProcessingAgentOutcome(resultStatus, message, finishedAt)
}

/**
 * The outcome of a test that the agent left (the start with `current.json`): what `result.json` says when the tool
 * wrote it, else `ERROR`, the agent stopped and the state of the setup is unknown.
 */
export function svtTestProcessingAgentOutcomeOfResultFile(
    testId: number,
    read: SvtTestProcessingAgentResultFileRead,
    now = new Date(),
): SvtTestProcessingAgentOutcome {
    if (read.kind !== 'outcome') {
        return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, TEXT.agentStopped(testId), now.toISOString())
    }
    const finishedAt = svtTestProcessingAgentDateTimeOf(read.finishedAt, now.toISOString())
    return svtTestProcessingAgentOutcome(read.resultStatus, read.message, finishedAt)
}

/** `current.progress` for the `data` of a `progress` event, and the time it came; a key of the wrong type is `null`. */
export function svtTestProcessingAgentProgressOf(data: SvtTestProcessingAgentToolProgress, at: string): EpicTestProcessingProgress {
    const integer = (key: string) => Number.isInteger(data[key]) ? data[key] as number : null
    const percent = data['percent']
    return {
        step: integer('step'),
        totalSteps: integer('totalSteps'),
        percent: typeof percent === 'number' && Number.isFinite(percent) ? percent : null,
        message: typeof data['message'] === 'string' ? data['message'] : null,
        at,
    }
}

/**
 * The name of the device for the tool (`dut.name`, a text that is not empty): its serial number; a device without one
 * is `<entityName>-<id>`; a test whose device rows are missing (both null) is `test-<testId>-device`.
 */
export function svtTestProcessingAgentDutNameOf(dut: EpicSvtTestProcessingDut, testId: number): string {
    if (dut.serialNumber !== null && dut.serialNumber.trim() !== '') {
        return dut.serialNumber
    }
    if (dut.entityName !== null && dut.id !== null) {
        return `${dut.entityName}-${dut.id}`
    }
    return `test-${testId}-device`
}

/**
 * The `params` of `RunTest` (the tool contract, "RunTest"): the test type inside the tool, the two configuration bodies
 * as the text of the DB (never parsed: D8), the device, the output folder, and the ids that the tool copies into
 * `result.json`.
 */
export function svtTestProcessingAgentRunTestParams(
    data: EpicSvtTestProcessingData,
    outputDir: string,
    testSetupId: number,
    userId: number,
): Record<string, unknown> {
    return {
        testType: data.testType.familyTestType,
        testConfig: data.testTypeConfig.configBody,
        setupConfig: data.testSetupConfig.configBody,
        dut: {
            name: svtTestProcessingAgentDutNameOf(data.dut, data.test.id),
            entityName: data.dut.entityName,
            id: data.dut.id,
            type: data.dut.type,
        },
        outputDir,
        meta: {
            svtTestId: data.test.id,
            testSetupId,
            testTypeConfigId: data.testTypeConfig.id,
            testSetupConfigId: data.testSetupConfig.id,
            userId,
        },
    }
}

/**
 * The `entity` of a reply of `GetSvtTestProcessingData`, when it has every part and field that the agent reads; else
 * `null` (data that the agent cannot read).
 */
export function readSvtTestProcessingAgentProcessingData(data: unknown): EpicSvtTestProcessingData | null {
    const entity = isRecord(data) ? data['entity'] : null
    if (!isRecord(entity)) {
        return null
    }
    const { test, testTypeConfig, testType, testSetupConfig, testSetup, dut } = entity
    const integer = (value: unknown) => Number.isInteger(value)
    const textOrNull = (value: unknown) => typeof value === 'string' || value === null
    const fits = isRecord(test) && integer(test['id']) && textOrNull(test['startedAt']) && textOrNull(test['testResultStatus'])
        && isRecord(testTypeConfig) && integer(testTypeConfig['id']) && typeof testTypeConfig['configBody'] === 'string'
        && isRecord(testType) && typeof testType['name'] === 'string' && textOrNull(testType['family'])
        && textOrNull(testType['familyTestType'])
        && isRecord(testSetupConfig) && integer(testSetupConfig['id']) && typeof testSetupConfig['configBody'] === 'string'
        && isRecord(testSetup) && integer(testSetup['id'])
        && isRecord(dut) && textOrNull(dut['entityName']) && (integer(dut['id']) || dut['id'] === null)
        && textOrNull(dut['serialNumber']) && textOrNull(dut['type'])
    return fits ? entity as unknown as EpicSvtTestProcessingData : null
}
