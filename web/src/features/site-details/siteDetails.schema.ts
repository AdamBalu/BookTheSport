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
import { plainEmail } from 'src/utils/plainEmail'
import { plainText } from 'src/utils/plainText'

// A loose shape check only; the api parses the number for the centre's region (INVALID_PHONE).
const PHONE_SHAPE = /^\+?[\d\s()./-]*$/

const coordinate = (min: number, max: number, rangeMessage: string) =>
  z.string().superRefine((value, context) => {
    if (value.trim() === '') return
    const parsed = parseCoordinate(value)
    if (parsed === null) context.addIssue({ code: 'custom', message: 'siteDetails.location.invalid' })
    else if (parsed < min || parsed > max) context.addIssue({ code: 'custom', message: rangeMessage })
  })

// The page's fields as text ('' = none), bounded by the generated request schema; the three texts have their dialog.
export const siteDetailsSchema = z
  .object({
    tagline: plainText(siteDetailsUpdateBodyTaglineMax),
    description: plainText(siteDetailsUpdateBodyDescriptionMax),
    addressStreet: plainText(siteDetailsUpdateBodyAddressStreetMax),
    addressPostalCode: plainText(siteDetailsUpdateBodyAddressPostalCodeMax),
    addressCity: plainText(siteDetailsUpdateBodyAddressCityMax),
    addressNote: plainText(siteDetailsUpdateBodyAddressNoteMax),
    latitude: coordinate(
      siteDetailsUpdateBodyLatitudeMin,
      siteDetailsUpdateBodyLatitudeMax,
      'siteDetails.location.latitudeRange',
    ),
    longitude: coordinate(
      siteDetailsUpdateBodyLongitudeMin,
      siteDetailsUpdateBodyLongitudeMax,
      'siteDetails.location.longitudeRange',
    ),
    contactPhone: plainText(siteDetailsUpdateBodyContactPhoneMax).refine(
      (phone) => PHONE_SHAPE.test(phone.trim()),
      'errors.INVALID_PHONE',
    ),
    contactEmail: z
      .string()
      .trim()
      .max(siteDetailsUpdateBodyContactEmailMax, 'validation.tooLong')
      .superRefine((email, context) => {
        if (email === '') return
        for (const { message } of plainEmail.safeParse(email).error?.issues ?? []) {
          context.addIssue({ code: 'custom', message })
        }
      }),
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

export const centreTextSchema = (max: number) => z.object({ text: plainText(max) })
export type CentreTextValues = z.infer<ReturnType<typeof centreTextSchema>>
