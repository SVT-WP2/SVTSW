import {
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolExit,
    SvtWpAgentNextToolProgress,
    SvtWpAgentNextToolReady,
    SvtWpAgentNextToolReply,
    SvtWpAgentNextToolRequestOptions,
} from '../svt-wp-agent-next-tool.models'


/** One request that the fake tool process got: answer it with `reply`, or let the tool end. */
export type SvtWpAgentNextFakeToolRequest = {
    command: string
    params: Record<string, unknown>
    /** Answered or rejected. */
    settled: boolean
    reply(reply: SvtWpAgentNextToolReply): void
    progress(progress: SvtWpAgentNextToolProgress): void
}

/** How the fake answers a request at once; `undefined` leaves it waiting for {@link SvtWpAgentNextFakeToolRequest.reply}. */
export type SvtWpAgentNextFakeToolAnswer = (command: string, params: Record<string, unknown>) => SvtWpAgentNextToolReply | undefined

/** A `Success` reply of the tool. */
export function toolSuccess(data: Record<string, unknown> = {}): SvtWpAgentNextToolReply {
    return { status: 'Success', data }
}

/** An `Error` reply of the tool. */
export function toolError(code: number, message: string): SvtWpAgentNextToolReply {
    return { status: 'Error', error: { code, message } }
}

/**
 * A stand-in of `SvtWpAgentNextToolProcess` in memory, for the unit specs of the commands (#430): the members that the
 * pipeline uses (`running`, `startCount`, `stopping`, `request`, `terminate`, `start`, `onReady`). It records every
 * request; one is answered at once by {@link answer}, else it waits until the spec answers it. {@link end} is the end of
 * the tool: the requests that wait are rejected as the real client rejects them.
 */
export class SvtWpAgentNextFakeToolProcess {

    running = true
    startCount = 1
    /** The stop of the agent has begun (`SvtWpAgentNextToolProcess.stopping`). */
    stopping = false
    /** How often `terminate` was called. */
    terminated = 0
    /** `start` sends `ready` at once (in the next turn); false: the spec calls {@link ready}. */
    readyOnStart = true
    /** Answers a request at once; `undefined` (the default) leaves it waiting. */
    answer: SvtWpAgentNextFakeToolAnswer
    readonly requests: SvtWpAgentNextFakeToolRequest[] = []
    private readonly readyListeners = new Set<(ready: SvtWpAgentNextToolReady, start: number) => void>()
    private readonly rejects = new Map<SvtWpAgentNextFakeToolRequest, (error: SvtWpAgentNextToolEndedError) => void>()

    constructor() {
        this.answer = () => undefined
    }

    /** The commands of the requests, in order. */
    get commands(): string[] {
        return this.requests.map(({ command }) => command)
    }

    /** The requests that wait for their reply. */
    get waiting(): SvtWpAgentNextFakeToolRequest[] {
        return this.requests.filter(({ settled }) => !settled)
    }

    request(
        command: string,
        params: Record<string, unknown> = {},
        options: SvtWpAgentNextToolRequestOptions = {},
    ): Promise<SvtWpAgentNextToolReply> {
        if (!this.running) {
            return Promise.reject(new SvtWpAgentNextToolEndedError(command, null, 'The tool is not running'))
        }
        return new Promise((resolve, reject) => {
            const request: SvtWpAgentNextFakeToolRequest = {
                command,
                params: structuredClone(params),
                settled: false,
                reply: (reply) => {
                    if (!request.settled) {
                        request.settled = true
                        this.rejects.delete(request)
                        resolve(reply)
                    }
                },
                progress: (progress) => options.onProgress?.(progress),
            }
            this.rejects.set(request, (error) => {
                request.settled = true
                reject(error)
            })
            this.requests.push(request)
            const reply = this.answer(command, request.params)
            if (reply) {
                request.reply(reply)
            }
        })
    }

    /** The tool ends: it does not run, and every request that waits is rejected. */
    end(exit: SvtWpAgentNextToolExit = { code: null, signal: 'SIGKILL', at: new Date().toISOString() }): void {
        this.running = false
        for (const [request, reject] of [...this.rejects]) {
            this.rejects.delete(request)
            reject(new SvtWpAgentNextToolEndedError(request.command, exit, `The tool ended before the reply to ${request.command}`))
        }
    }

    terminate(): Promise<void> {
        this.terminated += 1
        if (this.running) {
            this.end({ code: null, signal: 'SIGTERM', at: new Date().toISOString() })
        }
        return Promise.resolve()
    }

    start(): void {
        if (this.running) {
            return
        }
        if (this.readyOnStart) {
            setImmediate(() => this.ready())
        }
    }

    /** The `ready` of a new run of the tool. */
    ready(version = '9.9.9'): void {
        this.running = true
        this.startCount += 1
        for (const listener of [...this.readyListeners]) {
            listener({ tool: 'fake-tool', version, contract: '0.1' }, this.startCount)
        }
    }

    onReady(listener: (ready: SvtWpAgentNextToolReady, start: number) => void): () => void {
        this.readyListeners.add(listener)
        return () => this.readyListeners.delete(listener)
    }

}
