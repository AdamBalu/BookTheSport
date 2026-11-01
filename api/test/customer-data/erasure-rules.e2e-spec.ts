import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AUDIT_LOG_TAG } from '../../src/audit/log/audit-log.controller'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CHECK_INS_PATH, LOOKUP_PATH, RECEPTION_PATH, SUMMARY_PATH } from '../../src/booking/config'
import { AppException } from '../../src/common/exceptions/app.exception'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { ANONYMISE_PATH, ERASURE_PREVIEW_PATH } from '../../src/customer-data/config'
import { ErasureReapplyService } from '../../src/customer-data/erasure/erasure-reapply.service'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { CARD_PATH, MERGE_PATH, NOTES_PATH, SEARCH_PATH } from '../../src/customer-desk/config'
import { DocumentStore } from '../../src/documents/store/document-store'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { CreditExpiryTask } from '../../src/sales/credit/cron/credit-expiry.task'
import { creditBalance } from '../../src/sales/ledger/balances'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { cardBooking, createCardTestApp, deskProfile, plusHours } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { anchorFor, plantCredit, plantWarning, RULE_MONTHS } from '../sales/credit-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { inTenant, JIH, SEVER } from './erasure-fixtures'

/** Tuesday 10 November 2026, 10:00 at jih. */
const NOW = '2026-11-10T09:00:00.000Z'
const now = new Date(NOW)
const CENTRE_NAME = { jih: '' }

type Mode = Parameters<ProfileErasureService['erase']>[2]

/**
 * Customer-data design §2.3, §2.3.1, §5.1, §11 T2 and §11.1 for the staff routes: each mode against each blocker, the staff
 * routes and their security, a retry, imported history, documents and their bytes, what an old code still shows, the
 * re-apply after a restore.
 */
