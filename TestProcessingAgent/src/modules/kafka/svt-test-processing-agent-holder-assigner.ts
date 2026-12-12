import { Assigner, AssignerProtocol, Assignment, GroupMember, GroupMemberAssignment, PartitionAssigner } from 'kafkajs'


/** What a member tells the leader of the group when it joins: the partitions that it holds now. */
type HolderUserData = {
    holds: Assignment
}

export const SVT_TEST_PROCESSING_AGENT_HOLDER_ASSIGNER = 'SvtTestProcessingAgentHolderAssigner'

/**
 * The partition assigner of the request consumer: a partition stays with the member that holds it. kafkajs's own
 * round-robin assigner gives the one partition of the request topic to the first member id in sorted order, and the
 * broker makes member ids at random: a second instance of the same test setup would take the partition from the active
 * one in half of the cases. With this assigner the instance that serves the setup keeps serving it, and the second one
 * waits (standby), as in WPAgentNext (its A2).
 *
 * Each member sends, in the user data of its join, the partitions that it holds now (`holds()`). The leader gives each
 * partition to a member that holds it (the first in sorted order, when two claim it after a split of the network), else
 * round robin over the members in sorted order, as kafkajs's assigner does.
 */
export function svtTestProcessingAgentHolderAssigner(holds: () => Assignment): PartitionAssigner {
    return ({ cluster }): Assigner => ({
        name: SVT_TEST_PROCESSING_AGENT_HOLDER_ASSIGNER,
        version: 1,

        protocol({ topics }) {
            const userData: HolderUserData = { holds: holds() }
            return {
                name: SVT_TEST_PROCESSING_AGENT_HOLDER_ASSIGNER,
                metadata: AssignerProtocol.MemberMetadata.encode({
                    version: 1,
                    topics,
                    userData: Buffer.from(JSON.stringify(userData)),
                }),
            }
        },

        assign({ members, topics }): Promise<GroupMemberAssignment[]> {
            const partitions = topics.flatMap((topic) => cluster.findTopicPartitionMetadata(topic)
                .map(({ partitionId }) => ({ topic, partition: partitionId })))
            return Promise.resolve(assignPartitions(members.map(decodeMember), partitions))
        },
    })
}

/** A member of the group with the partitions that it says it holds. */
export type SvtTestProcessingAgentGroupMemberClaim = {
    memberId: string
    holds: Assignment
}

/**
 * The assignment of the leader: each partition to the first member (in sorted order) that holds it, the others round
 * robin. Every member gets an entry, an empty one when it gets no partition.
 */
export function assignPartitions(
    members: SvtTestProcessingAgentGroupMemberClaim[],
    partitions: { topic: string; partition: number }[],
): GroupMemberAssignment[] {
    const sorted = [...members].sort((a, b) => (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0))
    const assignment = new Map<string, Assignment>(sorted.map((member) => [member.memberId, {}]))
    let next = 0
    for (const { topic, partition } of partitions) {
        const holder = sorted.find((member) => member.holds[topic]?.includes(partition))
        const assignee = holder ?? sorted[next++ % sorted.length]
        if (!assignee) {
            continue
        }
        const own = assignment.get(assignee.memberId)!
        own[topic] = [...(own[topic] ?? []), partition]
    }
    return sorted.map(({ memberId }) => ({
        memberId,
        memberAssignment: AssignerProtocol.MemberAssignment.encode({
            version: 1,
            assignment: assignment.get(memberId)!,
            userData: Buffer.alloc(0),
        }),
    }))
}

/** The claim of a member; a member whose user data cannot be read holds nothing. */
function decodeMember(member: GroupMember): SvtTestProcessingAgentGroupMemberClaim {
    try {
        const metadata = AssignerProtocol.MemberMetadata.decode(member.memberMetadata)
        const userData = JSON.parse(metadata?.userData?.toString('utf8') || '{}') as Partial<HolderUserData>
        return { memberId: member.memberId, holds: isAssignment(userData.holds) ? userData.holds : {} }
    }
    catch {
        return { memberId: member.memberId, holds: {} }
    }
}

function isAssignment(value: unknown): value is Assignment {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        && Object.values(value).every((partitions) => Array.isArray(partitions) && partitions.every((p) => Number.isInteger(p)))
}
