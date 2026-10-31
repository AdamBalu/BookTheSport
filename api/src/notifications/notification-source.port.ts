import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Currency, Language, NotificationKind } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

export const NOTIFICATION_SOURCES = Symbol('NOTIFICATION_SOURCES')

export interface OutboxRowView {
  id: string
  kind: NotificationKind
  language: Language
  recipientProfileId: string
  payload: unknown
  dedupeKey: string
  createdAt: Date
}

export interface MailCentre {
  id: string
  slug: string
  name: string
  timezone: string
  currency: Currency
  /** Absolute, no trailing slash (§2.5). */
  origin: string
  logoUrl: string | null
  contact: { phone: string | null; email: string | null; addressLines: readonly string[] }
  /** The stored look (design §2.5); the layout derives its palette and font from it. */
  look: { accentColor: string; secondaryColor: string; fontPairKey: string }
}

/** A court is "Squash · Kurt 2" over its time; `past` is the moved e-mail's old one, and `label` says Now or Was. */
type MailBlock =
  { kind: 'text'; text: string } | { kind: 'court'; label: string | null; title: string; when: string; past: boolean }

export interface MailContent {
  subject: string
  heading: string
  /** Plain text; escaped by the layout. */
  blocks: readonly MailBlock[]
  action: { label: string; href: string } | null
  /** Rendered as inline PNGs. The token never leaves this structure except as the image. */
  codes: readonly { caption: string; alt: string; token: string }[]
  attachments: readonly { filename: string; contentType: string; content: string }[]
  /** Stored files, by id only: the send task reads their bytes outside the transaction (payments design §2.13). */
  documents: readonly { documentId: string; filename: string }[]
  caption: string | null
}

/** True, but not yet: the row goes back to `pending` until then, with no attempt used, and is read again at that send. */
export interface MailDeferred {
  deferUntil: Date
}

export interface NotificationSource {
  readonly kinds: readonly NotificationKind[]
  /** Reads under the tenant transaction. null = no longer true (§2.3): the row ends `skipped` / `stale`. Injects nothing. */
  load(tx: TenantTx, row: OutboxRowView, centre: MailCentre, now: Date): Promise<MailContent | MailDeferred | null>
}