describe('Erasure rules', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  const erasure = () => app.get(ProfileErasureService, { strict: false })
  const eraseAs = (profileId: string, mode: Mode, centreId: string = JIH) =>
    inTenant(app, centreId, (tx) => erasure().erase(tx, profileId, mode, new Date()))
  const anonymise = (profileId: string, acceptDebt = false) =>
    api().post(customerUrl(ANONYMISE_PATH, profileId)).set(admin()).send({ acceptDebt })
  const preview = (profileId: string) => api().get(customerUrl(ERASURE_PREVIEW_PATH, profileId)).set(admin())

  const freshProfile = () => onJih((tx) => deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null }))
  /** A profile with a booking ahead, each on its own hour: they all share Kurt 4, and a random one can overlap. */
  let upcomingHour = 24
  const withUpcoming = async () => {
    const profileId = await freshProfile()
    upcomingHour += 2
    await onJih((tx) =>
      cardBooking(tx, { profileId, startsAt: plusHours(now, upcomingHour), status: 'confirmed_unpaid' }),
    )
    return profileId
  }
  /** A profile with a 150 Kč fee, due and unpaid. */
  const withDebt = async () => {
    const profileId = await freshProfile()
    await onJih((tx) =>
      cardBooking(tx, {
        profileId,
        startsAt: plusHours(now, -24 * 30 - Math.random() * 1000),
        status: 'cancelled',
        fee: { kind: 'cancellation_fee', amountMinor: 15_000, dueMinor: 15_000, at: plusHours(now, -24 * 30) },
      }),
    )
    return profileId
  }
  const stateOf = (profileId: string) =>
    onJih((tx) =>
      tx.customerProfile.findUniqueOrThrow({
        where: { id: profileId },
        select: { anonymisedAt: true, deletedAt: true, customerNumber: true },
      }),
    )
  const entriesOf = (entityId: string) =>
    onJih((tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerErasure', entityId },
        select: { actorKind: true, actorAccountId: true, newValues: true },
      }),
    )
  const refusalOf = async (attempt: Promise<unknown>) => {
    const err: unknown = await attempt.then(
      () => null,
      (e: unknown) => e,
    )
    if (!(err instanceof AppException)) throw new Error(`Expected a refusal, got ${String(err)}.`)
    return { status: err.getStatus(), code: err.code, details: err.details }
  }
  const blocked = (blockers: string[]) => ({
    status: 409,
    code: 'ERASURE_BLOCKED',
    details: blockers.flatMap((blocker) => [CENTRE_NAME.jih, blocker]),
  })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    freezeDate(NOW)
    CENTRE_NAME.jih = (await db.centre.findUniqueOrThrow({ where: { id: JIH }, select: { name: true } })).name
  })

  afterAll(async () => {
    await app.close()
  })

  describe('each mode against each blocker (§2.3.1)', () => {
    it('customer: an upcoming booking and a debt both refuse, together by pair, and nothing changes', async () => {
      const upcoming = await withUpcoming()
      expect(await refusalOf(eraseAs(upcoming, { kind: 'customer' }))).toEqual(blocked(['upcoming_booking']))
      const debt = await withDebt()
      expect(await refusalOf(eraseAs(debt, { kind: 'customer' }))).toEqual(blocked(['debt']))
      const both = await withDebt()
      await onJih((tx) =>
        cardBooking(tx, { profileId: both, startsAt: plusHours(now, 3000), status: 'confirmed_paid', paid: true }),
      )
      expect(await refusalOf(eraseAs(both, { kind: 'customer' }))).toEqual(blocked(['upcoming_booking', 'debt']))
      for (const id of [upcoming, debt, both]) expect((await stateOf(id)).anonymisedAt).toBeNull()
    })

    it('staff: an upcoming booking refuses even with acceptDebt; a debt refuses until accepted', async () => {
      const upcoming = await withUpcoming()
      const refused = await anonymise(upcoming, true)
      expect({ status: refused.status, body: refused.body }).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'ERASURE_BLOCKED',
          message: 'This customer cannot be erased yet.',
          details: [CENTRE_NAME.jih, 'upcoming_booking'],
        },
      })
      const debt = await withDebt()
      expect((await anonymise(debt)).body.details).toEqual([CENTRE_NAME.jih, 'debt'])
      expect((await stateOf(debt)).anonymisedAt).toBeNull()
      expect((await anonymise(debt, true)).status).toBe(200)
      expect((await stateOf(debt)).anonymisedAt).not.toBeNull()
    })

    it('a past booking, cancelled or expired hold, or a held one that has ended is not upcoming', async () => {
      const profileId = await freshProfile()
      await onJih(async (tx) => {
        await cardBooking(tx, { profileId, startsAt: plusHours(now, -48), status: 'completed', paid: true })
        await cardBooking(tx, { profileId, startsAt: plusHours(now, 400), status: 'cancelled' })
        await cardBooking(tx, { profileId, startsAt: plusHours(now, 410), status: 'expired' })
      })
      expect((await preview(profileId)).body.blockers).toEqual([])
      expect(await eraseAs(profileId, { kind: 'customer' })).not.toBeNull()
    })

    it.each<[string, Mode, { actorKind: string; trigger: string } | null]>([
      ['inactivity', { kind: 'inactivity' }, { actorKind: 'system', trigger: 'inactivity' }],
      ['everywhere', { kind: 'everywhere' }, { actorKind: 'customer', trigger: 'everywhere' }],
      ['resume', { kind: 'resume' }, null],
    ])('%s: neither blocker is checked; the entry never names an account', async (_name, mode, entry) => {
      for (const profileId of [await withUpcoming(), await withDebt()]) {
        expect(await eraseAs(profileId, mode)).not.toBeNull()
        expect((await stateOf(profileId)).anonymisedAt).not.toBeNull()
        expect(await entriesOf(profileId)).toEqual(
          entry === null
            ? []
            : [
                {
                  actorKind: entry.actorKind,
                  actorAccountId: null,
                  newValues: expect.objectContaining({ trigger: entry.trigger }) as object,
                },
              ],
        )
      }
    })

    it('never cancels or changes the upcoming booking it was told not to check', async () => {
      const profileId = await freshProfile()
      const { bookingId } = await onJih((tx) =>
        cardBooking(tx, { profileId, startsAt: plusHours(now, 5000), status: 'confirmed_unpaid' }),
      )
      await eraseAs(profileId, { kind: 'inactivity' })
      expect(
        await onJih((tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true, version: true } }),
        ),
      ).toEqual({ status: 'confirmed_unpaid', version: 0 })
    })
  })

  describe('a credit balance (credit design §8.3)', () => {
    const withCredit = async (amountMinor: number, occurredAt: Date = now) => {
      const profileId = await freshProfile()
      await onJih((tx) => plantCredit(tx, profileId, amountMinor, occurredAt))
      return profileId
    }
    const balanceOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))
    const transactionCount = () => onJih((tx) => tx.ledgerTransaction.count({ where: { centreId: JIH } }))
    const accepting = { acceptDebt: false, acceptCredit: true, acceptPass: false }
    /** A gateway payment in flight, reserving credit with nothing posted (§2.4). */
    const reserve = (profileId: string, creditReservedMinor: number) =>
      onJih(async (tx) => {
        const account = await tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: `merchant-${randomUUID()}`,
            secretCiphertext: Buffer.from('not-a-secret'),
            keyRef: 'erasure-rules-key',
            archivedAt: new Date(),
          },
        })
        await tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: profileId,
            gatewayAccountId: account.id,
            provider: 'comgate',
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            creditReservedMinor,
          },
        })
      })

    it('each mode: the customer and staff without the tick refuse; staff with it, a resume and the rest go', async () => {
      const customer = await withCredit(40_000)
      expect(await refusalOf(eraseAs(customer, { kind: 'customer' }))).toEqual(blocked(['credit']))
      const refused = { kind: 'staff' as const, acceptDebt: true, acceptCredit: false, acceptPass: true }
      expect(await refusalOf(eraseAs(customer, refused))).toEqual(blocked(['credit']))
      expect((await stateOf(customer)).anonymisedAt).toBeNull()

      const viaStaff = await withCredit(40_000)
      const res = await api()
        .post(customerUrl(ANONYMISE_PATH, viaStaff))
        .set(admin())
        .send({ acceptDebt: false, acceptCredit: true })
      expect(res.status).toBe(200)
      for (const mode of [{ kind: 'everywhere' }, { kind: 'inactivity' }, { kind: 'resume' }] as const) {
        const profileId = await withCredit(40_000)
        await eraseAs(profileId, mode)
        expect({ mode: mode.kind, erased: (await stateOf(profileId)).anonymisedAt !== null }).toEqual({
          mode: mode.kind,
          erased: true,
        })
        expect(await balanceOf(profileId)).toBe(40_000)
      }
      expect(await balanceOf(viaStaff)).toBe(40_000)
    })

    it('`acceptCredit` posts nothing: the same balance, no new transaction, no expiry', async () => {
      const profileId = await withCredit(25_000)
      const before = await transactionCount()
      const res = await api()
        .post(customerUrl(ANONYMISE_PATH, profileId))
        .set(admin())
        .send({ acceptDebt: false, acceptCredit: true })
      expect(res.status).toBe(200)
      expect(await transactionCount()).toBe(before)
      expect(await balanceOf(profileId)).toBe(25_000)
    })

    it('a balance alone is `credit`, a reservation alone is `pending_payment`, each by its own figure', async () => {
      const alone = await withCredit(15_000)
      expect((await preview(alone)).body).toMatchObject({ creditMinor: 15_000, blockers: ['credit'] })

      const reservedAll = await withCredit(15_000)
      await reserve(reservedAll, 15_000)
      // The blocker reads the balance, not what is available: the money is still theirs, and a payment may yet arrive.
      expect((await preview(reservedAll)).body).toMatchObject({
        creditMinor: 15_000,
        blockers: ['credit', 'pending_payment'],
      })
      const accepted = await refusalOf(eraseAs(reservedAll, { kind: 'staff', ...accepting }))
      expect(accepted).toEqual(blocked(['pending_payment']))

      const empty = await freshProfile()
      await reserve(empty, 5_000)
      expect((await preview(empty)).body).toMatchObject({ creditMinor: 0, blockers: ['pending_payment'] })
    })

    it('the preview says whether the centre pays out, as the setting does', async () => {
      const setPayout = (creditPayoutAllowed: boolean) =>
        onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed } }))
      const profileId = await withCredit(1_000)
      expect((await preview(profileId)).body.payoutAllowed).toBe(false)
      await setPayout(true)
      expect((await preview(profileId)).body.payoutAllowed).toBe(true)
      await setPayout(false)
    })

    it('the expiry task skips the result, and takes the same balance from one left named', async () => {
      const lastDay = '2026-10-01'
      const anchor = anchorFor(lastDay)
      const task = new CreditExpiryTask(
        app.get(TransactionHost),
        app.get(TenantDb),
        app.get(CreditService, { strict: false }),
        app.get(CustomLogger, { strict: false }),
      )
      await onJih((tx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: RULE_MONTHS } }),
      )
      const erased = await withCredit(30_000, anchor)
      const named = await withCredit(30_000, anchor)
      for (const profileId of [erased, named]) {
        await onJih((tx) =>
          tx.customerProfile.update({ where: { id: profileId }, data: { emailNormalized: `${profileId}@example.cz` } }),
        )
        await plantWarning(db, JIH, profileId, lastDay, { status: 'sent', sentAt: plusHours(now, -24 * 60) })
      }
      await api()
        .post(customerUrl(ANONYMISE_PATH, erased))
        .set(admin())
        .send({ acceptDebt: false, acceptCredit: true })
        .expect(200)
      await app.get(ClsService).run(() => task.run(now))
      await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: null } }))
      expect({ erased: await balanceOf(erased), named: await balanceOf(named) }).toEqual({ erased: 30_000, named: 0 })
    })
  })

  describe(`[GET] ${ERASURE_PREVIEW_PATH}`, () => {
    it('has the staff security matrix, no foreign id, no support access, and no-store', async () => {
      const profileId = await freshProfile()
      const url = customerUrl(ERASURE_PREVIEW_PATH, profileId)
      await expectStaffProtected(app, 'get', url, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(app, 'get', customerUrl(ERASURE_PREVIEW_PATH, PEOPLE_IDS.severCustomer))
      await createSupportGrant(db, 'active')
      try {
        const support = await api().get(url).set(getAuthHeader('test-platform-admin'))
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
      expect((await preview(profileId)).headers['cache-control']).toBe('no-store')
      expect((await api().get(customerUrl(ERASURE_PREVIEW_PATH, 'x')).set(admin())).status).toBe(400)
    })

    it('answers exactly its fields: of the login only hasLogin, whatever other centres hold (XC-3)', async () => {
      // test-customer has a profile at sever too; the answer must read the same as with none.
      const res = await preview(PEOPLE_IDS.jihCustomer)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: {
          upcomingBookings: 0,
          debtMinor: 0,
          creditMinor: 0,
          passMinor: 0,
          currency: 'CZK',
          payoutAllowed: false,
          blockers: [],
          mergedProfiles: 0,
          hasLogin: true,
        },
      })
      expect((await preview(await freshProfile())).body.hasLogin).toBe(false)
    })

    it('counts blockers and merged profiles; a merged or anonymised profile answers 409', async () => {
      const profileId = await withDebt()
      await onJih((tx) => cardBooking(tx, { profileId, startsAt: plusHours(now, 6000), status: 'confirmed_unpaid' }))
      const duplicateId = await freshProfile()
      const merge = await api().post(customerUrl(MERGE_PATH, profileId)).set(admin()).send({ duplicateId })
      expect(merge.status).toBe(200)
      expect((await preview(profileId)).body).toEqual({
        upcomingBookings: 1,
        debtMinor: 15_000,
        creditMinor: 0,
        passMinor: 0,
        currency: 'CZK',
        payoutAllowed: false,
        blockers: ['upcoming_booking', 'debt'],
        mergedProfiles: 1,
        hasLogin: false,
      })
      const onMerged = await preview(duplicateId)
      expect({ status: onMerged.status, code: onMerged.body.code, details: onMerged.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [profileId],
      })
      const gone = await freshProfile()
      await anonymise(gone)
      const onAnonymised = await preview(gone)
      expect({ status: onAnonymised.status, code: onAnonymised.body.code }).toEqual({
        status: 409,
        code: 'CUSTOMER_ANONYMISED',
      })
    })
  })

  describe(`[POST] ${ANONYMISE_PATH}`, () => {
    it('has the staff security matrix, no foreign id, no support access, and no-store', async () => {
      const profileId = await freshProfile()
      const url = customerUrl(ANONYMISE_PATH, profileId)
      await expectStaffProtected(app, 'post', url, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(app, 'post', customerUrl(ANONYMISE_PATH, PEOPLE_IDS.severCustomer), {
        acceptDebt: false,
      })
      await expectForeignCentre404(app, 'post', customerUrl(ANONYMISE_PATH, randomUUID()), { acceptDebt: false })
      await createSupportGrant(db, 'active')
      try {
        const support = await api().post(url).set(getAuthHeader('test-platform-admin')).send({ acceptDebt: false })
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
      expect((await stateOf(profileId)).anonymisedAt).toBeNull()
      expect((await anonymise(profileId)).headers['cache-control']).toBe('no-store')
    })

    it.each([
      [{ acceptDebt: false, centreId: JIH }, 'property centreId should not exist'],
      [{ acceptDebt: false, profileId: JIH }, 'property profileId should not exist'],
      [{ acceptDebt: false, accountId: JIH }, 'property accountId should not exist'],
      [{}, 'acceptDebt must be a boolean value'],
      [{ acceptDebt: 'true' }, 'acceptDebt must be a boolean value'],
    ])('refuses the body %j', async (body, message) => {
      const profileId = await freshProfile()
      const res = await api().post(customerUrl(ANONYMISE_PATH, profileId)).set(admin()).send(body)
      expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
        details: [message],
      })
      expect((await stateOf(profileId)).anonymisedAt).toBeNull()
    })

    it('the double click: the second answers the first one’s instant and writes no second entry', async () => {
      const profileId = await freshProfile()
      const first = await anonymise(profileId)
      const second = await anonymise(profileId)
      expect({ status: first.status, keys: Object.keys(first.body as object) }).toEqual({
        status: 200,
        keys: ['anonymisedAt'],
      })
      expect(second.status).toBe(200)
      expect(second.body).toEqual(first.body)
      expect(await entriesOf(profileId)).toHaveLength(1)
    })

    it('a merged id answers 409 with its survivor and erases nothing', async () => {
      const survivor = await freshProfile()
      const duplicateId = await freshProfile()
      await api().post(customerUrl(MERGE_PATH, survivor)).set(admin()).send({ duplicateId })
      const res = await anonymise(duplicateId)
      expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [survivor],
      })
      expect((await stateOf(survivor)).anonymisedAt).toBeNull()
    })

    it('reads back through the audit log by the profile, as the customer filter needs (eaddaaa)', async () => {
      const profileId = await freshProfile()
      await anonymise(profileId)
      const res = await api()
        .get(centreUrl('jih', `/${AUDIT_LOG_TAG}`))
        .query({ customerId: profileId, from: '2026-11-01', to: '2026-11-30' })
        .set(admin())
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
      const rows = (res.body as { data: { action: string; object: object }[] }).data
      expect(rows.filter((row) => row.action.startsWith('CustomerErasure'))).toMatchObject([
        { action: 'CustomerErasure.changed', object: { type: 'customer', id: profileId, customerId: profileId } },
      ])
    })
  })

  describe('imported history (§13.8)', () => {
    it('stays untouched and does not fail the guard, for a profile with a login', async () => {
      const accountId = await accountIdOf(db, 'test-customer-trusted')
      const profileId = PEOPLE_IDS.jihTrusted
      const { bookingId } = await onJih(async (tx) => {
        await tx.booking.updateMany({ where: { bookerProfileId: profileId }, data: { updatedBy: null } })
        return cardBooking(tx, {
          profileId,
          startsAt: plusHours(now, -24 * 400),
          status: 'completed',
          origin: 'imported_history',
        })
      })
      const read = () =>
        onJih((tx) => tx.$queryRaw`SELECT to_jsonb(b)::text AS row FROM booking b WHERE b.id = ${bookingId}::uuid`)
      const before = await read()
      await expect(eraseAs(profileId, { kind: 'inactivity' })).resolves.toMatchObject({ accountId })
      expect(await read()).toEqual(before)
    })
  })

  describe('documents (§2.1)', () => {
    it('a future retainUntil stays with its link and bytes; the rest go, row and bytes, after the commit', async () => {
      const store = app.get(DocumentStore, { strict: false })
      const profileId = await freshProfile()
      const ids = { retained: randomUUID(), today: randomUUID(), none: randomUUID() }
      const keyOf = (id: string) => `${JIH}/${id}.pdf`
      await onJih(async (tx) => {
        const row = {
          centreId: JIH,
          subjectProfileId: profileId,
          kind: 'receipt_pdf' as const,
          sensitivity: 'personal' as const,
          contentType: 'application/pdf',
          byteSize: 1,
          sha256: 'a'.repeat(64),
        }
        const retainUntil = { retained: '2036-12-31', today: '2026-11-10', none: null } as const
        for (const [name, id] of Object.entries(ids)) {
          const until = retainUntil[name as keyof typeof retainUntil]
          await tx.document.create({
            data: {
              ...row,
              id,
              storageKey: keyOf(id),
              retainUntil: until === null ? null : new Date(`${until}T00:00:00.000Z`),
            },
          })
          await store.put(keyOf(id), Buffer.from('x'))
        }
      })
      expect((await anonymise(profileId)).status).toBe(200)
      const left = await onJih((tx) =>
        tx.document.findMany({ where: { subjectProfileId: profileId }, select: { id: true } }),
      )
      expect(left).toEqual([{ id: ids.retained }])
      await expect(store.open(keyOf(ids.retained))).resolves.toBeDefined()
      for (const id of [ids.today, ids.none]) await expect(store.open(keyOf(id))).rejects.toBeDefined()
    })
  })

  describe('an old code or link after anonymising (Review Focus 4)', () => {
    const lookup = (slug: string, qr: string, identity: 'test-reception' | 'test-sever-reception') =>
      api()
        .post(centreUrl(slug, `/${RECEPTION_PATH}/${CHECK_INS_PATH}/${LOOKUP_PATH}`))
        .set(getAuthHeader(identity))
        .send({ qr })
    const shows = async (
      slug: string,
      bookingId: string,
      qr: string,
      identity: 'test-reception' | 'test-sever-reception',
      label: string,
    ) => {
      const scan = await lookup(slug, qr, identity)
      const hover = await api()
        .get(centreUrl(slug, `${RECEPTION_BOOKINGS}/${bookingId}/${SUMMARY_PATH}`))
        .set(getAuthHeader(identity))
      const panel = await api()
        .get(centreUrl(slug, `${RECEPTION_BOOKINGS}/${bookingId}`))
        .set(getAuthHeader(identity))
      for (const res of [scan, hover, panel]) {
        expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
        const text = JSON.stringify(res.body)
        expect(text).toContain(label)
        for (const leftover of ['Kanár', '+42077700', 'kanar@example.cz']) expect(text).not.toContain(leftover)
      }
      expect((panel.body as { customer: object }).customer).toMatchObject({
        name: label,
        phoneE164: null,
        hasAccount: false,
      })
    }
    const contacts = { emailNormalized: 'kanar@example.cz', phoneE164: '+420777000111', phoneRaw: '777 000 111' }

    it('shows the label with no contacts at jih, in Czech', async () => {
      const profileId = await onJih((tx) =>
        deskProfile(tx, { firstName: 'Kanár', lastName: 'Jižní', phoneE164: contacts.phoneE164 }),
      )
      const { bookingId, qrToken } = await onJih(async (tx) => {
        await tx.customerProfile.update({ where: { id: profileId }, data: contacts })
        const booking = await cardBooking(tx, {
          profileId,
          startsAt: plusHours(now, -30),
          status: 'completed',
          paid: true,
        })
        const { qrToken: qr } = await tx.booking.findUniqueOrThrow({
          where: { id: booking.bookingId },
          select: { qrToken: true },
        })
        return { bookingId: booking.bookingId, qrToken: qr }
      })
      expect((await anonymise(profileId)).status).toBe(200)
      await shows('jih', bookingId, qrToken, 'test-reception', 'Anonymizovaný profil')
    })

    it('shows the label with no contacts at sever, in English', async () => {
      const { profileId, bookingId, qrToken } = await inCentre(db, SEVER, async (tx) => {
        const profile = await tx.customerProfile.create({
          data: { centreId: SEVER, language: 'en', ...contacts },
          select: { id: true },
        })
        await tx.person.create({
          data: { centreId: SEVER, customerProfileId: profile.id, firstName: 'Kanár', lastName: 'Severní' },
        })
        const booking = await ownerBooking(tx, {
          centreId: SEVER,
          profileId: profile.id,
          activityId: CATALOGUE_IDS.activities.severTennis,
          resourceId: CATALOGUE_IDS.resources.severCourt1,
          startsAt: plusHours(now, -30),
          endsAt: plusHours(now, -29),
          status: 'completed',
        })
        const { qrToken: qr } = await tx.booking.findUniqueOrThrow({
          where: { id: booking.bookingId },
          select: { qrToken: true },
        })
        return { profileId: profile.id, bookingId: booking.bookingId, qrToken: qr }
      })
      await eraseAs(profileId, { kind: 'inactivity' }, SEVER)
      await shows('sever', bookingId, qrToken, 'test-sever-reception', 'Anonymised profile')
    })

    it('the card reads with anonymisedAt, a desk write answers 409, and search does not find the label (§13.12)', async () => {
      const profileId = await freshProfile()
      const { anonymisedAt } = (await anonymise(profileId)).body as { anonymisedAt: string }
      const card = await api().get(customerUrl(CARD_PATH, profileId)).set(admin())
      expect({ status: card.status }).toEqual({ status: 200 })
      expect(card.body).toMatchObject({
        anonymisedAt,
        firstName: 'Anonymizovaný',
        lastName: 'profil',
        customerNumber: `anon-${profileId}`,
        phoneE164: null,
        email: null,
        hasAccount: false,
      })
      const live = await api()
        .get(customerUrl(CARD_PATH, await freshProfile()))
        .set(admin())
      expect((live.body as { anonymisedAt: unknown }).anonymisedAt).toBeNull()
      const note = await api().post(customerUrl(NOTES_PATH, profileId)).set(admin()).send({ text: 'Poznámka' })
      expect({ status: note.status, code: note.body.code }).toEqual({ status: 409, code: 'CUSTOMER_ANONYMISED' })
      const search = await api()
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${SEARCH_PATH}`))
        .set(admin())
        .send({ q: 'Anonymizovaný' })
      expect(search.status).toBe(200)
      expect(JSON.stringify(search.body)).not.toContain(profileId)
    })
  })

  describe('ErasureReapplyService (§2.8)', () => {
    const entry = (entityId: string) =>
      onJih((tx) =>
        tx.auditLogEntry.create({
          data: {
            centreId: JIH,
            actorKind: 'staff',
            entityType: 'CustomerErasure',
            entityId,
            newValues: { trigger: 'staff' },
          },
        }),
      )
    const reapply = () => inTenantless(() => app.get(ErasureReapplyService, { strict: false }).reapply(JIH))
    const inTenantless = <T>(fn: () => Promise<T>) => runInCls(app, fn)

    it('erases again a named profile a restore brought back, its duplicate named or not, with no second entry', async () => {
      const restored = await withUpcoming()
      const survivor = await freshProfile()
      const duplicateId = await freshProfile()
      await api().post(customerUrl(MERGE_PATH, survivor)).set(admin()).send({ duplicateId })
      const untouched = await freshProfile()
      await entry(restored)
      await entry(duplicateId)
      expect(await reapply()).toBe(2)
      expect((await stateOf(restored)).anonymisedAt).not.toBeNull()
      expect((await stateOf(survivor)).anonymisedAt).not.toBeNull()
      expect((await stateOf(duplicateId)).anonymisedAt).not.toBeNull()
      expect((await stateOf(untouched)).anonymisedAt).toBeNull()
      expect(await entriesOf(restored)).toHaveLength(1)
      expect(await entriesOf(survivor)).toHaveLength(0)
      expect(await reapply()).toBe(0)
    })
  })
})

function runInCls<T>(app: INestApplication, fn: () => Promise<T>): Promise<T> {
  return app.get(ClsService).run(fn)
}
