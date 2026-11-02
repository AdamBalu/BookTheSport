import { Controller, Delete, Get, HttpCode, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { User } from '../../auth/authentication/user.decorator'
import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ME_TAG, PROFILE_PATH } from '../../customer/config'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DATA_TAG, ME_ACCOUNT_PATH, ME_ERASURE_PREVIEW_PATH } from '../config'
import { AccountErasureService } from './account-erasure.service'
import { ErasurePreviewDto, ErasureResultDto } from './erasure.dto'
import { NoBodyInterceptor } from './no-body.interceptor'

/**
 * GDPR-1, GDPR-4 (customer-data-gdpr design §4.1): the caller deletes their profile here, or everywhere. No id in any path:
 * the profile comes from the token. Manual transactions: Keycloak is called between the database steps (ADR-0021).
 */
@Access.signedIn()
@ApiTags(CUSTOMER_DATA_TAG)
@Needs.core()
@Controller(ME_TAG)
@UseInterceptors(NoStoreInterceptor)
export class MeErasureController {
  constructor(private readonly erasures: AccountErasureService) {}

  @ManualTenantTransaction()
  @Get(ME_ERASURE_PREVIEW_PATH)
  @ApiOkResponse({ type: ErasurePreviewDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  preview(@User() user: AuthenticatedUser): Promise<ErasurePreviewDto> {
    return this.erasures.preview(user)
  }

  @ManualTenantTransaction()
  @Delete(PROFILE_PATH)
  @HttpCode(200)
  @UseInterceptors(NoBodyInterceptor)
  @ApiOkResponse({ type: ErasureResultDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  deleteProfile(@User() user: AuthenticatedUser): Promise<ErasureResultDto> {
    return this.erasures.eraseCentre(user)
  }

  @ManualTenantTransaction()
  @Delete(ME_ACCOUNT_PATH)
  @HttpCode(200)
  @UseInterceptors(NoBodyInterceptor)
  @ApiOkResponse({ type: ErasureResultDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  deleteAccount(@User() user: AuthenticatedUser): Promise<ErasureResultDto> {
    return this.erasures.eraseEverywhere(user)
  }
}
