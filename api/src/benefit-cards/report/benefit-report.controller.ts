import { Controller, Get, Query, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { BENEFIT_REPORT_PATH, BENEFIT_REPORT_TAG, VISITS_CSV_PATH } from '../config'
import { BenefitReportDto, BenefitReportQuery } from './benefit-report.dto'
import { BenefitReportService } from './benefit-report.service'

/** Benefit-cards design §4.1 (BEN-5): the centre admin's monthly report and its file. No customer data in either. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(BENEFIT_REPORT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.BENEFIT_CARDS)
@Controller(BENEFIT_REPORT_PATH)
export class BenefitReportController {
  constructor(private readonly benefitReportService: BenefitReportService) {}

  @Get()
  @ApiOkResponse({ type: BenefitReportDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  get(@Query() query: BenefitReportQuery): Promise<BenefitReportDto> {
    return this.benefitReportService.get(query)
  }

  @Get(VISITS_CSV_PATH)
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiBadRequestResponse({ type: ErrorDto })
  getVisitsCsv(@Query() query: BenefitReportQuery): Promise<StreamableFile> {
    return this.benefitReportService.getVisitsCsv(query)
  }
}
