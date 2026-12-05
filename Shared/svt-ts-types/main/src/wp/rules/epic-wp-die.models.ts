/**
 * A die of the wafer map, as a WP project names it: its column and its row (`WaferProbeProject.alignmentDie`).
 */
export type EpicWpDie = {
    col: number
    row: number
}

/**
 * The text form of a die: `col,row`. Two integers in plain decimal form, each an optional `-` and 1 to 9 digits, with a
 * comma between them; spaces are allowed around the comma and around the whole text. `-1,1`, `12, -3` and ` 0,0 ` are
 * dies; `1.1`, `1;1`, `1,`, `a,b` and an empty text are not. Nine digits keep each value in the range of a PostgreSQL
 * `integer`. The one rule of the DB agent, the BFF, the form of the UI and the WP agent.
 */
export const EPIC_WP_DIE_PATTERN = /^ *(-?\d{1,9}) *, *(-?\d{1,9}) *$/

/** How a die is written, for a hint next to a field: `col,row, for example -1,1`. */
export const EPIC_WP_DIE_HINT = 'col,row, for example -1,1'

/** The end of the refusal of a text that is not a die: `<path> must be two integers "col,row", for example "-1,1"`. */
export const EPIC_WP_DIE_RULE_TEXT = 'must be two integers "col,row", for example "-1,1"'

/** Reads a text in the form `col,row` (see `EPIC_WP_DIE_PATTERN`): the die, or `null` when the text is not a die. */
export function parseEpicWpDie(text: string | null | undefined): EpicWpDie | null {
    if (typeof text !== 'string') {
        return null
    }
    const match = EPIC_WP_DIE_PATTERN.exec(text)
    if (!match) {
        return null
    }
    // `+ 0` turns `-0` into `0`.
    return { col: Number(match[1]) + 0, row: Number(match[2]) + 0 }
}

/** Writes a die as `col,row`, with no spaces: the form that the DB agent stores (`{ col: 12, row: -3 }` → `12,-3`). */
export function formatEpicWpDie(die: EpicWpDie): string {
    return `${die.col + 0},${die.row + 0}`
}

/** `true` when the text is a die (see `EPIC_WP_DIE_PATTERN`). */
export function isEpicWpDie(text: string | null | undefined): boolean {
    return parseEpicWpDie(text) !== null
}
