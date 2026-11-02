import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Patch, UseInterceptors } from '@nestjs/common'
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
import { Needs } from '../../tenancy/needs.decorator'
import { CONTACT_PATH, CUSTOMER_DESK_TAG, CUSTOMER_PARAM } from '../config'
import { CustomerContactDto, UpdateCustomerContactDto } from './customer-contact.dto'
import { CustomerContactService } from './customer-contact.service'

/** CUS-3: reception edits a customer's contact (customers design §2.7). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerContactController {
  constructor(private readonly contacts: CustomerContactService) {}

  @Patch(CONTACT_PATH)
  @ApiOkResponse({ type: CustomerContactDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: UpdateCustomerContactDto,
  ): Promise<CustomerContactDto> {
    return this.contacts.update(customerId, body)
  }
}
