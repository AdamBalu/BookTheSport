import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { SUPPORT_ROUTES } from '../../src/auth/route-access'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { bookingSpecApp } from '../utils/my-bookings.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const API_ROOT = join(__dirname, '..', '..')

const words = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

/**
 * XC-13: what could carry card data by its name. `card` on its own is the benefit-card feature's word, and the desk's
 * `card_terminal` a tender; a card's number, security code or expiry has no business anywhere.
 */
const CARD_DATA = (name: string): boolean => {
  const parts = words(name)
  const has = (word: string) => parts.includes(word)
  return (
    ['pan', 'cvv', 'cvc', 'cardnumber', 'cardholder'].some(has) ||
    (has('card') && ['number', 'no', 'holder', 'expiry', 'expiration', 'valid', 'security'].some(has))
  )
}

/** Every name a DTO exposes, from the spec the clients are generated from. */
const dtoProperties = (): string[] => {
  const spec = JSON.parse(readFileSync(join(API_ROOT, 'openapi.json'), 'utf8')) as {
    components: { schemas: Record<string, { properties?: Record<string, unknown> }> }
  }
  return Object.entries(spec.components.schemas).flatMap(([schema, { properties }]) => [
    schema,
    ...Object.keys(properties ?? {}),
  ])
}

/** Every model, field and column of the schema. */
const schemaNames = (): string[] =>
  readFileSync(join(API_ROOT, 'prisma', 'schema.prisma'), 'utf8')
    .split('\n')
    .flatMap((line) => {
      const field = /^\s+(\w+)\s+\S+/.exec(line)?.[1]
      const mapped = /@@?map\("(\w+)"\)/.exec(line)?.[1]
      const model = /^model\s+(\w+)/.exec(line)?.[1]
      return [field, mapped, model].filter((name): name is string => name !== undefined)
    })

describe('XC-13: no card data', () => {
  it('finds a name that could carry it', () => {
    for (const name of ['pan', 'cardNumber', 'card_number', 'cvv', 'cardExpiry']) expect(CARD_DATA(name)).toBe(true)
    for (const name of ['card_terminal', 'cardsUsed', 'cardsDeclared', 'company', 'expanded', 'benefitCardId'])
      expect(CARD_DATA(name)).toBe(false)
  })

  it('no DTO property and no column has such a name', () => {
    expect(dtoProperties().length).toBeGreaterThan(500)
    expect(schemaNames().length).toBeGreaterThan(500)
    expect([...dtoProperties(), ...schemaNames()].filter(CARD_DATA)).toEqual([])
  })
})

/** Payments design §11.1: routes a non-UUID id must not reach Prisma with, and a support grant must not open. */
describe('Payment routes', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const server = () => app.getHttpServer()
  const jih = (path: string) => centreUrl('jih', path)

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
  })

  afterAll(async () => {
    await app.close()
  })

  describe('an id that is no UUID answers 400, never a database error', () => {
    const BAD = 'not-a-uuid'
    it.each([
      ['get', `/reception/payments/${BAD}`, 'test-reception'],
      ['post', `/reception/payments/${BAD}/invoice`, 'test-reception'],
      ['post', `/due-parts/${BAD}/write-off`, 'test-centre-admin'],
      ['post', `/payments/${BAD}/refunds`, 'test-reception-refund'],
      ['get', `/payments/${BAD}/refunds/preview`, 'test-reception-refund'],
    ] as const)('%s %s', async (method, path, identity) => {
      const res = await request(server())[method](jih(path)).set(getAuthHeader(identity)).send({})
      expect(res.status).toBe(400)
    })
  })

  describe('§11.1: an active support grant opens none of them', () => {
    const ID = randomUUID()
    const ROUTES = [
      ['get', `/reception/payments/${ID}`],
      ['post', '/reception/payments'],
      ['post', `/reception/payments/${ID}/invoice`],
      ['post', `/due-parts/${ID}/write-off`],
      ['post', `/payments/${ID}/refunds`],
      ['get', `/payments/${ID}/refunds/preview`],
      ['get', '/refunds'],
      ['post', `/refunds/${ID}/resolve`],
      ['get', '/payment-gateway'],
      ['get', '/company'],
      ['get', '/reception/payments/daily'],
    ] as const

    afterEach(() => deleteSupportGrants(db))

    it('SUPPORT_ROUTES names none of them', () => {
      const named = [...SUPPORT_ROUTES].join('\n')
      expect(named).not.toMatch(/payment|refund|due-part|billing/i)
    })

    it.each(ROUTES)('%s %s', async (method, path) => {
      await createSupportGrant(db, 'active')
      const res = await request(server())[method](jih(path)).set(platformAdminToken()).send({})
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })
  })
})
