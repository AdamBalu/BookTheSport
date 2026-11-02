import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { ANONYMISE_PATH, CUSTOMER_DATA_TAG, CUSTOMER_PARAM, ERASURE_PREVIEW_PATH } from '../config'
import { CustomerErasureService } from './customer-erasure.service'
import { AnonymiseCustomerDto, AnonymisedCustomerDto, CustomerErasurePreviewDto } from './erasure.dto'

/** GDPR-1 (customer-data-gdpr design §4.1): the centre admin's preview and anonymisation of a customer. Never support. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CUSTOMER_DATA_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerErasureController {
  constructor(private readonly erasures: CustomerErasureService) {}

  @Get(ERASURE_PREVIEW_PATH)
  @ApiOkResponse({ type: CustomerErasurePreviewDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  preview(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<CustomerErasurePreviewDto> {
    return this.erasures.preview(customerId)
  }

  @ManualTenantTransaction()
  @Post(ANONYMISE_PATH)
  @ApiOkResponse({ type: AnonymisedCustomerDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  anonymise(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: AnonymiseCustomerDto,
  ): Promise<AnonymisedCustomerDto> {
    return this.erasures.anonymise(customerId, body)
  }
}
