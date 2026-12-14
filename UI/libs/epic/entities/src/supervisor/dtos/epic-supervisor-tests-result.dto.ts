import { ApiProperty } from '@nestjs/swagger'
import { EpicSupervisorTestOutcome, EpicSupervisorTestResult, EpicSupervisorTestsResult } from 'svt-ts-types'


/** What `RunTests` or `CancelTests` of the Supervisor did with one test, as the Supervisor answered it. */
export class EpicSupervisorTestResultDto implements EpicSupervisorTestResult {

    @ApiProperty({ type: 'integer' })
    testId: number

    @ApiProperty({ enum: EpicSupervisorTestOutcome, description: 'queued, cancelled, aborting, or refused (message says why)' })
    outcome: EpicSupervisorTestOutcome

    @ApiProperty({ type: 'integer', nullable: true, description: 'The setup of the test; null when the test is not in the DB' })
    testSetupId: number | null

    @ApiProperty({ type: 'string', nullable: true, description: 'For refused: what is wrong and what to do; else null' })
    message: string | null

}

/**
 * The answer of `POST /api/supervisor/tests/run` and `POST /api/supervisor/tests/cancel` (#488): one item per test id
 * of the request, in its order, passed on as the Supervisor gave them.
 */
export class EpicSupervisorTestsResultDto implements EpicSupervisorTestsResult {

    @ApiProperty({ type: EpicSupervisorTestResultDto, isArray: true })
    items: EpicSupervisorTestResultDto[]

}
