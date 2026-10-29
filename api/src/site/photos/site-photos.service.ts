import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { DocumentService } from '../../documents/document.service'
import { IMAGE_DOCUMENT_SELECT } from '../../documents/image.mapper'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { lockCentreSite } from '../site-lock'
import { SiteScope } from '../site-scope'
import { CentrePhotoDto, PHOTO_LIMIT, UpdatePhotoOrderDto } from './site-photos.dto'
import { CentrePhotoRow, SitePhotosMapper } from './site-photos.mapper'

/** Display order of the centre photos; the id breaks ties left by concurrent uploads. */
export const PHOTO_ORDER: Prisma.CentrePhotoOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]

const PHOTO_SELECT = { id: true, sortOrder: true, document: { select: IMAGE_DOCUMENT_SELECT } } as const

const limitReached = () =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ErrorCodeEnum.PHOTO_LIMIT_REACHED,
    `A centre can have at most ${String(PHOTO_LIMIT)} photos.`,
  )

@Injectable()
export class SitePhotosService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly scope: SiteScope,
    private readonly documents: DocumentService,
    private readonly audit: AuditService,
    private readonly mapper: SitePhotosMapper,
  ) {}

  /** The resolved centre's photos in display order, in the current transaction. */
  async getAll(): Promise<CentrePhotoDto[]> {
    const photos = await this.txHost.tx.centrePhoto.findMany({
      where: { centreId: this.scope.centre().id },
      select: PHOTO_SELECT,
      orderBy: PHOTO_ORDER,
    })
    return photos.map((photo) => this.mapper.mapCentrePhotoToDto(photo))
  }

  /**
   * `POST /site/photos` (`@ManualTenantTransaction()`): the limit is checked before the image is processed, and again
   * under the site lock in the step that stores the Document, the photo and its audit entry together (design §3).
   */
  async create(bytes: Buffer): Promise<CentrePhotoDto> {
    const centreId = this.scope.centre().id
    const updatedBy = this.scope.updatedBy()
    const count = await this.tenantDb.run(centreId, (tx) => tx.centrePhoto.count({ where: { centreId } }))
    if (count >= PHOTO_LIMIT) throw limitReached()

    let created: CentrePhotoRow | undefined
    await this.documents.storeImage({ centreId, kind: 'centre_photo', bytes }, async (tx, image) => {
      await lockCentreSite(tx, centreId)
      const photos = await tx.centrePhoto.findMany({ where: { centreId }, select: { sortOrder: true } })
      if (photos.length >= PHOTO_LIMIT) throw limitReached()
      const sortOrder = Math.max(-1, ...photos.map((photo) => photo.sortOrder)) + 1
      const photo = await tx.centrePhoto.create({
        data: { centreId, documentId: image.documentId, sortOrder, updatedBy },
        select: PHOTO_SELECT,
      })
      await this.audit.record(tx, {
        entityType: 'CentrePhoto',
        entityId: String(photo.id),
        oldValues: null,
        newValues: { documentId: image.documentId, sortOrder },
      })
      created = photo
    })
    if (!created) throw new Error('The photo was stored without its row.')
    return this.mapper.mapCentrePhotoToDto(created)
  }

  /**
   * `PUT /site/photos/order`, in the request transaction: `photoIds` must be every photo of the centre exactly once
   * (400 PHOTO_ORDER_MISMATCH). One audit entry records the order before and after; an unchanged order writes nothing.
   */
  async updateOrder(dto: UpdatePhotoOrderDto): Promise<void> {
    const centreId = this.scope.centre().id
    const updatedBy = this.scope.updatedBy()
    const tx = this.txHost.tx
    const siteId = await lockCentreSite(tx, centreId)
    const photos = await tx.centrePhoto.findMany({
      where: { centreId },
      select: { id: true, sortOrder: true },
      orderBy: PHOTO_ORDER,
    })
    const known = new Set(photos.map((photo) => photo.id))
    const exactPermutation =
      dto.photoIds.length === photos.length &&
      new Set(dto.photoIds).size === dto.photoIds.length &&
      dto.photoIds.every((id) => known.has(id))
    if (!exactPermutation) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.PHOTO_ORDER_MISMATCH,
        'The order must list every photo of the centre exactly once.',
      )
    }
    const sortOrders = new Map(photos.map((photo) => [photo.id, photo.sortOrder]))
    for (const [sortOrder, id] of dto.photoIds.entries()) {
      if (sortOrders.get(id) === sortOrder) continue
      await tx.centrePhoto.update({ where: { centreId_id: { centreId, id } }, data: { sortOrder, updatedBy } })
    }
    await this.audit.record(tx, {
      entityType: 'CentreSite',
      entityId: siteId,
      oldValues: { photoOrder: photos.map((photo) => photo.id) },
      newValues: { photoOrder: dto.photoIds },
    })
  }

  /**
   * `DELETE /site/photos/:photoId` (`@ManualTenantTransaction()`): the photo and its Document go in one step with the
   * audit entry; the file is removed after the commit. Photos are hard-deleted (ERD Choice 7).
   */
  async delete(photoId: number): Promise<void> {
    const centreId = this.scope.centre().id
    const storageKey = await this.tenantDb.run(centreId, async (tx) => {
      // Serialised with uploads and reorders, so a reorder never sees a photo vanish half-way.
      await lockCentreSite(tx, centreId)
      const where = { centreId_id: { centreId, id: photoId } }
      const photo = await tx.centrePhoto.findUniqueOrThrow({ where })
      await tx.centrePhoto.delete({ where })
      const key = await this.documents.deleteDocument(tx, photo.documentId)
      await this.audit.record(tx, {
        entityType: 'CentrePhoto',
        entityId: String(photo.id),
        oldValues: { documentId: photo.documentId, sortOrder: photo.sortOrder },
        newValues: null,
      })
      return key
    })
    await this.documents.removeFiles([storageKey])
  }
}
