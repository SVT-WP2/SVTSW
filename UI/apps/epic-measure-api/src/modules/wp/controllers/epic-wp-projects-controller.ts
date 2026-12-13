import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Get,
    NotFoundException,
    Param,
    ParseIntPipe,
    Post,
    Put,
    SerializeOptions,
    UseInterceptors,
} from '@nestjs/common'
import { ApiBody, ApiResponse } from '@nestjs/swagger'
import { EpicWpProjectCreateDto, EpicWpProjectDto, EpicWpProjectUpdateDto, processKafkaReplyError } from 'epic/entities'
import { firstValueFrom } from 'rxjs'
import { SvtUserRole } from 'svt-ts-types'

import { EpicRoles } from '../../auth'
import { EpicWpProjectsService } from '../services'


@Controller('/wp-projects')
export class EpicWpProjectsController {

    constructor(private readonly epicWpProjectsService: EpicWpProjectsService) {
    }

    @Get()
    @ApiResponse({ type: EpicWpProjectDto, isArray: true })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicWpProjectDto })
    async getAll(): Promise<EpicWpProjectDto[]> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicWpProjectsService.getAll())
        ))
    }

    @Get('/:id')
    @ApiResponse({ type: EpicWpProjectDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicWpProjectDto })
    async getOne(@Param('id', ParseIntPipe) id: number): Promise<EpicWpProjectDto> {
        const result = await processKafkaReplyError(() => (
            firstValueFrom(
                this.epicWpProjectsService.getAll(),
            )
        ))

        const entity = result?.find(item => item.id === +id)

        if (!entity) {
            throw new NotFoundException(`WpProject does not exist: ${id}`)
        }

        return entity
    }

    @Post()
    @ApiBody({ type: EpicWpProjectCreateDto })
    @ApiResponse({ type: EpicWpProjectDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicWpProjectDto })
    async create(@Body() body: EpicWpProjectCreateDto): Promise<EpicWpProjectDto> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicWpProjectsService.create(body))
        ))
    }

    /**
     * Changes a project (`UpdateWaferProbeProject`): every value but the machine and the wafer type. An `Expert` and the
     * roles above it (`403` for a `User`); `404` for an unknown project, `400` with the DB agent's text for a refusal.
     */
    @Put('/:id')
    @EpicRoles(SvtUserRole.Expert)
    @ApiBody({ type: EpicWpProjectUpdateDto })
    @ApiResponse({ type: EpicWpProjectDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicWpProjectDto })
    async update(@Param('id', ParseIntPipe) id: number, @Body() body: EpicWpProjectUpdateDto): Promise<EpicWpProjectDto> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicWpProjectsService.update(id, body))
        ))
    }

}
