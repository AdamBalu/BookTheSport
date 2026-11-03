import { ConfigService } from '@nestjs/config'

import { AppConfigService } from '../../src/config/app-config.service'
import { ConfigSchema } from '../../src/config/schema'

const REAL_PEPPER = Buffer.alloc(32, 'p').toString('base64')
const PLACEHOLDERS = ['REVWLU9OTFktVk9VQ0hFUi1QRVBQRVItTk9UU0VDUkU=', 'dGVzdC1vbmx5LXZvdWNoZXItcGVwcGVyLXRocm93YXc=']

const pepperErrors = (env: Record<string, unknown>): string[] => {
  const { error } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return (error?.details ?? []).map((detail) => String(detail.path[0])).filter((key) => key === 'VOUCHER_CODE_PEPPER')
}

const configOf = (env: Record<string, unknown>) => {
  const { value } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>))
}

/** Review 2, finding 3: the pepper of every voucher code hash is the deployment's own, from the secret store. */
describe('Voucher code pepper', () => {
  it('development falls back to the placeholder', () => {
    expect(pepperErrors({ ENV: 'development' })).toEqual([])
    expect(configOf({ ENV: 'development' }).voucherCodePepper.toString('utf8')).toBe('DEV-ONLY-VOUCHER-PEPPER-NOTSECRE')
  })

  it.each(['stage', 'production'])('%s refuses to boot without it, and reads it', (ENV) => {
    expect(pepperErrors({ ENV })).toEqual(['VOUCHER_CODE_PEPPER'])
    expect(pepperErrors({ ENV, VOUCHER_CODE_PEPPER: REAL_PEPPER })).toEqual([])
    expect(configOf({ ENV, VOUCHER_CODE_PEPPER: REAL_PEPPER }).voucherCodePepper).toEqual(Buffer.alloc(32, 'p'))
  })

  it.each(['stage', 'production'])('%s refuses a placeholder', (ENV) => {
    for (const VOUCHER_CODE_PEPPER of PLACEHOLDERS)
      expect(pepperErrors({ ENV, VOUCHER_CODE_PEPPER })).toEqual(['VOUCHER_CODE_PEPPER'])
  })

  it('refuses a pepper that is not base64 of 32 bytes', () => {
    expect(pepperErrors({ ENV: 'development', VOUCHER_CODE_PEPPER: 'short' })).toEqual(['VOUCHER_CODE_PEPPER'])
  })
})
