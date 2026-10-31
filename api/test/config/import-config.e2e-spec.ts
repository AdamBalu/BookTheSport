import { ConfigService } from '@nestjs/config'

import { AppConfigService } from '../../src/config/app-config.service'
import { ConfigSchema } from '../../src/config/schema'

const REAL_KEY = Buffer.alloc(32, 'k').toString('base64')
const PLACEHOLDERS = ['REVWLU9OTFktVE9NQlNUT05FLUtFWS1OT1RTRUNSRVQ=', 'dGVzdC1vbmx5LXRvbWJzdG9uZS1rZXktdGhyb3dhd2E=']
const DEPLOYED = { IMPORT_STORE_DIR: '/var/lib/bookthesport/import', IMPORT_TOMBSTONE_KEY: REAL_KEY }

const importErrors = (env: Record<string, unknown>): string[] => {
  const { error } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return (error?.details ?? [])
    .filter((detail) => String(detail.path[0]).startsWith('IMPORT'))
    .map((detail) => String(detail.path[0]))
}

const configOf = (env: Record<string, unknown>) => {
  const { value } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>))
}

/** Plan M25: a stale `.env` in a worktree keeps booting; stage and production must name their own values. */
describe('Import configuration (data-migration design §15.1)', () => {
  it('development falls back to a store under .data and the placeholder key', () => {
    expect(importErrors({ ENV: 'development' })).toEqual([])
    const config = configOf({ ENV: 'development' })
    expect(config.importStoreDir).toBe('./.data/import')
    expect(config.importTombstoneKey.toString('utf8')).toBe('DEV-ONLY-TOMBSTONE-KEY-NOTSECRET')
  })

  it.each(['stage', 'production'])('%s fails to boot without its store and key, and reads them', (ENV) => {
    expect(importErrors({ ENV })).toEqual(['IMPORT_STORE_DIR', 'IMPORT_TOMBSTONE_KEY'])
    expect(importErrors({ ENV, ...DEPLOYED })).toEqual([])
    const config = configOf({ ENV, ...DEPLOYED })
    expect(config.importStoreDir).toBe(DEPLOYED.IMPORT_STORE_DIR)
    expect(config.importTombstoneKey).toEqual(Buffer.alloc(32, 'k'))
  })

  it.each(['stage', 'production'])('%s refuses a placeholder key and a relative store', (ENV) => {
    for (const IMPORT_TOMBSTONE_KEY of PLACEHOLDERS) {
      expect(importErrors({ ENV, ...DEPLOYED, IMPORT_TOMBSTONE_KEY })).toEqual(['IMPORT_TOMBSTONE_KEY'])
    }
    expect(importErrors({ ENV, ...DEPLOYED, IMPORT_STORE_DIR: './.data/import' })).toEqual(['IMPORT_STORE_DIR'])
  })

  it('refuses a key that is not base64 of 32 bytes', () => {
    expect(importErrors({ ENV: 'development', IMPORT_TOMBSTONE_KEY: 'short' })).toEqual(['IMPORT_TOMBSTONE_KEY'])
  })
})
