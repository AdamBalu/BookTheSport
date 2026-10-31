import { createHash } from 'node:crypto'

/** What a voucher's code is hashed from (passes design §2.4): upper case, spaces and dashes removed. */
const normalised = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '')

/** The column `GiftVoucher.codeHash`: the code itself is never at rest. */
export const voucherCodeHash = (code: string): string => createHash('sha256').update(normalised(code)).digest('hex')
