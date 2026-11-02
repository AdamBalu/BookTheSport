import { Body, Controller, Get, HttpCode, Patch, Post, Put, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { User } from '../auth/authentication/user.decorator'
import { Access } from '../auth/authorization/access.decorator'
import { ErrorDto } from '../common/dto/error.dto'
import { NoStoreInterceptor } from '../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../tenancy/centre-modules'
import { ManualTenantTransaction } from '../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../tenancy/needs.decorator'
import { ENTRY_CODE_PATH, MARKETING_CONSENT_PATH, ME_TAG, PROFILE_PATH } from './config'
import {
  CreateMyProfileDto,
  EntryCodeDto,
  MarketingConsentReqDto,
  MeDto,
  MyProfileCreatedDto,
  MyProfileDto,
  UpdateMyProfileDto,
} from './me.dto'
import { MeService } from './me.service'

@Access.signedIn()
@ApiTags(ME_TAG)
@Needs.core()
@Controller(ME_TAG)
export class MeController {
  constructor(private readonly me: MeService) {}

  /**
   * Also syncs the identity (design §6, R4): the account mirror, the profile e-mail, the staff sign-in. Manual steps: a
   * stale mirror is repaired from Keycloak between them (platform-administration design §10 T6).
   */
  @ManualTenantTransaction()
  @Get()
  @ApiOkResponse({ type: MeDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  get(@User() user: AuthenticatedUser): Promise<MeDto> {
    return this.me.get(user)
  }

  @Post(PROFILE_PATH)
  @HttpCode(201)
  @ApiCreatedResponse({ type: MyProfileCreatedDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  createProfile(@User() user: AuthenticatedUser, @Body() body: CreateMyProfileDto): Promise<MyProfileCreatedDto> {
    return this.me.createProfile(user, body)
  }

  @Patch(PROFILE_PATH)
  @ApiOkResponse({ type: MyProfileDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  updateProfile(@User() user: AuthenticatedUser, @Body() body: UpdateMyProfileDto): Promise<MyProfileDto> {
    return this.me.updateProfile(user, body)
  }

  @Put(MARKETING_CONSENT_PATH)
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  setMarketingConsent(@User() user: AuthenticatedUser, @Body() body: MarketingConsentReqDto): Promise<void> {
    return this.me.setMarketingConsent(user, body.granted)
  }

  /** Created on the first call and the same ever after (centre modules design §6.5): a POST, as a read may write it. */
  @Needs.all(CentreModuleEnum.CHECK_IN, CentreModuleEnum.PASSES)
  @UseInterceptors(NoStoreInterceptor)
  @Post(ENTRY_CODE_PATH)
  @HttpCode(200)
  @ApiOkResponse({ type: EntryCodeDto })
  entryCode(@User() user: AuthenticatedUser): Promise<EntryCodeDto> {
    return this.me.entryCode(user)
  }
}
