import { z } from 'zod'

import {
  siteDetailsUpdateBodyAddressCityMax,
  siteDetailsUpdateBodyAddressNoteMax,
  siteDetailsUpdateBodyAddressPostalCodeMax,
  siteDetailsUpdateBodyAddressStreetMax,
  siteDetailsUpdateBodyContactEmailMax,
  siteDetailsUpdateBodyContactPhoneMax,
  siteDetailsUpdateBodyDescriptionMax,
  siteDetailsUpdateBodyLatitudeMax,
  siteDetailsUpdateBodyLatitudeMin,
  siteDetailsUpdateBodyLongitudeMax,
  siteDetailsUpdateBodyLongitudeMin,
  siteDetailsUpdateBodyTaglineMax,
} from 'src/api/zod/site/site.zod'
import { parseCoordinate } from 'src/utils/coordinate'

const text = (max: number) => z.string().max(max, 'validation.tooLong')

// A loose shape check only; the api parses the number for the centre's region (INVALID_PHONE).
const PHONE_SHAPE = /^\+?[\d\s()/-]*$/

const coordinate = (min: number, max: number) =>
  z.string().refine((value) => {
    if (value.trim() === '') return true
    const parsed = parseCoordinate(value)
    return parsed !== null && parsed >= min && parsed <= max
  }, 'siteDetails.location.invalid')

// The page's fields as text ('' = none), bounded by the generated request schema; the three texts have their dialog.
export const siteDetailsSchema = z
  .object({
    tagline: text(siteDetailsUpdateBodyTaglineMax),
    description: text(siteDetailsUpdateBodyDescriptionMax),
    addressStreet: text(siteDetailsUpdateBodyAddressStreetMax),
    addressPostalCode: text(siteDetailsUpdateBodyAddressPostalCodeMax),
    addressCity: text(siteDetailsUpdateBodyAddressCityMax),
    addressNote: text(siteDetailsUpdateBodyAddressNoteMax),
    latitude: coordinate(siteDetailsUpdateBodyLatitudeMin, siteDetailsUpdateBodyLatitudeMax),
    longitude: coordinate(siteDetailsUpdateBodyLongitudeMin, siteDetailsUpdateBodyLongitudeMax),
    contactPhone: text(siteDetailsUpdateBodyContactPhoneMax).refine(
      (phone) => PHONE_SHAPE.test(phone.trim()),
      'errors.INVALID_PHONE',
    ),
    contactEmail: z
      .string()
      .trim()
      .max(siteDetailsUpdateBodyContactEmailMax, 'validation.tooLong')
      .refine((email) => email === '' || z.email().safeParse(email).success, 'validation.email'),
  })
  .superRefine(({ latitude, longitude }, context) => {
    const hasLatitude = latitude.trim() !== ''
    if (hasLatitude === (longitude.trim() !== '')) return
    context.addIssue({
      code: 'custom',
      path: [hasLatitude ? 'longitude' : 'latitude'],
      message: 'errors.MAP_LOCATION_INCOMPLETE',
    })
  })
export type SiteDetailsValues = z.infer<typeof siteDetailsSchema>

export const centreTextSchema = (max: number) => z.object({ text: text(max) })
export type CentreTextValues = z.infer<ReturnType<typeof centreTextSchema>>
