import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMER_PARAM, NOTE_PARAM, NOTE_PATH, NOTES_PATH } from '../../src/customer-desk/config'
import { CUSTOMER_NOTES_MAX } from '../../src/customer-desk/notes/customer-notes.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createCardTestApp, deskProfile, JIH } from './card-fixtures'
import { customerUrl, deskAudit, deskUrl, jihStaffId } from './desk-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const EVA = PEOPLE_IDS.evaSvobodova
const notesUrl = (id: string) => customerUrl(NOTES_PATH, id)
const noteUrl = (id: string, noteId: string) => deskUrl(NOTE_PATH, { [CUSTOMER_PARAM]: id, [NOTE_PARAM]: noteId })
const UNKNOWN = '00000000-0000-4000-8000-000000000000'

/**
 * Customers T5 (design §2.8; CUS-2, CUS-3): reception adds plain-text notes (1–500 characters, at most 200 live per
 * customer) and deletes its own; the centre admin deletes any. A delete is a soft delete and idempotent. Audited by id,
 * never the text (ADR draft E).
 */
describe('CustomerNotesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let staff: Record<'reception' | 'admin', string>
  let reception: string
  let jana: string
  let merged: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const add = (id: string, body: object, username: TestUsername = 'test-reception') =>
    api().post(notesUrl(id)).set(getAuthHeader(username)).send(body)
  const remove = (id: string, noteId: string, username: TestUsername = 'test-reception') =>
    api().delete(noteUrl(id, noteId)).set(getAuthHeader(username))
  const noteBy = (authorStaffId: string, customerProfileId: string = EVA) =>
    onJih(
      async (tx) =>
        (await tx.customerNote.create({ data: { centreId: JIH, customerProfileId, authorStaffId, text: 'Starší' } }))
          .id,
    )
  /** The soft-deleted notes (the soft-delete filter adds `deletedAt: null` before this where). */
  const deletedNotes = (customerProfileId: string) =>
    onJih((tx) =>
      tx.customerNote.findMany({
        where: { customerProfileId, deletedAt: { not: null } },
        select: { text: true, deletedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    staff = { reception: await jihStaffId(db, 'test-reception'), admin: await jihStaffId(db, 'test-centre-admin') }
    reception = await accountIdOf(db, 'test-reception')
    await onJih(async (tx) => {
      jana = await deskProfile(tx, { firstName: 'Jana', lastName: 'Malá', phoneE164: null })
      merged = await deskProfile(tx, { firstName: 'Eva', lastName: 'Svobodová', phoneE164: null })
      await tx.customerProfile.update({ where: { id: merged }, data: { mergedIntoId: EVA, mergedAt: new Date(AT) } })
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await onJih(async (tx) => {
      await tx.customerNote.deleteMany()
      await tx.auditLogEntry.deleteMany()
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${NOTES_PATH}`, () => {
    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'post', notesUrl(EVA), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer and an unknown id with 404", async () => {
      await expectForeignCentre404(app, 'post', notesUrl(PEOPLE_IDS.severCustomer), { text: 'Poznámka' })
      await expectForeignCentre404(app, 'post', notesUrl(UNKNOWN), { text: 'Poznámka' })
    })

    it('adds a note with its author, as plain text with line breaks, audited by id only', async () => {
      const res = await add(EVA, { text: '  Volal kvůli dluhu\r\nzavolá zítra  ' })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 201,
        body: {
          id: expect.any(String),
          text: 'Volal kvůli dluhu\nzavolá zítra',
          authorName: 'Test Reception',
          createdAt: AT,
          deletable: true,
        },
      })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(await deskAudit(db, 'CustomerNote')).toEqual([
        {
          actorAccountId: reception,
          entityId: res.body.id,
          oldValues: null,
          newValues: { noteId: res.body.id, customerProfileId: EVA },
        },
      ])
    })

    it('still serves a blocked customer at the desk', async () => {
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: jana },
          data: { blockedAt: new Date(AT), blockReason: 'Neplatí.', blockedByStaffId: staff.admin },
        }),
      )
      const res = await add(jana, { text: 'Volal kvůli dluhu' })
      expect(res.status).toBe(201)
    })

    it(`refuses note ${String(CUSTOMER_NOTES_MAX + 1)} (409 CUSTOMER_NOTE_LIMIT); a deleted note does not count`, async () => {
      await onJih((tx) =>
        tx.customerNote.createMany({
          data: Array.from({ length: CUSTOMER_NOTES_MAX }, (_, i) => ({
            centreId: JIH,
            customerProfileId: EVA,
            authorStaffId: staff.reception,
            text: `Poznámka ${String(i)}`,
          })),
        }),
      )
      const full = await add(EVA, { text: 'Jedna navíc' })
      expect({ status: full.status, body: full.body }).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'CUSTOMER_NOTE_LIMIT',
          message: 'A customer can have at most 200 notes; delete an old one first.',
        },
      })
      const oldest = await onJih((tx) => tx.customerNote.findFirstOrThrow({ where: { customerProfileId: EVA } }))
      await remove(EVA, oldest.id).expect(204)
      await add(EVA, { text: 'Jedna navíc' }).expect(201)
    })

    it('refuses an empty, a too long or a control-character text, and fields the desk does not set', async () => {
      const blank = await add(EVA, { text: '   ' })
      expect(blank.body).toEqual(invalid(['text must be longer than or equal to 1 characters']))
      const long = await add(EVA, { text: 'x'.repeat(501) })
      expect(long.body).toEqual(invalid(['text must be shorter than or equal to 500 characters']))
      // ❤️ is two code points: as the text's CHECK counts them, never a raw 23514.
      const hearts = await add(EVA, { text: '❤️'.repeat(500) })
      expect(hearts.body).toEqual(invalid(['text must be shorter than or equal to 500 characters']))
      const control = await add(EVA, { text: 'a\u0000b' })
      expect(control.body).toEqual(invalid(['text must not contain control characters.']))
      const extra = await add(EVA, { text: 'Poznámka', authorStaffId: staff.admin, createdAt: AT })
      expect(extra.body).toEqual(
        invalid(['property authorStaffId should not exist', 'property createdAt should not exist']),
      )
      expect(await onJih((tx) => tx.customerNote.count())).toBe(0)
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED and the survivor', async () => {
      const res = await add(merged, { text: 'Poznámka' })
      expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [EVA],
      })
    })
  })

  describe(`[DELETE] ${NOTE_PATH}`, () => {
    it('has the staff security matrix', async () => {
      const noteId = await noteBy(staff.reception)
      await expectStaffProtected(app, 'delete', noteUrl(EVA, noteId), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer, another customer's note and an unknown note with 404", async () => {
      const noteId = await noteBy(staff.reception)
      await expectForeignCentre404(app, 'delete', noteUrl(PEOPLE_IDS.severCustomer, noteId))
      const other = await remove(jana, noteId)
      expect({ status: other.status, body: other.body }).toEqual({ status: 404, body: RECORD_NOT_FOUND })
      await expectForeignCentre404(app, 'delete', noteUrl(EVA, UNKNOWN))
    })

    it('soft-deletes the own note, idempotently, with one audit entry', async () => {
      const noteId = await noteBy(staff.reception)
      await remove(EVA, noteId).expect(204)
      await remove(EVA, noteId).expect(204)
      expect(await deletedNotes(EVA)).toEqual([{ text: 'Starší', deletedAt: new Date(AT) }])
      expect(await onJih((tx) => tx.customerNote.count({ where: { customerProfileId: EVA } }))).toBe(0)
      expect(await deskAudit(db, 'CustomerNote')).toEqual([
        {
          actorAccountId: reception,
          entityId: noteId,
          oldValues: { noteId, customerProfileId: EVA },
          newValues: null,
        },
      ])
    })

    it("refuses reception another author's note (403 FORBIDDEN); the centre admin deletes any", async () => {
      const noteId = await noteBy(staff.admin)
      const res = await remove(EVA, noteId)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 403,
        body: {
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Only the author or a centre admin can delete this note.',
        },
      })
      const own = await noteBy(staff.reception)
      await remove(EVA, own, 'test-centre-admin').expect(204)
      await remove(EVA, noteId, 'test-centre-admin').expect(204)
      expect(await onJih((tx) => tx.customerNote.count({ where: { customerProfileId: EVA } }))).toBe(0)
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED', async () => {
      const noteId = await noteBy(staff.reception, merged)
      const res = await remove(merged, noteId)
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'CUSTOMER_MERGED' })
    })
  })
})
