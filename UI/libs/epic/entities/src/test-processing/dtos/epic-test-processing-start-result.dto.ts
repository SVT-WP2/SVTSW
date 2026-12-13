import { ApiProperty } from '@nestjs/swagger'
import { EpicDateTimeString, EpicTestProcessingStartResult } from 'svt-ts-types'


/** The answer of `POST /api/test-processing/tests/:testId/start`: the agent accepted the test and recorded its start. */
export class EpicTestProcessingStartResultDto implements EpicTestProcessingStartResult {

    @ApiProperty({ type: 'integer' })
    testId: number

    @ApiProperty({ type: 'integer', description: 'The setup whose agent runs the test' })
    testSetupId: number

    @ApiProperty({ type: 'string', format: 'date-time', description: 'When the agent accepted the test (current.acceptedAt of the state)' })
    acceptedAt: EpicDateTimeString

}
