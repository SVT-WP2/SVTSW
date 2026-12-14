import { ApiProperty } from '@nestjs/swagger'
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, Max, Min } from 'class-validator'
import { EpicSupervisorTestsRequest } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { TransformKeepPlainValue } from '../../common'


/** The `400` of a `testIds` that is not a list of 1 to 100 different integers from 1 to 2147483647. */
const TEST_IDS_MESSAGE = `testIds must be a list of 1 to ${SvtSupervisorKafka.MAX_TEST_IDS} different test ids, `
    + `each an integer from 1 to ${SvtSupervisorKafka.MAX_ID}`

/**
 * The body of `POST /api/supervisor/tests/run` and `POST /api/supervisor/tests/cancel` (#488): `testIds`, 1 to 100
 * different integers from 1 to 2147483647, as `RunTests` and `CancelTests` of the Supervisor take them. The member keeps
 * the value of the JSON (`TransformKeepPlainValue`): a text is no id. Every failure has the one text
 * `TEST_IDS_MESSAGE`. The route checks it with `forbidNonWhitelisted` (another key is a `400` too) before it sends;
 * the Supervisor checks again.
 */
export class EpicSupervisorTestsRequestDto implements EpicSupervisorTestsRequest {

    static readonly TEST_IDS_MESSAGE = TEST_IDS_MESSAGE

    @ApiProperty({
        type: 'integer',
        isArray: true,
        minItems: 1,
        maxItems: SvtSupervisorKafka.MAX_TEST_IDS,
        uniqueItems: true,
        description: `1 to ${SvtSupervisorKafka.MAX_TEST_IDS} different test ids (SvtTestList.id), each from 1 to `
            + `${SvtSupervisorKafka.MAX_ID}`,
    })
    @TransformKeepPlainValue()
    @IsArray({ message: TEST_IDS_MESSAGE })
    @ArrayMinSize(1, { message: TEST_IDS_MESSAGE })
    @ArrayMaxSize(SvtSupervisorKafka.MAX_TEST_IDS, { message: TEST_IDS_MESSAGE })
    @ArrayUnique({ message: TEST_IDS_MESSAGE })
    @IsInt({ each: true, message: TEST_IDS_MESSAGE })
    @Min(1, { each: true, message: TEST_IDS_MESSAGE })
    @Max(SvtSupervisorKafka.MAX_ID, { each: true, message: TEST_IDS_MESSAGE })
    testIds: number[]

}
