import { EntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'

import { SvtDbPage, SvtDbPager } from '../common'

import { SvtDbWpProjectEntity } from './svt-db-wp-project.entity'


export type SvtDbWpProjectsFilter = {
    ids?: number[]
}

export type SvtDbWpProjectCreateInput = {
    wpMachineId: number
    waferTypeId: number
    name: string
    asicFamilyType: string
    orientation: string
    /** The die in its written form, `col,row`. */
    alignmentDie: string
    homeDie: string
    /** Trimmed; `null` when not set. */
    alignmentProjectName: string | null
    /** The map as the client sent it (valid JSON); stored in the `json` column as it is. */
    local2GlobalMap: string | null
}

/** The values that `UpdateWaferProbeProject` writes: every column but the key, the machine and the wafer type. */
export type SvtDbWpProjectUpdateInput = Omit<SvtDbWpProjectCreateInput, 'wpMachineId' | 'waferTypeId'>

@Injectable()
export class SvtDbWpProjectsRepository {

    constructor(private readonly em: EntityManager) {
    }

    async findPage(filter: SvtDbWpProjectsFilter = {}, pager?: SvtDbPager): Promise<SvtDbPage<SvtDbWpProjectEntity>> {
        const where = filter.ids?.length ? { id: { $in: filter.ids } } : {}
        const [items, totalCount] = await this.em.findAndCount(SvtDbWpProjectEntity, where, {
            orderBy: { id: 'asc' },
            limit: pager?.limit,
            offset: pager?.offset,
        })
        return { items, totalCount }
    }

    create(input: SvtDbWpProjectCreateInput): Promise<SvtDbWpProjectEntity> {
        return this.em.transactional(async (em) => {
            const project = em.create(SvtDbWpProjectEntity, {
                wpMachine: input.wpMachineId,
                waferType: input.waferTypeId,
                name: input.name,
                asicFamilyType: input.asicFamilyType,
                orientation: input.orientation,
                alignmentDie: input.alignmentDie,
                homeDie: input.homeDie,
                alignmentProjectName: input.alignmentProjectName,
                local2GlobalMap: input.local2GlobalMap,
            })
            await em.flush()
            return project
        })
    }

    /** Changes the row of a project, in one transaction; `null` when no project has the id. */
    update(id: number, patch: SvtDbWpProjectUpdateInput): Promise<SvtDbWpProjectEntity | null> {
        return this.em.transactional(async (em) => {
            const project = await em.findOne(SvtDbWpProjectEntity, { id })
            if (!project) {
                return null
            }
            em.assign(project, patch)
            await em.flush()
            return project
        })
    }

}
