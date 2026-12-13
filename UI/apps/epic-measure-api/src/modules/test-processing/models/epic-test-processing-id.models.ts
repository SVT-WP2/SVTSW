import { ArgumentMetadata, BadRequestException, Injectable, PipeTransform } from '@nestjs/common'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** What each id of a route of `/api/test-processing` names, for the text of its `400`. */
const ID_NAMES: Readonly<Record<string, string>> = {
    testSetupId: 'the id of a test setup',
    testId: 'the id of a test',
}

/** The `400` of an id of a route that is not an integer from 1 to 2147483647. */
export function epicTestProcessingIdMessage(name: string): string {
    return `${name} must be ${ID_NAMES[name] ?? 'an id'}: an integer from 1 to ${SvtTestProcessingAgentKafka.MAX_ID}`
}

/**
 * An id of a route of `/api/test-processing` (`:testSetupId`, `:testId`): an integer from 1 to 2147483647 (a PostgreSQL
 * `integer`, the rule of the agent); `400` for anything else. A text has decimal digits only. The global
 * `ValidationPipe` (`transform: true`) runs first and makes the text of a `number` param a number with `+value`, so the
 * pipe mostly gets a number: `NaN` (`abc`), a fraction, a zero, a negative or too large number is refused; a text that
 * `+value` reads as an integer in the range (`1e3`, `0x10`) passes as that integer, as on the other routes of the BFF
 * (`ParseIntPipe`).
 */
export function readEpicTestProcessingId(value: unknown, name: string): number {
    const id = typeof value === 'number'
        ? value
        : typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : 0
    if (!Number.isInteger(id) || id < 1 || id > SvtTestProcessingAgentKafka.MAX_ID) {
        throw new BadRequestException(epicTestProcessingIdMessage(name))
    }
    return id
}

/** `@Param('testId', EpicTestProcessingIdPipe)`: see `readEpicTestProcessingId`; the name of the param is in its `400`. */
@Injectable()
export class EpicTestProcessingIdPipe implements PipeTransform<unknown, number> {

    transform(value: unknown, metadata: ArgumentMetadata): number {
        return readEpicTestProcessingId(value, metadata.data ?? 'id')
    }

}
