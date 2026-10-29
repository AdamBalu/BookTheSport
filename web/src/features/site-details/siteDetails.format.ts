import { formatCoordinate, parseCoordinate } from 'src/utils/coordinate'
import { formatPhone } from 'src/utils/phone'

import type { SiteDetailsValues } from './siteDetails.schema'
import type { SiteDetailsDto, UpdateSiteDetailsDto } from 'src/api/model'

export const CENTRE_TEXTS = ['termsText', 'rulesText', 'privacyText'] as const
export type CentreText = (typeof CENTRE_TEXTS)[number]

const orEmpty = (value: string | null) => value ?? ''
const orNull = (value: string) => {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export const toFormValues = (details: SiteDetailsDto): SiteDetailsValues => ({
  tagline: orEmpty(details.tagline),
  description: orEmpty(details.description),
  addressStreet: orEmpty(details.addressStreet),
  addressPostalCode: orEmpty(details.addressPostalCode),
  addressCity: orEmpty(details.addressCity),
  addressNote: orEmpty(details.addressNote),
  latitude: details.latitude === null ? '' : formatCoordinate(details.latitude),
  longitude: details.longitude === null ? '' : formatCoordinate(details.longitude),
  contactPhone: details.contactPhone ? formatPhone(details.contactPhone) : '',
  contactEmail: orEmpty(details.contactEmail),
})

// The saved details as a request body: every field is sent, so a write of one part keeps all the others.
export const savedDetailsBody = (details: SiteDetailsDto): UpdateSiteDetailsDto => ({
  tagline: details.tagline,
  description: details.description,
  addressStreet: details.addressStreet,
  addressPostalCode: details.addressPostalCode,
  addressCity: details.addressCity,
  addressNote: details.addressNote,
  latitude: details.latitude,
  longitude: details.longitude,
  contactPhone: details.contactPhone,
  contactEmail: details.contactEmail,
  termsText: details.termsText,
  rulesText: details.rulesText,
  privacyText: details.privacyText,
})

const coordinateOrNull = (value: string) => (value.trim() === '' ? null : parseCoordinate(value))

// The page's fields over the saved texts (the texts are saved from their own dialog).
export const detailsBody = (values: SiteDetailsValues, saved: SiteDetailsDto): UpdateSiteDetailsDto => ({
  ...savedDetailsBody(saved),
  tagline: orNull(values.tagline),
  description: orNull(values.description),
  addressStreet: orNull(values.addressStreet),
  addressPostalCode: orNull(values.addressPostalCode),
  addressCity: orNull(values.addressCity),
  addressNote: orNull(values.addressNote),
  latitude: coordinateOrNull(values.latitude),
  longitude: coordinateOrNull(values.longitude),
  contactPhone: orNull(values.contactPhone),
  contactEmail: orNull(values.contactEmail),
})
