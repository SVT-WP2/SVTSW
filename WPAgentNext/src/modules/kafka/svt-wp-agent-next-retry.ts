import { Logger } from '@nestjs/common'


/** The text of an error for a log line. */
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * A wait that a stop can end early: the start of the agent waits for the broker this way, and a stop must not wait for
 * the next attempt.
 */
export class SvtWpAgentNextPause {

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
    options: { logger: Logger; everyMs: number; isStopped: () => boolean; pause: SvtWpAgentNextPause },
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
