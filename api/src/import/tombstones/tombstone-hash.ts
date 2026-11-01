import { createHmac } from 'node:crypto'

/**
 * Data migration design §10.3, plan P13: an erased person's source id or e-mail, keyed, so the row names nobody without the
 * key. `value` is a source id, or an e-mail after `normalizeEmail`.
 */
export const tombstoneHash = (key: Buffer, centreId: string, sourceId: string, value: string): string =>
  createHmac('sha256', key).update([centreId, sourceId, value].join('|')).digest('hex')
