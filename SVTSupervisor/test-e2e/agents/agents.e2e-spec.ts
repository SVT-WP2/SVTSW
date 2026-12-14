import { randomUUID } from 'node:crypto'

import { EpicSupervisorSetup, EpicTestProcessingState } from 'svt-ts-types'

import { fakeAgentState, fakeCurrentTest } from '../../src/modules/agents/testing'
import { SvtSupervisorE2eKafka, SvtSupervisorTestSupervisor } from '../utils'


/**
 * The state of the Supervisor and the agents of the test setups, against a real broker (`SVT_SUPERVISOR_E2E_KAFKA=1`, the
 * broker of `.env.test`). The spec plays the agents: it produces their state events on `svt.test-processing-agent.state`,
 * for setup ids that no other run uses. It reads the state events of the Supervisor on `svt.supervisor.state`, each
 * checked against the contract.
 *
 * The first Supervisor has a timer of 10 s, so that an event between two ticks comes from a change; an agent is offline
 * after 3 s without a state (`agentOnlineMs`, the settings of a spec). The second one, which takes over, has the timer
 * of `.env.test`, 1 s: its events while the agents change nothing are those of its timer.
 */
const describeWithBroker = process.env.SVT_SUPERVISOR_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 8)
/** Ids of test setups that no other run uses: from 1000000000 up, below the largest id, 2147483647. */
const BASE = 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)
const SETUP_A = BASE
const SETUP_B = BASE + 1
const SETUP_C = BASE + 2
const AGENTS = { agentOnlineMs: 3000, consumerRetryMs: 1000 }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the state of the Supervisor and the agents of the test setups (e2e, a real broker)', () => {

    let kafka: SvtSupervisorE2eKafka
    let first: SvtSupervisorTestSupervisor
    const started: SvtSupervisorTestSupervisor[] = []
    /** The last state that the spec sent for each agent that it plays, for the next one of the same run. */
    const agentStates = new Map<number, EpicTestProcessingState>()

    beforeAll(async () => {
        // The Supervisor creates the topics with their settings (on a new broker, before the consumers of the spec).
        first = await start({ APP_VERSION: `first-${RUN}`, SVT_SUPERVISOR_STATE_INTERVAL_MS: '10000' })
        kafka = await SvtSupervisorE2eKafka.connect(RUN)
        await kafka.waitUntilAnswered()
    }, 120_000)

    afterAll(async () => {
        await Promise.all(started.map((supervisor) => supervisor.stop().catch(() => undefined)))
        await kafka?.close()
    })

    async function start(env: Record<string, string>): Promise<SvtSupervisorTestSupervisor> {
        const supervisor = await SvtSupervisorTestSupervisor.start(env, AGENTS)
        started.push(supervisor)
        return supervisor
    }

    async function stop(supervisor: SvtSupervisorTestSupervisor): Promise<void> {
        await supervisor.stop()
        started.splice(started.indexOf(supervisor), 1)
    }

    /** Plays the agent of a setup: its next state event (`seq` plus 1, `sentAt` now, the same `current`), with `changes`. */
    async function agentSends(testSetupId: number, changes: Partial<EpicTestProcessingState> = {}): Promise<void> {
        const last = agentStates.get(testSetupId)
        const state = fakeAgentState(testSetupId, {
            current: last?.current ?? null,
            seq: (last?.seq ?? 0) + 1,
            sentAt: new Date().toISOString(),
            ...changes,
        })
        agentStates.set(testSetupId, state)
        await kafka.sendAgentState(state)
    }

    /** The setup of the state of an event or of a reply, or `undefined`. */
    const setupOf = (setups: EpicSupervisorSetup[], testSetupId: number) => setups.find((setup) => setup.testSetupId === testSetupId)

    /** The state events of the Supervisor of `version`, from `from` on. */
    const eventsOf = (version: string, from = 0) => kafka.events(from)
        .filter((event) => event.value.data.state.supervisor.version === version)

    it('publishes its state on the state topic with the key supervisor after a change at once, and no event for a state of an '
        + 'agent that changes only its time', async () => {
        const version = `first-${RUN}`
        // Right after an event of the timer (or of the activation): the next one of the timer is 10 s away.
        const count = eventsOf(version).length
        await vi.waitFor(() => expect(eventsOf(version).length).toBeGreaterThan(count), { timeout: 15_000, interval: 50 })
        const tickAt = Date.now()
        const before = eventsOf(version).at(-1)!

        await agentSends(SETUP_A)
        await vi.waitFor(() => expect(setupOf(eventsOf(version).at(-1)!.value.data.state.setups, SETUP_A)).toBeDefined(), {
            timeout: 3000,
            interval: 50,
        })

        const changed = eventsOf(version).at(-1)!
        expect(changed.key).toBe('supervisor')
        expect(changed.value.type).toBe('SupervisorState')
        expect(changed.value.data.state.seq).toBe(before.value.data.state.seq + 1)
        expect(changed.at - tickAt).toBeLessThan(5000)
        expect(setupOf(changed.value.data.state.setups, SETUP_A)).toEqual({
            testSetupId: SETUP_A,
            agent: { seen: true, online: true, lastSeenAt: expect.any(String) as string },
            phase: 'idle',
            testId: null,
            waiting: 0,
            next: [],
            hold: null,
        })

        // The next state of the agent: only seq and sentAt change. No event until the timer.
        const quiet = eventsOf(version).length
        await agentSends(SETUP_A)
        await sleep(2000)
        expect(Date.now() - tickAt).toBeLessThan(9000)
        expect(eventsOf(version)).toHaveLength(quiet)
        const lastSeenAt = setupOf((await kafka.getState()).setups, SETUP_A)!.agent.lastSeenAt!
        expect(Date.parse(lastSeenAt)).toBeGreaterThan(Date.parse(setupOf(changed.value.data.state.setups, SETUP_A)!.agent.lastSeenAt!))
    }, 60_000)

    it('shows a running test of an agent, its end, and makes an agent that is silent offline, and online again', async () => {
        await agentSends(SETUP_A, { current: fakeCurrentTest(33) })
        await vi.waitFor(async () => expect(setupOf((await kafka.getState()).setups, SETUP_A))
            .toMatchObject({ phase: 'running', testId: 33, agent: { online: true } }), { timeout: 10_000, interval: 200 })

        await agentSends(SETUP_A, { current: null })
        await vi.waitFor(async () => expect(setupOf((await kafka.getState()).setups, SETUP_A))
            .toMatchObject({ phase: 'idle', testId: null }), { timeout: 10_000, interval: 200 })

        // The agent is silent: offline after 3 s, and an event says so at once (the timer of the state is 10 s).
        const silentFrom = Date.now()
        await vi.waitFor(() => expect(eventsOf(`first-${RUN}`, silentFrom)
            .some((event) => setupOf(event.value.data.state.setups, SETUP_A)?.agent.online === false)).toBe(true), {
            timeout: 8000,
            interval: 100,
        })
        const offline = setupOf((await kafka.getState()).setups, SETUP_A)!
        expect(offline).toMatchObject({ agent: { seen: true, online: false }, phase: 'idle', testId: null })

        await agentSends(SETUP_A)
        await vi.waitFor(async () => expect(setupOf((await kafka.getState()).setups, SETUP_A)?.agent.online).toBe(true), {
            timeout: 10_000,
            interval: 200,
        })
    }, 60_000)

    it('drops a record of the agents\' topic that is no state event, and an older state of an agent', async () => {
        await kafka.sendAgentRecord(String(SETUP_C), JSON.stringify({ type: 'Other', data: { state: fakeAgentState(SETUP_C) } }))
        await kafka.sendAgentRecord(String(SETUP_C), 'not json')
        await agentSends(SETUP_B, { seq: 10, current: fakeCurrentTest(40) })
        await vi.waitFor(async () => expect(setupOf((await kafka.getState()).setups, SETUP_B)?.testId).toBe(40), {
            timeout: 10_000,
            interval: 200,
        })

        await kafka.sendAgentState(fakeAgentState(SETUP_B, { seq: 3, current: null }))
        await sleep(1500)

        const state = await kafka.getState()
        expect(setupOf(state.setups, SETUP_C)).toBeUndefined()
        expect(setupOf(state.setups, SETUP_B)).toMatchObject({ phase: 'running', testId: 40 })
        expect(state.setups.map(({ testSetupId }) => testSetupId)).toEqual([...state.setups.map(({ testSetupId }) => testSetupId)]
            .sort((a, b) => a - b))
    }, 30_000)

    it('has a second instance standby: it watches the agents, publishes nothing, and takes over with the agents known', async () => {
        const version = `second-${RUN}`
        const second = await start({ APP_VERSION: version })
        const deadline = Date.now() + 30_000
        while (second.role !== 'standby' && Date.now() < deadline) {
            await sleep(100)
        }
        expect([first.role, second.role]).toEqual(['active', 'standby'])
        // A join of a member makes the group rebalance; the active one starts again at the end of the topic.
        await kafka.waitUntilAnswered()

        // The agent of setup B sends every second from now on: both instances watch it.
        let playing = true
        const playing$ = (async () => {
            while (playing) {
                await agentSends(SETUP_B, { current: fakeCurrentTest(40) })
                await sleep(1000)
            }
        })()
        try {
            const from = Date.now()
            await vi.waitFor(() => expect(second.agents.agent(SETUP_B)?.online).toBe(true), { timeout: 10_000, interval: 100 })
            expect(setupOf(second.state.current.setups, SETUP_B)).toMatchObject({ phase: 'running', testId: 40 })
            const answered = await kafka.getState()
            expect(answered.supervisor.version).toBe(`first-${RUN}`)
            await sleep(2000)
            expect(eventsOf(version, from)).toEqual([])

            const stoppedAt = Date.now()
            await stop(first)
            await vi.waitFor(() => expect(second.role).toBe('active'), { timeout: 30_000, interval: 100 })
            await kafka.waitUntilAnswered()

            // Its first event already shows the setup B as its agent shows it.
            await vi.waitFor(() => expect(eventsOf(version, stoppedAt).length).toBeGreaterThan(0), { timeout: 10_000, interval: 100 })
            const [firstEvent] = eventsOf(version, stoppedAt)
            expect(firstEvent.key).toBe('supervisor')
            expect(setupOf(firstEvent.value.data.state.setups, SETUP_B)).toMatchObject({
                agent: { seen: true, online: true },
                phase: 'running',
                testId: 40,
            })
            const state = await kafka.getState()
            expect(state.supervisor.version).toBe(version)
            expect(setupOf(state.setups, SETUP_B)).toMatchObject({ phase: 'running', testId: 40 })

            // Its timer is 1 s: an event every second, the seq one more each time.
            const tickFrom = Date.now()
            await sleep(3500)
            const ticks = eventsOf(version, tickFrom).map((event) => event.value.data.state.seq)
            expect(ticks.length).toBeGreaterThanOrEqual(3)
            expect(ticks).toEqual(ticks.map((_, index) => ticks[0] + index))
        }
        finally {
            playing = false
            await playing$
        }
    }, 120_000)

})
