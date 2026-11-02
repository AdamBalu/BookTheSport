import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, StreamableFile, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DATA_EXPORT_PATH, CUSTOMER_DATA_TAG, CUSTOMER_LIST_EXPORT_PATH, CUSTOMER_PARAM } from '../config'
import { CustomerListExportService } from './customer-list-export.service'
import { CustomerExportDto } from './export.dto'
import { PersonalDataExportService } from './personal-data-export.service'

/**
 * XC-16 (design §4.1): staff exports, reception with the Export permission or the centre admin (checked in the services
 * as refunds are). No support route reaches them.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DATA_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerExportController {
  constructor(
    private readonly lists: CustomerListExportService,
    private readonly copies: PersonalDataExportService,
  ) {}

  @ManualTenantTransaction()
  @Post(CUSTOMER_LIST_EXPORT_PATH)
  @HttpCode(200)
  @ApiBody({ type: CustomerExportDto, required: false })
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  exportList(@Body() body?: CustomerExportDto): Promise<StreamableFile> {
    // No body at all is the whole list: the validation pipe hands an absent body through as it came.
    return this.lists.export(body?.groupId)
  }

  @ManualTenantTransaction()
  @Post(CUSTOMER_DATA_EXPORT_PATH)
  @HttpCode(200)
  @ApiProduces('application/json')
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  exportCustomer(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<StreamableFile> {
    return this.copies.exportForStaff(customerId)
  }
}
