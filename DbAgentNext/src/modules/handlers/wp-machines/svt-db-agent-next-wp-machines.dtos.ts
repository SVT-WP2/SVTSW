import { IsInt, IsNumber, IsOptional, IsString } from 'class-validator'
import { EpicWpMachineCreateRequest, EpicWpMachineUpdateRequest } from 'svt-ts-types'
import { EpicWpMachineUpdateInstalledProbeCard, EpicWpMachineUpdateLoadedWafer } from 'svt-ts-types/kafka'


/** `data.create` of `CreateWpMachine`. */
export class SvtDbAgentNextWpMachineCreateDto implements EpicWpMachineCreateRequest {

    @IsString()
    name!: string

    @IsString()
    serialNumber!: string

    @IsString()
    hostName!: string

    /** Enum value `wpConnectionType`. */
    @IsString()
    connectionType!: string

    @IsNumber()
    connectionPort!: number

    /** Enum value `wpGeneralLocation`. */
    @IsString()
    generalLocation!: string

    /** Enum value `wpSwType`. */
    @IsString()
    software!: string

    @IsString()
    swVersion!: string

    /** Enum value `wpVendor`. */
    @IsString()
    vendor!: string

}

/** `data.update` of `UpdateWpMachine`. */
export class SvtDbAgentNextWpMachineUpdateDto implements EpicWpMachineUpdateRequest {

    @IsString()
    hostName!: string

    /** Enum value `wpConnectionType`. */
    @IsString()
    connectionType!: string

    @IsNumber()
    connectionPort!: number

    /** Enum value `wpGeneralLocation`. */
    @IsString()
    generalLocation!: string

    /** Enum value `wpSwType`. */
    @IsString()
    software!: string

    @IsString()
    swVersion!: string

}

/**
 * `UpdateWpMachineLoadedWafer` payload (`WpMachineLoadedWaferUpdateDto` of the Kafka contract): the machine,
 * the wafer to load or `null` to unload, the orientation it is loaded with, and the session the write belongs to. The
 * key `loadedWaferOrientation` may be absent on the wire; the handler then answers that a load needs it (decided
 * 2026-11-16, `docs/01-behaviour-decisions.md` §6.5). The DTO of `epic/entities` lacks the machine id.
 */
export class SvtDbAgentNextWpMachineLoadedWaferDto implements EpicWpMachineUpdateLoadedWafer {

    @IsInt()
    wpMachineId!: number

    @IsOptional()
    @IsInt()
    loadedWaferId!: number | null

    @IsOptional()
    @IsString()
    loadedWaferOrientation!: string | null

    /** The open session of the machine, for the guard of the open session (`docs/messages.md` §3.19). */
    @IsOptional()
    @IsInt()
    sessionId?: number | null

}

/**
 * `UpdateWpMachineInstalledProbeCard` payload (`WpMachineInstalledProbeCardUpdateDto` of the Kafka contract):
 * the machine, the probe card to install or `null` to uninstall, its orientation (optional), and the session the
 * write belongs to.
 */
export class SvtDbAgentNextWpMachineInstalledProbeCardDto implements EpicWpMachineUpdateInstalledProbeCard {

    @IsInt()
    wpMachineId!: number

    @IsOptional()
    @IsInt()
    installedProbeCardId!: number | null

    @IsOptional()
    @IsString()
    installedProbeCardOrientation?: string | null

    /** The open session of the machine, for the guard of the open session (`docs/messages.md` §3.19). */
    @IsOptional()
    @IsInt()
    sessionId?: number | null

}
