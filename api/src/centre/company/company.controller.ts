import { Body, Controller, Get, HttpCode, Param, ParseEnumPipe, Patch, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { CompanyDto, NumberSeriesDto, PatchCompanyDto, PatchNumberSeriesDto } from './company.dto'
import { BillingDocumentKindEnum } from './company.enum'
import { CompanyService } from './company.service'
import { CENTRE_COMPANY_TAG, COMPANY_PATH, NUMBER_SERIES_PATH } from './config'

/** Payments design §4: the centre admin's "Firma a platby", saved per field. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CENTRE_COMPANY_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller()
export class CompanyController {
  constructor(private readonly companyService: CompanyService) {}

  @Get(COMPANY_PATH)
  @ApiOkResponse({ type: CompanyDto })
  get(): Promise<CompanyDto> {
    return this.companyService.get()
  }

  @Patch(COMPANY_PATH)
  @ApiOkResponse({ type: CompanyDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  patch(@Body() body: PatchCompanyDto): Promise<CompanyDto> {
    return this.companyService.patch(body)
  }

  @Get(NUMBER_SERIES_PATH)
  @ApiOkResponse({ type: [NumberSeriesDto] })
  getNumberSeries(): Promise<NumberSeriesDto[]> {
    return this.companyService.getNumberSeries()
  }

  @Patch(`${NUMBER_SERIES_PATH}/:kind`)
  @ApiParam({ name: 'kind', enum: BillingDocumentKindEnum, enumName: 'BillingDocumentKind' })
  @ApiOkResponse({ type: NumberSeriesDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  patchNumberSeries(
    @Param('kind', new ParseEnumPipe(BillingDocumentKindEnum)) kind: BillingDocumentKindEnum,
    @Body() body: PatchNumberSeriesDto,
  ): Promise<NumberSeriesDto> {
    return this.companyService.patchNumberSeries(kind, body)
  }
}
