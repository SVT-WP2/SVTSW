import { Injectable } from '@nestjs/common'
import { intersection } from 'lodash-es'
import { defer, delay, map, Observable, of } from 'rxjs'
import { EpicSvtTestType, EpicSvtTestTypeCreateRequest, EpicSvtTestTypesListQuery, EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaSvtTestTypes } from 'svt-ts-types/kafka'

import { getEnumsCollection } from './epic-db-agent-enums.service'
import { EpicDbAgentSvtTestTypeConfigsService } from './epic-db-agent-svt-test-type-configs.service'

import Types = SvtDbAgentKafkaSvtTestTypes


/** The longest `family` and `familyTestType` of a test type, in characters, after trimming (`varchar(100)`). */
const FAMILY_MAX_LENGTH = 100

/** The texts of the DB agent for the family of a test type (`DbAgentNext/docs/messages.md` §3.13). */
export const EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS = {
    createPair: 'data.create.family and data.create.familyTestType are given together',
    updatePair: 'data.update.family and data.update.familyTestType are given together: two texts, or two nulls to clear them',
    emptyUpdate: 'data.update must hold dutTypes, or family and familyTestType',
    length: (key: string) => `${key} must be 1 to ${FAMILY_MAX_LENGTH} characters long`,
    notFound: (id: number) => `Test type ${id} not found`,
} as const

/**
 * The SVT test types of the mock DB agent, in memory: two with the Dummy family, two without one. The create and the
 * update answer the whole reply message, with the refusals of the DB agent in its order (the type and the length of the
 * two texts after the trim, then the pair, then an unknown id), and store the texts trimmed.
 */
@Injectable()
export class EpicDbAgentSvtTestTypesService {

    protected data: EpicSvtTestType[] = [
        {
            id: 1,
            name: 'Test type #1',
            dutTypes: [getEnumsCollection().dutType[0]],
            family: 'Dummy',
            familyTestType: 'VoltageSweep',
        },
        {
            id: 2,
            name: 'Test type #2',
            dutTypes: [getEnumsCollection().dutType[0], getEnumsCollection().dutType[1]],
            family: 'Dummy',
            familyTestType: 'SelfCheck',
        },
        {
            id: 3,
            name: 'Test type #3',
            dutTypes: [getEnumsCollection().dutType[0], getEnumsCollection().dutType[1]],
            family: null,
            familyTestType: null,
        },
        {
            id: 4,
            name: 'Test type #4',
            dutTypes: [getEnumsCollection().dutType[1]],
            family: null,
            familyTestType: null,
        },
    ]

    constructor(protected readonly epicDbAgentSvtTestTypeConfigsService: EpicDbAgentSvtTestTypeConfigsService) {
    }

    getAll(queryFilter?: EpicSvtTestTypesListQuery): Observable<EpicSvtTestType[]> {
        const result = this.data
            .filter(item =>
                (!queryFilter?.ids || queryFilter.ids.includes(item.id))
                && (!queryFilter?.dutTypes || intersection(item.dutTypes, queryFilter.dutTypes).length),
            )

        return of(result)
            .pipe(
                delay(50),
            )
    }

    getOneById(entityId: number): Observable<EpicSvtTestType | undefined> {
        return this.getAll({ ids: [entityId] })
            .pipe(
                map(list => list[0]),
            )
    }

