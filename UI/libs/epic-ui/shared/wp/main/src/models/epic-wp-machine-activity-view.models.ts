import { SvtAuthUser, EpicWpAgentReplyStatus, EpicWpAgentState } from 'svt-ts-types'

import { EpicWpMachineAgentView } from './epic-wp-machine-agent-view.models'
import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import Agent = EpicWpMachineAgent
import View = EpicWpMachineAgentView


/**
 * What the activity panel of the page of one WP machine shows (#437): the command that runs now (from `operation` of
 * the state, whoever sent it), then the commands of this visit, the newest first: those that this page sent and the
 * results of other users' commands (`lastResult`). Pure functions, each with a test.
 */
export namespace EpicWpMachineActivityView {

    export const TEXT = {
        you: 'you',
        user: (id: number) => `user ${id}`,
        userNamed: (name: string, id: number) => `${name} (user ${id})`,
        nobody: 'a request without a user',
        since: (time: string) => `since ${time}`,
        sent: 'sent: waiting for the answer of the agent',
        pending: 'still running: the result comes with the state',
        unknown: Agent.TEXT.resultNotKnown,
        failed: 'failed',
        empty: 'No command was sent or ended while this page is open',
        function: 'function',
    } as const

    /** The command that runs now. */
    export type RunningRow = {
        requestId: string
        command: string
        /** Who sent it: "you", the name of the session's owner, or `user <id>`. */
        who: string
        /** "since <time>". */
        since: string
        /** "step <n> of <m>: <what>", or `null`. */
        progress: string | null
        /** The progress in percent (step of all), or `null` without a progress. */
        percent: number | null
        /** This page sent it. */
        sentHere: boolean
        /** This page sent it as a function of the agent (#463), not as a command of the list. */
        isFunction: boolean
    }

    /** A command of this visit. */
    export type EntryRow = {
        requestId: string
        command: string
        /** This page sent it as a function of the agent (#463), not as a command of the list (`Disconnect` is both). */
        isFunction: boolean
        /** The time it ended, or when it was sent while it has no outcome yet. */
        time: string
        /** The status (`Success`, `Conflict`, …), "sent …", "still running …", "result not known". */
        outcome: string
        severity: View.Severity
        /** The code of a refusal (`409`), as the agent gave it; `null` for a success or while not known. */
        code: number | null
        message: string | null
        warnings: string[]
        /** Who sent another user's command ("user 12"); `null` for one of this page. */
        who: string | null
        /** The `result` of a `200` as formatted JSON, or `null`. */
        result: string | null
        /** The row can be opened: it has a result or warnings. */
        canOpen: boolean
    }

    /** Who a user id is, for the activity: "you", the name of the session's owner with the id, or `user <id>`. */
    export function whoOf(userId: number | null, state: EpicWpAgentState | null, me: SvtAuthUser | null): string {
        if (userId === null) {
            return TEXT.nobody
        }
        if (userId === me?.id) {
            return TEXT.you
        }
        const session = state?.session
        if (session?.userId === userId && session.userName?.trim()) {
            return TEXT.userNamed(session.userName.trim(), userId)
        }
        return TEXT.user(userId)
    }

    /** The command that runs now (`operation` of the state), or `null`. */
    export function runningOf(state: EpicWpAgentState | null, activity: Agent.Activity[], me: SvtAuthUser | null): RunningRow | null {
        const operation = state?.operation
        if (!operation) {
            return null
        }
        const mine = activity.find((item) => item.sentHere && item.requestId === operation.requestId)
        const sentHere = !!mine
        const progress = operation.progress
        return {
            requestId: operation.requestId,
            command: operation.command,
            isFunction: !!mine?.isFunction,
            who: sentHere ? TEXT.you : whoOf(operation.userId, state, me),
            since: TEXT.since(View.formatTime(operation.startedAt)),
            progress: View.operationOf(operation).progress,
            percent: progress && progress.of > 0 ? Math.min(100, Math.max(0, Math.round((progress.step / progress.of) * 100))) : null,
            sentHere,
        }
    }

    /** The commands of this visit, the newest first, without the one that runs now (it is the running row). */
    export function entriesOf(activity: Agent.Activity[], state: EpicWpAgentState | null, me: SvtAuthUser | null): EntryRow[] {
        const running = state?.operation?.requestId ?? null
        return activity
            .filter((item) => item.requestId !== running || item.outcome === 'done' || item.outcome === 'failed')
            .map((item) => entryOf(item, state, me))
            .reverse()
    }

    /** One command of this visit. */
    export function entryOf(item: Agent.Activity, state: EpicWpAgentState | null, me: SvtAuthUser | null): EntryRow {
        const result = item.result === null ? null : JSON.stringify(item.result, null, 2)
        return {
            requestId: item.requestId,
            command: item.command,
            isFunction: !!item.isFunction,
            time: View.formatTime(item.finishedAt ?? item.startedAt),
            ...outcomeOf(item),
            code: item.outcome === 'failed' ? item.code : null,
            message: item.message,
            warnings: item.warnings,
            who: item.sentHere ? null : whoOf(item.userId, state, me),
            result,
            canOpen: result !== null || item.warnings.length > 0,
        }
    }

    function outcomeOf(item: Agent.Activity): { outcome: string; severity: View.Severity } {
        switch (item.outcome) {
            case 'running':
                return { outcome: TEXT.sent, severity: 'info' }
            case 'pending':
                return { outcome: TEXT.pending, severity: 'info' }
            case 'unknown':
                return { outcome: TEXT.unknown, severity: 'warning' }
            case 'done':
                return { outcome: item.status ?? EpicWpAgentReplyStatus.Success, severity: item.warnings.length ? 'warning' : 'success' }
            case 'failed':
                return { outcome: item.status ?? TEXT.failed, severity: 'error' }
        }
    }

}
