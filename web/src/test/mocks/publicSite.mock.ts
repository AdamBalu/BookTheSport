import { http, HttpResponse } from 'msw'

import type { PublicProductDto, PublicSiteDto } from 'src/api/model'

const PUBLIC_SITE_URL = 'http://localhost/api/site/public'

const NO_DETAILS: PublicSiteDto = {
  tagline: null,
  description: null,
  address: null,
  location: null,
  mapImage: null,
  contactPhone: null,
  contactEmail: null,
  photos: [],
  terms: null,
  rulesText: null,
  privacyText: null,
}

const photo = (id: number) => ({
  url: `/api/files/d0c00000-0000-4000-8000-0000000000${String(id)}`,
  width: 1600,
  height: 900,
})

// Mirrors the api seed (api/prisma/seed/site.seed.ts) after a details save rendered jih's map: jih full, sever sparse.
export const jihPublicSite: PublicSiteDto = {
  tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
  description:
    'Squash, badminton, padel, tenis, stolní tenis a pickleball pod jednou střechou. Rezervujte si čas online.',
  address: { street: 'Jižní 1234/5', postalCode: '639 00', city: 'Brno', note: 'parkování zdarma' },
  location: { latitude: 49.1659, longitude: 16.6036 },
  mapImage: { url: '/api/files/d0c00000-0000-4000-8000-000000000099', width: 768, height: 320 },
  contactPhone: '+420500100200',
  contactEmail: 'recepce@sportcentrum-jih.cz',
  photos: [photo(11), photo(12), photo(13)],
  terms: {
    text: '1. Rezervace\nRezervace je platná po zaplacení.\n\n2. Storno\nZrušení více než 24 hodin předem je zdarma.',
    version: 3,
    updatedAt: '2026-10-31T23:30:00.000Z',
  },
  rulesText: 'Vstup na kurty je povolen pouze ve sportovní obuvi.',
  privacyText: 'Osobní údaje zpracováváme pouze pro správu rezervací.',
}

export const severPublicSite: PublicSiteDto = {
  ...NO_DETAILS,
  address: { street: 'Severná 8', postalCode: '811 01', city: 'Bratislava', note: null },
  contactPhone: '+421220900100',
}

export const skriptPublicSite: PublicSiteDto = { ...NO_DETAILS, tagline: '</script><img src=x onerror=alert(1)>' }

/** GET /site/public answers `site`; `onRequest` sees each request (the page is public, a guest sends no token). */
export const publicSiteHandler = (site: PublicSiteDto, onRequest: (request: Request) => void = () => undefined) =>
  http.get(PUBLIC_SITE_URL, ({ request }) => {
    onRequest(request)
    return HttpResponse.json(site)
  })

export const publicSiteFailsHandler = http.get(PUBLIC_SITE_URL, () =>
  HttpResponse.json({ statusCode: 500, code: 'INTERNAL', message: 'INTERNAL' }, { status: 500 }),
)

export const publicProductOf = (change: Partial<PublicProductDto> = {}): PublicProductDto => ({
  id: 'ab100000-0000-4000-8000-000000000010',
  kind: 'pass',
  name: '10 vstupů',
  priceMinor: 190000,
  validityMonths: 6,
  validUntilDate: null,
  periodMonths: null,
  items: [{ activityName: 'Lezení', uses: 10 }],
  onlinePurchase: true,
  ...change,
})

export const publicProductsHandler = (
  products: PublicProductDto[],
  onRequest: (request: Request) => void = () => undefined,
) =>
  http.get(`${PUBLIC_SITE_URL}/products`, ({ request }) => {
    onRequest(request)
    return HttpResponse.json(products)
  })
