import { ApiProperty } from '@nestjs/swagger'
import { IsArray, IsNumber, ValidateNested } from 'class-validator'
import { EpicSvtTestQueueItem, EpicSvtTestQueuePage } from 'svt-ts-types'

import { EpicPageDataDto } from '../../common'

import { EpicSvtTestDto } from './epic-svt-test.dto'


/** One waiting test of `GET /api/svt-tests/queue`, with the test setup whose queue it is in. */
export class EpicSvtTestQueueItemDto implements EpicSvtTestQueueItem {

    @IsNumber()
    @ApiProperty({ type: 'number', description: 'The test setup of the setup configuration of the test' })
    testSetupId: number

    @ValidateNested()
    @ApiProperty({ type: EpicSvtTestDto, description: 'The test, with its status (Queued)' })
    test: EpicSvtTestDto

}

/** `GET /api/svt-tests/queue`: a page of the waiting tests in the order in which they run, and the number of all of them. */
export class EpicSvtTestQueueDto extends EpicPageDataDto<EpicSvtTestQueueItemDto> implements EpicSvtTestQueuePage {

    @IsArray()
    @ApiProperty({ type: EpicSvtTestQueueItemDto, isArray: true })
    items: EpicSvtTestQueueItemDto[]

}
