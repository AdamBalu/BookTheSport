import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DataAccessKind } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { SupportAccess } from '../auth/authorization/support-grant.reader'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** One `card_view` per actor and profile per window: refetches after an action would otherwise drown the log. */
export const CARD_VIEW_COALESCE_MS = 5 * 60 * 1000

/** A list export logs one row per profile, in the export's transaction (customer-data-gdpr design §2.5). */
const EXPORT_ROWS_PER_INSERT = 5_000

/** The desk's logged views (reception-calendar design §2.8, centre modules design §6.2), coalesced like card opens. */
type DeskViewKind = Extract<DataAccessKind, 'hover_view' | 'booking_view' | 'entry_view'>

/**
 * XC-16, CUS-5, XC-20 (ADR draft C): the append-only log of who viewed whose personal data, written in the request's
 * transaction. A row holds who, whom, the kind and the support grant, never content. `createdAt` comes from the api's
 * clock, the same one the coalescing window is measured on.
 */
@Injectable()
export class PersonalDataAccessService {
  constructor(
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
  ) {}

  /**
   * The customer card was opened: by staff, at most one `card_view` per actor and profile per 5 minutes; under a support
   * grant, one `support_view` every time (customers design §8.2).
   */
  async recordCardView(tx: TenantTx, profileId: string): Promise<void> {
    const { staff, support } = this.actors.get()
    if (!staff && support) return this.writeSupport(tx, [profileId], support)
    // Fail closed: only staff of the resolved centre or a support reader open a card.
    if (!staff) throw new Error('A card view needs a staff actor.')
    await this.writeCoalesced(tx, staff.userAccountId, profileId, DataAccessKind.card_view)
  }

  /**
   * The reception calendar's hover card (`hover_view`), its booking panel (`booking_view`, reception-calendar design §2.8)
   * or the entry desk (`entry_view`) showed this profile: at most one row per actor, profile and kind per 5 minutes, as
   * card opens are. Staff only: no support route reaches them.
   */
  async recordView(tx: TenantTx, profileId: string, kind: DeskViewKind): Promise<void> {
    const { staff } = this.actors.get()
    // Fail closed: these are staff screens of the resolved centre.
    if (!staff) throw new Error('A desk view needs a staff actor.')
    await this.writeCoalesced(tx, staff.userAccountId, profileId, kind)
  }

  /** One row of `kind` unless the actor already has one for the profile within the coalescing window. */
  private async writeCoalesced(
    tx: TenantTx,
    actorAccountId: string,
    profileId: string,
    kind: DataAccessKind,
  ): Promise<void> {
    const centreId = this.centreId()
    const now = new Date()
    const recent = await tx.personalDataAccess.findFirst({
      where: {
        actorAccountId,
        customerProfileId: profileId,
        kind,
        createdAt: { gt: new Date(now.getTime() - CARD_VIEW_COALESCE_MS) },
      },
      select: { id: true },
    })
    if (recent) return
    await tx.personalDataAccess.create({
      data: { centreId, actorAccountId, customerProfileId: profileId, kind, createdAt: now },
    })
  }

  /**
   * A read on one of the four support routes (`SUPPORT_ROUTES`) returned these profiles (XC-20): under a support grant,
   * one `support_view` per profile, never coalesced; for staff nothing (staff search, lists and history are not logged,
   * owner Q1). The grant is the one `AccessGuard` found active for this actor at this centre (`ActorContext.support`),
   * never an id a caller passes: the log has no foreign key that would catch a wrong one.
   */
  async recordSupportRead(tx: TenantTx, profileIds: readonly string[]): Promise<void> {
    const { staff, support } = this.actors.get()
    if (staff) return
    // Fail closed: a support route admits staff or a support reader only.
    if (!support) throw new Error('A support view needs a platform admin actor with an active grant.')
    await this.writeSupport(tx, profileIds, support)
  }

  /** XC-16 (payments design §2.13): one row per download of a document naming a buyer, never coalesced. */
  async recordDocumentDownload(tx: TenantTx, profileId: string): Promise<void> {
    const { staff } = this.actors.get()
    // Fail closed: only staff of the resolved centre download someone's document from the desk.
    if (!staff) throw new Error('A document download needs a staff actor.')
    await tx.personalDataAccess.create({
      data: {
        centreId: this.centreId(),
        actorAccountId: staff.userAccountId,
        customerProfileId: profileId,
        kind: DataAccessKind.document_download,
        createdAt: new Date(),
      },
    })
  }

  /**
   * An export left the centre with these profiles' data (customer-data-gdpr design §2.5), never coalesced, one row per
   * profile. `self`: the customer's own copy, with a null actor, because a row holding their account id would tie an
   * anonymised profile to a login kept for another centre, and the table is append-only (§13.1). `staff`: the actor.
   */
  async recordExport(tx: TenantTx, profileIds: readonly string[], actor: 'self' | 'staff'): Promise<void> {
    const { staff } = this.actors.get()
    // Fail closed: a staff export is logged under the staff member who took it.
    if (actor === 'staff' && !staff) throw new Error('A staff export needs a staff actor.')
    const actorAccountId = actor === 'staff' && staff ? staff.userAccountId : null
    const centreId = this.centreId()
    const createdAt = new Date()
    for (let start = 0; start < profileIds.length; start += EXPORT_ROWS_PER_INSERT) {
      await tx.personalDataAccess.createMany({
        data: profileIds.slice(start, start + EXPORT_ROWS_PER_INSERT).map((customerProfileId) => ({
          centreId,
          actorAccountId,
          customerProfileId,
          kind: DataAccessKind.export,
          createdAt,
        })),
      })
    }
  }

  private async writeSupport(tx: TenantTx, profileIds: readonly string[], support: SupportAccess): Promise<void> {
    if (profileIds.length === 0) return
    const centreId = this.centreId()
    const now = new Date()
    await tx.personalDataAccess.createMany({
      data: profileIds.map((customerProfileId) => ({
        centreId,
        actorAccountId: support.granteeAccountId,
        customerProfileId,
        supportGrantId: support.grantId,
        kind: DataAccessKind.support_view,
        createdAt: now,
      })),
    })
  }

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A personal-data view needs a resolved centre.')
    return centre.id
  }
}
