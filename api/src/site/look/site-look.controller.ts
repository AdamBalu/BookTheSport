import { Body, Controller, HttpCode, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger'

import { DocumentKind } from '../../../generated/prisma'
import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { SvgRefusalDto, UploadedImageDto } from '../../documents/image.dto'
import { IMAGE_UPLOAD_BODY, ImageUploadInterceptor, UploadedImageFile } from '../../documents/image-upload'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { LOGO_UPLOADS_PATH, LOOK_CHECK_PATH, LOOK_PATH, SITE_TAG } from '../config'
import { LookCheckDto, LookColoursDto, SiteLookDto, UpdateSiteLookDto } from './site-look.dto'
import { SiteLookService } from './site-look.service'

/** ADM-3 / TEN-2 / TEN-3: the centre admin's look editor (design §7). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(SITE_TAG)
@Needs.core()
@Controller(SITE_TAG)
export class SiteLookController {
  constructor(private readonly looks: SiteLookService) {}

  /** The live preview (debounced by the web): rule R1 per colour, the nearest readable suggestion, the palette. */
  @Post(LOOK_CHECK_PATH)
  @ApiOkResponse({ type: LookCheckDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  check(@Body() body: LookColoursDto): LookCheckDto {
    return this.looks.check(body)
  }

  /** "Zveřejnit vzhled". No request transaction: the replaced logo file is removed after the commit. */
  @ManualTenantTransaction()
  @Put(LOOK_PATH)
  @ApiOkResponse({ type: SiteLookDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  update(@Body() body: UpdateSiteLookDto): Promise<SiteLookDto> {
    return this.looks.update(body)
  }

  /**
   * The upload is stored but not live until a publish links it. Re-encoded outside any transaction (design §3). A 400
   * SVG_NOT_SUPPORTED carries one `SvgRefusalReason` in `details`.
   */
  @ManualTenantTransaction()
  @ApiExtraModels(SvgRefusalDto)
  @Post(LOGO_UPLOADS_PATH)
  @UseInterceptors(ImageUploadInterceptor(DocumentKind.centre_logo))
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMAGE_UPLOAD_BODY)
  @ApiCreatedResponse({ type: UploadedImageDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiPayloadTooLargeResponse({ type: ErrorDto })
  @HttpCode(201)
  uploadLogo(@UploadedFile() file: UploadedImageFile | undefined): Promise<UploadedImageDto> {
    return this.looks.uploadLogo(file)
  }
}
