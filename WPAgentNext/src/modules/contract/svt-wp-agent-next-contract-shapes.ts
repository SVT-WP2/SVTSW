import {
    EPIC_WP_AGENT_REPLY_CODE,
    EPIC_WP_AGENT_STATE_REQUIREMENTS,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentCommandParam,
    EpicWpAgentHint,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateAgent,
    EpicWpAgentStateAlignment,
    EpicWpAgentStateConnection,
    EpicWpAgentStateDb,
    EpicWpAgentStateDie,
    EpicWpAgentStateDiePosition,
    EpicWpAgentStateFacts,
    EpicWpAgentStateLastResult,
    EpicWpAgentStateMachine,
    EpicWpAgentStateOldAgent,
    EpicWpAgentStateOperation,
    EpicWpAgentStateOperationProgress,
    EpicWpAgentStateSession,
    EpicWpAgentStateSetup,
    EpicWpAgentStateSetupProbeCard,
    EpicWpAgentStateSetupWafer,
    EpicWpAgentStateTool,
    EpicWpAgentStateToolExit,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/**
 * The types of the contract (`svt-ts-types`: the state document, the command entry, the replies of the eight messages
 * and of the functions of #462), checked at run time: the keys and the types of their values. The specs of the agent and
 * of its mock check every reply and every state with them, so that a change of the types that the code missed fails a
 * test.
 *
 * Each shape is typed with the type it mirrors: a shape of an object lists every key of its type (a key that is added to
 * or removed from the type fails `npm run typecheck` here), and a value's shape must fit the type of its key. Only
 * `npm run typecheck` sees that, so this file is part of `src/` (the specs are not type-checked in CI).
 */
export type SvtWpAgentNextShape<T> = {
    /** The problems of a value at `path`; empty when it fits. */
    problems(value: unknown, path: string): string[]
    /** The key may be missing from its object. */
    readonly optional?: boolean
    /** Never set: it makes the shape of one type a different type from the shape of another. */
    readonly type?: T
}

/** The shape of each key of an object type: every key, also an optional one. */
export type SvtWpAgentNextFields<T> = { [K in keyof T]-?: SvtWpAgentNextShape<T[K]> }

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

function show(value: unknown): string {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text.length > 60 ? `${text.slice(0, 57)}...` : text
}

function simple<T>(what: string, fits: (value: unknown) => boolean): SvtWpAgentNextShape<T> {
    return { problems: (value, path) => fits(value) ? [] : [`${path} must be ${what}, not ${show(value)}`] }
}

export const shapeOfText = simple<string>('a text', (value) => typeof value === 'string')
export const shapeOfNumber = simple<number>('a number', (value) => typeof value === 'number' && Number.isFinite(value))
export const shapeOfInteger = simple<number>('an integer', (value) => Number.isInteger(value))
export const shapeOfBoolean = simple<boolean>('true or false', (value) => typeof value === 'boolean')
export const shapeOfDateTime = simple<string>('an ISO 8601 date-time in UTC', (value) => typeof value === 'string' && DATE_TIME.test(value))
export const shapeOfAnything: SvtWpAgentNextShape<unknown> = { problems: () => [] }

export function shapeOfOneOf<T extends string | number>(values: readonly T[]): SvtWpAgentNextShape<T> {
    return simple<T>(`one of ${values.join(', ')}`, (value) => (values as readonly unknown[]).includes(value))
}

export function shapeOfNullable<T>(shape: SvtWpAgentNextShape<T>): SvtWpAgentNextShape<T | null> {
    return { problems: (value, path) => value === null ? [] : shape.problems(value, path) }
}

export function shapeOfOptional<T>(shape: SvtWpAgentNextShape<T>): SvtWpAgentNextShape<T | undefined> {
    return {
        optional: true,
        problems: (value, path) => value === undefined ? [`${path} must not be undefined`] : shape.problems(value, path),
    }
}

export function shapeOfList<T>(item: SvtWpAgentNextShape<T>): SvtWpAgentNextShape<T[]> {
    return {
        problems: (value, path) => Array.isArray(value)
            ? value.flatMap((each, index) => item.problems(each, `${path}[${index}]`))
            : [`${path} must be a list, not ${show(value)}`],
    }
}

export function shapeOfRecord<T>(item: SvtWpAgentNextShape<T>): SvtWpAgentNextShape<Record<string, T>> {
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
export function shapeOfObject<T>(fields: SvtWpAgentNextFields<T>, ordered = false): SvtWpAgentNextShape<T> {
    const entries = Object.entries<SvtWpAgentNextShape<unknown>>(fields)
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

const agentShape = shapeOfObject<EpicWpAgentStateAgent>({ version: shapeOfText, startedAt: shapeOfDateTime, mock: shapeOfBoolean })
const dbShape = shapeOfObject<EpicWpAgentStateDb>({
    ok: shapeOfBoolean,
    lastError: shapeOfNullable(shapeOfText),
    checkedAt: shapeOfNullable(shapeOfDateTime),
})
const machineShape = shapeOfObject<EpicWpAgentStateMachine>({ id: shapeOfInteger, address: shapeOfText, port: shapeOfInteger })
const oldAgentShape = shapeOfObject<EpicWpAgentStateOldAgent>({ active: shapeOfBoolean, seenAt: shapeOfNullable(shapeOfDateTime) })
const toolExitShape = shapeOfObject<EpicWpAgentStateToolExit>({
    code: shapeOfNullable(shapeOfInteger),
    signal: shapeOfNullable(shapeOfText),
    at: shapeOfDateTime,
})
const toolShape = shapeOfObject<EpicWpAgentStateTool>({
    running: shapeOfBoolean,
    version: shapeOfNullable(shapeOfText),
    startedAt: shapeOfNullable(shapeOfDateTime),
    restarts: shapeOfInteger,
    lastExit: shapeOfNullable(toolExitShape),
})
const connectionShape = shapeOfObject<EpicWpAgentStateConnection>({
    connected: shapeOfBoolean,
    address: shapeOfNullable(shapeOfText),
    port: shapeOfNullable(shapeOfInteger),
    since: shapeOfNullable(shapeOfDateTime),
    addressChanged: shapeOfBoolean,
    lastError: shapeOfNullable(shapeOfText),
})
export const shapeOfSession = shapeOfObject<EpicWpAgentStateSession>({
    id: shapeOfInteger,
    userId: shapeOfInteger,
    userName: shapeOfNullable(shapeOfText),
    process: shapeOfText,
    openedAt: shapeOfDateTime,
})
const progressShape = shapeOfObject<EpicWpAgentStateOperationProgress>({
    step: shapeOfInteger,
    of: shapeOfInteger,
    what: shapeOfNullable(shapeOfText),
})
const operationShape = shapeOfObject<EpicWpAgentStateOperation>({
    requestId: shapeOfText,
    command: shapeOfText,
    userId: shapeOfNullable(shapeOfInteger),
    startedAt: shapeOfDateTime,
    progress: shapeOfNullable(progressShape),
})
const statusShape = shapeOfOneOf(Object.values(EpicWpAgentReplyStatus))
const lastResultShape = shapeOfObject<EpicWpAgentStateLastResult>({
    requestId: shapeOfText,
    command: shapeOfText,
    userId: shapeOfNullable(shapeOfInteger),
    status: statusShape,
    code: shapeOfInteger,
    message: shapeOfText,
    warnings: shapeOfList(shapeOfText),
    finishedAt: shapeOfDateTime,
})
const waferShape = shapeOfObject<EpicWpAgentStateSetupWafer>({
    id: shapeOfInteger,
    orientation: shapeOfNullable(shapeOfText),
    loadId: shapeOfNullable(shapeOfInteger),
})
const probeCardShape = shapeOfObject<EpicWpAgentStateSetupProbeCard>({ id: shapeOfInteger, orientation: shapeOfNullable(shapeOfText) })
export const shapeOfSetup = shapeOfObject<EpicWpAgentStateSetup>({
    wafer: shapeOfNullable(waferShape),
    probeCard: shapeOfNullable(probeCardShape),
})
const dieShape = shapeOfObject<EpicWpAgentStateDie>({ col: shapeOfInteger, row: shapeOfInteger })
export const shapeOfAlignment = shapeOfObject<EpicWpAgentStateAlignment>({
    loadId: shapeOfInteger,
    alignedAt: shapeOfDateTime,
    projectName: shapeOfText,
    alignmentProject: shapeOfText,
    die: dieShape,
    userId: shapeOfNullable(shapeOfInteger),
})
const diePositionShape = shapeOfObject<EpicWpAgentStateDiePosition>({ colIndex: shapeOfInteger, rowIndex: shapeOfInteger })
const factsShape = shapeOfObject<EpicWpAgentStateFacts>({
    readAt: shapeOfDateTime,
    after: shapeOfText,
    x: shapeOfNullable(shapeOfNumber),
    y: shapeOfNullable(shapeOfNumber),
    z: shapeOfNullable(shapeOfNumber),
    chuckZPositionState: shapeOfNullable(shapeOfText),
    currentWorkingArea: shapeOfNullable(shapeOfText),
    cameraMountPoint: shapeOfNullable(shapeOfText),
    waferMapDiePosition: shapeOfNullable(diePositionShape),
    dieIndex: shapeOfNullable(shapeOfInteger),
    totalDiesNumber: shapeOfNullable(shapeOfInteger),
    projectName: shapeOfNullable(shapeOfText),
    errors: shapeOfList(shapeOfText),
})
const hintShape = shapeOfOneOf(Object.values(EpicWpAgentHint))

/** The state document: every key, in the order of the contract. */
export const shapeOfState = shapeOfObject<EpicWpAgentState>({
    wpMachineName: shapeOfText,
    seq: shapeOfInteger,
    sentAt: shapeOfDateTime,
    agent: agentShape,
    db: dbShape,
    machine: shapeOfNullable(machineShape),
    oldAgent: oldAgentShape,
    tool: toolShape,
    connection: connectionShape,
    session: shapeOfNullable(shapeOfSession),
    operation: shapeOfNullable(operationShape),
    lastResult: shapeOfNullable(lastResultShape),
    setup: shapeOfNullable(shapeOfSetup),
    alignment: shapeOfNullable(shapeOfAlignment),
    facts: shapeOfNullable(factsShape),
    unmet: shapeOfList(shapeOfOneOf(EPIC_WP_AGENT_STATE_REQUIREMENTS)),
    hints: shapeOfList(hintShape),
}, true)

// THE COMMAND LIST

const paramShape = shapeOfObject<EpicWpAgentCommandParam>({
    type: shapeOfOneOf(['string', 'number', 'integer', 'boolean', 'object'] as const),
    required: shapeOfBoolean,
    default: shapeOfOptional(shapeOfAnything),
    choices: shapeOfOptional(shapeOfList(shapeOfAnything)),
    ignoreCase: shapeOfOptional(shapeOfBoolean),
    minimum: shapeOfOptional(shapeOfNumber),
    maximum: shapeOfOptional(shapeOfNumber),
    description: shapeOfOptional(shapeOfText),
})

/** One entry of the command list. */
export const shapeOfCommand = shapeOfObject<EpicWpAgentCommand>({
    name: shapeOfText,
    origin: shapeOfOneOf(['tool', 'agent'] as const),
    group: shapeOfText,
    summary: shapeOfText,
    level: shapeOfOneOf([SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer] as const),
    changesMachine: shapeOfBoolean,
    movesChuck: shapeOfBoolean,
    long: shapeOfBoolean,
    needsConnection: shapeOfBoolean,
    params: shapeOfRecord(paramShape),
    requires: shapeOfList(shapeOfOneOf(Object.values(EpicWpAgentRequirement))),
    hints: shapeOfList(hintShape),
})

// THE REPLIES

const sessionReplyShape = shapeOfObject<SvtWpAgentNextKafka.SessionReplyMessageData>({ session: shapeOfSession })
/** The reply of every function (#462). */
const functionReplyShape = shapeOfObject<SvtWpAgentNextKafka.FunctionReplyMessageData>({
    requestId: shapeOfText,
    result: shapeOfRecord(shapeOfAnything),
    warnings: shapeOfList(shapeOfText),
})

/** The `data` of a `Success` of each request type. */
export const SVT_WP_AGENT_NEXT_REPLY_DATA_SHAPES: Readonly<Record<string, SvtWpAgentNextShape<unknown>>> = {
    [SvtWpAgentNextKafka.MessageType.GetState]: shapeOfObject<SvtWpAgentNextKafka.GetStateReplyMessageData>({ state: shapeOfState }),
    [SvtWpAgentNextKafka.MessageType.GetCommands]: shapeOfObject<SvtWpAgentNextKafka.GetCommandsReplyMessageData>({
        toolVersion: shapeOfNullable(shapeOfText),
        commands: shapeOfList(shapeOfCommand),
    }),
    [SvtWpAgentNextKafka.MessageType.ExecuteCommand]: shapeOfObject<SvtWpAgentNextKafka.ExecuteCommandReplyMessageData>({
        requestId: shapeOfText,
        command: shapeOfText,
        result: shapeOfRecord(shapeOfAnything),
        warnings: shapeOfList(shapeOfText),
    }),
    [SvtWpAgentNextKafka.MessageType.OpenSession]: sessionReplyShape,
    [SvtWpAgentNextKafka.MessageType.CloseSession]: sessionReplyShape,
    [SvtWpAgentNextKafka.MessageType.TakeOverSession]: sessionReplyShape,
    [SvtWpAgentNextKafka.MessageType.SetLoadedWafer]: shapeOfObject<SvtWpAgentNextKafka.SetLoadedWaferReplyMessageData>({
        setup: shapeOfSetup,
        alignment: shapeOfNullable(shapeOfAlignment),
    }),
    [SvtWpAgentNextKafka.MessageType.SetInstalledProbeCard]: shapeOfObject<SvtWpAgentNextKafka.SetInstalledProbeCardReplyMessageData>({
        setup: shapeOfSetup,
    }),
    ...Object.fromEntries(SvtWpAgentNextKafka.FUNCTION_TYPES.map((type) => [type, functionReplyShape])),
}

/** The value of a state event. */
export const shapeOfStateEvent = shapeOfObject<{ type: SvtWpAgentNextKafka.EventType; data: SvtWpAgentNextKafka.WpMachineStateEventData }>({
    type: shapeOfOneOf(Object.values(SvtWpAgentNextKafka.EventType)),
    data: shapeOfObject<SvtWpAgentNextKafka.WpMachineStateEventData>({ state: shapeOfState }),
}, true)

/**
 * The problems of a reply to a request of `requestType` against the contract: the envelope (the four keys in their
 * order, `<type>Reply`, a status with its code, `data` null unless `Success`, an empty message on `Success`) and, on a
 * `Success`, the `data` of that type. Empty when it fits.
 */
export function svtWpAgentNextReplyProblems(requestType: string, reply: unknown): string[] {
    const envelope = shapeOfObject<SvtWpAgentNextKafka.ReplyMessage>({
        type: shapeOfText,
        status: statusShape,
        data: shapeOfNullable(shapeOfRecord(shapeOfAnything)),
        error: shapeOfObject<SvtWpAgentNextKafka.ReplyError>({ code: shapeOfInteger, message: shapeOfText }),
    }, true)
    const problems = envelope.problems(reply, 'reply')
    if (problems.length) {
        return problems
    }
    const { type, status, data, error } = reply as SvtWpAgentNextKafka.ReplyMessage
    if (type !== `${requestType}Reply`) {
        problems.push(`reply.type must be ${requestType}Reply, not ${type}`)
    }
    if (error.code !== EPIC_WP_AGENT_REPLY_CODE[status]) {
        problems.push(`reply.error.code must be ${EPIC_WP_AGENT_REPLY_CODE[status]} for ${status}, not ${error.code}`)
    }
    if (status !== EpicWpAgentReplyStatus.Success) {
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
    const dataShape = SVT_WP_AGENT_NEXT_REPLY_DATA_SHAPES[requestType]
    if (!dataShape) {
        problems.push(`${requestType} is not a request type of the contract`)
        return problems
    }
    return [...problems, ...dataShape.problems(data, 'reply.data')]
}
