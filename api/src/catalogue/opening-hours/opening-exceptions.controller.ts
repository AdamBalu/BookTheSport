import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { EXCEPTION_PARAM, EXCEPTIONS_PATH, OPENING_HOURS_TAG } from '../config'
import { OpeningExceptionDto, OpeningExceptionQueryDto, SaveOpeningExceptionDto } from './opening-exceptions.dto'
import { OpeningExceptionsService } from './opening-exceptions.service'

const EXCEPTION_PATH = `${EXCEPTIONS_PATH}/:${EXCEPTION_PARAM}`

/** RES-2 date exceptions: reception reads them, the centre admin manages them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(OPENING_HOURS_TAG)
@Needs.core()
@Controller(OPENING_HOURS_TAG)
export class OpeningExceptionsController {
  constructor(private readonly openingExceptionsService: OpeningExceptionsService) {}

  /** Ordered by `dateFrom`. */
  @Get(EXCEPTIONS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(OpeningExceptionDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(@Query() query: OpeningExceptionQueryDto): Promise<Paginator<OpeningExceptionDto>> {
    const { data, total } = await this.openingExceptionsService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(EXCEPTIONS_PATH)
  @ApiCreatedResponse({ type: OpeningExceptionDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: SaveOpeningExceptionDto): Promise<OpeningExceptionDto> {
    return this.openingExceptionsService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(EXCEPTION_PATH)
  @ApiOkResponse({ type: OpeningExceptionDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(EXCEPTION_PARAM, ParseUUIDPipe) exceptionId: string,
    @Body() body: SaveOpeningExceptionDto,
  ): Promise<OpeningExceptionDto> {
    return this.openingExceptionsService.update(exceptionId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Delete(EXCEPTION_PATH)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(@Param(EXCEPTION_PARAM, ParseUUIDPipe) exceptionId: string): Promise<void> {
    return this.openingExceptionsService.delete(exceptionId)
  }
}
