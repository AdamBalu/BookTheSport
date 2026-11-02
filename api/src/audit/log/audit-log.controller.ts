import { Body, Controller, Get, HttpCode, Post, Query, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { AuditLogActorDto, AuditLogFilterDto, AuditLogQueryDto, AuditLogRowDto } from './audit-log.dto'
import { AuditLogService } from './audit-log.service'

export const AUDIT_LOG_TAG = 'audit-log'
export const ACTORS_PATH = 'actors'
export const EXPORT_PATH = 'export'

/** ADM-5 (design §4): read-only but for the export's one entry; the screen is not itself a logged view (call 2). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(AUDIT_LOG_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(AUDIT_LOG_TAG)
export class AuditLogController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @Get()
  @ApiOkResponse({ type: GetPaginatedDto(AuditLogRowDto) })
  @ApiBadRequestResponse({ type: ErrorDto })
  async getAll(@Query() query: AuditLogQueryDto): Promise<Paginator<AuditLogRowDto>> {
    const { data, total } = await this.auditLogService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(ACTORS_PATH)
  @ApiOkResponse({ type: [AuditLogActorDto] })
  getActors(): Promise<AuditLogActorDto[]> {
    return this.auditLogService.getActors()
  }

  @Post(EXPORT_PATH)
  @HttpCode(200)
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiBadRequestResponse({ type: ErrorDto })
  export(@Body() body: AuditLogFilterDto): Promise<StreamableFile> {
    return this.auditLogService.export(body)
  }
}
