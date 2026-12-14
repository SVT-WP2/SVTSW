import {
    Body,
    ClassSerializerInterceptor,
    Controller,
    Get,
    NotFoundException,
    Param,
    ParseIntPipe,
    Post,
    Query,
    SerializeOptions,
    UseInterceptors,
} from '@nestjs/common'
import { ApiBody, ApiResponse } from '@nestjs/swagger'
import {
    EpicPageDataDto,
    EpicSvtTestCreateDto,
    EpicSvtTestDto,
    EpicSvtTestQueueDto,
    EpicSvtTestQueueGetAllParamsDto,
    EpicSvtTestsGetAllParamsDto,
    EpicSvtTestsListDto,
    processKafkaReplyError,
} from 'epic/entities'
import { firstValueFrom } from 'rxjs'

import { EpicSvtTestsService } from '../services'


@Controller('/svt-tests')
export class EpicSvtTestsController {

    constructor(private readonly epicSvtTestsService: EpicSvtTestsService) {
    }

    @Get()
    @ApiResponse({ type: EpicPageDataDto<EpicSvtTestDto> })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicPageDataDto<EpicSvtTestDto> })
    async getAll(@Query() params: EpicSvtTestsGetAllParamsDto): Promise<EpicSvtTestsListDto> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicSvtTestsService.getAll(
                {
                    ids: params.ids?.length ? params.ids : undefined,
                    dutEntityNames: params.dutEntityNames?.length ? params.dutEntityNames : undefined,
                    dutId: params.dutId ? +params.dutId : undefined,
                    statuses: params.statuses?.length ? params.statuses : undefined,
                    testTypeConfigIds: params.testTypeConfigIds?.length ? params.testTypeConfigIds : undefined,
                    testSetupConfigIds: params.testSetupConfigIds?.length ? params.testSetupConfigIds : undefined,
                    createdAtFrom: params.createdAtFrom || undefined,
                    createdAtTo: params.createdAtTo || undefined,
                    startedAtFrom: params.startedAtFrom || undefined,
                    startedAtTo: params.startedAtTo || undefined,
                    finishedAtFrom: params.finishedAtFrom || undefined,
                    finishedAtTo: params.finishedAtTo || undefined,
                },
                {
                    limit: params.limit,
                    offset: params.offset,
                },
            ))
        ))
    }

    /**
     * The waiting tests, in the order in which they run, of every setup or of `testSetupIds`, with a pager as the list.
     * Declared before `/:id`, which would take the path `queue` (and answer 400: it is no number).
     */
    @Get('/queue')
    @ApiResponse({ type: EpicSvtTestQueueDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicSvtTestQueueDto })
    async getQueue(@Query() params: EpicSvtTestQueueGetAllParamsDto): Promise<EpicSvtTestQueueDto> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicSvtTestsService.getQueue(
                {
                    testSetupIds: params.testSetupIds?.length ? params.testSetupIds : undefined,
                },
                {
                    limit: params.limit,
                    offset: params.offset,
                },
            ))
        ))
    }

    @Get('/:id')
    @ApiResponse({ type: EpicSvtTestDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicSvtTestDto })
    async getOne(@Param('id', ParseIntPipe) id: number): Promise<EpicSvtTestDto> {
        const list = await processKafkaReplyError(() => (
            firstValueFrom(
                this.epicSvtTestsService.getAll({ ids: [+id] }),
            )
        ))

        const entity = list.items.find(item => item.id === +id)

        if (!entity) {
            throw new NotFoundException(`SvtTest does not exist: ${id}`)
        }

        return entity
    }

    @Post()
    @ApiBody({ type: EpicSvtTestCreateDto })
    @ApiResponse({ type: EpicSvtTestDto })
    @UseInterceptors(ClassSerializerInterceptor)
    @SerializeOptions({ type: EpicSvtTestDto })
    async create(@Body() body: EpicSvtTestCreateDto): Promise<EpicSvtTestDto> {
        return processKafkaReplyError(() => (
            firstValueFrom(this.epicSvtTestsService.create(body))
        ))
    }

}