    /** `CreateSvtTestType`: `null` and an absent key are the same; one text without the other is a `BadRequest`. */
    create(createRequest: EpicSvtTestTypeCreateRequest): Observable<Types.CreateSvtTestTypeReplyMessage> {
        return defer(() => {
            const family = trimmedFamilyText(createRequest.family) ?? null
            const familyTestType = trimmedFamilyText(createRequest.familyTestType) ?? null
            const refusal = familyTextsRefusal('data.create', createRequest)
                ?? ((family === null) !== (familyTestType === null) ? EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.createPair : null)
            if (refusal) {
                return of(new Types.CreateSvtTestTypeReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, { message: refusal }))
            }

            const typeId = (this.data[this.data.length - 1]?.id || 0) + 1
            return this.epicDbAgentSvtTestTypeConfigsService.create({
                testTypeId: typeId,
                ...createRequest.testTypeConfig,
            })
                .pipe(
                    map(() => {
                        const newSvtTestType: EpicSvtTestType = {
                            id: typeId,
                            name: createRequest.name,
                            dutTypes: createRequest.dutTypes,
                            family: family as string | null,
                            familyTestType: familyTestType as string | null,
                        }

                        this.data.push(newSvtTestType)

                        return new Types.CreateSvtTestTypeReplyMessage({ entity: newSvtTestType })
                    }),
                )
        })
    }

    /**
     * `UpdateSvtTestType`: the DUT types when `dutTypes` is there; the family when its two keys are there (two texts set
     * it, two `null`s clear it); an absent key keeps its value. Refused as the DB agent does: a text that is not 1 to 100
     * characters after the trim, a body without a key, one key of the pair without the other (or a `null` with a text),
     * then an unknown id (`NotFound`).
     */
    update(svtTestTypeId: number, updateRequest: EpicSvtTestTypeUpdateRequest): Observable<Types.UpdateSvtTestTypeReplyMessage> {
        return defer(() => {
            const refusal = familyTextsRefusal('data.update', updateRequest) ?? updateRefusal(updateRequest)
            if (refusal) {
                return of(new Types.UpdateSvtTestTypeReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, { message: refusal }))
            }
            const testType = this.data.find(item => item.id === svtTestTypeId)
            if (!testType) {
                return of(new Types.UpdateSvtTestTypeReplyMessage(undefined, EpicKafkaReplyStatus.NotFound, {
                    message: EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.notFound(svtTestTypeId),
                }))
            }

            const family = trimmedFamilyText(updateRequest.family)
            const updated: EpicSvtTestType = {
                ...testType,
                ...(updateRequest.dutTypes ? { dutTypes: updateRequest.dutTypes } : {}),
                ...(family !== undefined
                    ? { family: family as string | null, familyTestType: trimmedFamilyText(updateRequest.familyTestType) as string | null }
                    : {}),
            }
            this.data = this.data.map(item => item.id === svtTestTypeId ? updated : item)

            return of(new Types.UpdateSvtTestTypeReplyMessage({ entity: updated }))
        })
            .pipe(
                delay(50),
            )
    }

}

/** A value of `family` or `familyTestType` as the DB agent reads it: a text trimmed; anything else as it is. */
function trimmedFamilyText(value: unknown): unknown {
    return typeof value === 'string' ? value.trim() : value
}

/**
 * The check of the DTO of the DB agent: each of the two keys, when it is not absent or `null`, is a text of 1 to 100
 * characters (code points) after the trim. `null`: no refusal.
 */
function familyTextsRefusal(path: string, request: { family?: unknown; familyTestType?: unknown }): string | null {
    const violations = (['family', 'familyTestType'] as const).flatMap((key) => {
        const value = trimmedFamilyText(request[key])
        if (value === undefined || value === null) {
            return []
        }
        if (typeof value !== 'string') {
            return [EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.length(key), `${key} must be a string`]
        }
        const length = [...value].length
        return length >= 1 && length <= FAMILY_MAX_LENGTH ? [] : [EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.length(key)]
    })

    return violations.length ? `${path}: ${violations.join('; ')}` : null
}

/** The checks of the handler of `UpdateSvtTestType`, after the DTO: a key at all, then the pair. `null`: no refusal. */
function updateRefusal(update: EpicSvtTestTypeUpdateRequest): string | null {
    const family = trimmedFamilyText(update.family)
    const familyTestType = trimmedFamilyText(update.familyTestType)

    if ((update.dutTypes ?? undefined) === undefined && family === undefined && familyTestType === undefined) {
        return EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.emptyUpdate
    }
    const isKept = family === undefined && familyTestType === undefined
    const isSet = typeof family === 'string' && typeof familyTestType === 'string'
    const isCleared = family === null && familyTestType === null

    return isKept || isSet || isCleared ? null : EPIC_DB_AGENT_SVT_TEST_TYPE_TEXTS.updatePair
}
