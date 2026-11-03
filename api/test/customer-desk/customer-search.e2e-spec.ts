import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { SEARCH_PATH } from '../../src/customer-desk/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { deskProfile, jihSquashBooking } from './customer-fixtures'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const SEARCH = `/${CUSTOMERS_TAG}/${SEARCH_PATH}`
/** 11:00 in Prague on a Wednesday: "today" is 2026-11-04 at jih. */
const AT = '2026-11-04T10:00:00.000Z'
const TODAY = '2026-11-04'

interface Hit {
  firstName: string
  lastName: string
  matchedBy: string
  exact: boolean
}

/**
 * CUS-1, CUS-6 (customers design §2.2, §5.2, §8.1): `POST /customers/search` over `app_customer_search` on PGlite —
 * matching, ranking, merged profiles, escaping and the tenant boundary; the timing is the pg performance spec's.
 */
describe('CustomerSearchController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  const ids: Record<string, string> = {}
  const id = (key: string): string => {
    const value = ids[key]
    if (value === undefined) throw new Error(`No fixture '${key}'.`)
    return value
  }
  let mergedQr: string

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await seedCatalogue(db)
    const add = async (key: string, input: Parameters<typeof deskProfile>[2], centreId: string = JIH) => {
      ids[key] = await deskProfile(db, centreId, input)
    }
    // Matching
    await add('katerina', {
      firstName: 'Kateřina',
      lastName: 'Hrozňáková',
      phoneE164: '+420731555101',
      email: 'katka.hroz@example.com',
    })
    await add('karel', { firstName: 'Karel', lastName: 'Hrozňák', phoneE164: '+420731555102' })
    await add('iva', { firstName: 'Iva', lastName: 'Hrozňáková-Lišková', phoneE164: '+420602000003' })
    await add('merged', {
      firstName: 'Kateřina',
      lastName: 'Hrozňáková',
      phoneE164: '+420731555199',
      email: 'merged.hroz@example.com',
      customerNumber: 'M-HROZ-1',
      mergedIntoId: id('katerina'),
    })
    await add('numbered', { firstName: 'Ota', lastName: 'Číselný', customerNumber: '42424' })
    await add('imported', { firstName: 'Olga', lastName: 'Dovozová', customerNumber: 'A-1234' })
    await add('sever', { firstName: 'Kateřina', lastName: 'Hrozňáková' }, SEVER)
    // Escaping
    await add('underscore', { firstName: 'Ema', lastName: 'Ab_cd' })
    await add('underscoreControl', { firstName: 'Ema', lastName: 'Abxcd' })
    await add('percent', { firstName: 'Ema', lastName: 'Pro%cent' })
    await add('percentControl', { firstName: 'Ema', lastName: 'Proxcent' })
    await add('backslash', { firstName: 'Ema', lastName: 'Lo\\mi' })
    await add('backslashControl', { firstName: 'Ema', lastName: 'Lomi' })
    // Ranking
    await add('gita', { firstName: 'Gita', lastName: 'Zelená', customerNumber: 'tierov' })
    await add('alena', { firstName: 'Alena', lastName: 'Tierová' })
    await add('bara', { firstName: 'Bára', lastName: 'Tierová' })
    await add('hana', { firstName: 'Hana', lastName: 'Atierová' })
    await add('dana', { firstName: 'Dana', lastName: 'Tierová' })
    await add('eva', { firstName: 'Eva', lastName: 'Tierová' })
    await add('filip', { firstName: 'Filip', lastName: 'Tierová' })
    await add('cyril', { firstName: 'Cyril', lastName: 'Tierová' })
    await jihSquashBooking(db, JIH, id('dana'), jihAt(TODAY, '18:00'))
    await jihSquashBooking(db, JIH, id('cyril'), jihAt(TODAY, '19:00'), 'cancelled')
    await jihSquashBooking(db, JIH, id('cyril'), jihAt('2026-07-01', '09:00'), 'completed')
    await jihSquashBooking(db, JIH, id('eva'), jihAt('2026-10-20', '09:00'), 'completed')
    await jihSquashBooking(db, JIH, id('filip'), jihAt('2026-11-02', '09:00'), 'completed')
    mergedQr = await jihSquashBooking(db, JIH, id('merged'), jihAt('2026-11-20', '09:00'))
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const jih = centreUrl('jih', SEARCH)
  const search = (
    q: unknown,
    extra: object = {},
    url = jih,
    user: Parameters<typeof getAuthHeader>[0] = 'test-reception',
  ) =>
    request(app.getHttpServer())
      .post(url)
      .set(getAuthHeader(user))
      .send({ q, ...extra })
  const names = async (q: string): Promise<string[]> => {
    const res = await search(q).expect(200)
    return (res.body.items as Hit[]).map((hit) => `${hit.firstName} ${hit.lastName}`)
  }

  describe(`[POST] ${SEARCH}`, () => {
    it('has the staff security matrix and answers another centre as a route that does not exist', async () => {
      await expectStaffProtected(app, 'post', jih, { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await search('hroznakova', {}, centreUrl('sever', SEARCH))
      expect({ status: foreign.status, code: foreign.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('answers a full hit, never cached', async () => {
      const res = await search('Kateřina Hrozňáková').expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        total: 1,
        items: [
          {
            id: id('katerina'),
            customerNumber: expect.stringMatching(/^\d+$/),
            firstName: 'Kateřina',
            lastName: 'Hrozňáková',
            phoneE164: '+420731555101',
            email: 'katka.hroz@example.com',
            hasAccount: false,
            matchedBy: 'name',
            exact: false,
            groups: [],
            owedMinor: 0,
            nextBooking: null,
            standing: null,
          },
        ],
      })
    })

    it('ignores diacritics and case in names', async () => {
      const family = ['Karel Hrozňák', 'Kateřina Hrozňáková', 'Iva Hrozňáková-Lišková']
      expect(await names('HROZŇÁ')).toEqual(family)
      expect(await names('hrozna')).toEqual(family)
      expect(await names('hroznakova')).toEqual(['Kateřina Hrozňáková', 'Iva Hrozňáková-Lišková'])
    })

    it('matches a 2-character token at the start of a first or last name only, AND-combined', async () => {
      expect(await names('hr ka')).toEqual(['Karel Hrozňák', 'Kateřina Hrozňáková'])
      expect(await names('ro ka')).toEqual([])
      expect(await names('kateřina hr')).toEqual(['Kateřina Hrozňáková'])
    })

    it('combines a name and a phone fragment with AND', async () => {
      expect(await names('hrozňák 102')).toEqual(['Karel Hrozňák'])
      const fragment = await search('731 555').expect(200)
      expect(fragment.body.items.map((hit: Hit) => [hit.firstName, hit.matchedBy, hit.exact])).toEqual([
        ['Karel', 'phone', false],
        ['Kateřina', 'phone', false],
      ])
    })

    it('matches a full phone exactly in the national and the international form', async () => {
      for (const q of ['731 555 101', '+420 731 555 101', '+420731555101']) {
        const res = await search(q).expect(200)
        expect(res.body.items[0]).toEqual(
          expect.objectContaining({ id: id('katerina'), matchedBy: 'phone', exact: true }),
        )
      }
    })

    it('matches an e-mail exactly, by fragment, and a lone name token as an e-mail fragment', async () => {
      const exact = await search('Katka.Hroz@Example.com').expect(200)
      expect(exact.body).toEqual({
        total: 1,
        items: [expect.objectContaining({ id: id('katerina'), matchedBy: 'email', exact: true })],
      })
      const fragment = await search('hroz@exa').expect(200)
      expect(fragment.body.items).toEqual([
        expect.objectContaining({ id: id('katerina'), matchedBy: 'email', exact: false }),
      ])
      const alt = await search('katka.h').expect(200)
      expect(alt.body.items).toEqual([
        expect.objectContaining({ id: id('katerina'), matchedBy: 'email', exact: false }),
      ])
    })

    it('matches customer numbers as typed and without leading zeros, imported ones too', async () => {
      for (const q of ['42424', '0042424']) {
        const res = await search(q).expect(200)
        expect(res.body.items).toEqual([
          expect.objectContaining({ id: id('numbered'), matchedBy: 'customer_number', exact: true }),
        ])
      }
      const imported = await search('A-1234').expect(200)
      expect(imported.body.items).toEqual([
        expect.objectContaining({ id: id('imported'), matchedBy: 'customer_number', exact: true }),
      ])
    })

    it('resolves a booking QR code to its booker, and a merged profile to its survivor', async () => {
      const qr = await search(mergedQr).expect(200)
      expect(qr.body).toEqual({
        total: 1,
        items: [expect.objectContaining({ id: id('katerina'), matchedBy: 'qr', exact: true })],
      })
      const number = await search('M-HROZ-1').expect(200)
      expect(number.body.items).toEqual([
        expect.objectContaining({ id: id('katerina'), matchedBy: 'customer_number', exact: true }),
      ])
    })

    it('never shows a merged profile: not by name, not by its own phone or e-mail', async () => {
      expect(await names('kateřina hrozňáková')).toEqual(['Kateřina Hrozňáková'])
      for (const q of ['+420 731 555 199', 'merged.hroz@example.com']) {
        const res = await search(q).expect(200)
        expect({ q, body: res.body }).toEqual({ q, body: { total: 0, items: [] } })
      }
    })

    it('ranks exact identifier, booking today, recent visit (latest first), then name with word starts first', async () => {
      expect(await names('tierov')).toEqual([
        'Gita Zelená',
        'Dana Tierová',
        'Filip Tierová',
        'Eva Tierová',
        'Alena Tierová',
        'Bára Tierová',
        'Cyril Tierová',
        'Hana Atierová',
      ])
      const [gita, dana] = (await search('tierov').expect(200)).body.items
      expect([gita.matchedBy, gita.exact, dana.matchedBy, dana.exact]).toEqual(['customer_number', true, 'name', false])
    })

    it('ranks an imported last visit in the window as a visit, the later of it and the bookings first (review of a4d6416a L2)', async () => {
      const visited = async (firstName: string, importedLastVisitAt: Date | null) => {
        const profileId = await deskProfile(db, JIH, { firstName, lastName: 'Návratová' })
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: profileId }, data: { importedLastVisitAt } }),
        )
        return profileId
      }
      await visited('Ivo', new Date('2026-10-25T09:00:00.000Z'))
      const booked = await visited('Jan', null)
      await jihSquashBooking(db, JIH, booked, jihAt('2026-10-13', '09:00'), 'completed')
      const both = await visited('Lada', new Date('2026-11-01T09:00:00.000Z'))
      await jihSquashBooking(db, JIH, both, jihAt('2026-09-29', '09:00'), 'completed')
      // Outside the 90 days: a name hit like any other.
      await visited('Mira', new Date('2026-01-05T09:00:00.000Z'))
      await visited('Ota', null)

      expect(await names('návratová')).toEqual([
        'Lada Návratová',
        'Ivo Návratová',
        'Jan Návratová',
        'Mira Návratová',
        'Ota Návratová',
      ])
    })

    it("shows a hit's next booking until the end of tomorrow and a staff block as its standing", async () => {
      const dana = await search('dana tierová').expect(200)
      expect(dana.body.items[0]).toEqual(
        expect.objectContaining({
          nextBooking: { date: TODAY, startMinute: 18 * 60, activityName: 'Squash', resourceName: 'Kurt 4' },
          owedMinor: 0,
          standing: null,
        }),
      )
      const staff = await db.staffMember.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.update({
          where: { id: id('bara') },
          data: { blockedAt: new Date(AT), blockReason: 'Opakované neplacení', blockedByStaffId: staff.id },
        }),
      )
      const bara = await search('bára tierová').expect(200)
      expect(bara.body.items[0]).toEqual(expect.objectContaining({ id: id('bara'), standing: 'blocked' }))
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.update({
          where: { id: id('bara') },
          data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
        }),
      )
    })

    it('answers the total of every match and at most `limit` hits', async () => {
      const res = await search('tierov', { limit: 3 }).expect(200)
      expect(res.body.total).toBe(8)
      expect(res.body.items.map((hit: Hit) => hit.firstName)).toEqual(['Gita', 'Dana', 'Filip'])
    })

    it('treats LIKE wildcards and the escape character literally, full-width forms too', async () => {
      expect(await names('b_c')).toEqual(['Ema Ab_cd'])
      expect(await names('b＿c')).toEqual(['Ema Ab_cd'])
      expect(await names('o%c')).toEqual(['Ema Pro%cent'])
      expect(await names('o％c')).toEqual(['Ema Pro%cent'])
      expect(await names('o\\m')).toEqual(['Ema Lo\\mi'])
      const injection = await search("'; drop table x").expect(200)
      expect(injection.body).toEqual({ total: 0, items: [] })
      expect(await db.customerProfile.count({ where: { id: id('katerina') } })).toBe(1)
    })

    it('never returns another centre’s profile', async () => {
      const res = await search('kateřina hrozňáková', {}, centreUrl('sever', SEARCH), 'test-sever-admin').expect(200)
      expect(res.body.items.map((hit: { id: string }) => hit.id)).toEqual([id('sever')])
    })

    it('answers nothing, without a database call, when every word was a single character', async () => {
      const res = await search('a b').expect(200)
      expect(res.body).toEqual({ total: 0, items: [] })
    })

    it('answers 400 INVALID_SEARCH_QUERY outside 2–100 characters or beyond 4 words', async () => {
      for (const q of ['a', '   x   ', 'x'.repeat(101), 'jana marie eva nová kos']) {
        const res = await search(q)
        expect(res.status).toBe(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'INVALID_SEARCH_QUERY',
          message: 'The search needs 2 to 100 characters in at most 4 words.',
        })
      }
    })

    it('rejects a missing query, a bad limit and unknown properties with every validation message', async () => {
      const empty = await request(app.getHttpServer()).post(jih).set(getAuthHeader('test-reception')).send({})
      expect(empty.status).toBe(400)
      expect(empty.body.details).toEqual(['q must be a string'])
      const bad = await search('jana', { limit: 9, centreId: SEVER })
      expect(bad.status).toBe(400)
      expect(bad.body.details).toEqual(['property centreId should not exist', 'limit must not be greater than 8'])
      const fraction = await search('jana', { limit: 1.5 })
      expect(fraction.body.details).toEqual(['limit must be an integer number'])
    })

    it('drops and logs a row the definer function returned from outside the centre (RLS re-read)', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'error').mockImplementation(() => undefined)
      await db.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION app_customer_search(
          p_name_tokens text[], p_prefix_tokens text[], p_digits text[], p_phone_exact text, p_email_exact text,
          p_email_fragment text, p_numbers text[], p_qr text, p_group_id uuid, p_today date, p_day_start timestamptz,
          p_day_end timestamptz, p_recent_from timestamptz, p_now timestamptz, p_order text, p_limit int, p_offset int)
          RETURNS TABLE (customer_profile_id uuid, tier int, matched_by text, word_start boolean,
            last_visit_at timestamptz, total bigint)
          LANGUAGE sql STABLE SECURITY DEFINER AS $$
            SELECT '${id('sever')}'::uuid, 3, 'name', true, NULL::timestamptz, 2::bigint
            UNION ALL SELECT '${id('karel')}'::uuid, 3, 'name', true, NULL::timestamptz, 2::bigint
          $$`)
      const res = await search('anything').expect(200)
      expect(res.body.items.map((hit: { id: string }) => hit.id)).toEqual([id('karel')])
      expect(error).toHaveBeenCalledWith({
        message: 'customer search returned a row outside the centre',
        code: 'CUSTOMER_SEARCH_RLS',
      })
    })
  })
})
