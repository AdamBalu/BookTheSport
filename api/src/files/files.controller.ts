import {
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common'
import { ApiNotFoundResponse, ApiOkResponse, ApiParam, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger'
import { Request, Response } from 'express'

import { Public } from '../auth/authentication/public.decorator'
import { ErrorDto } from '../common/dto/error.dto'
import { DocumentService } from '../documents/document.service'
import { AvailableWhenSuspended } from '../tenancy/available-when-suspended.decorator'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { ManualTenantTransaction } from '../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../tenancy/needs.decorator'
import { DOCUMENT_PARAM, FILES_TAG } from './config'

const DOCUMENT_PATH = `:${DOCUMENT_PARAM}`
const NOT_FOUND_MESSAGE = 'The file was not found.'
const BINARY = { type: 'string', format: 'binary' } as const

/**
 * Documents are immutable (a new upload gets a new id), so a public file is cached forever. The sandbox CSP and
 * `nosniff` keep a file from ever running as a page; CORP `cross-origin` lets the Keycloak pages show the logo.
 */
const FILE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'cross-origin',
}

/** Public files of the resolved centre (design §3): logos, photos and map images, also while it is suspended (PLT-2). */
@Public()
@AvailableWhenSuspended()
@ApiTags(FILES_TAG)
@Needs.core()
@Controller(FILES_TAG)
export class FilesController {
  constructor(
    private readonly documents: DocumentService,
    private readonly centres: CentreContextStore,
  ) {}

  /** No request transaction: the row is read in its own step and the bytes stream outside it (ADR-0021 draft). */
  @ManualTenantTransaction()
  @Get(DOCUMENT_PATH)
  @ApiParam({ name: DOCUMENT_PARAM, type: String, format: 'uuid' })
  @ApiOkResponse({ content: { 'image/png': { schema: BINARY }, 'image/webp': { schema: BINARY } } })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  async get(
    @Param(DOCUMENT_PARAM, new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND })) documentId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | undefined> {
    const centre = this.centres.get()
    if (!centre) throw new Error('Files need a resolved centre (CentreScope required).')
    const file = await this.documents.openPublic(centre.id, documentId)
    if (!file) throw new NotFoundException(NOT_FOUND_MESSAGE)
    res.set({ ...FILE_HEADERS, ETag: `"${file.sha256}"` })
    // A revalidation with the current ETag (`If-None-Match`, evaluated by Express against the header just set): 304.
    if (req.fresh) {
      file.stream.destroy()
      res.status(HttpStatus.NOT_MODIFIED)
      return undefined
    }
    return new StreamableFile(file.stream, { type: file.contentType, length: file.byteSize })
  }
}
