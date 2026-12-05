import { DeferMode, OptionalProps, Ref } from '@mikro-orm/core'
import { Entity, Index, ManyToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'

import { SvtDbUserEntity } from '../users'

import { SVT_DB_UTC_NOW_SQL } from './svt-db-wp-agent-session.entity'
import { SvtDbWpMachineEntity } from './svt-db-wp-machine.entity'
import { SvtDbWpWaferLoadedInMachineEntity } from './svt-db-wp-wafer-loaded-in-machine.entity'


/**
 * `main."WpAgentWaferAlignment"`: one successful alignment of the wafer of one load (ticket #427, decision A12 of
 * #425). `waferLoadId` is the row of `WaferLoadedInMachine` that the alignment was made for, so a new load leaves the
 * alignment behind with no write. Rows are only added. The index `WpAgentWaferAlignment_waferLoadId_id_idx` serves
 * "the newest alignment of a load". `alignedAt` is `timestamp without time zone`, stamped by the database in UTC
 * (`SVT_DB_UTC_NOW_SQL`).
 */
@Entity({ tableName: 'WpAgentWaferAlignment' })
@Index({ name: 'WpAgentWaferAlignment_waferLoadId_id_idx', properties: ['waferLoad', 'id'] })
export class SvtDbWpAgentWaferAlignmentEntity {

    @PrimaryKey({ type: 'integer', autoincrement: true, generated: 'by default as identity' })
    id!: number

    @ManyToOne({
        entity: () => SvtDbWpWaferLoadedInMachineEntity,
        fieldName: 'waferLoadId',
        ref: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    waferLoad!: Ref<SvtDbWpWaferLoadedInMachineEntity>

    @ManyToOne({
        entity: () => SvtDbWpMachineEntity,
        fieldName: 'machineId',
        ref: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    machine!: Ref<SvtDbWpMachineEntity>

    /** The project that was opened for the work. */
    @Property({ type: 'string', length: 255 })
    projectName!: string

    /** The project that the wafer was aligned with. */
    @Property({ type: 'string', length: 255 })
    alignmentProject!: string

    @Property({ type: 'integer' })
    alignDieCol!: number

    @Property({ type: 'integer' })
    alignDieRow!: number

    @Property({ type: 'datetime', columnType: 'timestamp', defaultRaw: SVT_DB_UTC_NOW_SQL })
    alignedAt!: Date

    /** The user of the request that recorded the alignment; `NULL` for a request without one. */
    @ManyToOne({
        entity: () => SvtDbUserEntity,
        fieldName: 'alignedByUserId',
        ref: true,
        nullable: true,
        deferMode: DeferMode.INITIALLY_IMMEDIATE,
        updateRule: 'no action',
        deleteRule: 'no action',
    })
    alignedByUser!: Ref<SvtDbUserEntity> | null;

    [OptionalProps]?: 'id' | 'alignedAt' | 'alignedByUser'

}
