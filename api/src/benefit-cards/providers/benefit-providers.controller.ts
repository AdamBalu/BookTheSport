import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseInterceptors,
} from '@nestjs/common'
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
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { ACTIVITY_PARAM, BENEFIT_PROVIDERS_PATH, BENEFIT_PROVIDERS_TAG, COVERAGE_PATH, PROVIDER_PARAM } from '../config'
import {
  BenefitProviderDto,
  BenefitProvidersDto,
  CreateBenefitProviderDto,
  SetCoverageDto,
  UpdateBenefitProviderDto,
} from './benefit-providers.dto'
import { BenefitProvidersService } from './benefit-providers.service'

const PROVIDER_PATH = `:${PROVIDER_PARAM}`

/** BEN-1: the centre admin's schemes and coverage (benefit-cards design §4.1); reception reads them through its views. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(BENEFIT_PROVIDERS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.BENEFIT_CARDS)
@Controller(BENEFIT_PROVIDERS_PATH)
export class BenefitProvidersController {
  constructor(private readonly benefitProvidersService: BenefitProvidersService) {}

  @Get()
  @ApiOkResponse({ type: BenefitProvidersDto })
  getAll(): Promise<BenefitProvidersDto> {
    return this.benefitProvidersService.getAll()
  }

  @Post()
  @ApiCreatedResponse({ type: BenefitProviderDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateBenefitProviderDto): Promise<BenefitProviderDto> {
    return this.benefitProvidersService.create(body)
  }

  @Patch(PROVIDER_PATH)
  @ApiOkResponse({ type: BenefitProviderDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(PROVIDER_PARAM, ParseUUIDPipe) providerId: string,
    @Body() body: UpdateBenefitProviderDto,
  ): Promise<BenefitProviderDto> {
    return this.benefitProvidersService.update(providerId, body)
  }

  @Put(`${PROVIDER_PATH}/${COVERAGE_PATH}/:${ACTIVITY_PARAM}`)
  @ApiOkResponse({ type: BenefitProviderDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  setCoverage(
    @Param(PROVIDER_PARAM, ParseUUIDPipe) providerId: string,
    @Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string,
    @Body() body: SetCoverageDto,
  ): Promise<BenefitProviderDto> {
    return this.benefitProvidersService.setCoverage(providerId, activityId, body)
  }
}
