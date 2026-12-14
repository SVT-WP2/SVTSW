import {
    EPIC_SUPERVISOR_REPLY_CODE,
    EpicSupervisorReplyStatus,
    EpicSupervisorSetup,
    EpicSupervisorSetupAgent,
    EpicSupervisorSetupHold,
    EpicSupervisorSetupPhase,
    EpicSupervisorState,
    EpicSupervisorStateDb,
    EpicSupervisorStateQueue,
    EpicSupervisorStateSupervisor,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
} from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'


/**
 * The types of the contract (`svt-ts-types`: the state document and the replies of the three messages), checked at run
 * time: the keys and the types of their values, in the way of the agent of a test setup (`src/modules/contract/`). The
 * specs check every reply and every state event with them, so that a change of the types that the code missed fails a
 * test.
 *
 * Each shape is typed with the type it mirrors: a shape of an object lists every key of its type (a key that is added to
 * or removed from the type fails `npm run typecheck` here), and a value's shape must fit the type of its key. Only
 * `npm run typecheck` sees that, so this file is part of `src/` (the specs are not type-checked in CI).
 */
export type SvtSupervisorShape<T> = {
    /** The problems of a value at `path`; empty when it fits. */
    problems(value: unknown, path: string): string[]
    /** The key may be missing from its object. */
    readonly optional?: boolean
    /** Never set: it makes the shape of one type a different type from the shape of another. */
    readonly type?: T
}

/** The shape of each key of an object type: every key, also an optional one. */
export type SvtSupervisorFields<T> = { [K in keyof T]-?: SvtSupervisorShape<T[K]> }

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

function show(value: unknown): string {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text.length > 60 ? `${text.slice(0, 57)}...` : text
}

function simple<T>(what: string, fits: (value: unknown) => boolean): SvtSupervisorShape<T> {
    return { problems: (value, path) => fits(value) ? [] : [`${path} must be ${what}, not ${show(value)}`] }
}

export const shapeOfText = simple<string>('a text', (value) => typeof value === 'string')
export const shapeOfNumber = simple<number>('a number', (value) => typeof value === 'number' && Number.isFinite(value))
export const shapeOfInteger = simple<number>('an integer', (value) => Number.isInteger(value))
export const shapeOfBoolean = simple<boolean>('true or false', (value) => typeof value === 'boolean')
export const shapeOfDateTime = simple<string>('an ISO 8601 date-time in UTC', (value) => typeof value === 'string' && DATE_TIME.test(value))
export const shapeOfAnything: SvtSupervisorShape<unknown> = { problems: () => [] }

export function shapeOfOneOf<T extends string | number>(values: readonly T[]): SvtSupervisorShape<T> {
    return simple<T>(`one of ${values.join(', ')}`, (value) => (values as readonly unknown[]).includes(value))
}

export function shapeOfNullable<T>(shape: SvtSupervisorShape<T>): SvtSupervisorShape<T | null> {
    return { problems: (value, path) => value === null ? [] : shape.problems(value, path) }
}

export function shapeOfOptional<T>(shape: SvtSupervisorShape<T>): SvtSupervisorShape<T | undefined> {
    return {
        optional: true,
        problems: (value, path) => value === undefined ? [`${path} must not be undefined`] : shape.problems(value, path),
    }
}

export function shapeOfList<T>(item: SvtSupervisorShape<T>): SvtSupervisorShape<T[]> {
    return {
        problems: (value, path) => Array.isArray(value)
            ? value.flatMap((each, index) => item.problems(each, `${path}[${index}]`))
            : [`${path} must be a list, not ${show(value)}`],
    }
}

