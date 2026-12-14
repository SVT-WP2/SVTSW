// The lines of text that supervisor.mjs prints (#487): the items of a reply of RunTests and CancelTests, and the state
// of the Supervisor (a reply of GetState, a state event of watch). The state document is in
// Documentation/Kafka/svt.supervisor.kafka.yaml and docs/messages.md, "The state event".


/** How many ids of `next` a line of a setup shows; the state has up to 20. */
export const NEXT_SHOWN = 5

/** One item of the reply of RunTests or CancelTests: the test, its setup, the outcome and the message of a refusal. */
export function itemLine(item) {
    const setup = item.testSetupId === null ? 'no setup' : `setup ${item.testSetupId}`
    const message = item.message ? `: ${item.message}` : ''
    return `test ${item.testId} (${setup}): ${item.outcome}${message}`
}

/**
 * The lines of a reply of RunTests or CancelTests: one per test for a `Success`, else one line with the status and the
 * message of the refusal of the whole request.
 */
export function replyLines(reply) {
    if (reply.status !== 'Success') {
        return [`${reply.type ?? 'The reply'}: ${reply.status} (${reply.error?.code ?? '?'}): ${reply.error?.message ?? ''}`]
    }
    return (reply.data?.items ?? []).map(itemLine)
}

/**
 * The exit code of a request: 0 for a `Success` in which no item is `refused` (GetState has no items), 1 for anything
 * else.
 */
export function exitCodeOf(reply) {
    if (reply.status !== 'Success') {
        return 1
    }
    return (reply.data?.items ?? []).some((item) => item.outcome === 'refused') ? 1 : 0
}

/** The run of the Supervisor that sent a state: printed when it changes (a restart, another instance took over). */
export function supervisorLine(state) {
    return `Supervisor ${state.supervisor?.version ?? '?'}, started at ${state.supervisor?.startedAt ?? '?'}`
}

/** The time of day (UTC) of a time stamp of the state, `hh:mm:ss`. */
function timeOf(value) {
    return typeof value === 'string' ? value.slice(11, 19) : '--:--:--'
}

/** One setup: its agent when it is not online, its phase and test, its waiting tests, and why its queue waits. */
export function setupPart(setup) {
    let text = `setup ${setup.testSetupId}`
    if (!setup.agent?.seen) {
        text += ' (no agent seen)'
    }
    else if (!setup.agent.online) {
        text += ' (agent offline)'
    }
    text += ` ${setup.phase}`
    if (setup.testId !== null && setup.testId !== undefined) {
        text += ` test ${setup.testId}`
    }
    if (setup.waiting > 0) {
        const next = setup.next ?? []
        const shown = next.slice(0, NEXT_SHOWN).join(',') + (next.length > NEXT_SHOWN || setup.waiting > next.length ? ',...' : '')
        text += `, ${setup.waiting} in the queue (${shown})`
    }
    if (setup.hold) {
        text += `; held since ${timeOf(setup.hold.since)}: ${setup.hold.reason}`
    }
    return text
}

/** The state of the queues: the time and the number of the event, the queue, and each setup. One line per event. */
export function stateLine(state) {
    const queue = state.db?.reachable
        ? `queue: ${state.queue?.waiting ?? 0} waiting`
        : `the DB agent does not answer (${state.db?.lastError ?? 'not asked yet'}); queue at the last read: ${state.queue?.waiting ?? 0} waiting`
    const setups = (state.setups ?? []).map(setupPart)
    return `${timeOf(state.sentAt)} #${state.seq}  ${queue}  | ${setups.length > 0 ? setups.join(' | ') : 'no setup'}`
}
