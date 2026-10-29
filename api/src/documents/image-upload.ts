import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  mixin,
  NestInterceptor,
  PayloadTooLargeException,
  Type,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBodyOptions } from '@nestjs/swagger'
import { Observable } from 'rxjs'

import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { ImageDocumentKind, maxUploadBytes } from './image-pipeline'

/** The multipart field an image upload arrives in. */
const UPLOAD_FIELD = 'file'

/** What a handler reads of a multer upload (memory storage): the bytes, never the declared name or mime type. */
export interface UploadedImageFile {
  buffer: Buffer
}

/** The Swagger body of an image upload route (`@ApiConsumes('multipart/form-data')` + `@ApiBody`). */
export const IMAGE_UPLOAD_BODY: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: [UPLOAD_FIELD],
    properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary' } },
  },
}

/**
 * One file in memory, no other fields, at most the pipeline's size for `kind` (design §3). Multer's own 413 answers
 * FILE_TOO_LARGE, like the pipeline's, so a client sees one code whichever limit hit first.
 */
export function ImageUploadInterceptor(kind: ImageDocumentKind): Type<NestInterceptor> {
  const Multer = FileInterceptor(UPLOAD_FIELD, { limits: { fileSize: maxUploadBytes(kind), files: 1, fields: 0 } })

  class ImageUpload extends Multer {
    override async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      try {
        return await super.intercept(context, next)
      } catch (err) {
        if (err instanceof PayloadTooLargeException) {
          throw new AppException(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCodeEnum.FILE_TOO_LARGE, 'The file is too large.')
        }
        throw err
      }
    }
  }
  return mixin(ImageUpload)
}
