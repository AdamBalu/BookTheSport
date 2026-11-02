import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { ARCHIVE_PATH, DISCOUNT_CODE_PARAM, DISCOUNT_CODES_TAG } from '../config'
import {
  CreateDiscountCodeDto,
  DiscountCodeDto,
  DiscountCodeQueryDto,
  UpdateDiscountCodeDto,
} from './discount-codes.dto'
import { DiscountCodesService } from './discount-codes.service'

const DISCOUNT_CODE_PATH = `:${DISCOUNT_CODE_PARAM}`

/** VOU-3: the centre admin's discount codes (passes design §2.5, §7). A code has no way back from the archive. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(DISCOUNT_CODES_TAG)
@Needs.all(CentreModuleEnum.VOUCHERS)
@Controller(DISCOUNT_CODES_TAG)
export class DiscountCodesController {
  constructor(private readonly discountCodesService: DiscountCodesService) {}

  @Get()
  @ApiOkResponse({ type: [DiscountCodeDto] })
  getAll(@Query() query: DiscountCodeQueryDto): Promise<DiscountCodeDto[]> {
    return this.discountCodesService.getAll(query)
  }

  @Post()
  @ApiCreatedResponse({ type: DiscountCodeDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateDiscountCodeDto): Promise<DiscountCodeDto> {
    return this.discountCodesService.create(body)
  }

  @Patch(DISCOUNT_CODE_PATH)
  @ApiOkResponse({ type: DiscountCodeDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(DISCOUNT_CODE_PARAM, ParseUUIDPipe) discountCodeId: string,
    @Body() body: UpdateDiscountCodeDto,
  ): Promise<DiscountCodeDto> {
    return this.discountCodesService.update(discountCodeId, body)
  }

  @Post(`${DISCOUNT_CODE_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: DiscountCodeDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(DISCOUNT_CODE_PARAM, ParseUUIDPipe) discountCodeId: string): Promise<DiscountCodeDto> {
    return this.discountCodesService.archive(discountCodeId)
  }
}
