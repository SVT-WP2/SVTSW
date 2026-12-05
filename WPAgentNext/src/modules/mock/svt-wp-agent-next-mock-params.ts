import { EpicWpAgentCommandParam } from 'svt-ts-types'


/** The error codes of the tool (`WPTool/wptool/replies.py`). */
export type SvtWpAgentNextMockToolCode = 400 | 404 | 409 | 500 | 503

export const SVT_WP_AGENT_NEXT_MOCK_TOOL_CODES: readonly SvtWpAgentNextMockToolCode[] = [400, 404, 409, 500, 503]

/** A refusal or a failure of the simulated tool, with its code: it becomes an `Error` reply of the tool. */
export class SvtWpAgentNextMockToolError extends Error {

    constructor(readonly code: SvtWpAgentNextMockToolCode, message: string) {
        super(message)
        this.name = 'SvtWpAgentNextMockToolError'
    }

}

export function badRequest(message: string): SvtWpAgentNextMockToolError {
    return new SvtWpAgentNextMockToolError(400, message)
}

/** Accepted and ignored in every request of the tool (D13 of the tool plan). */
const IGNORED_KEYS = ['user', 'waferAgentName']

const TRUE = ['true', '1', 'yes']
const FALSE = ['false', '0', 'no']
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
const WHOLE = /^[+-]?\d+$/

class WrongType extends Error {
}

/**
 * The check and conversion of the parameters of a command against its schema, with the tool's texts
 * (`WPTool/wptool/params.py`): an unknown key, a missing required parameter, a wrong type, a value that is not one of
 * the choices, a value out of its limits (all `400`). Returns every parameter of the schema: the converted value, else
 * its default, else `null`. `sentioText`: the parameters that go to SENTIO as text (no line break, no control
 * character, no comma).
 */
export function checkSvtWpAgentNextMockParams(
    command: string,
    schema: Readonly<Record<string, EpicWpAgentCommandParam>>,
    params: Readonly<Record<string, unknown>>,
    sentioText: readonly string[] = [],
): Record<string, unknown> {
    const given = Object.fromEntries(Object.entries(params).filter(([key]) => !IGNORED_KEYS.includes(key)))
    for (const key of Object.keys(given)) {
        if (!(key in schema)) {
            throw badRequest(`Unknown parameter '${key}' for ${command}`)
        }
    }
    const out: Record<string, unknown> = {}
    for (const [name, param] of Object.entries(schema)) {
        const value = given[name]
        if (value === null || value === undefined) {
            if (param.required) {
                throw badRequest(`Missing required parameter '${name}' for ${command}`)
            }
            out[name] = param.default ?? null
            continue
        }
        out[name] = checkValue(name, param, value, sentioText.includes(name))
    }
    return out
}

function checkValue(name: string, param: EpicWpAgentCommandParam, value: unknown, sentioText: boolean): unknown {
    let converted: unknown
    try {
        converted = convert(param.type, value)
    }
    catch (error) {
        if (error instanceof WrongType) {
            throw badRequest(`Invalid type for '${name}': expected ${param.type}`)
        }
        throw error
    }
    if (param.choices !== undefined) {
        converted = choose(name, param, converted)
    }
    if (typeof converted === 'number') {
        if (param.minimum !== undefined && converted < param.minimum) {
            throw badRequest(`Invalid value for '${name}': ${show(converted)} is below the minimum ${show(param.minimum)}`)
        }
        if (param.maximum !== undefined && converted > param.maximum) {
            throw badRequest(`Invalid value for '${name}': ${show(converted)} is above the maximum ${show(param.maximum)}`)
        }
    }
    if (sentioText && typeof converted === 'string') {
        checkSvtWpAgentNextMockSentioText(name, converted)
    }
    return converted
}

/** A text that goes to SENTIO as one argument: no line break, no other control character, no comma (#409 of the tool). */
export function checkSvtWpAgentNextMockSentioText(name: string, value: string): void {
    for (const char of value) {
        const code = char.charCodeAt(0)
        let what: string | null = null
        if (char === '\r' || char === '\n') {
            what = 'a line break'
        }
        else if (code < 0x20 || code === 0x7f) {
            what = `the control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`
        }
        else if (char === ',') {
            what = 'a comma (SENTIO\'s separator of arguments)'
        }
        if (what) {
            throw badRequest(`Invalid value for '${name}': ${what} cannot be sent to SENTIO`)
        }
    }
}

function convert(type: string, value: unknown): unknown {
    switch (type) {
        case 'number':
            return toNumber(value)
        case 'integer':
            return toInteger(value)
        case 'boolean':
            return toBoolean(value)
        case 'string':
            return toText(value)
        case 'object':
            return toObject(value)
        default:
            throw new WrongType()
    }
}

function toNumber(value: unknown): number {
    let number: number
    if (typeof value === 'number') {
        number = value
    }
    else if (typeof value === 'string' && DECIMAL.test(value.trim())) {
        number = Number(value.trim())
    }
    else {
        throw new WrongType()
    }
    if (!Number.isFinite(number)) {
        throw new WrongType()
    }
    return number
}

function toInteger(value: unknown): number {
    if (typeof value === 'number') {
        return whole(value)
    }
    if (typeof value === 'string') {
        const text = value.trim()
        if (WHOLE.test(text)) {
            return Number(text)
        }
        if (DECIMAL.test(text)) {
            return whole(Number(text))
        }
    }
    throw new WrongType()
}

function whole(number: number): number {
    if (!Number.isFinite(number) || !Number.isInteger(number)) {
        throw new WrongType()
    }
    return number
}

function toBoolean(value: unknown): boolean {
    if (typeof value === 'boolean') {
        return value
    }
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase()
        if (TRUE.includes(text)) {
            return true
        }
        if (FALSE.includes(text)) {
            return false
        }
    }
    throw new WrongType()
}

function toText(value: unknown): string {
    if (typeof value === 'string') {
        return value
    }
    if (typeof value === 'number') {
        return String(value)
    }
    throw new WrongType()
}

function toObject(value: unknown): Record<string, unknown> {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>
    }
    if (typeof value === 'string') {
        try {
            const loaded: unknown = JSON.parse(value)
            if (typeof loaded === 'object' && loaded !== null && !Array.isArray(loaded)) {
                return loaded as Record<string, unknown>
            }
        }
        catch {
            // not JSON: the wrong type below
        }
    }
    throw new WrongType()
}

/** The value of the list of choices that `value` names; with `ignoreCase`, in the form of the list. */
function choose(name: string, param: EpicWpAgentCommandParam, value: unknown): unknown {
    const choices = param.choices ?? []
    for (const choice of choices) {
        if (value === choice) {
            return choice
        }
        if (param.ignoreCase && typeof value === 'string' && typeof choice === 'string' && value.toLowerCase() === choice.toLowerCase()) {
            return choice
        }
    }
    throw badRequest(`Invalid value for '${name}': ${show(value)} (allowed: ${choices.map(show).join(', ')})`)
}

/** A value for a message, as the tool shows it: 5.0 as 5, a boolean as `True` or `False`. */
export function show(value: unknown): string {
    if (typeof value === 'boolean') {
        return value ? 'True' : 'False'
    }
    if (typeof value === 'string' || typeof value === 'number') {
        return String(value)
    }
    return JSON.stringify(value)
}
