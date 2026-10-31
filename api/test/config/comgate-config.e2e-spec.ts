import { ConfigService } from '@nestjs/config'

import { AppConfigService } from '../../src/config/app-config.service'
import { ConfigSchema } from '../../src/config/schema'

const OFFICIAL = 'https://payments.comgate.cz/v2.0'
const PUBLISHED = '89.185.236.55/32,93.185.101.155/32'

/** The gateway keys' errors only: the rest of the schema has its own required keys. */
const comgateErrors = (env: Record<string, unknown>): string[] => {
  const { error } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return (error?.details ?? [])
    .filter((detail) => String(detail.path[0]).startsWith('COMGATE_'))
    .map((detail) => String(detail.path[0]))
}

const comgateOf = (env: Record<string, unknown>) => {
  const { value } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>)).comgate
}

describe('Comgate configuration (payments design §2.9, §5.2)', () => {
  it.each(['development', 'stage', 'production'])('%s defaults to the official URL and the published list', (ENV) => {
    expect(comgateErrors({ ENV })).toEqual([])
    expect(comgateOf({ ENV })).toEqual({ apiUrl: OFFICIAL, notifyIps: PUBLISHED })
  })

  it('development takes the local simulator and loopback in both forms', () => {
    const env = {
      ENV: 'development',
      COMGATE_API_URL: 'http://127.0.0.1:8091/v2.0',
      COMGATE_NOTIFY_IPS: '127.0.0.1/32,::1/128',
    }

    expect(comgateErrors(env)).toEqual([])
    expect(comgateOf(env)).toEqual({ apiUrl: 'http://127.0.0.1:8091/v2.0', notifyIps: '127.0.0.1/32,::1/128' })
  })

  it.each(['stage', 'production'])('%s fails to boot on a non-official URL', (ENV) => {
    for (const COMGATE_API_URL of [
      'http://127.0.0.1:8091/v2.0',
      'http://payments.comgate.cz/v2.0',
      'https://payments.comgate.cz.evil.test/v2.0',
    ]) {
      expect(comgateErrors({ ENV, COMGATE_API_URL })).toEqual(['COMGATE_API_URL'])
    }
    expect(comgateErrors({ ENV, COMGATE_API_URL: OFFICIAL })).toEqual([])
  })

  it.each([
    ['IPv4 loopback', '127.0.0.1/32'],
    ['another IPv4 loopback address', '127.0.0.2/32'],
    ['IPv6 loopback', '::1/128'],
    ['mapped loopback', '::ffff:127.0.0.1/128'],
    ['a list holding loopback', `${PUBLISHED},127.0.0.1/32`],
    ['a range holding loopback', '0.0.0.0/0'],
    ['an IPv6 range holding loopback', '::/0'],
  ])('production and stage fail to boot on %s', (_, COMGATE_NOTIFY_IPS) => {
    expect(comgateErrors({ ENV: 'production', COMGATE_NOTIFY_IPS })).toEqual(['COMGATE_NOTIFY_IPS'])
    expect(comgateErrors({ ENV: 'stage', COMGATE_NOTIFY_IPS })).toEqual(['COMGATE_NOTIFY_IPS'])
    expect(comgateErrors({ ENV: 'development', COMGATE_NOTIFY_IPS })).toEqual([])
  })

  it('takes a list of ranges in production', () => {
    expect(comgateErrors({ ENV: 'production', COMGATE_NOTIFY_IPS: `${PUBLISHED},198.51.100.0/24` })).toEqual([])
  })

  it.each(['89.185.236.55', 'nonsense', '1.2.3.4/33', '::1/129', '1.2.3.4/32,', '1.2.3.4/x', '1.2.3.4/32/1'])(
    'refuses %s as a notification list',
    (COMGATE_NOTIFY_IPS) => {
      expect(comgateErrors({ ENV: 'development', COMGATE_NOTIFY_IPS })).toEqual(['COMGATE_NOTIFY_IPS'])
    },
  )

  it.each(['ftp://x/v2.0', 'http://127.0.0.1:8091', 'http://127.0.0.1:8091/v2.0/', 'http://x/y/v2.0'])(
    'refuses %s as an API URL anywhere',
    (COMGATE_API_URL) => {
      expect(comgateErrors({ ENV: 'development', COMGATE_API_URL })).toEqual(['COMGATE_API_URL'])
    },
  )
})
