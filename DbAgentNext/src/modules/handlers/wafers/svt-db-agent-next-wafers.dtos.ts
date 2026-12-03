import { IsDateString, IsInt, IsNumber, IsOptional, IsString } from 'class-validator'
import { EpicDateString, EpicWaferCreateRequest, EpicWaferUpdateRequest } from 'svt-ts-types'
import { SvtDbAgentKafkaWafers } from 'svt-ts-types/kafka'


/** `data.create` of `CreateWafer`. */
export class SvtDbAgentNextWaferCreateDto implements EpicWaferCreateRequest {

    @IsString()
    serialNumber!: string

    @IsNumber()
    batchNumber!: number

    @IsOptional()
    @IsDateString({ strict: true })
    thinningDate!: EpicDateString

    @IsOptional()
    @IsDateString({ strict: true })
    dicingDate!: EpicDateString

    @IsOptional()
    @IsDateString({ strict: true })
    productionDate!: EpicDateString

    @IsNumber()
    waferTypeId!: number

    @IsOptional()
    @IsString()
    generalLocation!: string | null

}

/** `data.update` of `UpdateWafer`. */
export class SvtDbAgentNextWaferUpdateDto implements EpicWaferUpdateRequest {

    @IsOptional()
    @IsDateString({ strict: true })
    thinningDate!: EpicDateString | null

    @IsOptional()
    @IsDateString({ strict: true })
    dicingDate!: EpicDateString | null

    @IsOptional()
    @IsDateString({ strict: true })
    productionDate!: EpicDateString | null

}

/**
 * `UpdateWaferLocation` payload: the move. The contract DTO in `epic/entities` is a reply shape without validators
 * on `note`, so the request is validated with this one: `date` may be `null` or absent (the database stamps the
 * day), `note` may be absent. The request has no user: the agent takes it from the header `svt_userId`, and an
 * unknown key such as `username` or `userId` is refused.
 */
export class SvtDbAgentNextWaferLocationRecordDto implements SvtDbAgentKafkaWafers.UpdateWaferLocationMessageData {

    @IsInt()
    waferId!: number

    @IsString()
    generalLocation!: string

    @IsOptional()
    @IsDateString({ strict: true })
    date!: string | null

    @IsOptional()
    @IsString()
    note!: string

}
