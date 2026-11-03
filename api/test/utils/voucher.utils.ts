import { voucherCodeHash } from '../../src/products/vouchers/voucher-code'

/** test/config/.env.test's throwaway `VOUCHER_CODE_PEPPER`, the one the app under test reads. */
export const TEST_VOUCHER_PEPPER = Buffer.from(process.env.VOUCHER_CODE_PEPPER ?? '', 'base64')

/** A voucher code's hash as the app writes it now: keyed with the test pepper. */
export const testVoucherCodeHash = (code: string): string => voucherCodeHash(code, TEST_VOUCHER_PEPPER)
