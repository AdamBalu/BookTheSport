import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Currency, Language, NotificationKind } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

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
}

type MailBlock = { kind: 'text'; text: string } | { kind: 'facts'; rows: readonly { label: string; value: string }[] }

export interface MailContent {
  subject: string
  heading: string
  /** Plain text; escaped by the layout. */
  blocks: readonly MailBlock[]
  action: { label: string; href: string } | null
  /** Rendered as inline PNGs. The token never leaves this structure except as the image. */
  codes: readonly { caption: string; token: string }[]
  attachments: readonly { filename: string; contentType: string; content: string }[]
  caption: string | null
}

export interface NotificationSource {
  readonly kinds: readonly NotificationKind[]
  /** Reads under the tenant transaction. null = no longer true (§2.3): the row ends `skipped` / `stale`. Injects nothing. */
  load(tx: TenantTx, row: OutboxRowView, centre: MailCentre, now: Date): Promise<MailContent | null>
}
