import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { MapTilesService } from '../../apis/map-tiles/map-tiles.service'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { describeError } from '../../common/exceptions/error-description'
import { normalizePhone, phoneRegionFor } from '../../customer/phone'
import { DocumentService } from '../../documents/document.service'
import { IMAGE_DOCUMENT_SELECT } from '../../documents/image.mapper'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { lockCentreSite } from '../site-lock'
import { SiteScope } from '../site-scope'
import { SiteDetailsDto, UpdateSiteDetailsDto } from './site-details.dto'
import { SiteDetailsData, SiteDetailsMapper } from './site-details.mapper'

type TenantTx = Parameters<Parameters<TenantDb['run']>[1]>[0]

interface MapPoint {
  latitude: number
  longitude: number
}

/** The audited details columns, in the order the audit entry lists them. */
const AUDITED_FIELDS = [
  'tagline',
  'description',
  'addressStreet',
  'addressPostalCode',
  'addressCity',
  'addressNote',
  'latitude',
  'longitude',
  'contactPhoneE164',
  'contactEmail',
  'termsText',
  'rulesText',
  'privacyText',
  'termsVersion',
  'termsUpdatedAt',
  'mapDocumentId',
] as const satisfies readonly (keyof SiteDetailsData)[]

const pick = (values: Pick<SiteDetailsData, (typeof AUDITED_FIELDS)[number]>): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, values[field]]))

/** Both or neither (design §5; the `centre_site_location` CHECK backs it). */
function mapPointOf(dto: UpdateSiteDetailsDto): MapPoint | null {
  const { latitude, longitude } = dto
  if (latitude === null && longitude === null) return null
  if (latitude === null || longitude === null) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.MAP_LOCATION_INCOMPLETE,
      'The map location needs both a latitude and a longitude.',
    )
  }
  return { latitude, longitude }
}

const samePoint = (point: MapPoint, site: { latitude: number | null; longitude: number | null }) =>
  site.latitude === point.latitude && site.longitude === point.longitude

@Injectable()
export class SiteDetailsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly scope: SiteScope,
    private readonly documents: DocumentService,
    private readonly mapTiles: MapTilesService,
    private readonly audit: AuditService,
    private readonly mapper: SiteDetailsMapper,
    private readonly logger: CustomLogger,
  ) {}

  /**
   * `PUT /site/details` (`@ManualTenantTransaction()`): a new map point renders the static map first, outside any
   * transaction (ADR-0021 draft); then one step saves the details, links the new map Document and audits the change. A
   * tile failure never blocks the save (Review Focus 4): the point is saved without a map, and the next save of the same
   * point renders it again. A replaced map's file is removed after the commit.
   */
  async update(dto: UpdateSiteDetailsDto): Promise<SiteDetailsDto> {
    const centre = this.scope.centre()
    const centreId = centre.id
    const point = mapPointOf(dto)
    const phone = dto.contactPhone?.trim() ? normalizePhone(dto.contactPhone, phoneRegionFor(centre)) : null
    const updatedBy = this.scope.updatedBy()

    const current = await this.tenantDb.run(centreId, (tx) =>
      tx.centreSite.findUniqueOrThrow({
        where: { centreId },
        select: { latitude: true, longitude: true, mapDocumentId: true },
      }),
    )
    const pointChanged = point !== null && !samePoint(point, current)
    const map =
      point !== null && (pointChanged || current.mapDocumentId === null) ? await this.tryRenderMap(point) : null
    // A moved point whose map could not be rendered shows no map rather than the old place; the next save retries.
    const keepOldMap = point !== null && !pointChanged

    const removedFiles: string[] = []
    const save = async (tx: TenantTx, newMapDocumentId: string | null): Promise<void> => {
      const siteId = await lockCentreSite(tx, centreId)
      const site = await tx.centreSite.findUniqueOrThrow({ where: { centreId } })
      const mapDocumentId = newMapDocumentId ?? (keepOldMap ? site.mapDocumentId : null)
      const data = this.mapper.patchSiteDetailsFromDto(dto, site, {
        contactPhoneE164: phone,
        mapDocumentId,
        updatedBy,
        now: new Date(),
      })
      await tx.centreSite.update({ where: { centreId }, data })
      if (site.mapDocumentId !== null && site.mapDocumentId !== mapDocumentId) {
        removedFiles.push(await this.documents.deleteDocument(tx, site.mapDocumentId))
      }
      await this.audit.record(tx, {
        entityType: 'CentreSite',
        entityId: siteId,
        oldValues: pick(site),
        newValues: pick(data),
      })
    }
    if (map) {
      await this.documents.storeImage({ centreId, kind: 'centre_map', bytes: map }, (tx, image) =>
        save(tx, image.documentId),
      )
    } else {
      await this.tenantDb.run(centreId, (tx) => save(tx, null))
    }
    await this.documents.removeFiles(removedFiles)

    return this.tenantDb.run(centreId, () => this.getDetails())
  }

  /** The resolved centre's details, in the current transaction (the request's, or a `TenantDb.run` step). */
  async getDetails(): Promise<SiteDetailsDto> {
    const site = await this.txHost.tx.centreSite.findUniqueOrThrow({
      where: { centreId: this.scope.centre().id },
      include: { mapDocument: { select: IMAGE_DOCUMENT_SELECT } },
    })
    return this.mapper.mapSiteDetailsToDto(site)
  }

  /** null when the tile server fails, is slow or answers no raster: the save goes on without a new map (logged). */
  private async tryRenderMap(point: MapPoint): Promise<Buffer | null> {
    try {
      return await this.mapTiles.renderStaticMap(point.latitude, point.longitude)
    } catch (err) {
      this.logger.warn({
        message: 'The static map could not be rendered; the details are saved without a new map.',
        code: 'MAP_RENDER_FAILED',
        error: describeError(err),
      })
      return null
    }
  }
}