export function shapeOfRecord<T>(item: SvtSupervisorShape<T>): SvtSupervisorShape<Record<string, T>> {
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
export function shapeOfObject<T>(fields: SvtSupervisorFields<T>, ordered = false): SvtSupervisorShape<T> {
    const entries = Object.entries<SvtSupervisorShape<unknown>>(fields)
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

const supervisorShape = shapeOfObject<EpicSupervisorStateSupervisor>({ version: shapeOfText, startedAt: shapeOfDateTime })
const dbShape = shapeOfObject<EpicSupervisorStateDb>({
    reachable: shapeOfBoolean,
    checkedAt: shapeOfNullable(shapeOfDateTime),
    lastError: shapeOfNullable(shapeOfText),
})
const queueShape = shapeOfObject<EpicSupervisorStateQueue>({
    readAt: shapeOfNullable(shapeOfDateTime),
    waiting: shapeOfInteger,
})
const agentShape = shapeOfObject<EpicSupervisorSetupAgent>({
    seen: shapeOfBoolean,
    online: shapeOfBoolean,
    lastSeenAt: shapeOfNullable(shapeOfDateTime),
})
const holdShape = shapeOfObject<EpicSupervisorSetupHold>({ reason: shapeOfText, since: shapeOfDateTime })

/** One setup of the state, its keys in the order of the contract. */
export const shapeOfSetup = shapeOfObject<EpicSupervisorSetup>({
    testSetupId: shapeOfInteger,
    agent: agentShape,
    phase: shapeOfOneOf(Object.values(EpicSupervisorSetupPhase)),
    testId: shapeOfNullable(shapeOfInteger),
    waiting: shapeOfInteger,
    next: shapeOfList(shapeOfInteger),
    hold: shapeOfNullable(holdShape),
}, true)

/** The state document: every key, in the order of the contract. */
export const shapeOfState = shapeOfObject<EpicSupervisorState>({
    seq: shapeOfInteger,
    sentAt: shapeOfDateTime,
    supervisor: supervisorShape,
    db: dbShape,
    queue: queueShape,
    setups: shapeOfList(shapeOfSetup),
}, true)

// THE REPLIES

const statusShape = shapeOfOneOf(Object.values(EpicSupervisorReplyStatus))

/** One item of the reply of `RunTests` or `CancelTests`, its keys in the order of the contract. */
export const shapeOfTestResult = shapeOfObject<EpicSupervisorTestResult>({
    testId: shapeOfInteger,
    outcome: shapeOfOneOf(Object.values(EpicSupervisorTestOutcome)),
    testSetupId: shapeOfNullable(shapeOfInteger),
    message: shapeOfNullable(shapeOfText),
}, true)

/** The `data` of a `Success` of each request type. */
export const SVT_SUPERVISOR_REPLY_DATA_SHAPES: Readonly<Record<string, SvtSupervisorShape<unknown>>> = {
    [SvtSupervisorKafka.MessageType.GetState]: shapeOfObject<SvtSupervisorKafka.GetStateReplyMessageData>({
        state: shapeOfState,
    }),
    [SvtSupervisorKafka.MessageType.RunTests]: shapeOfObject<SvtSupervisorKafka.RunTestsReplyMessageData>({
        items: shapeOfList(shapeOfTestResult),
    }),
    [SvtSupervisorKafka.MessageType.CancelTests]: shapeOfObject<SvtSupervisorKafka.CancelTestsReplyMessageData>({
        items: shapeOfList(shapeOfTestResult),
    }),
}

/** The value of a state event. */
export const shapeOfStateEvent = shapeOfObject<{
    type: SvtSupervisorKafka.EventType
    data: SvtSupervisorKafka.SupervisorStateEventData
}>({
    type: shapeOfOneOf(Object.values(SvtSupervisorKafka.EventType)),
    data: shapeOfObject<SvtSupervisorKafka.SupervisorStateEventData>({ state: shapeOfState }),
}, true)

/**
 * The problems of a reply to a request of `requestType` against the contract: the envelope (the four keys in their
 * order, `<type>Reply`, a status with its code, `data` null unless `Success`, an empty message on `Success`) and, on a
 * `Success`, the `data` of that type. Empty when it fits.
 */
export function svtSupervisorReplyProblems(requestType: string, reply: unknown): string[] {
    const envelope = shapeOfObject<SvtSupervisorKafka.ReplyMessage>({
        type: shapeOfText,
        status: statusShape,
        data: shapeOfNullable(shapeOfRecord(shapeOfAnything)),
        error: shapeOfObject<SvtSupervisorKafka.ReplyError>({ code: shapeOfInteger, message: shapeOfText }),
    }, true)
    const problems = envelope.problems(reply, 'reply')
    if (problems.length) {
        return problems
    }
    const { type, status, data, error } = reply as SvtSupervisorKafka.ReplyMessage
    if (type !== `${requestType}Reply`) {
        problems.push(`reply.type must be ${requestType}Reply, not ${type}`)
    }
    if (error.code !== EPIC_SUPERVISOR_REPLY_CODE[status]) {
        problems.push(`reply.error.code must be ${EPIC_SUPERVISOR_REPLY_CODE[status]} for ${status}, not ${error.code}`)
    }
    if (status !== EpicSupervisorReplyStatus.Success) {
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
    const dataShape = SVT_SUPERVISOR_REPLY_DATA_SHAPES[requestType]
    if (!dataShape) {
        problems.push(`${requestType} is not a request type of the contract`)
        return problems
    }
    return [...problems, ...dataShape.problems(data, 'reply.data')]
}
