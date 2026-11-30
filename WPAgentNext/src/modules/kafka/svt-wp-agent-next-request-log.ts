/**
 * The parts of the log line of a request. A log line never prints a raw value of a record: a type, a user or a
 * correlation id that is not a short text of safe characters becomes a fixed word, so that no value can write a line of
 * its own into the log.
 */

/** A message type that the log prints as it is: the names of the contract are letters and digits. */
const SAFE_TYPE = /^[A-Za-z0-9_.-]{1,100}$/

/** A correlation id that the log prints as it is: a UUID or another short id of safe characters. */
const SAFE_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,100}$/

/** A positive decimal integer of the range of `SvtUser.id`, as the header `svt_userId` must hold it. */
const USER_ID = /^[1-9][0-9]{0,9}$/
const MAX_USER_ID = 2147483647

/** The type of the log line: as it came when it is safe, else `<invalid type>`. */
export function typeForLog(type: string): string {
    return SAFE_TYPE.test(type) ? type : '<invalid type>'
}

/** The user of the log line: the id, `-` without the header, `invalid` for a header that is no user id. */
export function userForLog(userId: string | null | undefined): string {
    if (userId === undefined) {
        return '-'
    }
    return userId !== null && USER_ID.test(userId) && Number(userId) <= MAX_USER_ID ? userId : 'invalid'
}

/** ` [<correlation id>]` for a safe id, a fixed word for any other, nothing without the header. */
export function correlationForLog(correlationId: string | null): string {
    if (correlationId === null) {
        return ''
    }
    return SAFE_CORRELATION_ID.test(correlationId) ? ` [${correlationId}]` : ' [invalid correlation id]'
}
