import { Injectable } from '@nestjs/common'
import { defer, delay, map, Observable, of } from 'rxjs'
import {
    EPIC_WP_DIE_RULE_TEXT,
    EpicWpProject,
    EpicWpProjectCreateRequest,
    EpicWpProjectUpdateRequest,
    formatEpicWpDie,
    parseEpicWpDie,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWpProjects } from 'svt-ts-types/kafka'


import Projects = SvtDbAgentKafkaWpProjects


/** The text of the DB agent for a name that another project has (`DbAgentNext/docs/messages.md` §1.4). */
const UNIQUE_VIOLATION = 'Failed entry creation: an entry with the same unique value already exists'

/** The longest alignment project name, after trimming (`WaferProbeProject.alignmentProjectName`). */
const ALIGNMENT_PROJECT_NAME_MAX_LENGTH = 100

/**
 * The WP projects of the mock DB agent, in memory, with made-up names. Their dies are in the form `col,row`, and each
 * names a made-up alignment project (the third aligns on itself). The create and the update answer as the DB agent does,
 * in its order, for the cases the UI meets: an alignment project name that is too long (or blank in an update), a text
 * that is not a die, an unknown id (`NotFound`), a name that another project has (`BadRequest`).
 */
@Injectable()
export class EpicDbAgentWpProjectsService {

    protected entities: EpicWpProject[] = [
        {
            id: 1,
            wpMachineId: 1,
            waferTypeId: 1,
            name: 'Project #1',
            asicFamilyType: 'BABYMOSS',
            orientation: 'North',
            alignmentDie: '1,1',
            homeDie: '3.3',
            alignmentProjectName: 'Align Project A',
            local2GlobalMap: JSON.stringify({ field: 'value' }),
        },
        {
            id: 2,
            wpMachineId: 1,
            waferTypeId: 1,
            name: 'Project #2',
            asicFamilyType: 'BABYMOSS',
            orientation: 'South',
            alignmentDie: '-1,1',
            homeDie: '3.3',
            alignmentProjectName: 'Align Project A',
            local2GlobalMap: JSON.stringify({ field: 'value' }),
        },
        {
            id: 3,
            wpMachineId: 2,
            waferTypeId: 1,
            name: 'Project #3',
            asicFamilyType: 'BABYMOSS',
            orientation: 'South',
            alignmentDie: '0,2',
            homeDie: '3.3',
            alignmentProjectName: 'Project #3',
            local2GlobalMap: JSON.stringify({ field: 'value' }),
        },
    ]

    getAll(filter?: { ids?: number[] }): Observable<EpicWpProject[]> {
        const result = filter?.ids
            ? this.entities.filter(item => filter.ids.includes(item.id))
            : [...this.entities]
        return of(result)
            .pipe(
                delay(50),
            )
    }

    getOneById(waferId: number): Observable<EpicWpProject | undefined> {
        return this.getAll()
            .pipe(
                map(list => list.find(item => item.id === waferId)),
            )
    }

    /**
     * `CreateWaferProbeProject`: the whole reply message, with the refusals of the DB agent in its order (the length of
     * `alignmentProjectName`, the die, the unique name). A blank alignment project is stored as `null`.
     */
    create(createRequest: EpicWpProjectCreateRequest): Observable<Projects.CreateWpProjectReplyMessage> {
        return defer(() => {
            const refusal = alignmentProjectNameRefusal('data.create', createRequest.alignmentProjectName, { blankIsNull: true })
                ?? dieRefusal('data.create', createRequest.alignmentDie)
                ?? this.uniqueNameRefusal(undefined, createRequest.name)
            if (refusal) {
                return of(new Projects.CreateWpProjectReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, { message: refusal }))
            }
            const newWpProject: EpicWpProject = {
                id: (this.entities[this.entities.length - 1]?.id || 0) + 1,
                ...createRequest,
                alignmentDie: formatEpicWpDie(parseEpicWpDie(createRequest.alignmentDie)),
                alignmentProjectName: createRequest.alignmentProjectName?.trim() || null,
            }
            this.entities.push(newWpProject)
            return of(new Projects.CreateWpProjectReplyMessage({ entity: newWpProject }))
        })
            .pipe(
                delay(50),
            )
    }

    /**
     * `UpdateWaferProbeProject`: the whole reply message, with the refusals of the DB agent in its order: the length of
     * `alignmentProjectName` (blank is refused), the die, an unknown id (`NotFound`), the unique name. The machine and
     * the wafer type stay as they are.
     */
    update(id: number, update: EpicWpProjectUpdateRequest): Observable<Projects.UpdateWpProjectReplyMessage> {
        return defer(() => {
            const refusal = alignmentProjectNameRefusal('data.update', update.alignmentProjectName, { blankIsNull: false })
                ?? dieRefusal('data.update', update.alignmentDie)
            if (refusal) {
                return of(new Projects.UpdateWpProjectReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, { message: refusal }))
            }
            const project = this.entities.find(item => item.id === id)
            if (!project) {
                return of(new Projects.UpdateWpProjectReplyMessage(undefined, EpicKafkaReplyStatus.NotFound, {
                    message: `Wafer probe project ${id} not found`,
                }))
            }
            const uniqueRefusal = this.uniqueNameRefusal(id, update.name)
            if (uniqueRefusal) {
                return of(new Projects.UpdateWpProjectReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, { message: uniqueRefusal }))
            }
            const updated: EpicWpProject = {
                ...project,
                name: update.name,
                asicFamilyType: update.asicFamilyType,
                orientation: update.orientation,
                alignmentDie: formatEpicWpDie(parseEpicWpDie(update.alignmentDie)),
                homeDie: update.homeDie,
                alignmentProjectName: update.alignmentProjectName?.trim() || null,
                local2GlobalMap: update.local2GlobalMap,
            }
            this.entities = this.entities.map(item => item.id === id ? updated : item)
            return of(new Projects.UpdateWpProjectReplyMessage({ entity: updated }))
        })
            .pipe(
                delay(50),
            )
    }

    protected uniqueNameRefusal(id: number | undefined, name: string): string | null {
        return this.entities.some(item => item.id !== id && item.name === name) ? UNIQUE_VIOLATION : null
    }

}

/** The text of the DB agent for an alignment project name that is too long, or blank in an update; `null`: no refusal. */
function alignmentProjectNameRefusal(path: string, value: string | null | undefined, options: { blankIsNull: boolean }): string | null {
    if (value === null || value === undefined) {
        return null
    }
    const length = value.trim().length
    if ((length === 0 && !options.blankIsNull) || length > ALIGNMENT_PROJECT_NAME_MAX_LENGTH) {
        return `${path}: alignmentProjectName must be 1 to ${ALIGNMENT_PROJECT_NAME_MAX_LENGTH} characters long`
    }
    return null
}

/** The text of the DB agent for a text that is not a die; `null`: no refusal. */
function dieRefusal(path: string, alignmentDie: string): string | null {
    return parseEpicWpDie(alignmentDie) ? null : `${path}.alignmentDie ${EPIC_WP_DIE_RULE_TEXT}`
}
