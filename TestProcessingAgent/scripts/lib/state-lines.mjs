// The lines of text that run-test.mjs watch prints for a state event of the agent of a test setup (#476). The state
// document is in Documentation/Kafka/svt.test-processing-agent.kafka.yaml and docs/messages.md, "The state event".


/** The setup, the DB agent and the tools: printed when one of them changes. */
export function setupLine(state) {
    const setup = state.setup?.found
        ? `"${state.setup.name ?? ''}" at ${state.setup.generalLocation ?? 'no location'}`
        : 'not in the DB (or not read yet)'
    const db = state.db?.reachable ? 'the DB agent answers' : `the DB agent does not answer (${state.db?.lastError ?? 'not asked yet'})`
    const tools = (state.tools ?? []).map((tool) => (tool.ok
        ? `${tool.family} ok (${tool.testTypes.map((testType) => testType.name).join(', ')})`
        : `${tool.family} cannot run tests (${tool.error})`))
    return `Test setup ${state.testSetupId}: ${setup}; ${db}; tools: ${tools.length > 0 ? tools.join('; ') : 'none'}`
}

/** The test that holds the setup and the last test: one line per event. */
export function stateLine(state) {
    const time = typeof state.sentAt === 'string' ? state.sentAt.slice(11, 19) : '--:--:--'
    let current = 'free'
    if (state.current) {
        const { testId, phase, family, testType, progress } = state.current
        current = `test ${testId} (${family} ${testType}) ${phase}`
        if (progress) {
            const steps = progress.step === null && progress.totalSteps === null ? '' : ` ${progress.step ?? '?'}/${progress.totalSteps ?? '?'}`
            const percent = progress.percent === null ? '' : ` ${progress.percent} %`
            const message = progress.message === null ? '' : ` "${progress.message}"`
            current += `${steps}${percent}${message}`
        }
    }
    const last = state.last ? `test ${state.last.testId} ${state.last.resultStatus}: ${state.last.message ?? ''}` : 'none'
    return `${time} #${state.seq}  ${current}  | last: ${last}`
}
