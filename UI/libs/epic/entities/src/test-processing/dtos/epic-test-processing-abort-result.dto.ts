import { ApiProperty } from '@nestjs/swagger'
import { EpicTestProcessingAbortResult, EpicTestProcessingPhase } from 'svt-ts-types'


/** The answer of `POST /api/test-processing/tests/:testId/abort`: the abort is under way; its end is in the state. */
export class EpicTestProcessingAbortResultDto implements EpicTestProcessingAbortResult {

    @ApiProperty({ type: 'integer' })
    testId: number

    @ApiProperty({ type: 'integer', description: 'The setup whose agent runs the test' })
    testSetupId: number

    @ApiProperty({
        enum: EpicTestProcessingPhase,
        description: 'The phase of the test as the reply of the agent left: aborting while the tool ends it, else recording',
    })
    phase: EpicTestProcessingPhase

}
