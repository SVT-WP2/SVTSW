import { Logger } from '@nestjs/common'


/**
 * The text of an error for a log line or a reason. A rejection is not always an `Error`: the NestJS client of the DB
 * agent rejects with the error of a reply (`{ status: 'error', message }`, as a NestJS server sends it), whose `message`
 * is the text; another object is written as JSON, never as `[object Object]`.
 */
export function errorText(error: unknown): string {
    if (error instanceof Error) {
        return error.message
    }
    if (typeof error === 'object' && error !== null) {
        const message = (error as { message?: unknown }).message
        if (typeof message === 'string' && message.trim()) {
            return message
        }
        try {
            const json = JSON.stringify(error)
            if (json) {
                return json
            }
        }
        catch {
            // A cycle: fall through to String().
        }
    }
    return String(error)
}

/**
 * A wait that a stop can end early: the start of the agent waits for the broker this way, and a stop must not wait for
 * the next attempt.
 */
export class SvtTestProcessingAgentPause {

    private timer?: NodeJS.Timeout
    private wake?: () => void

    /** Waits `ms`, or less when {@link cancel} is called. */
    wait(ms: number): Promise<void> {
        this.cancel()
        return new Promise((resolve) => {
            this.wake = resolve
            this.timer = setTimeout(resolve, ms)
        })
    }

    cancel(): void {
        clearTimeout(this.timer)
        this.timer = undefined
        this.wake?.()
        this.wake = undefined
    }

}

/**
 * Runs `attempt` until it succeeds, every `everyMs`, and says so in the log. Returns `true` when it succeeded, `false`
 * when `isStopped()` became true first. It never throws: nothing that the broker does ends the agent.
 */
export async function keepTrying(
    what: string,
    attempt: () => Promise<void>,
    options: { logger: Logger; everyMs: number; isStopped: () => boolean; pause: SvtTestProcessingAgentPause },
): Promise<boolean> {
    for (let tries = 1; ; tries++) {
        if (options.isStopped()) {
            return false
        }
        try {
            await attempt()
            if (tries > 1) {
                options.logger.log(`${what}: done after ${tries} attempts`)
            }
            return true
        }
        catch (error) {
            options.logger.warn(`${what} failed (${errorText(error)}): trying again in ${options.everyMs / 1000} s`)
        }
        await options.pause.wait(options.everyMs)
    }
}
