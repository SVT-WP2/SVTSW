import { ApiProperty } from '@nestjs/swagger'
import { IsArray, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator'
import { EpicApiPager, EpicSvtTestQueueListQuery } from 'svt-ts-types'

import { TransformQueryNumberArray } from '../../common'


/** The largest id of a row: the ids of the database are `integer` (4 bytes). */
const EPIC_SVT_TEST_SETUP_ID_MAX = 2147483647

/**
 * The query string of `GET /api/svt-tests/queue`: the filter `testSetupIds`, and `limit` and `offset` as the list of the
 * tests takes them (`EpicSvtTestsGetAllParamsDto`). A wrong value is a 400 of the BFF; a negative pager the DB agent
 * refuses, also a 400.
 */
export class EpicSvtTestQueueGetAllParamsDto implements EpicSvtTestQueueListQuery, Partial<EpicApiPager> {

    @IsArray()
    @IsInt({ each: true })
    @Min(1, { each: true })
    @Max(EPIC_SVT_TEST_SETUP_ID_MAX, { each: true })
    @TransformQueryNumberArray()
    @ApiProperty({ type: 'number', isArray: true, required: false, description: 'Only the waiting tests of these test setups' })
    @IsOptional()
    testSetupIds?: number[]

    @IsNumber()
    @ApiProperty({ type: 'number', default: 40 })
    @IsOptional()
    @Max(10 * 1000)
    limit?: number = 40

    @IsNumber()
    @ApiProperty({ type: 'number', default: 0 })
    @IsOptional()
    offset?: number = 0

}
