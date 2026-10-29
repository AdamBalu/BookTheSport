import { HttpStatus } from '@nestjs/common'
import { parsePhoneNumberFromString } from 'libphonenumber-js'

import { Currency } from '../../generated/prisma'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { ResolvedCentre } from '../tenancy/centre-context.store'

type PhoneRegion = 'CZ' | 'SK'

const REGIONS: Record<Currency, PhoneRegion> = { CZK: 'CZ', EUR: 'SK' }

/** The default region for numbers without a country code: from the currency until Centre has a country (Q5). */
export const phoneRegionFor = (centre: Pick<ResolvedCentre, 'currency'>): PhoneRegion => REGIONS[centre.currency]

/** E.164 (libphonenumber-js); a number that is not valid answers 400 INVALID_PHONE. */
export function normalizePhone(raw: string, region: PhoneRegion): string {
  const phone = parsePhoneNumberFromString(raw, region)
  if (!phone?.isValid()) {
    throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_PHONE, 'The phone number is not valid.')
  }
  return phone.number
}
