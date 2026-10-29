import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'
import { jihLook } from './site.mock'

import type { CentrePhotoDto, ErrorCode, SiteAdminDto, SiteDetailsDto, UpdateSiteDetailsDto } from 'src/api/model'

const SITE_URL = 'http://localhost/api/site'
const DETAILS_URL = `${SITE_URL}/details`
const PHOTOS_URL = `${SITE_URL}/photos`
const ORDER_URL = `${PHOTOS_URL}/order`

// Mirrors the api seed for jih (prisma/seed/site.seed.ts), on terms version 3 like the mockup.
export const jihDetails: SiteDetailsDto = {
  tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
  description: 'Osm kurtů pod jednou střechou, půjčovna vybavení a kavárna.',
  addressStreet: 'Jižní 1234/5',
  addressPostalCode: '639 00',
  addressCity: 'Brno',
  addressNote: 'parkování zdarma',
  latitude: 49.1659,
  longitude: 16.6036,
  contactPhone: '+420500100200',
  contactEmail: 'recepce@sportcentrum-jih.cz',
  termsText: '1. Rezervace\nRezervace je platná po zaplacení.',
  rulesText: 'Na kurty jen v sálové obuvi.',
  privacyText: null,
  termsVersion: 3,
  termsUpdatedAt: '2026-11-01T09:00:00.000Z',
  mapImage: {
    url: '/api/files/d0c00000-0000-4000-8000-000000000021',
    width: 768,
    height: 320,
  },
}

export const photo = (id: number, sortOrder: number): CentrePhotoDto => ({
  id,
  sortOrder,
  url: `/api/files/d0c00000-0000-4000-8000-0000000000${String(id)}`,
  width: 1600,
  height: 1200,
})

const jihPhotos = [photo(11, 0), photo(12, 1), photo(13, 2)]

// The api's site as one mutable record: every handler reads and writes it, as the real routes do the database.
export const siteStore = (details = jihDetails, photos = jihPhotos) => {
  const site: SiteAdminDto = { look: jihLook, details: { ...details }, photos: [...photos] }
  const requests = {
    details: [] as UpdateSiteDetailsDto[],
    uploads: 0,
    orders: [] as number[][],
    deleted: [] as number[],
  }
  // A test may hold a write open (`holds.details = gate.promise`) to see the page while it is pending.
  const holds: { details?: Promise<void>; upload?: Promise<void> } = {}
  const handlers = [
    http.get(SITE_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(site) : unauthorized())),
    http.put(DETAILS_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as UpdateSiteDetailsDto
      requests.details.push(body)
      await holds.details
      const termsChanged = body.termsText !== site.details.termsText
      site.details = {
        ...site.details,
        ...body,
        termsVersion: site.details.termsVersion + (termsChanged ? 1 : 0),
        termsUpdatedAt: termsChanged ? '2026-11-02T10:00:00.000Z' : site.details.termsUpdatedAt,
      }
      return HttpResponse.json(site.details)
    }),
    http.post(PHOTOS_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      await holds.upload
      requests.uploads += 1
      const added = photo(20 + requests.uploads, site.photos.length)
      site.photos = [...site.photos, added]
      return HttpResponse.json(added, { status: 201 })
    }),
    http.put(ORDER_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const { photoIds } = (await request.json()) as { photoIds: number[] }
      requests.orders.push(photoIds)
      site.photos = photoIds.map((id, sortOrder) => ({ ...photo(id, sortOrder) }))
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete(`${PHOTOS_URL}/:photoId`, ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const id = Number(params.photoId)
      requests.deleted.push(id)
      site.photos = site.photos.filter((existing) => existing.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  ]
  return { site, requests, holds, handlers }
}

export const saveDetailsFailsHandler = (code: ErrorCode) => http.put(DETAILS_URL, () => failure(400, code))
export const photoUploadFailsHandler = (code: ErrorCode, status = 400) =>
  http.post(PHOTOS_URL, () => failure(status, code))

/** A promise a test resolves by hand, to keep a request pending. */
export const gate = () => {
  const opener: { open: () => void } = { open: () => undefined }
  const promise = new Promise<void>((resolve) => {
    opener.open = resolve
  })
  return {
    promise,
    open: () => {
      opener.open()
    },
  }
}

export const photoOrderFailsHandler = (code: ErrorCode) => http.put(ORDER_URL, () => failure(400, code))
export const photoUploadFailsWithoutBodyHandler = (status: number) =>
  http.post(PHOTOS_URL, () => new HttpResponse(null, { status }))
