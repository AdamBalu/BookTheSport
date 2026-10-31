import { ConfigService } from '@nestjs/config'

import { AppConfigService } from '../../src/config/app-config.service'
import { ConfigSchema } from '../../src/config/schema'

const KEY_A = Buffer.from('a'.repeat(32)).toString('base64')
const KEY_B = Buffer.from('b'.repeat(32)).toString('base64')
const DEV_KEY = 'REVWLU9OTFktUEFZTUVOVC1LRVktTk9ULVNFQ1JFVCE='
const TEST_KEYS = ['dGVzdC1vbmx5LXBheW1lbnQta2V5LXRocm93YXdheSE=', 'dGVzdC1vbGQtcGF5bWVudC1rZXktdGhyb3dhd2F5ISE=']
const DEPLOYED = {
  PAYMENT_SECRET_KEYS: `k1:${KEY_A}`,
  PAYMENT_SECRET_KEY_ID: 'k1',
  PAYMENT_EGRESS_IPS: '198.51.100.7',
}

const paymentErrors = (env: Record<string, unknown>): string[] => {
  const { error } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return (error?.details ?? [])
    .filter((detail) => String(detail.path[0]).startsWith('PAYMENT'))
    .map((detail) => String(detail.path[0]))
}

const paymentsOf = (env: Record<string, unknown>) => {
  const { value } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>)).payments
}

describe('Payments configuration (payments design §2.10)', () => {
  it('development falls back to the placeholder keyring, a loopback egress and no live payments', () => {
    expect(paymentErrors({ ENV: 'development' })).toEqual([])
    const payments = paymentsOf({ ENV: 'development' })
    expect([...payments.secretKeys.keys()]).toEqual(['dev-placeholder'])
    expect(payments.secretKeys.get('dev-placeholder')?.toString('utf8')).toBe('DEV-ONLY-PAYMENT-KEY-NOT-SECRET!')
    expect(payments).toMatchObject({ secretKeyId: 'dev-placeholder', egressIps: ['127.0.0.1'], liveAllowed: false })
  })

  it('reads a keyring of several keys and a list of egress addresses', () => {
    const payments = paymentsOf({
      ENV: 'production',
      ...DEPLOYED,
      PAYMENT_SECRET_KEYS: `old:${KEY_B},k1:${KEY_A}`,
      PAYMENT_EGRESS_IPS: '198.51.100.7,198.51.100.8',
      PAYMENTS_LIVE_ALLOWED: 'true',
    })
    expect(payments.secretKeys.get('old')).toEqual(Buffer.alloc(32, 'b'))
    expect(payments.secretKeys.get('k1')).toEqual(Buffer.alloc(32, 'a'))
    expect(payments).toMatchObject({ egressIps: ['198.51.100.7', '198.51.100.8'], liveAllowed: true })
  })

  it.each(['stage', 'production'])('%s fails to boot without its keys and egress, and defaults live to off', (ENV) => {
    expect(paymentErrors({ ENV })).toEqual(['PAYMENT_SECRET_KEYS', 'PAYMENT_SECRET_KEY_ID', 'PAYMENT_EGRESS_IPS'])
    expect(paymentErrors({ ENV, ...DEPLOYED })).toEqual([])
    expect(paymentsOf({ ENV, ...DEPLOYED }).liveAllowed).toBe(false)
  })

  it.each(['stage', 'production'])('%s refuses every placeholder key, also beside a real one', (ENV) => {
    for (const placeholder of [DEV_KEY, ...TEST_KEYS]) {
      const PAYMENT_SECRET_KEYS = `old:${placeholder},k1:${KEY_A}`
      expect(paymentErrors({ ENV, ...DEPLOYED, PAYMENT_SECRET_KEYS })).toEqual(['PAYMENT_SECRET_KEYS'])
    }
  })

  it.each([
    ['no key reference', KEY_A],
    ['a short key', `k1:${Buffer.from('short').toString('base64')}`],
    ['an unsafe key reference', `k 1:${KEY_A}`],
    ['the same reference twice', `k1:${KEY_A},k1:${KEY_B}`],
    ['an empty entry', `k1:${KEY_A},`],
  ])('refuses a keyring with %s', (_label, PAYMENT_SECRET_KEYS) => {
    expect(paymentErrors({ ENV: 'development', PAYMENT_SECRET_KEYS })).toEqual(['PAYMENT_SECRET_KEYS'])
  })

  it.each(['203.0.113', '2001:db8::1', '198.51.100.0/24', '198.51.100.7,'])('refuses %s as an egress', (ip) => {
    expect(paymentErrors({ ENV: 'development', PAYMENT_EGRESS_IPS: ip })).toEqual(['PAYMENT_EGRESS_IPS'])
  })
})
