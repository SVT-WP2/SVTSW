import { EpicUserRole, EpicWpAgentCommandLevel, EpicWpAgentCommandParam, EpicWpAgentCommandParamType } from 'svt-ts-types'


/**
 * One command of `wptool describe` (`WPTool/wptool/modes/describe.py`): the keys of the tool contract, and those that
 * the WP tool adds (`kind`, `movesChuck`, `long`, `needsConnection`). A parameter has the shape of the command list's
 * parameter.
 */
export type SvtWpAgentNextToolCommand = {
    name: string
    summary: string
    level: EpicWpAgentCommandLevel
    changesMachine: boolean
    /** The WP tool declares no context (D10 of the tool plan): always empty. */
    context: unknown[]
    params: Record<string, EpicWpAgentCommandParam>
    /** `MACHINE` or `OFFLINE`. */
    kind: string
    movesChuck: boolean
    long: boolean
    needsConnection: boolean
}

/** The output of `wptool describe`: one JSON object. */
export type SvtWpAgentNextToolDescribe = {
    tool: string
    version: string
    contract: string
    commands: SvtWpAgentNextToolCommand[]
}

const LEVELS: readonly string[] = [EpicUserRole.User, EpicUserRole.Expert, EpicUserRole.Developer]
const PARAM_TYPES: readonly EpicWpAgentCommandParamType[] = ['string', 'number', 'integer', 'boolean', 'object']

/**
 * Reads a `describe` document (parsed JSON): the copy of the mock (`mock/data/wptool-describe.json`), or the output of
 * the tool at run time (#429). Throws an `Error` that names the first key that is wrong; a key that the agent does not
 * use is kept as it is.
 */
export function readSvtWpAgentNextToolDescribe(value: unknown): SvtWpAgentNextToolDescribe {
    const document = record(value, 'describe')
    const commands = document['commands']
    if (!Array.isArray(commands)) {
        throw new Error('describe.commands must be a list')
    }
    return {
        tool: text(document['tool'], 'describe.tool'),
        version: text(document['version'], 'describe.version'),
        contract: text(document['contract'], 'describe.contract'),
        commands: commands.map((command, index) => readCommand(command, `describe.commands[${index}]`)),
    }
}

function readCommand(value: unknown, path: string): SvtWpAgentNextToolCommand {
    const command = record(value, path)
    const name = text(command['name'], `${path}.name`)
    const level = text(command['level'], `${path}.level`)
    if (!LEVELS.includes(level)) {
        throw new Error(`${path}.level of ${name} must be User, Expert or Developer, not ${level}`)
    }
    const params = record(command['params'], `${path}.params`)
    return {
        name,
        summary: text(command['summary'], `${path}.summary`),
        level: level as EpicWpAgentCommandLevel,
        changesMachine: flag(command['changesMachine'], `${path}.changesMachine`),
        context: Array.isArray(command['context']) ? [...command['context'] as unknown[]] : [],
        params: Object.fromEntries(Object.entries(params).map(([key, param]) => [key, readParam(param, `${path}.params.${key}`)])),
        kind: text(command['kind'], `${path}.kind`),
        movesChuck: flag(command['movesChuck'], `${path}.movesChuck`),
        long: flag(command['long'], `${path}.long`),
        needsConnection: flag(command['needsConnection'], `${path}.needsConnection`),
    }
}

function readParam(value: unknown, path: string): EpicWpAgentCommandParam {
    const param = record(value, path)
    const type = text(param['type'], `${path}.type`)
    if (!(PARAM_TYPES as readonly string[]).includes(type)) {
        throw new Error(`${path}.type must be one of ${PARAM_TYPES.join(', ')}, not ${type}`)
    }
    const out: EpicWpAgentCommandParam = {
        type: type as EpicWpAgentCommandParamType,
        required: flag(param['required'], `${path}.required`),
    }
    if ('default' in param) {
        out.default = structuredClone(param['default'])
    }
    if ('choices' in param) {
        if (!Array.isArray(param['choices'])) {
            throw new Error(`${path}.choices must be a list`)
        }
        out.choices = structuredClone(param['choices'] as unknown[])
    }
    if ('ignoreCase' in param) {
        out.ignoreCase = flag(param['ignoreCase'], `${path}.ignoreCase`)
    }
    if ('minimum' in param) {
        out.minimum = number(param['minimum'], `${path}.minimum`)
    }
    if ('maximum' in param) {
        out.maximum = number(param['maximum'], `${path}.maximum`)
    }
    if ('description' in param) {
        out.description = text(param['description'], `${path}.description`)
    }
    return out
}

function record(value: unknown, path: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${path} must be an object`)
    }
    return value as Record<string, unknown>
}

function text(value: unknown, path: string): string {
    if (typeof value !== 'string') {
        throw new Error(`${path} must be a text`)
    }
    return value
}

function flag(value: unknown, path: string): boolean {
    if (typeof value !== 'boolean') {
        throw new Error(`${path} must be true or false`)
    }
    return value
}

function number(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${path} must be a number`)
    }
    return value
}
