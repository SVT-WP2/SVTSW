// @vitest-environment node
import { AssignerProtocol, Cluster, GroupMemberAssignment } from 'kafkajs'

import {
    assignPartitions,
    SvtTestProcessingAgentGroupMemberClaim,
    svtTestProcessingAgentHolderAssigner,
} from './svt-test-processing-agent-holder-assigner'


const TOPIC = 'svt.test-processing-agent.request'

function decoded(assignment: GroupMemberAssignment[]): Record<string, unknown> {
    return Object.fromEntries(assignment.map(({ memberId, memberAssignment }) => [
        memberId,
        AssignerProtocol.MemberAssignment.decode(memberAssignment)?.assignment,
    ]))
}

describe('the holder assigner', () => {

    const partitions = [{ topic: TOPIC, partition: 0 }]

    it('leaves the partition with the member that holds it, whatever the order of the ids', () => {
        const members: SvtTestProcessingAgentGroupMemberClaim[] = [
            { memberId: 'a-new', holds: {} },
            { memberId: 'z-old', holds: { [TOPIC]: [0] } },
        ]

        expect(decoded(assignPartitions(members, partitions))).toEqual({ 'a-new': {}, 'z-old': { [TOPIC]: [0] } })
    })

    it('gives a partition that nobody holds to the first member in sorted order', () => {
        const members: SvtTestProcessingAgentGroupMemberClaim[] = [{ memberId: 'b', holds: {} }, { memberId: 'a', holds: {} }]

        expect(decoded(assignPartitions(members, partitions))).toEqual({ a: { [TOPIC]: [0] }, b: {} })
    })

    it('gives a partition that two claim (after a split of the network) to the first of them in sorted order', () => {
        const members: SvtTestProcessingAgentGroupMemberClaim[] = [
            { memberId: 'c', holds: { [TOPIC]: [0] } },
            { memberId: 'b', holds: { [TOPIC]: [0] } },
            { memberId: 'a', holds: {} },
        ]

        expect(decoded(assignPartitions(members, partitions))).toEqual({ a: {}, b: { [TOPIC]: [0] }, c: {} })
    })

    it('spreads more partitions round robin', () => {
        const more = [0, 1, 2].map((partition) => ({ topic: TOPIC, partition }))
        const members: SvtTestProcessingAgentGroupMemberClaim[] = [{ memberId: 'a', holds: {} }, { memberId: 'b', holds: { [TOPIC]: [2] } }]

        expect(decoded(assignPartitions(members, more))).toEqual({ a: { [TOPIC]: [0] }, b: { [TOPIC]: [1, 2] } })
    })

    it('sends what the member holds in the user data of its join, and reads it back as the leader', async () => {
        const cluster = { findTopicPartitionMetadata: () => [{ partitionId: 0 }] } as unknown as Cluster
        let held: Record<string, number[]> = {}
        const assigner = svtTestProcessingAgentHolderAssigner(() => held)({ cluster, groupId: 'g', logger: {} as never })
        const newcomer = assigner.protocol({ topics: [TOPIC] })
        held = { [TOPIC]: [0] }
        const holder = assigner.protocol({ topics: [TOPIC] })

        const assignment = await assigner.assign({
            members: [
                { memberId: 'a', memberMetadata: newcomer.metadata },
                { memberId: 'b', memberMetadata: holder.metadata },
                { memberId: 'c', memberMetadata: Buffer.from('not metadata') },
            ],
            topics: [TOPIC],
        })

        expect(assigner.name).toBe(newcomer.name)
        expect(decoded(assignment)).toEqual({ a: {}, b: { [TOPIC]: [0] }, c: {} })
    })

})
