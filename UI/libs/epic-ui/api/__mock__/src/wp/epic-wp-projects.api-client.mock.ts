import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import { Injectable } from '@angular/core'
import { EpicWpProjectsApiClient } from 'epic-ui/api'
import { defer, delay, Observable, of, switchMap, throwError } from 'rxjs'
import {
    EPIC_WP_DIE_RULE_TEXT,
    EpicWpProject,
    EpicWpProjectCreateRequest,
    EpicWpProjectUpdateRequest,
    formatEpicWpDie,
    parseEpicWpDie,
} from 'svt-ts-types'


/** The texts of the BFF that the mock answers with (the DB agent's, `DbAgentNext/docs/messages.md` §1.4 and §3.8). */
export namespace EpicWpProjectsMock {

    export const UNIQUE_VIOLATION = 'Failed entry creation: an entry with the same unique value already exists'

    /** The longest alignment project name, after trimming (`WaferProbeProject.alignmentProjectName`). */
    export const ALIGNMENT_PROJECT_NAME_MAX_LENGTH = 100

    /** The refusal of the DB agent for an alignment project name that is too long, or blank in an update. */
    export function alignmentProjectNameText(path: 'data.create' | 'data.update'): string {
        return `${path}: alignmentProjectName must be 1 to ${ALIGNMENT_PROJECT_NAME_MAX_LENGTH} characters long`
    }

    export function notFoundText(id: number): string {
        return `Wafer probe project ${id} not found`
    }

}

/**
 * The made-up projects of the mock: dies in the form `col,row`, made-up alignment projects (the third aligns on
 * itself), and one row from before the die rule (`1.1`), as a database written before #461 may hold.
 */
export function getMockEpicWpProjectsList(): EpicWpProject[] {
    return [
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
        {
            id: 4,
            wpMachineId: 2,
            waferTypeId: 1,
            name: 'Project #4',
            asicFamilyType: 'BABYMOSS',
            orientation: 'East',
            alignmentDie: '1.1',
            homeDie: '3.3',
            alignmentProjectName: null,
            local2GlobalMap: JSON.stringify({ field: 'value' }),
        },
    ]
}


/**
 * The mock twin of `EpicWpProjectsApiClient`. The create and the update answer as the BFF and the DB agent do, in their
 * order: a text that is not a die (`400` of the BFF); an alignment project name longer than 100 characters after
 * trimming, or blank in an update (`400` of the agent; a blank one in a create is not set); an unknown project (`404`);
 * a name of another project (`400`). The die is stored in its written form (`12, -3` → `12,-3`), the name trimmed.
 */
@Injectable()
export class EpicWpProjectsApiClientMock extends EpicWpProjectsApiClient {

    protected entitiesList = getMockEpicWpProjectsList()

    override fetchAll(): Observable<EpicWpProject[]> {
        return of(this.entitiesList)
            .pipe(
                delay(100),
            )
    }

    override fetchOne(entityId: number): Observable<EpicWpProject> {
        return of(this.entitiesList.find(item => item.id === entityId)!)
            .pipe(
                switchMap((entity) =>
                    entity
                        ? of(entity)
                        : throwError(() => new Error(`Entity with id ${entityId} not found`)),
                ),
                delay(100),
            )
    }

    override create(payload: EpicWpProjectCreateRequest): Observable<EpicWpProject> {
        return defer(() => {
            const refusal = this.inputRefusal('data.create', payload)
                ?? this.uniqueNameRefusal(undefined, payload.name)
            if (refusal) {
                return throwError(() => refusal)
            }
            const entity: EpicWpProject = {
                ...payload,
                id: this.entitiesList.length ? this.entitiesList[this.entitiesList.length - 1].id + 1 : 1,
                alignmentDie: formatEpicWpDie(parseEpicWpDie(payload.alignmentDie)!),
                alignmentProjectName: payload.alignmentProjectName?.trim() || null,
            }
            this.entitiesList = [...this.entitiesList, entity]
            return of(entity)
        })
            .pipe(
                delay(500),
            )
    }

    override update(entityId: number, payload: EpicWpProjectUpdateRequest): Observable<EpicWpProject> {
        return defer(() => {
            const inputRefusal = this.inputRefusal('data.update', payload)
            if (inputRefusal) {
                return throwError(() => inputRefusal)
            }
            const entity = this.entitiesList.find(item => item.id === entityId)
            if (!entity) {
                return throwError(() => httpError(HttpStatusCode.NotFound, EpicWpProjectsMock.notFoundText(entityId)))
            }
            const uniqueRefusal = this.uniqueNameRefusal(entityId, payload.name)
            if (uniqueRefusal) {
                return throwError(() => uniqueRefusal)
            }
            const updated: EpicWpProject = {
                ...entity,
                name: payload.name,
                asicFamilyType: payload.asicFamilyType,
                orientation: payload.orientation,
                alignmentDie: formatEpicWpDie(parseEpicWpDie(payload.alignmentDie)!),
                homeDie: payload.homeDie,
                alignmentProjectName: payload.alignmentProjectName?.trim() || null,
                local2GlobalMap: payload.local2GlobalMap,
            }
            this.entitiesList = this.entitiesList.map(item => item.id === entityId ? updated : item)
            return of(updated)
        })
            .pipe(
                delay(500),
            )
    }

    /**
     * The `400` of the BFF for a text that is not a die, then that of the DB agent for the length of the alignment
     * project name (blank: not set in a create, refused in an update).
     */
    protected inputRefusal(
        path: 'data.create' | 'data.update',
        payload: { alignmentDie: string; alignmentProjectName?: string | null },
    ): HttpErrorResponse | null {
        if (!parseEpicWpDie(payload.alignmentDie)) {
            return httpError(HttpStatusCode.BadRequest, `alignmentDie ${EPIC_WP_DIE_RULE_TEXT}`)
        }
        const name = payload.alignmentProjectName
        if (typeof name === 'string') {
            const length = name.trim().length
            if ((length === 0 && path === 'data.update') || length > EpicWpProjectsMock.ALIGNMENT_PROJECT_NAME_MAX_LENGTH) {
                return httpError(HttpStatusCode.BadRequest, EpicWpProjectsMock.alignmentProjectNameText(path))
            }
        }
        return null
    }

    /** The `400` of the DB agent for a name that another project has. */
    protected uniqueNameRefusal(entityId: number | undefined, name: string): HttpErrorResponse | null {
        return this.entitiesList.some(item => item.id !== entityId && item.name === name)
            ? httpError(HttpStatusCode.BadRequest, EpicWpProjectsMock.UNIQUE_VIOLATION)
            : null
    }

}

function httpError(status: HttpStatusCode.BadRequest | HttpStatusCode.NotFound, message: string): HttpErrorResponse {
    const statusText = status === HttpStatusCode.NotFound ? 'Not Found' : 'Bad Request'
    return new HttpErrorResponse({ status, statusText, error: { statusCode: status, message, error: statusText } })
}
