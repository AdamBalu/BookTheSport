import {
  VOUCHER_CODE_LENGTH,
  voucherCodeHash,
  voucherCodeLast4,
  voucherCodeLength,
} from '../../products/vouchers/voucher-code'
import { FormatFile } from '../format/format.types'
import { validateRow } from '../format/validate-row'

const SECRET_STAND_IN = '*'
/** Below this a code can be guessed: it blocks, and the centre reissues it. */
const CODE_MIN = 6
/** Below this the last four would be most of the code, so a weak code keeps none. */
const LAST_FOUR_MIN = 8
export const SHORT_CODE = 'VOUCHER_CODE_SHORT'
export const WEAK_CODE = 'VOUCHER_CODE_WEAK'

/**
 * Design §3.3, §20 case 14, review M4: the only secret of a file, and staging never holds it. A row keeps what `check` needs: the
 * hash, and the last four only where they don't give the code away. A code shorter than we generate still loads and works by what
 * was printed, with a warning; one too short to be safe keeps nothing but why (review M3, as revised). A cell's format is read
 * here, because no later pass can read the code. The hash is keyed (`voucherCodeHash`), so a short code's isn't reversible
 * from staging or the database without the deployment's pepper (review 2, finding 3).
 */
export const scrubVoucherCode = (
  file: FormatFile,
  raw: Readonly<Record<string, string>>,
  pepper: Buffer,
): Record<string, string> => {
  const code = raw.code?.trim()
  if (!code || raw.code_hash !== undefined || raw.code_problem !== undefined) return { ...raw }
  // Only the `code` column's text is read, and that doesn't depend on the currency.
  const invalid = validateRow(file, { code }, { currency: 'CZK' }).problems.find(({ column }) => column === 'code')
  const length = voucherCodeLength(code)
  if (invalid || length < CODE_MIN) return { ...raw, code: SECRET_STAND_IN, code_problem: invalid?.code ?? SHORT_CODE }
  return {
    ...raw,
    code: SECRET_STAND_IN,
    code_hash: voucherCodeHash(code, pepper),
    ...(length >= LAST_FOUR_MIN ? { code_last4: voucherCodeLast4(code) } : {}),
    ...(length < VOUCHER_CODE_LENGTH ? { code_problem: WEAK_CODE } : {}),
  }
}
