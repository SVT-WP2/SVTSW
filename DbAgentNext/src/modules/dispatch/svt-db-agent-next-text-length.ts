import { TransformFnParams } from 'class-transformer'
import { ValidateBy, ValidationOptions } from 'class-validator'


/**
 * The length of a text as PostgreSQL counts it in a `varchar(n)` column of a UTF-8 database: Unicode code points.
 * class-validator's `@Length` counts otherwise: it does not count U+FE0F and U+FE0E, so a text that `@Length`
 * accepts can be too long for its column.
 */
export function textLength(text: string): number {
    return [...text].length
}

/**
 * A `@Transform` of a DTO field that trims a string and leaves any other value as it is, for the type check that
 * follows. The check of the length then counts the trimmed text, and the agent stores it.
 */
export function trimmedText({ value }: TransformFnParams): unknown {
    return typeof value === 'string' ? value.trim() : value
}

/**
 * A `@Transform` of an optional DTO field that trims a string and turns an empty or a blank text into `null` ("not
 * set"); any other value stays as it is, for the type check that follows.
 */
export function trimmedTextOrNull({ value }: TransformFnParams): unknown {
    return typeof value === 'string' ? value.trim() || null : value
}

/** The reply text of a length check: `<path> must be <min> to <max> characters long`. */
export function textLengthMessage(path: string, min: number, max: number): string {
    return `${path} must be ${min} to ${max} characters long`
}

/** A string of `min` to `max` characters, counted by {@link textLength}. */
export function HasTextLength(min: number, max: number, options?: ValidationOptions): PropertyDecorator {
    return ValidateBy({
        name: 'hasTextLength',
        constraints: [min, max],
        validator: {
            validate: (value: unknown) => typeof value === 'string' && textLength(value) >= min && textLength(value) <= max,
            defaultMessage: (args) => textLengthMessage(args?.property ?? 'value', min, max),
        },
    }, options)
}

/** The reply text of the check of NUL: `<path> must not contain the character NUL (U+0000)`. */
export function textWithNulMessage(path: string): string {
    return `${path} must not contain the character NUL (U+0000)`
}

/**
 * A string without the character NUL (U+0000), which a PostgreSQL text cannot hold: PostgreSQL refuses it with
 * `22021`, which the dispatcher would answer `UnexpectedError`. Any other value passes, for the type check of the field.
 */
export function HasNoNulCharacter(options?: ValidationOptions): PropertyDecorator {
    return ValidateBy({
        name: 'hasNoNulCharacter',
        validator: {
            validate: (value: unknown) => typeof value !== 'string' || !value.includes('\u0000'),
            defaultMessage: (args) => textWithNulMessage(args?.property ?? 'value'),
        },
    }, options)
}
