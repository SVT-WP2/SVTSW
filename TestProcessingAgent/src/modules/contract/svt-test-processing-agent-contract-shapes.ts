import {
    EPIC_TEST_PROCESSING_REPLY_CODE,
    EpicSvtTestResultStatus,
    EpicTestProcessingCurrentTest,
    EpicTestProcessingLastTest,
    EpicTestProcessingPhase,
    EpicTestProcessingProgress,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingState,
    EpicTestProcessingStateAgent,
    EpicTestProcessingStateDb,
    EpicTestProcessingStateSetup,
    EpicTestProcessingTool,
    EpicTestProcessingToolTestType,
} from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/**
 * The types of the contract (`svt-ts-types`: the state document and the replies of the three messages), checked at run
 * time: the keys and the types of their values, in the way of WPAgentNext (`src/modules/contract/`). The specs check
 * every reply and every state event with them, so that a change of the types that the code missed fails a test.
 *
 * Each shape is typed with the type it mirrors: a shape of an object lists every key of its type (a key that is added to
 * or removed from the type fails `npm run typecheck` here), and a value's shape must fit the type of its key. Only
 * `npm run typecheck` sees that, so this file is part of `src/` (the specs are not type-checked in CI).
 */
export type SvtTestProcessingAgentShape<T> = {
    /** The problems of a value at `path`; empty when it fits. */
    problems(value: unknown, path: string): string[]
    /** The key may be missing from its object. */
    readonly optional?: boolean
    /** Never set: it makes the shape of one type a different type from the shape of another. */
    readonly type?: T
}

/** The shape of each key of an object type: every key, also an optional one. */
export type SvtTestProcessingAgentFields<T> = { [K in keyof T]-?: SvtTestProcessingAgentShape<T[K]> }

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

function show(value: unknown): string {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text.length > 60 ? `${text.slice(0, 57)}...` : text
}

function simple<T>(what: string, fits: (value: unknown) => boolean): SvtTestProcessingAgentShape<T> {
    return { problems: (value, path) => fits(value) ? [] : [`${path} must be ${what}, not ${show(value)}`] }
}

export const shapeOfText = simple<string>('a text', (value) => typeof value === 'string')
export const shapeOfNumber = simple<number>('a number', (value) => typeof value === 'number' && Number.isFinite(value))
export const shapeOfInteger = simple<number>('an integer', (value) => Number.isInteger(value))
export const shapeOfBoolean = simple<boolean>('true or false', (value) => typeof value === 'boolean')
export const shapeOfDateTime = simple<string>('an ISO 8601 date-time in UTC', (value) => typeof value === 'string' && DATE_TIME.test(value))
export const shapeOfAnything: SvtTestProcessingAgentShape<unknown> = { problems: () => [] }

export function shapeOfOneOf<T extends string | number>(values: readonly T[]): SvtTestProcessingAgentShape<T> {
    return simple<T>(`one of ${values.join(', ')}`, (value) => (values as readonly unknown[]).includes(value))
}

export function shapeOfNullable<T>(shape: SvtTestProcessingAgentShape<T>): SvtTestProcessingAgentShape<T | null> {
    return { problems: (value, path) => value === null ? [] : shape.problems(value, path) }
}

export function shapeOfOptional<T>(shape: SvtTestProcessingAgentShape<T>): SvtTestProcessingAgentShape<T | undefined> {
    return {
        optional: true,
        problems: (value, path) => value === undefined ? [`${path} must not be undefined`] : shape.problems(value, path),
    }
}

export function shapeOfList<T>(item: SvtTestProcessingAgentShape<T>): SvtTestProcessingAgentShape<T[]> {
    return {
        problems: (value, path) => Array.isArray(value)
            ? value.flatMap((each, index) => item.problems(each, `${path}[${index}]`))
            : [`${path} must be a list, not ${show(value)}`],
    }
}

