import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { CentreScope } from '../../tenancy/centre-scope.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { CENTRE_PARAM, CENTRES_PATH } from '../centres/config'
import { PLATFORM_TAG } from '../config'
import { CreateSupportRequestReqDto, PlatformSupportRequestDto } from './support-requests.dto'
import { SupportRequestsService } from './support-requests.service'

export const SUPPORT_REQUESTS_PATH = 'support-requests'

/** XC-20 (customers design §4.1): the platform admin asks a centre for access and follows their own requests. */
@CentreScope('none')
@Access.platformAdmin()
@ApiTags(PLATFORM_TAG)
@ApiForbiddenResponse({ type: ErrorDto })
@ApiNotFoundResponse({ type: ErrorDto })
@Needs.core()
@Controller(PLATFORM_TAG)
export class SupportRequestsController {
  constructor(private readonly requests: SupportRequestsService) {}

  @Post(`${CENTRES_PATH}/:${CENTRE_PARAM}/${SUPPORT_REQUESTS_PATH}`)
  @ApiCreatedResponse({ type: PlatformSupportRequestDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(
    @Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string,
    @Body() body: CreateSupportRequestReqDto,
  ): Promise<PlatformSupportRequestDto> {
    return this.requests.create(centreId, body)
  }

  /** "Moje žádosti": the caller's own requests of the last 30 days, newest first. */
  @Get(SUPPORT_REQUESTS_PATH)
  @ApiOkResponse({ type: [PlatformSupportRequestDto] })
  getMine(): Promise<PlatformSupportRequestDto[]> {
    return this.requests.getMine()
  }
}
