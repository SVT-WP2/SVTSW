import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common'
import { EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH } from 'svt-ts-types'


export const EPIC_WP_AGENT_MACHINE_NAME_MESSAGE =
    `wpMachineName must be the name of a machine: 1 to ${EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH} characters after trimming`

/**
 * The machine of a route of `/api/wp-agent/machines/:wpMachineName`: the `name` of its record, URL-encoded by the
 * caller (Express decodes it). Trimmed; `400` when it is empty then, or longer than
 * `EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH`. The agent compares the name without case.
 */
export function readEpicWpAgentMachineName(value: unknown): string {
    const name = typeof value === 'string' ? value.trim() : ''
    if (!name.length || name.length > EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH) {
        throw new BadRequestException(EPIC_WP_AGENT_MACHINE_NAME_MESSAGE)
    }
    return name
}

/** The key of a machine in the BFF's memory: the name trimmed, in lower case, as the agent compares it. */
export function epicWpAgentMachineKey(wpMachineName: string): string {
    return wpMachineName.trim().toLowerCase()
}

/** `@Param('wpMachineName', EpicWpAgentMachineNamePipe)`: see `readEpicWpAgentMachineName`. */
@Injectable()
export class EpicWpAgentMachineNamePipe implements PipeTransform<unknown, string> {

    transform(value: unknown): string {
        return readEpicWpAgentMachineName(value)
    }

}
