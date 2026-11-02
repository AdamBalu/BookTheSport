import { Controller, HttpCode, Post, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { User } from '../../auth/authentication/user.decorator'
import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ME_TAG } from '../../customer/config'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DATA_TAG, ME_DATA_EXPORT_PATH } from '../config'
import { PersonalDataExportService } from './personal-data-export.service'

/** GDPR-1 (design §4.1): the caller's own copy, under `/me`. No id in the path: the profile comes from the token. */
@Access.signedIn()
@ApiTags(CUSTOMER_DATA_TAG)
@Needs.core()
@Controller(ME_TAG)
@UseInterceptors(NoStoreInterceptor)
export class MeDataController {
  constructor(private readonly copies: PersonalDataExportService) {}

  @ManualTenantTransaction()
  @Post(ME_DATA_EXPORT_PATH)
  @HttpCode(200)
  @ApiProduces('application/json')
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  export(@User() user: AuthenticatedUser): Promise<StreamableFile> {
    return this.copies.exportOwn(user)
  }
}