export function shapeOfRecord<T>(item: SvtTestProcessingAgentShape<T>): SvtTestProcessingAgentShape<Record<string, T>> {
    return {
        problems: (value, path) => isObject(value)
            ? Object.entries(value).flatMap(([key, each]) => item.problems(each, `${path}.${key}`))
            : [`${path} must be an object, not ${show(value)}`],
    }
}

/**
 * An object with exactly these keys (an optional key may be missing). `ordered`: its keys come in the order of the
 * fields, as the contract says for the reply envelope and the state document.
 */
export function shapeOfObject<T>(fields: SvtTestProcessingAgentFields<T>, ordered = false): SvtTestProcessingAgentShape<T> {
    const entries = Object.entries<SvtTestProcessingAgentShape<unknown>>(fields)
    return {
        problems: (value, path) => {
            if (!isObject(value)) {
                return [`${path} must be an object, not ${show(value)}`]
            }
            const problems: string[] = []
            const known = entries.map(([key]) => key)
            for (const key of Object.keys(value)) {
                if (!known.includes(key)) {
                    problems.push(`${path}.${key} is not a key of the contract`)
                }
            }
            for (const [key, shape] of entries) {
                if (!(key in value)) {
                    if (!shape.optional) {
                        problems.push(`${path}.${key} is missing`)
                    }
                    continue
                }
                problems.push(...shape.problems(value[key], `${path}.${key}`))
            }
            if (ordered && !problems.length && Object.keys(value).join() !== known.join()) {
                problems.push(`${path} must have its keys in the order ${known.join(', ')}, not ${Object.keys(value).join(', ')}`)
            }
            return problems
        },
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// THE STATE DOCUMENT

const agentShape = shapeOfObject<EpicTestProcessingStateAgent>({ version: shapeOfText, startedAt: shapeOfDateTime })
const dbShape = shapeOfObject<EpicTestProcessingStateDb>({
    reachable: shapeOfBoolean,
    checkedAt: shapeOfNullable(shapeOfDateTime),
    lastError: shapeOfNullable(shapeOfText),
})
const setupShape = shapeOfObject<EpicTestProcessingStateSetup>({
    found: shapeOfBoolean,
    name: shapeOfNullable(shapeOfText),
    generalLocation: shapeOfNullable(shapeOfText),
    readAt: shapeOfNullable(shapeOfDateTime),
})
const testTypeShape = shapeOfObject<EpicTestProcessingToolTestType>({
    name: shapeOfText,
    summary: shapeOfText,
    abortGraceSeconds: shapeOfNumber,
})
const toolShape = shapeOfObject<EpicTestProcessingTool>({
    family: shapeOfText,
    tool: shapeOfNullable(shapeOfText),
    version: shapeOfNullable(shapeOfText),
    ok: shapeOfBoolean,
    error: shapeOfNullable(shapeOfText),
    testTypes: shapeOfList(testTypeShape),
})
const phaseShape = shapeOfOneOf(Object.values(EpicTestProcessingPhase))
const progressShape = shapeOfObject<EpicTestProcessingProgress>({
    step: shapeOfNullable(shapeOfInteger),
    totalSteps: shapeOfNullable(shapeOfInteger),
    percent: shapeOfNullable(shapeOfNumber),
    message: shapeOfNullable(shapeOfText),
    at: shapeOfDateTime,
})
const currentShape = shapeOfObject<EpicTestProcessingCurrentTest>({
    testId: shapeOfInteger,
    userId: shapeOfInteger,
    family: shapeOfText,
    testType: shapeOfText,
    phase: phaseShape,
    acceptedAt: shapeOfDateTime,
    progress: shapeOfNullable(progressShape),
})
const lastShape = shapeOfObject<EpicTestProcessingLastTest>({
    testId: shapeOfInteger,
    resultStatus: shapeOfOneOf(Object.values(EpicSvtTestResultStatus)),
    message: shapeOfNullable(shapeOfText),
    finishedAt: shapeOfDateTime,
})

/** The state document: every key, in the order of the contract. */
export const shapeOfState = shapeOfObject<EpicTestProcessingState>({
    testSetupId: shapeOfInteger,
    seq: shapeOfInteger,
    sentAt: shapeOfDateTime,
    agent: agentShape,
    db: dbShape,
    setup: setupShape,
    tools: shapeOfList(toolShape),
    current: shapeOfNullable(currentShape),
    last: shapeOfNullable(lastShape),
}, true)

// THE REPLIES

const statusShape = shapeOfOneOf(Object.values(EpicTestProcessingReplyStatus))

/** The `data` of a `Success` of each request type. */
export const SVT_TEST_PROCESSING_AGENT_REPLY_DATA_SHAPES: Readonly<Record<string, SvtTestProcessingAgentShape<unknown>>> = {
    [SvtTestProcessingAgentKafka.MessageType.GetState]: shapeOfObject<SvtTestProcessingAgentKafka.GetStateReplyMessageData>({
        state: shapeOfState,
    }),
    [SvtTestProcessingAgentKafka.MessageType.StartTest]: shapeOfObject<SvtTestProcessingAgentKafka.StartTestReplyMessageData>({
        testId: shapeOfInteger,
        acceptedAt: shapeOfDateTime,
    }),
    [SvtTestProcessingAgentKafka.MessageType.AbortTest]: shapeOfObject<SvtTestProcessingAgentKafka.AbortTestReplyMessageData>({
        testId: shapeOfInteger,
        phase: phaseShape,
    }),
}

/** The value of a state event. */
export const shapeOfStateEvent = shapeOfObject<{
    type: SvtTestProcessingAgentKafka.EventType
    data: SvtTestProcessingAgentKafka.TestSetupStateEventData
}>({
    type: shapeOfOneOf(Object.values(SvtTestProcessingAgentKafka.EventType)),
    data: shapeOfObject<SvtTestProcessingAgentKafka.TestSetupStateEventData>({ state: shapeOfState }),
}, true)

/**
 * The problems of a reply to a request of `requestType` against the contract: the envelope (the four keys in their
 * order, `<type>Reply`, a status with its code, `data` null unless `Success`, an empty message on `Success`) and, on a
 * `Success`, the `data` of that type. Empty when it fits.
 */
export function svtTestProcessingAgentReplyProblems(requestType: string, reply: unknown): string[] {
    const envelope = shapeOfObject<SvtTestProcessingAgentKafka.ReplyMessage>({
        type: shapeOfText,
        status: statusShape,
        data: shapeOfNullable(shapeOfRecord(shapeOfAnything)),
        error: shapeOfObject<SvtTestProcessingAgentKafka.ReplyError>({ code: shapeOfInteger, message: shapeOfText }),
    }, true)
    const problems = envelope.problems(reply, 'reply')
    if (problems.length) {
        return problems
    }
    const { type, status, data, error } = reply as SvtTestProcessingAgentKafka.ReplyMessage
    if (type !== `${requestType}Reply`) {
        problems.push(`reply.type must be ${requestType}Reply, not ${type}`)
    }
    if (error.code !== EPIC_TEST_PROCESSING_REPLY_CODE[status]) {
        problems.push(`reply.error.code must be ${EPIC_TEST_PROCESSING_REPLY_CODE[status]} for ${status}, not ${error.code}`)
    }
    if (status !== EpicTestProcessingReplyStatus.Success) {
        if (data !== null) {
            problems.push(`reply.data must be null for ${status}`)
        }
        if (!error.message) {
            problems.push(`reply.error.message must say why for ${status}`)
        }
        return problems
    }
    if (error.message !== '') {
        problems.push('reply.error.message must be empty for Success')
    }
    const dataShape = SVT_TEST_PROCESSING_AGENT_REPLY_DATA_SHAPES[requestType]
    if (!dataShape) {
        problems.push(`${requestType} is not a request type of the contract`)
        return problems
    }
    return [...problems, ...dataShape.problems(data, 'reply.data')]
}
