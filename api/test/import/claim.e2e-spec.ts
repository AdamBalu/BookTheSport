import { INestApplication, INestApplicationContext } from '@nestjs/common'
import request from 'supertest'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { SEARCH_PATH } from '../../src/customer-desk/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { commitHarness, csv, customersCsv, FreshCentre, freshCentre, profileOf } from '../utils/import-commit.utils'

const EMAIL = 'prevezme.si@example.com'
const PHONE = '+420700000661'
const OLD_NUMBER = 'K-2002/7'
const CONSENTS = csv('customer_id,kind,granted,given_at', 'K,marketing,true,2024-01-01T10:00')
const CLAIMER = 'test-claimer'
const profileBody = {
  firstName: 'Claire',
  lastName: 'Claimer',
  phone: '+420700000999',
  language: 'cs',
  acceptTerms: true,
  marketingConsent: false,
}

/**
 * Data migration design §10.2, §17.2: the claim is the existing path, untouched. An imported profile is claimed at sign-up
 * through a verified e-mail, leaves no second profile, and an old printed number still finds the person at reception.
 */
describe('Commit: the claim', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  /** Imported, then opened: `golive` is I13's, and a status set before the first request needs no cache to expire. */
  const importedCentre = async (rows: readonly Readonly<Record<string, string>>[]): Promise<FreshCentre> => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, harness.folder({ customers: customersCsv(...rows), consents: CONSENTS }))
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    return centre
  }
  const me = (centre: FreshCentre, verified: boolean, email = EMAIL) =>
    request(app.getHttpServer())
      .get(centreUrl(centre.slug, '/me'))
      .set(getAuthHeader(CLAIMER, { email, emailVerified: verified }))
  const claim = (centre: FreshCentre, verified = true, body: object = profileBody) =>
    request(app.getHttpServer())
      .post(centreUrl(centre.slug, '/me/profile'))
      .set(getAuthHeader(CLAIMER, { email: EMAIL, emailVerified: verified }))
      .send(body)
  const person = {
    id: 'K',
    first_name: 'Jana',
    last_name: 'Převzatá',
    email: EMAIL,
    phone: PHONE,
    customer_number: OLD_NUMBER,
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    harness = commitHarness(app as INestApplicationContext, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  it('a verified sign-up with that e-mail claims the profile: no second one, nothing else lost', async () => {
    const centre = await importedCentre([person])
    const imported = await profileOf(db, centre.id, 'K')

    const found = await me(centre, true)
    expect(found.status).toBe(200)
    expect(found.body).toEqual(expect.objectContaining({ profile: null, claimableProfile: true }))

    const claimed = await claim(centre)
    expect(claimed.status).toBe(201)
    expect(claimed.body).toEqual(expect.objectContaining({ id: imported.id, claimed: true }))

    await inCentre(db, centre.id, async (tx) => {
      expect(await tx.customerProfile.count({ where: { centreId: centre.id } })).toBe(1)
      const after = await tx.customerProfile.findUniqueOrThrow({ where: { id: imported.id } })
      expect(after.userAccountId).not.toBeNull()
      expect(after.customerNumber).toBe(OLD_NUMBER)
      expect(await tx.externalRef.count({ where: { centreId: centre.id, entityId: imported.id } })).toBe(1)
    })
  }, 120_000)

  it('a sign-up after the import wins: its consent is the latest, the imported one stays as evidence', async () => {
    const centre = await importedCentre([person])
    expect((await claim(centre)).status).toBe(201)

    const { consents } = await profileOf(db, centre.id, 'K')
    const marketing = consents
      .filter((consent) => consent.kind === 'marketing')
      .sort((a, b) => b.givenAt.getTime() - a.givenAt.getTime())
    expect(marketing.map(({ source, granted }) => [source, granted])).toEqual([
      ['sign_up', false],
      ['imported', true],
    ])
    // Terms are the new terms only at the claim: never carried by the import.
    expect(consents.find((consent) => consent.kind === 'terms')?.termsVersion).not.toBeNull()
  }, 120_000)

  it('unverified: 403, and the profile stays unclaimed', async () => {
    const centre = await importedCentre([person])
    expect((await me(centre, false)).body).toEqual(expect.objectContaining({ claimableProfile: false }))
    expect((await claim(centre, false)).status).toBe(403)
    expect((await profileOf(db, centre.id, 'K')).userAccountId).toBeNull()
  }, 120_000)

  it('a matching phone is a hint only: the profile stays unclaimed, and a new one is made', async () => {
    const centre = await importedCentre([{ id: 'K', last_name: 'Jiný', phone: PHONE }])
    const res = await claim(centre, true, { ...profileBody, phone: PHONE })
    expect(res.status).toBe(201)
    expect(res.body).toEqual(expect.objectContaining({ claimed: false, deskProfileHint: true }))
    expect((await profileOf(db, centre.id, 'K')).userAccountId).toBeNull()
  }, 120_000)

  it('an anonymised imported row is not claimable', async () => {
    const centre = await importedCentre([
      { id: 'K', last_name: 'Pryč', email: EMAIL, anonymised_at: '2029-01-01T10:00' },
    ])
    expect((await me(centre, true)).body).toEqual(expect.objectContaining({ claimableProfile: false }))
    const res = await claim(centre)
    expect(res.status).toBe(201)
    expect(res.body).toEqual(expect.objectContaining({ claimed: false }))
  }, 120_000)

  it('a merged profile is not claimable', async () => {
    const centre = await importedCentre([person, { id: 'S', last_name: 'Přežívá' }])
    const merged = await profileOf(db, centre.id, 'K')
    const survivor = await profileOf(db, centre.id, 'S')
    await inCentre(db, centre.id, (tx) =>
      tx.customerProfile.update({
        where: { id: merged.id },
        data: { mergedIntoId: survivor.id, mergedAt: new Date() },
      }),
    )
    expect((await me(centre, true)).body).toEqual(expect.objectContaining({ claimableProfile: false }))
  }, 120_000)

  it('reception finds the imported customer by the old number, and only staff of that centre can', async () => {
    const centre = await freshCentre(db, 'test-centre-admin')
    await harness.commitFolder(centre, harness.folder({ customers: customersCsv(person) }))
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    const url = centreUrl(centre.slug, `/${CUSTOMERS_TAG}/${SEARCH_PATH}`)

    const found = await request(app.getHttpServer())
      .post(url)
      .set(getAuthHeader('test-centre-admin'))
      .send({ q: OLD_NUMBER })
    expect(found.status).toBe(200)
    expect(found.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ customerNumber: OLD_NUMBER })]))

    const guest = await request(app.getHttpServer()).post(url).send({ q: OLD_NUMBER })
    expect(guest.status).toBe(401)
    const customer = await request(app.getHttpServer()).post(url).set(getAuthHeader(CLAIMER)).send({ q: OLD_NUMBER })
    // A staff route answers someone with no staff row here as if it did not exist.
    expect(customer.status).toBe(404)
  }, 120_000)
})
