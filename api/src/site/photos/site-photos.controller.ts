import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseFilePipe,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { ParseInt32Pipe } from '../../common/validation/parse-int32.pipe'
import { IMAGE_UPLOAD_BODY, ImageUploadInterceptor, UploadedImageFile } from '../../documents/image-upload'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { PHOTO_ORDER_PATH, PHOTO_PARAM, PHOTOS_PATH, SITE_TAG } from '../config'
import { CentrePhotoDto, UpdatePhotoOrderDto } from './site-photos.dto'
import { SitePhotosService } from './site-photos.service'

const PHOTO_PATH = `${PHOTOS_PATH}/:${PHOTO_PARAM}`

/** TEN-6 / ADM-3: the centre admin manages the public photos (design §3). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(SITE_TAG)
@Needs.core()
@Controller(SITE_TAG)
export class SitePhotosController {
  constructor(private readonly sitePhotosService: SitePhotosService) {}

  /** No request transaction: the image is processed and stored outside it (ADR-0021 draft). */
  @ManualTenantTransaction()
  @Post(PHOTOS_PATH)
  @UseInterceptors(ImageUploadInterceptor('centre_photo'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMAGE_UPLOAD_BODY)
  @ApiCreatedResponse({ type: CentrePhotoDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiPayloadTooLargeResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@UploadedFile(new ParseFilePipe()) file: UploadedImageFile): Promise<CentrePhotoDto> {
    return this.sitePhotosService.create(file.buffer)
  }

  @Put(PHOTO_ORDER_PATH)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(204)
  updateOrder(@Body() body: UpdatePhotoOrderDto): Promise<void> {
    return this.sitePhotosService.updateOrder(body)
  }

  /** No request transaction: the file is removed after the commit that deleted its row. */
  @ManualTenantTransaction()
  @Delete(PHOTO_PATH)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(@Param(PHOTO_PARAM, ParseInt32Pipe) photoId: number): Promise<void> {
    return this.sitePhotosService.delete(photoId)
  }
}
