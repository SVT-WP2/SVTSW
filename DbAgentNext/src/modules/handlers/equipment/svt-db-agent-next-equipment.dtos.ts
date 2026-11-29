import { IsDateString, IsInt, IsOptional, IsString } from 'class-validator'
import { EpicEquipmentCreateRequest } from 'svt-ts-types'
import { SvtDbAgentKafkaEquipment } from 'svt-ts-types/kafka'


/**
 * `CreateEquipment` payload. The Kafka contract (`EquipmentCreateDto`) and the C++ agent accept a `null`
 * `specification`; the `epic/entities` DTO requires a string, so the request is validated with this one.
 */
export class SvtDbAgentNextEquipmentCreateDto implements EpicEquipmentCreateRequest {

    @IsString()
    name!: string

    @IsInt()
    equipmentTypeId!: number

    @IsString()
    generalLocation!: string

    @IsOptional()
    @IsString()
    specification!: string | null

}

/**
 * `UpdateEquipmentLocation` payload: the move. The contract DTO in `epic/entities` is a reply shape without
 * validators on `note`, so the request is validated with this one: `date` may be `null` or absent (the database
 * stamps the day), `note` may be absent. The request has no user: the agent takes it from the header `svt_userId`,
 * and an unknown key such as `username` or `userId` is refused.
 */
export class SvtDbAgentNextEquipmentLocationRecordDto implements SvtDbAgentKafkaEquipment.UpdateEquipmentLocationMessageData {

    @IsInt()
    equipmentId!: number

    @IsString()
    generalLocation!: string

    @IsOptional()
    @IsDateString({ strict: true })
    date!: string | null

    @IsOptional()
    @IsString()
    note!: string

}
