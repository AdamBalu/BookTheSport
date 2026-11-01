import { normalizePhone } from '../../customer/phone'

type PhoneRegion = Parameters<typeof normalizePhone>[1]

/** Design §5.2: the desk's own rule. It throws a Nest exception there; a phone that doesn't read is a warning here. */
export const readPhone = (raw: string, region: PhoneRegion): string | null => {
  try {
    return normalizePhone(raw, region)
  } catch {
    return null
  }
}
