import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DocumentKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { DocumentService } from '../../documents/document.service'
import { UploadedImageDto } from '../../documents/image.dto'
import { IMAGE_DOCUMENT_SELECT } from '../../documents/image.mapper'
import { UploadedImageFile } from '../../documents/image-upload'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { lockCentreSite } from '../site-lock'
import { LookCheckDto, LookColoursDto, SiteLookDto, UpdateSiteLookDto } from './site-look.dto'
import { SiteLookMapper } from './site-look.mapper'

/** Uploaded logos waiting for a publish (each publish deletes them all): a bound on unused storage per centre. */
const UNPUBLISHED_LOGO_LIMIT = 10

const WITH_LOGO = { logoDocument: { select: IMAGE_DOCUMENT_SELECT } } as const

const invalidLogo = () =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ErrorCodeEnum.INVALID_LOGO,
    'The logo must be an uploaded logo of this centre that has not been replaced.',
  )

/** TEN-2 / TEN-3 / ADM-3: the centre admin's look editor (design §2, §3, §7). */
@Injectable()
export class SiteLookService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
    private readonly documents: DocumentService,
    private readonly audit: AuditService,
    private readonly mapper: SiteLookMapper,
  ) {}

  /** Runs in the request transaction. */
  async get(): Promise<SiteLookDto> {
    const site = await this.txHost.tx.centreSite.findUniqueOrThrow({
      where: { centreId: this.centre().id },
      include: WITH_LOGO,
    })
    return this.mapper.mapSiteLookToDto(site)
  }

  /** The live preview's check: no write. */
  check(dto: LookColoursDto): LookCheckDto {
    return this.mapper.mapLookCheckToDto(dto.accent, dto.secondary)
  }

  /**
   * Publish (`@ManualTenantTransaction()`): rule R1 blocks an unreadable colour (400 BRAND_COLOUR_UNREADABLE, `details`
   * = the failing fields). The new logo must be a `centre_logo` Document of this centre; RLS hides other centres'
   * rows, and every other logo Document (the replaced one and any unpublished upload) is deleted with the change, so
   * none of them is found later (Review Focus 2). Publishes serialise on the centre_site row lock, so two concurrent
   * ones never both delete the same replaced logo. The change, its audit entry and the deletions are one transaction;
   * the files go after the commit.
   */
  async update(dto: UpdateSiteLookDto): Promise<SiteLookDto> {
    const check = this.mapper.mapLookCheckToDto(dto.accent, dto.secondary)
    const unreadable = (['accent', 'secondary'] as const).filter((field) => !check[field].readable)
    if (unreadable.length > 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.BRAND_COLOUR_UNREADABLE,
        'The colour is not readable with white or dark text.',
        [...unreadable],
      )
    }
    const centre = this.centre()
    const actor = this.actors.get().staff
    if (!actor) throw new Error('Publishing the look needs a staff actor (Access.staff).')

    const { site, replacedKeys } = await this.tenantDb.run(centre.id, async (tx) => {
      await lockCentreSite(tx, centre.id)
      const before = await tx.centreSite.findUniqueOrThrow({ where: { centreId: centre.id } })
      const logoChanged = dto.logoDocumentId !== before.logoDocumentId
      if (logoChanged && dto.logoDocumentId !== null) {
        const logo = await tx.document.findFirst({
          where: { id: dto.logoDocumentId, kind: DocumentKind.centre_logo, deletedAt: null },
          select: { id: true },
        })
        if (!logo) throw invalidLogo()
      }
      const data = {
        accentColor: dto.accent,
        secondaryColor: dto.secondary,
        fontPairKey: dto.fontPair,
        logoDocumentId: dto.logoDocumentId,
      }
      const updated = await tx.centreSite.update({
        where: { centreId: centre.id },
        data: { ...data, updatedBy: actor.userAccountId },
        include: WITH_LOGO,
      })
      await this.audit.record(tx, {
        entityType: 'CentreSite',
        entityId: before.id,
        oldValues: {
          accentColor: before.accentColor,
          secondaryColor: before.secondaryColor,
          fontPairKey: before.fontPairKey,
          logoDocumentId: before.logoDocumentId,
        },
        newValues: data,
      })
      // The replaced logo and every unpublished upload: nothing links them any more (design §3).
      const unlinked = await tx.document.findMany({
        where: { kind: DocumentKind.centre_logo, ...(dto.logoDocumentId ? { id: { not: dto.logoDocumentId } } : {}) },
        select: { id: true },
      })
      const keys: string[] = []
      for (const { id } of unlinked) keys.push(await this.documents.deleteDocument(tx, id))
      return { site: updated, replacedKeys: keys }
    })
    await this.documents.removeFiles(replacedKeys)
    return this.mapper.mapSiteLookToDto(site)
  }

  /**
   * `@ManualTenantTransaction()`: the image is re-encoded outside any transaction; it goes live on publish. At most
   * `UNPUBLISHED_LOGO_LIMIT` uploads wait for a publish: the check runs under the centre_site lock in the same step as
   * the insert, so parallel uploads cannot pass it together (and a refused upload's file is removed again).
   */
  async uploadLogo(file: UploadedImageFile | undefined): Promise<UploadedImageDto> {
    if (!file) throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'A file is required.')
    const centreId = this.centre().id
    const input = { centreId, kind: DocumentKind.centre_logo, bytes: file.buffer }
    const { documentId, url, width, height } = await this.documents.storeImage(input, async (tx, image) => {
      await lockCentreSite(tx, centreId)
      const site = await tx.centreSite.findUniqueOrThrow({ where: { centreId }, select: { logoDocumentId: true } })
      const published = site.logoDocumentId ? [site.logoDocumentId] : []
      const waiting = await tx.document.count({
        where: { kind: DocumentKind.centre_logo, id: { notIn: [...published, image.documentId] } },
      })
      if (waiting >= UNPUBLISHED_LOGO_LIMIT) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCodeEnum.LOGO_UPLOAD_LIMIT_REACHED,
          'Too many logos are waiting to be published.',
        )
      }
    })
    return { documentId, url, width, height }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The look needs a resolved centre (CentreScope required).')
    return centre
  }
}
