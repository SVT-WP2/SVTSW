import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { EpicSvtTestTypeConfigsApiClient, EpicSvtTestTypesApiClient } from 'epic-ui/api'
import { EpicEnumsMock } from 'epic-ui/api/__mock__'
import { defer, delay, map, Observable, of, throwError } from 'rxjs'
import { EpicSvtTestType, EpicSvtTestTypeCreateRequest, EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'


/**
 * The rules of the DB agent for the family of a test type (`DbAgentNext/docs/messages.md` §3.13), as the mock client
 * answers them: the texts that the BFF passes on in a `400` (or `404`), and the checks in the order of the DB agent.
 */
export namespace EpicSvtTestTypesMock {

    /** The longest `family` and `familyTestType`, in characters, after trimming (`varchar(100)`). */
    export const FAMILY_MAX_LENGTH = 100

    export const CREATE_PAIR_TEXT = 'data.create.family and data.create.familyTestType are given together'

    export const UPDATE_PAIR_TEXT = 'data.update.family and data.update.familyTestType are given together: '
        + 'two texts, or two nulls to clear them'

    export const EMPTY_UPDATE_TEXT = 'data.update must hold dutTypes, or family and familyTestType'

    export function lengthText(key: 'family' | 'familyTestType'): string {
        return `${key} must be 1 to ${FAMILY_MAX_LENGTH} characters long`
    }

    export function notFoundText(id: number): string {
        return `Test type ${id} not found`
    }

    /** A value of `family` or `familyTestType` as the DB agent reads it: a text trimmed; anything else as it is. */
    export function trimmedText(value: unknown): unknown {
        return typeof value === 'string' ? value.trim() : value
    }

    /**
     * The check of the DTO of the DB agent: each of the two keys, when it is not absent or `null`, is a text of 1 to 100
     * characters (code points) after the trim. `null`: no refusal.
     */
    export function textsRefusal(
        path: 'data.create' | 'data.update', request: { family?: unknown; familyTestType?: unknown }): string | null {

        const violations = (['family', 'familyTestType'] as const).flatMap((key) => {
            const value = trimmedText(request[key])
            if (value === undefined || value === null) {
                return []
            }
            if (typeof value !== 'string') {
                return [lengthText(key), `${key} must be a string`]
            }
            const length = [...value].length
            return length >= 1 && length <= FAMILY_MAX_LENGTH ? [] : [lengthText(key)]
        })

        return violations.length ? `${path}: ${violations.join('; ')}` : null
    }

    /** `CreateSvtTestType`: the texts, then both or neither (`null` and absent are the same). `null`: no refusal. */
    export function createRefusal(create: EpicSvtTestTypeCreateRequest): string | null {
        const hasFamily = (trimmedText(create.family) ?? null) !== null
        const hasFamilyTestType = (trimmedText(create.familyTestType) ?? null) !== null

        return textsRefusal('data.create', create)
            ?? (hasFamily !== hasFamilyTestType ? CREATE_PAIR_TEXT : null)
    }

    /** `UpdateSvtTestType`: the texts, a key at all, then two texts, two `null`s or neither key. `null`: no refusal. */
    export function updateRefusal(update: EpicSvtTestTypeUpdateRequest): string | null {
        const family = trimmedText(update.family)
        const familyTestType = trimmedText(update.familyTestType)
        const isKept = family === undefined && familyTestType === undefined
        const isSet = typeof family === 'string' && typeof familyTestType === 'string'
        const isCleared = family === null && familyTestType === null

        return textsRefusal('data.update', update)
            ?? ((update.dutTypes ?? undefined) === undefined && isKept ? EMPTY_UPDATE_TEXT : null)
            ?? (isKept || isSet || isCleared ? null : UPDATE_PAIR_TEXT)
    }

    /** The error of the BFF for a refusal of the DB agent: its text in the usual body. */
    export function httpError(status: HttpStatusCode.BadRequest | HttpStatusCode.NotFound, message: string): HttpErrorResponse {
        const statusText = status === HttpStatusCode.BadRequest ? 'Bad Request' : 'Not Found'
        return new HttpErrorResponse({ status, statusText, error: { statusCode: status, message, error: statusText } })
    }

}

export function getMockEpicSvtTestType(): EpicSvtTestType[] {
    return [
        {
            id: 1,
            name: 'Test Type #1',
            dutTypes: [EpicEnumsMock.getEnumsCollection().dutType[0]],
            family: 'Dummy',
            familyTestType: 'VoltageSweep',
        },
        {
            id: 2,
            name: 'Test Type #2',
            dutTypes: [EpicEnumsMock.getEnumsCollection().dutType[0], EpicEnumsMock.getEnumsCollection().dutType[2]],
            family: 'Dummy',
            familyTestType: 'SelfCheck',
        },
        {
            id: 3,
            name: 'Test Type #3',
            dutTypes: [EpicEnumsMock.getEnumsCollection().dutType[1]],
            family: null,
            familyTestType: null,
        },
        {
            id: 4,
            name: 'Test Type #4',
            dutTypes: [EpicEnumsMock.getEnumsCollection().dutType[2]],
            family: null,
            familyTestType: null,
        },
    ]
}

@Injectable()
export class EpicSvtTestTypesApiClientMock extends EpicSvtTestTypesApiClient {

    protected readonly epicSvtTestTypeConfigsApiClient = inject(EpicSvtTestTypeConfigsApiClient)

    protected data: EpicSvtTestType[] = [...getMockEpicSvtTestType()]

    override fetchList(): Observable<EpicSvtTestType[]> {
        return of(this.data)
            .pipe(
                delay(500),
            )
    }

    /** Refused as the DB agent does (`EpicSvtTestTypesMock.createRefusal`); the two texts are stored trimmed. */
    override create(payload: EpicSvtTestTypeCreateRequest): Observable<EpicSvtTestType> {
        const refusal = EpicSvtTestTypesMock.createRefusal(payload)
        if (refusal) {
            return throwError(() => EpicSvtTestTypesMock.httpError(HttpStatusCode.BadRequest, refusal))
        }

        const newId = this.data.length ? this.data[this.data.length - 1].id + 1 : 1
        return this.epicSvtTestTypeConfigsApiClient
            .create({
                ...payload.testTypeConfig,
                testTypeId: newId,
            })
            .pipe(
                map(() => {
                    const entity: EpicSvtTestType = {
                        id: newId,
                        name: payload.name,
                        dutTypes: payload.dutTypes,
                        // the DB agent stores them trimmed; `null` and an absent key are the same
                        family: (EpicSvtTestTypesMock.trimmedText(payload.family) ?? null) as string | null,
                        familyTestType: (EpicSvtTestTypesMock.trimmedText(payload.familyTestType) ?? null) as string | null,
                    }
                    this.data = [...this.data, entity]
                    return entity
                }),
                delay(500),
            )
    }

    /**
     * As the DB agent: refused first (`EpicSvtTestTypesMock.updateRefusal`), then `404` for an unknown id; an absent key
     * keeps its value, two `null`s clear the family, two texts are stored trimmed.
     */
    override update(entityId: number, update: EpicSvtTestTypeUpdateRequest): Observable<EpicSvtTestType> {
        return defer(() => {
            const refusal = EpicSvtTestTypesMock.updateRefusal(update)
            if (refusal) {
                return throwError(() => EpicSvtTestTypesMock.httpError(HttpStatusCode.BadRequest, refusal))
            }
            const entity = this.data.find(item => item.id === entityId)
            if (!entity) {
                const message = EpicSvtTestTypesMock.notFoundText(entityId)
                return throwError(() => EpicSvtTestTypesMock.httpError(HttpStatusCode.NotFound, message))
            }

            const family = EpicSvtTestTypesMock.trimmedText(update.family)
            const entityUpdated: EpicSvtTestType = {
                ...entity,
                ...(update.dutTypes ? { dutTypes: update.dutTypes } : {}),
                ...(family !== undefined
                    ? {
                        family: family as string | null,
                        familyTestType: EpicSvtTestTypesMock.trimmedText(update.familyTestType) as string | null,
                    }
                    : {}),
            }
            this.data = this.data.map(item => item.id === entityId ? entityUpdated : item)

            return of(entityUpdated)
        })
            .pipe(
                delay(300),
            )
    }

}

