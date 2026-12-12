/** The levels of the tool's log (`wptool --log-level`). */
export const SVT_WP_AGENT_NEXT_TOOL_LOG_LEVELS: readonly string[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']

/** The program of the tool when `SVT_WP_AGENT_NEXT_TOOL_COMMAND` is not set: the tool installed in the Python of the path. */
export const SVT_WP_AGENT_NEXT_DEFAULT_TOOL_COMMAND: readonly string[] = ['python3', '-m', 'wptool']

const LIST_EXAMPLE = 'for example ["python", "-m", "wptool"]'

/**
 * The words of `SVT_WP_AGENT_NEXT_TOOL_COMMAND`: a value that starts with `[` is a JSON list of texts whose first one
 * is not empty; any other value is split at spaces. A blank or absent value gives the default. Throws an `Error` that
 * says what is wrong.
 */
export function svtWpAgentNextToolCommandWords(value: unknown): string[] {
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
        return [...SVT_WP_AGENT_NEXT_DEFAULT_TOOL_COMMAND]
    }
    if (typeof value !== 'string') {
        throw new Error('must be a text')
    }
    const text = value.trim()
    if (!text.startsWith('[')) {
        return text.split(/\s+/)
    }
    let words: unknown
    try {
        words = JSON.parse(text)
    }
    catch {
        throw new Error(`starts with [ but is not a JSON list of texts, ${LIST_EXAMPLE}`)
    }
    if (!Array.isArray(words) || words.length === 0 || !words.every((word) => typeof word === 'string')) {
        throw new Error(`must be a JSON list of texts that is not empty, ${LIST_EXAMPLE}`)
    }
    if ((words[0] as string).trim() === '') {
        throw new Error('must name a program as its first word')
    }
    return words as string[]
}

/** Why a value of `SVT_WP_AGENT_NEXT_TOOL_COMMAND` is wrong, or `null` when it is right. */
export function svtWpAgentNextToolCommandProblem(value: unknown): string | null {
    try {
        svtWpAgentNextToolCommandWords(value)
        return null
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error)
    }
}
