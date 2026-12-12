import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentReplyStatus, EpicWpAgentRequirement } from 'svt-ts-types'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextRequirements } from '../commands/pipeline'
import { SvtWpAgentNextRequestError } from '../dispatch'
import { SvtWpAgentNextInstanceService } from '../kafka'
import { SvtWpAgentNextStateBody, SvtWpAgentNextStateService } from '../state'

import { SvtWpAgentNextHeartbeatConsumer } from './svt-wp-agent-next-heartbeat-consumer.service'
import {
    SVT_WP_AGENT_NEXT_OLD_AGENT_ACTIVE_MS,
    SVT_WP_AGENT_NEXT_OLD_AGENT_LISTEN_MS,
    SVT_WP_AGENT_NEXT_OLD_AGENT_TEXT as TEXT,
    SvtWpAgentNextOldAgentHeartbeat,
    svtWpAgentNextIsHeartbeatOf,
} from './svt-wp-agent-next-old-agent.models'


/** What the guard uses of the consumer of heartbeats (a spec gives a fake with the same members). */
export type SvtWpAgentNextHeartbeatPort =
    Pick<SvtWpAgentNextHeartbeatConsumer, 'topic' | 'listeningSince' | 'start' | 'stop' | 'onHeartbeat'>

/**
 * The guard against the old WPAgent (#431, A16 of the plan): two programs must never drive one machine.
 *
 * - **The state.** A heartbeat for this machine ({@link svtWpAgentNextIsHeartbeatOf}) sets `oldAgent.seenAt` (the time
 *   the agent got it) and `oldAgent.active`; `active` turns false 10 s after the last one. Only a change of `active`
 *   makes a state event (the state service does not count `seenAt` alone).
 * - **The check `noOldAgent`** (registered for every command with `changesMachine: true` by the command list, and for
 *   the functions that change the machine by their table): a heartbeat in the last 10 s is 409; a broker without the
 *   topic of the heartbeats is met; a consumer that is not in its group, or has been for less than 6 s, is 503 ("cannot
 *   tell yet"); else met. It reads the state only.
 * - **The consumer of heartbeats** runs while the instance keeps its machine: it starts when the instance becomes active,
 *   and stops when it gives the machine up (standby, the stop, not active again within 30 s).
 *
 * It sees an old listener on the same broker only: one on another broker (the production broker, seen from the dev
 * stack) is not seen.
 */
@Injectable()
export class SvtWpAgentNextOldAgentGuard implements OnModuleInit, OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextOldAgentGuard.name)
    private readonly machineName: string
    private timer?: NodeJS.Timeout

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly requirements: SvtWpAgentNextRequirements,
        private readonly instance: SvtWpAgentNextInstanceService,
        @Inject(SvtWpAgentNextHeartbeatConsumer) private readonly heartbeats: SvtWpAgentNextHeartbeatPort,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    onModuleInit(): void {
        this.requirements.register(EpicWpAgentRequirement.NoOldAgent, (_input, state) => this.check(state))
        this.heartbeats.onHeartbeat((heartbeat) => this.heard(heartbeat))
        this.instance.onActive(() => this.heartbeats.start())
        this.instance.onRelease(() => void this.heartbeats.stop())
    }

    onApplicationShutdown(): void {
        clearTimeout(this.timer)
    }

    /** The check `noOldAgent`: `null` when met, else the refusal (409, or 503 while the agent cannot tell yet). */
    check(state: Readonly<SvtWpAgentNextStateBody>, now = Date.now()): SvtWpAgentNextRequestError | null {
        const { active, seenAt } = state.oldAgent
        if (active && seenAt) {
            const seconds = Math.max(0, Math.round((now - Date.parse(seenAt)) / 1000))
            return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, TEXT.running(this.machineName, seconds))
        }
        if (this.heartbeats.topic === 'missing') {
            return null
        }
        const since = this.heartbeats.listeningSince
        const leftMs = since === null ? SVT_WP_AGENT_NEXT_OLD_AGENT_LISTEN_MS : since + SVT_WP_AGENT_NEXT_OLD_AGENT_LISTEN_MS - now
        if (leftMs > 0) {
            return SvtWpAgentNextRequestError.unavailable(TEXT.cannotTellYet(Math.max(1, Math.ceil(leftMs / 1000))))
        }
        return null
    }

    private heard(heartbeat: SvtWpAgentNextOldAgentHeartbeat): void {
        if (!svtWpAgentNextIsHeartbeatOf(heartbeat, this.machineName, this.state.current.machine?.id ?? null)) {
            return
        }
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.silent(), SVT_WP_AGENT_NEXT_OLD_AGENT_ACTIVE_MS)
        this.timer.unref()
        if (!this.state.current.oldAgent.active) {
            this.logger.warn(`An old WPAgent listener runs for ${this.machineName} (${String(heartbeat.waferAgentName)}): Connect and `
                + 'the commands that change the machine are refused until it stops')
        }
        this.state.update({ oldAgent: { active: true, seenAt: new Date().toISOString() } })
    }

    private silent(): void {
        this.timer = undefined
        this.logger.log(`No heartbeat of the old WPAgent for ${this.machineName} for ${SVT_WP_AGENT_NEXT_OLD_AGENT_ACTIVE_MS / 1000} s: `
            + 'it counts as stopped')
        this.state.update({ oldAgent: { active: false, seenAt: this.state.current.oldAgent.seenAt } })
    }

}
