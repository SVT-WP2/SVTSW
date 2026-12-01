import { EpicUserRole } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextCommandList } from '../../commands'
import { SvtWpAgentNextCommandSettings } from '../../commands/pipeline'
import { SvtWpAgentNextPipelineHarness } from '../../commands/pipeline/testing'
import { svtWpAgentNextReplyProblems } from '../../contract'
import { fakeUser } from '../../db/testing'
import { SvtWpAgentNextReply } from '../../dispatch'
import { SvtWpAgentNextSessionSettings } from '../svt-wp-agent-next-session-texts'
import { SvtWpAgentNextSessions } from '../svt-wp-agent-next-sessions.service'


import Kafka = SvtWpAgentNextKafka

/** The made-up users of the sessions specs, by id: 12 is the `Developer` of the pipeline harness. */
export const SVT_WP_AGENT_NEXT_SESSION_USERS = {
    developer: 12,
    user: 13,
    expert: 14,
    admin: 15,
    otherUser: 16,
} as const

/** What a sessions harness starts with. */
export type SvtWpAgentNextSessionsHarnessOptions = {
    settings?: Partial<SvtWpAgentNextCommandSettings>
    sessions?: Partial<SvtWpAgentNextSessionSettings>
    /** The instance becomes active at the end of the constructor (default `true`): the first activation of the run. */
    active?: boolean
}

/**
 * The sessions (#432) in memory, for the unit specs: the pipeline harness (the state, the checks, the slot, the reads of
 * the agent's own, `ExecuteCommand`, the fake tool and the fake DB client, whose sessions follow the rules of #427) with
 * no session open, plus `SvtWpAgentNextSessions` and its three messages on the same dispatcher. The users 12 (`Developer`,
 * Ada Example), 13 (`User`, Max Example), 14 (`Expert`, Eve Example), 15 (`Admin`, Ida Example) and 16 (`User`, Bo
 * Example) exist. The instance becomes active after the sessions service is set up (its first activation); nothing has
 * been read from the DB yet: {@link readDb} is the periodic read.
 */
export class SvtWpAgentNextSessionsHarness extends SvtWpAgentNextPipelineHarness {

    readonly sessions: SvtWpAgentNextSessions

    constructor(list: SvtWpAgentNextCommandList, options: SvtWpAgentNextSessionsHarnessOptions = {}) {
        super(list, options.settings, { session: false, setup: false, active: false })
        const { user, expert, admin, otherUser } = SVT_WP_AGENT_NEXT_SESSION_USERS
        this.db.setUser(fakeUser({ id: user, login: 'max.example', name: 'Max Example', role: EpicUserRole.User }))
        this.db.setUser(fakeUser({ id: expert, login: 'eve.example', name: 'Eve Example', role: EpicUserRole.Expert }))
        this.db.setUser(fakeUser({ id: admin, login: 'ida.example', name: 'Ida Example', role: EpicUserRole.Admin }))
        this.db.setUser(fakeUser({ id: otherUser, login: 'bo.example', name: 'Bo Example', role: EpicUserRole.User }))
        this.sessions = new SvtWpAgentNextSessions(
            this.configService,
            this.state,
            this.reader,
            this.db,
            this.users,
            this.requirements,
            this.slot,
            this.ownReads,
            this.instance,
            { stopCloseMs: 3000, ...options.sessions },
        )
        this.sessions.onModuleInit()
        this.dispatcher.register({
            type: Kafka.MessageType.OpenSession,
            replyType: Kafka.MessageType.OpenSessionReply,
            handle: (data: Record<string, unknown>, context) => this.sessions.open(data, context),
        })
        this.dispatcher.register({
            type: Kafka.MessageType.CloseSession,
            replyType: Kafka.MessageType.CloseSessionReply,
            handle: (data: Record<string, unknown>, context) => this.sessions.close(data, context),
        })
        this.dispatcher.register({
            type: Kafka.MessageType.TakeOverSession,
            replyType: Kafka.MessageType.TakeOverSessionReply,
            handle: (data: Record<string, unknown>, context) => this.sessions.takeOver(data, context),
        })
        if (options.active ?? true) {
            this.instance.assigned([0])
        }
    }

    /**
     * A message through the dispatcher, from the user `userId` (the text of its header `svt_userId`; `undefined`: no
     * header). Its reply is checked against the contract.
     */
    async request(type: string, data: Record<string, unknown>, userId: number | string | undefined): Promise<SvtWpAgentNextReply> {
        const reply = await this.dispatcher.handle({
            type,
            data: { wpMachineName: SvtWpAgentNextPipelineHarness.MACHINE, ...data },
            userId: userId === undefined ? undefined : String(userId),
            correlationId: null,
            receivedAt: new Date(),
        })
        this.problems.push(...svtWpAgentNextReplyProblems(type, reply))
        return reply
    }

    /** The periodic read of the machine's data (`GetWpMachineOperatingData`, no header). */
    async readDb(): Promise<void> {
        await this.reader.readNow()
    }

    /** The requests of these types that the fake DB agent got, without their data (`type` and the header's user). */
    dbRequests(...types: string[]): { type: string; userId: number | undefined }[] {
        return this.db.requests
            .filter(({ type }) => types.length === 0 || types.includes(type))
            .map(({ type, options }) => ({ type, userId: options.userId }))
    }

}
