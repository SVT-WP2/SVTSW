import { DeferMode, OptionalProps, Ref } from '@mikro-orm/core'
import { Check, Entity, Enum, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy'

import { SVT_DB_ENUM_VALUES } from '../enums'
import { SvtDbUserEntity } from '../users'

import { SvtDbWpMachineEntity } from './svt-db-wp-machine.entity'


/** The values of the enum `wpAgentSessionCloseReason`, which the code depends on. */
export const SVT_DB_WP_AGENT_SESSION_CLOSED = 'Closed'
export const SVT_DB_WP_AGENT_SESSION_TAKEN_OVER = 'TakenOver'
export const SVT_DB_WP_AGENT_SESSION_AGENT_RESTART = 'AgentRestart'

/**
 * The SQL of the time now in UTC, for the time stamps of the WP agent (`openedAt`, `closedAt`, `alignedAt`): the
 * default of two columns and the value of a close. It is UTC whatever the `TimeZone` of the server or of the
 * connection: `CURRENT_TIMESTAMP` into a `timestamp` column would store the wall time of that zone, and the agent
 * reads every `timestamp` as UTC. The text is the form in which PostgreSQL 17 keeps the default of migration 7
 * (`now() AT TIME ZONE 'utc'`), so that the schema diff finds no change.
 */
export const SVT_DB_UTC_NOW_SQL = '(now() AT TIME ZONE \'utc\'::text)'

/**
 * `main."WpAgentSession"`: one session of the WP agent that holds a wafer probe machine (ticket #427, decision A10
 * of #425). A session is open while `closedAt` is `NULL`; the unique index `WpAgentSession_machineId_open_idx` keeps
 * at most one open session per machine, and the check `WpAgentSession_closed_check` keeps `closedAt` and
 * `closeReason` both `NULL` or both set. Rows are never deleted. `openedAt` and `closedAt` are
 * `timestamp without time zone`, stamped by the database in UTC (`SVT_DB_UTC_NOW_SQL`).
 */
@Entity({ tableName: 'WpAgentSession' })
@Check({ name: 'WpAgentSession_closed_check', expression: '("closedAt" IS NULL) = ("closeReason" IS NULL)' })
@Unique({ name: 'WpAgentSession_machineId_open_idx', properties: ['machine'], where: '"closedAt" IS NULL' })
export class SvtDbWpAgentSessionEntity {

    @PrimaryKey({ type: 'integer', autoincrement: true, generated: 'by default as identity' })
    id!: number

    @ManyToOne({
        entity: () => SvtDbWpMachineEntity,
        fieldName: 'machineId',
        ref: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    machine!: Ref<SvtDbWpMachineEntity>

    /** The owner: the user of the request that opened the session. */
    @ManyToOne({
        entity: () => SvtDbUserEntity,
        fieldName: 'userId',
        ref: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    user!: Ref<SvtDbUserEntity>

    /** What the owner runs, for example `Manual`. */
    @Property({ type: 'string', length: 50 })
    process!: string

    @Property({ type: 'datetime', columnType: 'timestamp', defaultRaw: SVT_DB_UTC_NOW_SQL })
    openedAt!: Date

    @Property({ type: 'datetime', columnType: 'timestamp', nullable: true })
    closedAt!: Date | null

    @Enum({ nativeEnumName: 'wpAgentSessionCloseReason', items: SVT_DB_ENUM_VALUES.wpAgentSessionCloseReason, nullable: true })
    closeReason!: string | null

    /** The user of the request that closed the session or took it over; `NULL` while open, or for a request without one. */
    @ManyToOne({
        entity: () => SvtDbUserEntity,
        fieldName: 'closedByUserId',
        ref: true,
        nullable: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    closedByUser!: Ref<SvtDbUserEntity> | null;

    [OptionalProps]?: 'id' | 'openedAt' | 'closedAt' | 'closeReason' | 'closedByUser'

}
