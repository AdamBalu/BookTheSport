import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { CustomerNoteDto } from '../card/customer-card.dto'
import { CUSTOMER_DESK_TAG, CUSTOMER_PARAM, NOTE_PARAM, NOTE_PATH, NOTES_PATH } from '../config'
import { CreateCustomerNoteDto } from './customer-notes.dto'
import { CustomerNotesService } from './customer-notes.service'

/** CUS-2/CUS-3: staff notes on the customer card (customers design §2.8). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerNotesController {
  constructor(private readonly notes: CustomerNotesService) {}

  @Post(NOTES_PATH)
  @ApiCreatedResponse({ type: CustomerNoteDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: CreateCustomerNoteDto,
  ): Promise<CustomerNoteDto> {
    return this.notes.create(customerId, body)
  }

  @Delete(NOTE_PATH)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Param(NOTE_PARAM, ParseUUIDPipe) noteId: string,
  ): Promise<void> {
    return this.notes.delete(customerId, noteId)
  }
}
