import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { Request } from 'express'

import { AppConfigService } from '../config/app-config.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { ResolvedCentre } from './centre-context.store'
import { MODULE_COLUMNS_SELECT, moduleSetOf } from './centre-modules'
import { getPathPrefixSlug } from './centre-path-prefix.middleware'

/** Same format as the `centre_slug_format` CHECK: a slug that fails it never reaches the database. */
const SLUG_FORMAT = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const DOMAIN_FORMAT = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/
const CACHE_TTL_MS = 60_000
/** Misses are keyed by attacker-chosen Host headers: their own bounded LRU, which never evicts a known centre. */
const MISS_CACHE_MAX_ENTRIES = 1_000

type CentreLookup = { slug: string } | { customDomain: string }

/** A centre as cached: everything but the per-request web host. */
type CentreRow = Omit<ResolvedCentre, 'webHost'>

interface ResolvedLookup {
  lookup: CentreLookup
  webHost: string
}

interface CacheEntry<T> {
  value: T
  expiresAt: number
}

const cacheKey = (lookup: CentreLookup): string =>
  'slug' in lookup ? `slug:${lookup.slug}` : `domain:${lookup.customDomain}`

/**
 * XC-4 / ADR-0009, in order: the `/c/<slug>` path prefix (when enabled), a single label under one of
 * `CENTRE_BASE_DOMAINS` (the longest matching base domain wins), the centre's custom domain. Hits and misses are
 * cached for 60 s in separate maps.
 */
@Injectable()
export class CentreResolver {
  /** Bounded by the number of centres. */
  private readonly hits = new Map<string, CacheEntry<CentreRow>>()
  /** Insertion order = recency (a hit is re-inserted); the oldest entry goes first when full. */
  private readonly misses = new Map<string, CacheEntry<null>>()
  /**
   * Bumped by `invalidate` per key: a lookup already in flight when its key is invalidated answers what it read, but
   * never writes that (possibly stale) answer into the cache. Only invalidated keys are kept, so it is bounded by the
   * centres' slugs and domains, never by attacker-chosen Host headers.
   */
  private readonly generations = new Map<string, number>()

  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly config: AppConfigService,
  ) {}

  /** `beforeLookup` runs only when the answer is not cached, right before the database query; it may throw. */
  async resolve(req: Request, beforeLookup?: () => void): Promise<ResolvedCentre | null> {
    const resolved = this.toLookup(req)
    if (!resolved) return null
    const centre = await this.find(resolved.lookup, beforeLookup)
    return centre ? { ...centre, webHost: resolved.webHost } : null
  }

  private async find(lookup: CentreLookup, beforeLookup?: () => void): Promise<CentreRow | null> {
    const key = cacheKey(lookup)
    const now = Date.now()

    const hit = this.hits.get(key)
    if (hit && hit.expiresAt > now) return hit.value
    const miss = this.misses.get(key)
    if (miss && miss.expiresAt > now) {
      this.misses.delete(key)
      this.misses.set(key, miss)
      return null
    }

    beforeLookup?.()
    const generation = this.generations.get(key) ?? 0
    const row = await this.txHost.tx.centre.findFirst({
      where: { ...lookup, deletedAt: null },
      select: {
        id: true,
        slug: true,
        timezone: true,
        currency: true,
        status: true,
        kind: true,
        trialExpiresAt: true,
        ...MODULE_COLUMNS_SELECT,
      },
    })
    const centre: CentreRow | null = row && {
      id: row.id,
      slug: row.slug,
      timezone: row.timezone,
      currency: row.currency,
      status: row.status,
      kind: row.kind,
      trialExpiresAt: row.trialExpiresAt,
      modules: moduleSetOf(row),
    }
    if ((this.generations.get(key) ?? 0) !== generation) return centre
    const expiresAt = now + CACHE_TTL_MS
    this.hits.delete(key)
    this.misses.delete(key)
    if (centre) {
      this.hits.set(key, { value: centre, expiresAt })
    } else {
      this.evictMisses(now)
      this.misses.set(key, { value: null, expiresAt })
    }
    return centre
  }

  /** Drops the cached answer for a slug or a domain, e.g. after a centre or its custom domain changed. */
  invalidate(slugOrDomain: string): void {
    this.drop([`slug:${slugOrDomain}`, `domain:${slugOrDomain}`])
  }

  /** Drops both cache keys of one centre, its slug and its custom domain (suspend, reactivate). */
  invalidateCentre(centre: { slug: string; customDomain: string | null }): void {
    this.drop([
      cacheKey({ slug: centre.slug }),
      ...(centre.customDomain === null ? [] : [cacheKey({ customDomain: centre.customDomain })]),
    ])
  }

  private drop(keys: string[]): void {
    for (const key of keys) {
      this.hits.delete(key)
      this.misses.delete(key)
      this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
    }
  }

  private evictMisses(now: number): void {
    for (const [key, entry] of this.misses) {
      if (entry.expiresAt <= now) this.misses.delete(key)
    }
    while (this.misses.size >= MISS_CACHE_MAX_ENTRIES) {
      const oldest = this.misses.keys().next()
      if (oldest.done) break
      this.misses.delete(oldest.value)
    }
  }

  private toLookup(req: Request): ResolvedLookup | null {
    const prefixSlug = getPathPrefixSlug(req)
    if (prefixSlug !== undefined) {
      const [firstBaseDomain] = this.config.tenancy.centreBaseDomains
      return SLUG_FORMAT.test(prefixSlug)
        ? { lookup: { slug: prefixSlug }, webHost: `${prefixSlug}.${firstBaseDomain ?? ''}` }
        : null
    }

    // Express strips the port; with `trust proxy` it reads X-Forwarded-Host (TRUST_PROXY).
    // Express 5 answers undefined for a request without a Host header, despite its typings.
    const host = (req.hostname as string | undefined)?.toLowerCase()
    if (!host) return null
    const baseDomain = this.config.tenancy.centreBaseDomains
      .filter((domain) => host.endsWith(`.${domain}`))
      .reduce<string | undefined>(
        (longest, domain) => (domain.length > (longest?.length ?? -1) ? domain : longest),
        undefined,
      )
    if (baseDomain) {
      // Only a single label under a base domain is a centre: `a.b.<base>` is not, and never a custom domain either.
      const label = host.slice(0, -baseDomain.length - 1)
      return SLUG_FORMAT.test(label) ? { lookup: { slug: label }, webHost: `${label}.${baseDomain}` } : null
    }
    return DOMAIN_FORMAT.test(host) ? { lookup: { customDomain: host }, webHost: host } : null
  }
}
