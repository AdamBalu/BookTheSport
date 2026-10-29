import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { Request } from 'express'

import { AppConfigService } from '../config/app-config.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { ResolvedCentre } from './centre-context.store'
import { getPathPrefixSlug } from './centre-path-prefix.middleware'

/** Same format as the `centre_slug_format` CHECK: a slug that fails it never reaches the database. */
const SLUG_FORMAT = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const DOMAIN_FORMAT = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/
const CACHE_TTL_MS = 60_000
/** Unknown hosts are cached too; the bound keeps attacker-chosen Host headers from growing the map without limit. */
const CACHE_MAX_ENTRIES = 1_000

type CentreLookup = { slug: string } | { customDomain: string }

/**
 * XC-4 / ADR-0009, in order: the `/c/<slug>` path prefix (when enabled), a single label under one of
 * `CENTRE_BASE_DOMAINS`, the centre's custom domain. Results (also misses) are cached for 60 s.
 */
@Injectable()
export class CentreResolver {
  private readonly cache = new Map<string, { centre: ResolvedCentre | null; expiresAt: number }>()

  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly config: AppConfigService,
  ) {}

  async resolve(req: Request): Promise<ResolvedCentre | null> {
    const lookup = this.toLookup(req)
    if (!lookup) return null
    const key = 'slug' in lookup ? `slug:${lookup.slug}` : `domain:${lookup.customDomain}`
    const cached = this.cache.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.centre

    const centre = await this.txHost.tx.centre.findFirst({
      where: { ...lookup, deletedAt: null },
      select: { id: true, slug: true, timezone: true, currency: true },
    })
    if (this.cache.size >= CACHE_MAX_ENTRIES) this.cache.clear()
    this.cache.set(key, { centre, expiresAt: Date.now() + CACHE_TTL_MS })
    return centre
  }

  private toLookup(req: Request): CentreLookup | null {
    const prefixSlug = getPathPrefixSlug(req)
    if (prefixSlug !== undefined) return SLUG_FORMAT.test(prefixSlug) ? { slug: prefixSlug } : null

    // Express strips the port; with `trust proxy` it reads X-Forwarded-Host (TRUST_PROXY).
    // Express 5 answers undefined for a request without a Host header, despite its typings.
    const host = (req.hostname as string | undefined)?.toLowerCase()
    if (!host) return null
    const baseDomain = this.config.tenancy.centreBaseDomains.find((domain) => host.endsWith(`.${domain}`))
    if (baseDomain) {
      // Only a single label under a base domain is a centre: `a.b.<base>` is not, and never a custom domain either.
      const label = host.slice(0, -baseDomain.length - 1)
      return SLUG_FORMAT.test(label) ? { slug: label } : null
    }
    return DOMAIN_FORMAT.test(host) ? { customDomain: host } : null
  }
}
