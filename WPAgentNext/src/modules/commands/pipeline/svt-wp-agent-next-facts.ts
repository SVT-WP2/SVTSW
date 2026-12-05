import { EpicWpAgentStateDiePosition, EpicWpAgentStateFacts } from 'svt-ts-types'


function numberOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function integerOrNull(value: unknown): number | null {
    return Number.isInteger(value) ? value as number : null
}

function textOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

function diePositionOf(value: unknown): EpicWpAgentStateDiePosition | null {
    if (typeof value !== 'object' || value === null) {
        return null
    }
    const position = value as Record<string, unknown>
    const colIndex = integerOrNull(position['colIndex'])
    const rowIndex = integerOrNull(position['rowIndex'])
    return colIndex === null || rowIndex === null ? null : { colIndex, rowIndex }
}

/**
 * The copy of the machine facts (`facts` of the state) from the `data.facts` of a reply of the tool (`WPTool/README.md`,
 * "The machine facts in every reply"): the keys of the contract in its order, with the time of the read and the command
 * after which they were read. A fact that the tool did not give, or gave in another form, is `null`; `errors` keeps
 * the texts of the queries that failed.
 */
export function svtWpAgentNextFactsOf(facts: object, after: string, readAt = new Date()): EpicWpAgentStateFacts {
    const raw = facts as Record<string, unknown>
    const errors = Array.isArray(raw['errors']) ? raw['errors'].filter((error): error is string => typeof error === 'string') : []
    return {
        readAt: readAt.toISOString(),
        after,
        x: numberOrNull(raw['x']),
        y: numberOrNull(raw['y']),
        z: numberOrNull(raw['z']),
        chuckZPositionState: textOrNull(raw['chuckZPositionState']),
        currentWorkingArea: textOrNull(raw['currentWorkingArea']),
        cameraMountPoint: textOrNull(raw['cameraMountPoint']),
        waferMapDiePosition: diePositionOf(raw['waferMapDiePosition']),
        dieIndex: integerOrNull(raw['dieIndex']),
        totalDiesNumber: integerOrNull(raw['totalDiesNumber']),
        projectName: textOrNull(raw['projectName']),
        errors,
    }
}
