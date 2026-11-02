import { Controller, Get, Header, Param, ParseUUIDPipe, StreamableFile, UseInterceptors } from '@nestjs/common'
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { User } from '../../auth/authentication/user.decorator'
import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ME_TAG } from '../../customer/config'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import {
  BILLING_DOCUMENT_PDF_PATH,
  BILLING_DOCUMENTS_PATH,
  PAYMENTS_TAG,
  RECEPTION_BILLING_DOCUMENTS_PATH,
} from '../config'
import { BillingDocumentsService } from './billing-documents.service'

const PDF_SCHEMA = { schema: { type: 'string', format: 'binary' } }

/** Payments design §4: a customer's own document. Another customer's, or another centre's, is 404. */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@Needs.core()
@Controller(ME_TAG)
@UseInterceptors(NoStoreInterceptor)
export class MyBillingDocumentsController {
  constructor(private readonly documents: BillingDocumentsService) {}

  @ManualTenantTransaction()
  @Get(`${BILLING_DOCUMENTS_PATH}/:id/${BILLING_DOCUMENT_PDF_PATH}`)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf')
  @ApiOkResponse(PDF_SCHEMA)
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  download(@User() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.documents.downloadOwn(user, id)
  }
}

/** Payments design §4: any document of this centre, for the desk. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@Needs.core()
@Controller(RECEPTION_BILLING_DOCUMENTS_PATH)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionBillingDocumentsController {
  constructor(private readonly documents: BillingDocumentsService) {}

  @ManualTenantTransaction()
  @Get(`:id/${BILLING_DOCUMENT_PDF_PATH}`)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf')
  @ApiOkResponse(PDF_SCHEMA)
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  download(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.documents.downloadForStaff(id)
  }
}
