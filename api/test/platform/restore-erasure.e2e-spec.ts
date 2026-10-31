import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import { ANONYMISE_PATH, ANONYMISED_NAME } from '../../src/customer-data/config'
import { ErasureReapplyService } from '../../src/customer-data/erasure/erasure-reapply.service'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { MERGE_PATH } from '../../src/customer-desk/config'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { CENTRES_PATH, REACTIVATE_PATH, SUSPEND_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { createCardTestApp, deskProfile } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { ownerDb } from '../test-db'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'

const { jih: JIH, sever: SEVER } = CENTRE_IDS
const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const ME_PROFILE = `/${ME_TAG}/${PROFILE_PATH}`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const ONBOARDING = {
  firstName: 'Obnovená',
  lastName: 'Zákaznice',
  phone: null,
  language: 'cs',
  acceptTerms: true,
  marketingConsent: false,
}
const ANONYMISED = ANONYMISED_NAME.cs
const REAPPLY_REFUSAL = {
  statusCode: 409,
  code: 'ERASURE_REAPPLY_FAILED',
  message: 'Run the restore again: erasures made since the snapshot were not applied.',
}
const DELETE_USER = 'DELETE /users/:id'
const READ_USER = 'GET /users/:id'

type Slug = 'jih' | 'sever'

/**
 * Customer-data design §2.8, §11 T6, §13.3: a restore into a suspended centre applies again the erasures made since its
 * snapshot, a deleted user's mirror comes back holding nothing, and a failure leaves the centre suspended until a restore
 * succeeds. An absent centre has no later log, so the archive's state stands: the limit §2.8 states.
 */
describe('A restore and the erasures made since its snapshot', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = (target: INestApplication = app) => request(target.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const admin = () => getAuthHeader('test-centre-admin')
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)

  const walkIn = (firstName: string) =>
    onJih((tx) => deskProfile(tx, { firstName, lastName: 'Procházka', phoneE164: '+420777000111' }))

  /** A fresh Keycloak user, onboarded at the centres given. */
  const customer = async (slugs: Slug[]) => {
    const subject = randomUUID()
    const email = `obnovena.${subject}@example.cz`
    keycloakAdminFake.addUser({ id: subject, email, emailVerified: true })
    for (const slug of slugs) {
      const res = await api()
        .post(centreUrl(slug, ME_PROFILE))
        .set(getAuthHeader('test-customer', { subject, email }))
        .send(ONBOARDING)
      expect(res.status).toBe(201)
    }
    const { id: accountId } = await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: subject } })
    const profileAt = async (centreId: string) =>
      (
        await inCentre(db, centreId, (tx) =>
          tx.customerProfile.findFirstOrThrow({ where: { userAccountId: accountId, centreId }, select: { id: true } }),
        )
      ).id
    return { subject, email, accountId, profileId: await profileAt(slugs[0] === 'jih' ? JIH : SEVER), profileAt }
  }

  const anonymise = async (profileId: string) => {
    const res = await api().post(customerUrl(ANONYMISE_PATH, profileId)).set(admin()).send({ acceptDebt: false })
    expect(res.status).toBe(200)
  }

  const exportJih = async (target: INestApplication = app): Promise<string> => {
    const res = await api(target).post(`${CENTRES}/${JIH}/snapshots`).set(asPlatform)
    expect(res.status).toBe(202)
    await target.get(DataJobRunner, { strict: false }).idle()
    return res.body.id as string
  }

  const suspendJih = async () => {
    const res = await api().post(`${CENTRES}/${JIH}/${SUSPEND_PATH}`).set(asPlatform)
    expect(res.status).toBe(200)
  }
  const reactivateJih = () => api().post(`${CENTRES}/${JIH}/${REACTIVATE_PATH}`).set(asPlatform)
  const expectReactivated = async () => {
    const res = await reactivateJih()
    expect({ status: res.status, centre: res.body.status }).toEqual({ status: 200, centre: 'active' })
  }

  const restore = async (snapshotId: string, target: INestApplication = app) => {
    const res = await api(target).post(RESTORES_URL).set(asPlatform).send({ snapshotId })
    expect(res.status).toBe(202)
    await target.get(DataJobRunner, { strict: false }).idle()
    const { status, failureCode } = (
      await api(target)
        .get(`${RESTORES_URL}/${String(res.body.id)}`)
        .set(asPlatform)
    ).body
    return { status, failureCode } as unknown
  }
  const COMPLETED = { status: 'completed', failureCode: null }
  const failed = (failureCode: string) => ({ status: 'failed', failureCode })

  const profile = (profileId: string, client: ExtendedPrismaClient = db) =>
    inCentre(client, JIH, (tx) =>
      tx.customerProfile.findUniqueOrThrow({
        where: { id: profileId },
        select: {
          anonymisedAt: true,
          userAccountId: true,
          phoneE164: true,
          people: { select: { firstName: true, lastName: true } },
        },
      }),
    )
  const entries = (profileId: string) =>
    onJih((tx) => tx.auditLogEntry.count({ where: { entityType: 'CustomerErasure', entityId: profileId } }))
  const mirror = (subject: string, client: ExtendedPrismaClient = db) =>
    client.userAccount.findUnique({
      where: { keycloakSubject: subject },
      select: { id: true, email: true, firstName: true, lastName: true, erasureRequestedAt: true, erasedAt: true },
    })
  const centreStatus = async () =>
    (await db.centre.findUniqueOrThrow({ where: { id: JIH }, select: { status: true } })).status
  const operations = () => keycloakAdminFake.calls.map((call) => call.operation)

  const expectStillErased = (state: Awaited<ReturnType<typeof profile>>) => {
    expect(state).toEqual({
      anonymisedAt: expect.any(Date),
      userAccountId: null,
      phoneE164: null,
      people: [ANONYMISED],
    })
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterAll(async () => {
    keycloakAdminFake.reset()
    await app.close()
  })

  it('a profile erased after the snapshot stays erased: no second entry, its file gone, the centre can reopen', async () => {
    const bytes = app.get(DocumentBytes, { strict: false })
    const profileId = await walkIn('Karel')
    const documentId = randomUUID()
    const storageKey = `${JIH}/${documentId}.pdf`
    await onJih((tx) =>
      tx.document.create({
        data: {
          id: documentId,
          centreId: JIH,
          subjectProfileId: profileId,
          kind: 'receipt_pdf',
          sensitivity: 'personal',
          contentType: 'application/pdf',
          byteSize: 1,
          sha256: 'a'.repeat(64),
          storageKey,
        },
      }),
    )
    await bytes.write(storageKey, Buffer.from('x'))
    const snapshotId = await exportJih()
    await anonymise(profileId)
    expect(await bytes.exists(storageKey)).toBe(false)

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    expectStillErased(await profile(profileId))
    expect(await entries(profileId)).toBe(1)
    expect(await onJih((tx) => tx.document.count({ where: { subjectProfileId: profileId } }))).toBe(0)
    expect(await bytes.exists(storageKey)).toBe(false)
    expect(await centreStatus()).toBe('suspended')
    await expectReactivated()
  })

  it('a merged duplicate goes with its survivor, each still with one entry', async () => {
    const survivorId = await walkIn('Přežil')
    const duplicateId = await walkIn('Sloučený')
    const merged = await api().post(customerUrl(MERGE_PATH, survivorId)).set(admin()).send({ duplicateId })
    expect(merged.status).toBeLessThan(300)
    const snapshotId = await exportJih()
    await anonymise(survivorId)

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    expectStillErased(await profile(survivorId))
    expect((await profile(duplicateId)).anonymisedAt).toEqual(expect.any(Date))
    expect([await entries(survivorId), await entries(duplicateId)]).toEqual([1, 1])
    await expectReactivated()
  })

  it('a login kept for another centre stays, and that centre is untouched', async () => {
    const who = await customer(['jih', 'sever'])
    const seversProfile = await who.profileAt(SEVER)
    const snapshotId = await exportJih()
    await anonymise(who.profileId)
    const before = await mirror(who.subject)
    keycloakAdminFake.calls = []

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    expectStillErased(await profile(who.profileId))
    expect(await mirror(who.subject)).toEqual(before)
    expect(before).toEqual(expect.objectContaining({ email: who.email, erasureRequestedAt: null }))
    expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
    expect(operations()).not.toContain(DELETE_USER)
    const atSever = await inCentre(db, SEVER, (tx) =>
      tx.customerProfile.findUniqueOrThrow({ where: { id: seversProfile }, select: { anonymisedAt: true } }),
    )
    expect(atSever.anonymisedAt).toBeNull()
    await expectReactivated()
  })

  it('a mirror still waiting for its removal is left as it is, and Keycloak is not asked', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    await anonymise(who.profileId)
    const stripped = await mirror(who.subject)
    expect(stripped).toEqual(
      expect.objectContaining({ email: `deleted+${who.accountId}@invalid`, erasedAt: expect.any(Date) }),
    )
    keycloakAdminFake.calls = []

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    expectStillErased(await profile(who.profileId))
    expect(await mirror(who.subject)).toEqual(stripped)
    expect(operations()).toEqual([])
    await expectReactivated()
  })

  it('an account removed since comes back holding nothing, even with its e-mail taken by the person returning', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    await anonymise(who.profileId)
    await db.userAccount.delete({ where: { id: who.accountId } }) // the hourly task, 24 h later
    await db.userAccount.create({
      data: { keycloakSubject: randomUUID(), email: who.email, firstName: 'Vrácená', lastName: 'Nová' },
    })

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    const account = await mirror(who.subject)
    expect(account).toEqual({
      id: expect.any(String),
      email: `deleted+${String(account?.id)}@invalid`,
      firstName: null,
      lastName: null,
      erasureRequestedAt: expect.any(Date),
      erasedAt: expect.any(Date),
    })
    expect(await db.userAccount.findUnique({ where: { email: who.email }, select: { firstName: true } })).toEqual({
      firstName: 'Vrácená',
    })
    expectStillErased(await profile(who.profileId))
    await expectReactivated()
  })

  it('still fails RESTORE_ACCOUNT_CONFLICT for a live user whose e-mail another account holds here', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    await db.userAccount.update({ where: { id: who.accountId }, data: { keycloakSubject: randomUUID() } })

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(failed('RESTORE_ACCOUNT_CONFLICT'))
    expect(await mirror(who.subject)).toBeNull()
    await db.userAccount.update({ where: { id: who.accountId }, data: { keycloakSubject: who.subject } })
    await expectReactivated()
  })

  it('runs the login rule for a re-erased profile whose login nothing keeps any more', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    // The T4 gap: the entry committed, the process died before the login rule, and nothing else records it.
    await onJih((tx) =>
      tx.auditLogEntry.create({
        data: {
          centreId: JIH,
          actorKind: 'staff',
          entityType: 'CustomerErasure',
          entityId: who.profileId,
          newValues: { trigger: 'staff' },
        },
      }),
    )

    await suspendJih()
    expect(await restore(snapshotId)).toEqual(COMPLETED)

    expectStillErased(await profile(who.profileId))
    expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
    expect(await mirror(who.subject)).toEqual(expect.objectContaining({ erasedAt: expect.any(Date) }))
    await expectReactivated()
  })

  it('a failing re-apply fails the restore: the centre stays suspended until a restore succeeds', async () => {
    const profileId = await walkIn('Vzkříšený')
    const snapshotId = await exportJih()
    await anonymise(profileId)
    await suspendJih()
    const erase = jest
      .spyOn(app.get(ProfileErasureService, { strict: false }), 'erase')
      .mockRejectedValueOnce(new Error('The disk is full.'))

    expect(await restore(snapshotId)).toEqual(failed('ERASURE_REAPPLY_FAILED'))
    erase.mockRestore()

    expect(await centreStatus()).toBe('suspended')
    expect((await profile(profileId)).anonymisedAt).toBeNull() // resurrected, which is why it must not reopen
    const refused = await reactivateJih()
    expect({ status: refused.status, body: refused.body as unknown }).toEqual({ status: 409, body: REAPPLY_REFUSAL })
    expect(await centreStatus()).toBe('suspended')

    expect(await restore(snapshotId)).toEqual(COMPLETED)
    expectStillErased(await profile(profileId))
    expect(await entries(profileId)).toBe(1)
    await expectReactivated()
  })

  it('a later restore that changed nothing does not clear the refusal', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    await anonymise(who.profileId)
    await db.userAccount.delete({ where: { id: who.accountId } })
    await suspendJih()
    const erase = jest
      .spyOn(app.get(ErasureReapplyService, { strict: false }), 'reapply')
      .mockRejectedValueOnce(new Error('The disk is full.'))
    expect(await restore(snapshotId)).toEqual(failed('ERASURE_REAPPLY_FAILED'))
    erase.mockRestore()
    await db.userAccount.delete({ where: { keycloakSubject: who.subject } }) // the mirror the failed run left

    keycloakAdminFake.down = true
    expect(await restore(snapshotId)).toEqual(failed('IDENTITY_UNAVAILABLE'))
    keycloakAdminFake.down = false
    expect((await reactivateJih()).status).toBe(409)

    expect(await restore(snapshotId)).toEqual(COMPLETED)
    await expectReactivated()
  })

  it('an api that died after the rows committed leaves the centre refused too', async () => {
    await suspendJih()
    const { id } = await db.centreRestore.create({
      data: {
        centreId: JIH,
        snapshotId: randomUUID(),
        status: 'failed',
        failureCode: 'INTERRUPTED',
        counts: { centre: 1 },
        finishedAt: new Date(),
      },
    })
    expect((await reactivateJih()).status).toBe(409)
    await db.centreRestore.delete({ where: { id } })
    await expectReactivated()
  })

  it('a Keycloak outage fails before anything changes, and the centre may reopen', async () => {
    const who = await customer(['jih'])
    const snapshotId = await exportJih()
    await anonymise(who.profileId)
    await db.userAccount.delete({ where: { id: who.accountId } })
    await suspendJih()

    keycloakAdminFake.down = true
    expect(await restore(snapshotId)).toEqual(failed('IDENTITY_UNAVAILABLE'))
    keycloakAdminFake.down = false

    expect(await mirror(who.subject)).toBeNull()
    expectStillErased(await profile(who.profileId))
    await expectReactivated()
  })

  it('never asks Keycloak about a nameless anchor', async () => {
    const reapply = app.get(ErasureReapplyService, { strict: false })
    expect([...(await reapply.erasedSubjects([`deleted:${randomUUID()}`]))]).toHaveLength(1)
    expect(operations()).toEqual([])
  })

  describe('into an absent centre (the limit §2.8 states)', () => {
    let appB: INestApplication

    beforeAll(async () => {
      appB = await createTestApp()
    })

    afterAll(async () => {
      await appB.close()
    })

    it("holds the archive's state: no later log exists, but a deleted user's mirror still comes back empty", async () => {
      const erased = await customer(['jih'])
      const alive = await customer(['jih'])
      const snapshotId = await exportJih()
      await anonymise(erased.profileId)

      expect(await restore(snapshotId, appB)).toEqual(COMPLETED)

      const dbB = ownerDb(appB)
      // The limit: this person's erasure is logged only in the lost database.
      const state = await profile(erased.profileId, dbB)
      expect(state.anonymisedAt).toBeNull()
      expect(state.people).toEqual([{ firstName: ONBOARDING.firstName, lastName: ONBOARDING.lastName }])
      const gone = await mirror(erased.subject, dbB)
      expect(gone).toEqual(
        expect.objectContaining({
          email: `deleted+${String(gone?.id)}@invalid`,
          firstName: null,
          erasedAt: expect.any(Date),
        }),
      )
      expect(state.userAccountId).toBe(gone?.id)
      expect(await mirror(alive.subject, dbB)).toEqual(
        expect.objectContaining({ email: alive.email, erasureRequestedAt: null, erasedAt: null }),
      )
      expect(operations()).toEqual(expect.arrayContaining([READ_USER]))
    })
  })
})
