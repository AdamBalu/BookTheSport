import { voucherCodeHash, voucherCodeIsShort, voucherCodeLast4 } from '../../products/vouchers/voucher-code'
import { FormatFile } from '../format/format.types'
import { validateRow } from '../format/validate-row'

const SECRET_STAND_IN = '*'
export const SHORT_CODE = 'VOUCHER_CODE_SHORT'

/**
 * Design §3.3, §20 case 14, review M4: the only secret of a file, and staging never holds it. A row keeps what `check` needs: the
 * hash and the last four of a code that can load, and of one that can't only why, since a short code's hash reverses at once and
 * its last four may be all of it (review M3). A cell's format is read here, because no later pass can read the code.
 */
export const scrubVoucherCode = (file: FormatFile, raw: Readonly<Record<string, string>>): Record<string, string> => {
  const code = raw.code?.trim()
  if (!code || raw.code_hash !== undefined || raw.code_problem !== undefined) return { ...raw }
  // Only the `code` column's text is read, and that doesn't depend on the currency.
  const invalid = validateRow(file, { code }, { currency: 'CZK' }).problems.find(({ column }) => column === 'code')
  const problem = invalid?.code ?? (voucherCodeIsShort(code) ? SHORT_CODE : null)
  return problem === null
    ? { ...raw, code: SECRET_STAND_IN, code_hash: voucherCodeHash(code), code_last4: voucherCodeLast4(code) }
    : { ...raw, code: SECRET_STAND_IN, code_problem: problem }
}
