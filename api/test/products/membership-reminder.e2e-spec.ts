import { INestApplicationContext } from '@nestjs/common'

import { Language, NotificationKind, OutboxStatus, Product } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MAIL_SENDER, MailMessage } from '../../src/notifications/mail/mail-sender.port'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ProductsCronModule } from '../../src/products/cron/products-cron.module'
import { ProductsWorkTask } from '../../src/products/cron/products-work.task'
import { periodEnd } from '../../src/products/memberships/membership-dates'
import { createTestTaskContext } from '../create-app'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { inCentre, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'

const JIH = CENTRE_IDS.jih
const JANA = PEOPLE_IDS.jihCustomer
const NOW = new Date('2026-10-31T09:00:00.000Z')
const DAY_MS = 86_400_000
const TODAY = '2026-10-31'
const D7 = addDays(TODAY, 7)
const ORIGIN = `http://jih.${TEST_BASE_DOMAIN}`
const FOOTER = 'Sportcentrum Jih\nJižní 1234/5, 639 00 Brno\n+420 500 100 200 · recepce@sportcentrum-jih.cz'

type Db = ExtendedPrismaClient

const nbsp = (text: string) => text.replace(/\u00a0/g, ' ')

/** A membership product in a group of its own, unless given one. */
function membershipFixtures(db: () => Db) {
  let groups = 0
  const product = async (data: Partial<Product> = {}): Promise<Product> =>
    inCentre(db(), JIH, async (tx) => {
      groups += 1
      const group =
        data.grantsGroupId ??
        (
          await tx.customerGroup.create({
            data: {
              centreId: JIH,
              name: `Členové ${String(groups)}`,
              sortOrder: 100 + groups,
              joinRule: 'membership',
              validityKind: 'permanent',
              updatedBy: 'seed',
            },
            select: { id: true },
          })
        ).id
      return tx.product.create({
        data: {
          centreId: JIH,
          kind: 'membership',
          name: 'Členství roční',
          priceMinor: 480_000,
          vatRateBp: 2100,
          periodMonths: 12,
          updatedBy: 'seed',
          ...data,
          grantsGroupId: group,
        },
      })
    })
  const membership = (of: Product, endsOn: string, profileId: string = JANA) =>
    inCentre(db(), JIH, (tx) =>
      tx.membership.create({
        data: {
          centreId: JIH,
          productId: of.id,
          customerProfileId: profileId,
          startsOn: fromLocalDate(addDays(endsOn, -364)),
          endsOn: fromLocalDate(endsOn),
        },
      }),
    )
  return { product, membership }
}

/** MEM-2 (passes design §2.3, plan V11): the row `ProductsWorkTask` writes, and the mail the send worker makes of it. */
describe('Membership reminder', () => {
  describe('ProductsWorkTask: membership_expiry', () => {
    let context: INestApplicationContext
    let db: Db
    let task: ProductsWorkTask
    const f = membershipFixtures(() => db)

    const rowsOf = (membershipId: string) =>
      inCentre(db, JIH, (tx) =>
        tx.notificationOutbox.findMany({
          where: { centreId: JIH, kind: NotificationKind.membership_expiry, dedupeKey: { contains: membershipId } },
          select: { recipientProfileId: true, language: true, dedupeKey: true, payload: true, status: true },
        }),
      )
    const stampOf = (id: string) =>
      inCentre(db, JIH, async (tx) => (await tx.membership.findUniqueOrThrow({ where: { id } })).reminderSentAt)

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(ProductsCronModule))
      await seedCentres(db)
      await seedIdentities(db)
      task = context.get(ProductsWorkTask)
    })

    afterAll(async () => {
      await context.close()
    })

    it('writes one row 7 days before the end, stamps it, and a second run adds nothing', async () => {
      const { id } = await f.membership(await f.product(), D7)
      await task.run(NOW)
      await task.run(NOW)
      expect(await rowsOf(id)).toEqual([
        {
          recipientProfileId: JANA,
          language: 'cs',
          dedupeKey: `membership_expiry:${id}:${D7}`,
          payload: { membershipId: id, endsOn: D7 },
          status: OutboxStatus.pending,
        },
      ])
      expect(await stampOf(id)).toEqual(NOW)
    })

    it('counts its 7 days from the end of any period: 6 months from 8 May ends on 7 November', async () => {
      const endsOn = periodEnd('2026-05-08', 6)
      expect(endsOn).toBe(D7)
      const { id } = await f.membership(await f.product({ periodMonths: 6 }), endsOn)
      await task.run(new Date(NOW.getTime() - DAY_MS))
      expect(await rowsOf(id)).toEqual([])
      await task.run(NOW)
      expect(await rowsOf(id)).toEqual([
        expect.objectContaining({ dedupeKey: `membership_expiry:${id}:${D7}`, status: OutboxStatus.pending }),
      ])
    })

    it('writes nothing 8 days before; a missed run catches up to 4 days before, not 3', async () => {
      const early = await f.membership(await f.product(), addDays(TODAY, 8))
      const caughtUp = await f.membership(await f.product(), addDays(TODAY, 4))
      const tooLate = await f.membership(await f.product(), addDays(TODAY, 3))
      await task.run(NOW)
      expect(await rowsOf(early.id)).toEqual([])
      expect(await stampOf(early.id)).toBeNull()
      expect(await rowsOf(caughtUp.id)).toHaveLength(1)
      expect(await rowsOf(tooLate.id)).toEqual([])
    })

    it('writes none after a renewal in the same group; a later one of another group changes nothing', async () => {
      const renewed = await f.product()
      const old = await f.membership(renewed, D7)
      await f.membership(await f.product({ grantsGroupId: renewed.grantsGroupId }), addDays(D7, 365))
      const other = await f.membership(await f.product(), D7)
      await f.membership(await f.product(), addDays(D7, 365))
      await task.run(NOW)
      expect(await rowsOf(old.id)).toEqual([])
      expect(await stampOf(old.id)).toBeNull()
      expect(await rowsOf(other.id)).toHaveLength(1)
    })

    it('a voided renewal does not stand in the way, and a voided membership earns no reminder', async () => {
      const renewed = await f.product()
      const old = await f.membership(renewed, D7)
      const later = await f.membership(renewed, addDays(D7, 365))
      const voided = await f.membership(await f.product(), D7)
      await inCentre(db, JIH, async (tx) => {
        await tx.membership.updateMany({ where: { id: { in: [later.id, voided.id] } }, data: { voidedAt: NOW } })
      })
      await task.run(NOW)
      expect(await rowsOf(old.id)).toHaveLength(1)
      expect(await rowsOf(voided.id)).toEqual([])
    })

    it('honours the preference and skips an anonymised or a merged profile', async () => {
      const profile = (phoneE164: string) =>
        inCentre(db, JIH, (tx) =>
          tx.customerProfile.create({ data: { centreId: JIH, language: 'cs', phoneE164 }, select: { id: true } }),
        )
      const off = await profile('+420731100001')
      const anonymised = await profile('+420731100002')
      const merged = await profile('+420731100003')
      await inCentre(db, JIH, async (tx) => {
        await tx.customerProfile.update({ where: { id: off.id }, data: { reminderEmails: false } })
        await tx.customerProfile.update({ where: { id: merged.id }, data: { mergedIntoId: JANA, mergedAt: NOW } })
        await anonymiseProfile(tx, anonymised.id, NOW)
      })
      const of = await f.product()
      const rows = [
        await f.membership(of, D7, off.id),
        await f.membership(of, D7, anonymised.id),
        await f.membership(of, D7, merged.id),
      ]
      await task.run(NOW)
      for (const { id } of rows) expect(await rowsOf(id)).toEqual([])
    })

    it('tells nothing for a suspended centre, until it is active again', async () => {
      const { id } = await f.membership(await f.product(), D7)
      await db.centre.update({ where: { id: JIH }, data: { status: 'suspended', suspendedAt: NOW } })
      await task.run(NOW)
      expect(await rowsOf(id)).toEqual([])
      await db.centre.update({ where: { id: JIH }, data: { status: 'active', suspendedAt: null } })
      await task.run(NOW)
      expect(await rowsOf(id)).toHaveLength(1)
    })
  })

  describe('MembershipMailSource (frame G-V14)', () => {
    let context: INestApplicationContext
    let db: Db
    let task: NotificationsSendTask
    const sender = new FakeMailSender()
    const f = membershipFixtures(() => db)

    beforeAll(async () => {
      ;({ context, db } = await createTestTaskContext(NotificationsCronModule, undefined, [
        { provide: MAIL_SENDER, useValue: sender },
      ]))
      await seedCentres(db)
      await seedIdentities(db)
      await inCentre(db, JIH, (tx) =>
        tx.centreSite.update({
          where: { centreId: JIH },
          data: {
            addressStreet: 'Jižní 1234/5',
            addressPostalCode: '639 00',
            addressCity: 'Brno',
            contactPhoneE164: '+420500100200',
            contactEmail: 'recepce@sportcentrum-jih.cz',
          },
        }),
      )
      task = context.get(NotificationsSendTask)
    })

    afterAll(async () => {
      await context.close()
    })

    const queue = (id: string, endsOn: string, language: Language = 'cs') =>
      inCentre(db, JIH, async (tx) => {
        const row = await tx.notificationOutbox.create({
          data: {
            centreId: JIH,
            recipientProfileId: JANA,
            kind: NotificationKind.membership_expiry,
            language,
            dedupeKey: `membership_expiry:${id}:${endsOn}:${language}`,
            payload: { membershipId: id, endsOn },
            sendAfter: NOW,
            createdAt: NOW,
          },
          select: { id: true },
        })
        return row.id
      })
    const stateOf = (id: string) =>
      inCentre(db, JIH, (tx) =>
        tx.notificationOutbox.findUniqueOrThrow({ where: { id }, select: { status: true, outcome: true } }),
      )
    const sentOf = async (id: string): Promise<MailMessage> => {
      sender.reset()
      await task.run(NOW)
      expect(await stateOf(id)).toEqual({ status: OutboxStatus.sent, outcome: null })
      const [message] = sender.sent
      if (!message) throw new Error('Nothing was sent.')
      return message
    }
    const expectStale = async (id: string) => {
      sender.reset()
      await task.run(NOW)
      expect(await stateOf(id)).toEqual({ status: OutboxStatus.skipped, outcome: 'stale' })
      expect(sender.attempts).toEqual([])
    }
    /** The sentence after the validity, for a product as given. */
    const secondSentence = async (data: Partial<Product>): Promise<string> => {
      const { id } = await f.membership(await f.product(data), D7)
      const message = await sentOf(await queue(id, D7))
      return nbsp(message.text)
    }

    it('cs: the frame, without a leading "Členství", with the button to the account', async () => {
      const { id } = await f.membership(await f.product(), D7)
      const message = await sentOf(await queue(id, D7))
      expect(nbsp(message.subject)).toBe('Členství roční končí 7. 11. 2026')
      expect(nbsp(message.text)).toBe(
        [
          'Členství roční končí 7. 11. 2026',
          'Dobrý den,',
          'Členství roční platí do 7. 11. 2026. Prodloužit ho můžete v účtu nebo na recepci.',
          `Moje permanentky: ${ORIGIN}/credit/passes`,
          FOOTER,
        ].join('\n\n'),
      )
      expect(message.html).toContain(`href="${ORIGIN}/credit/passes"`)
    })

    it('en: the English frame', async () => {
      const { id } = await f.membership(await f.product({ name: 'Annual membership' }), D7)
      const message = await sentOf(await queue(id, D7, 'en'))
      expect(nbsp(message.subject)).toBe('Annual membership ends 7 Nov 2026')
      expect(nbsp(message.text)).toContain(
        'Annual membership is valid until 7 Nov 2026. You can renew it in your account or at the desk.',
      )
    })

    it('names only the place the product is sold in', async () => {
      expect(await secondSentence({ soldAtDesk: false })).toContain('Prodloužit ho můžete v účtu.')
      expect(await secondSentence({ soldOnline: false })).toContain('Prodloužit ho můžete na recepci.')
    })

    it('leaves the sentence out when the product is archived or sold nowhere', async () => {
      for (const data of [{ status: 'archived' }, { soldOnline: false, soldAtDesk: false }] as Partial<Product>[]) {
        const text = await secondSentence(data)
        expect(text).toContain('Členství roční platí do 7. 11. 2026.')
        expect(text).not.toContain('Prodloužit')
      }
    })

    describe('re-checks at send', () => {
      it('goes stale on a void, a changed end, a renewal and the preference off', async () => {
        const voided = await f.membership(await f.product(), D7)
        const voidedRow = await queue(voided.id, D7)
        await inCentre(db, JIH, (tx) => tx.membership.update({ where: { id: voided.id }, data: { voidedAt: NOW } }))
        await expectStale(voidedRow)

        const moved = await f.membership(await f.product(), D7)
        await expectStale(await queue(moved.id, addDays(D7, 1)))

        const renewedProduct = await f.product()
        const renewed = await f.membership(renewedProduct, D7)
        const renewedRow = await queue(renewed.id, D7)
        await f.membership(renewedProduct, addDays(D7, 365))
        await expectStale(renewedRow)

        const off = await f.membership(await f.product(), D7)
        const offRow = await queue(off.id, D7)
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: JANA }, data: { reminderEmails: false } }),
        )
        await expectStale(offRow)
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: JANA }, data: { reminderEmails: true } }),
        )
      })
    })
  })
})
