import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { AppConfigService } from '../../src/config/app-config.service'
import { DocumentService } from '../../src/documents/document.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { LOOKBACK_MS } from '../../src/products/codes/code-attempts'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { ProductsCronModule } from '../../src/products/cron/products-cron.module'
import { ProductsWorkTask } from '../../src/products/cron/products-work.task'
import {
  generateVoucherCode,
  plainVoucherCodeHash,
  printedVoucherCode,
  voucherCodeLast4,
} from '../../src/products/vouchers/voucher-code'
import { VoucherIssuer } from '../../src/products/vouchers/voucher-issuer.service'
import { renderVoucherPdf, VoucherPdfInput } from '../../src/products/vouchers/voucher-pdf'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { bookingSpecApp } from '../utils/my-bookings.utils'
import { pdfPages, pdfText } from '../utils/pdf-text'
import { expectSignedIn, expectStaffProtected } from '../utils/security.utils'
import { testVoucherCodeHash } from '../utils/voucher.utils'
import { JIH, saleFixtures } from './sale-fixtures'

const SEVER = CENTRE_IDS.sever
const JANA = PEOPLE_IDS.jihCustomer
const NIL = '00000000-0000-4000-8000-000000000000'
const CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{16}$/
const PRINTED_CODE = /([0-9A-HJKMNP-TV-Z]{4}) ([0-9A-HJKMNP-TV-Z]{4}) ([0-9A-HJKMNP-TV-Z]{4}) ([0-9A-HJKMNP-TV-Z]{4})/
const NBSP = String.fromCodePoint(0xa0)

const meUrl = (id: string) => centreUrl('jih', `/me/vouchers/${id}/pdf`)
const deskUrl = (id: string) => centreUrl('jih', `/reception/vouchers/${id}/pdf`)

const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => {
    done(null, Buffer.concat(chunks))
  })
}

/** What the page printed, as typed back in: the code is nowhere else. */
const codeIn = (pdf: Buffer): string => {
  const match = PRINTED_CODE.exec(pdfText(pdf))
  if (!match) throw new Error('The PDF prints no code.')
  return match.slice(1).join('')
}

const PDF_INPUT: VoucherPdfInput = {
  code: '7KQ4M2XP9T3HW8RD',
  valueMinor: 100_000,
  currency: 'CZK',
  validUntil: '2027-10-31',
  language: 'cs',
  testMode: false,
  issuedAt: new Date('2026-11-10T09:00:00.000Z'),
  look: {
    centreName: 'Sportcentrum Jih',
    accentColor: '#0F7C6E',
    fontPairKey: 'manrope',
    phone: '+420500100200',
    email: 'recepce@sportcentrum-jih.cz',
  },
}

describe('The voucher code', () => {
  it('is 16 Crockford characters, printed in fours, hashed however it is typed', () => {
    const codes = new Set(Array.from({ length: 200 }, generateVoucherCode))
    expect(codes.size).toBe(200)
    for (const code of codes) expect(code).toMatch(CODE_SHAPE)
    expect(printedVoucherCode('7KQ4M2XP9T3HW8RD')).toBe('7KQ4 M2XP 9T3H W8RD')
    expect(voucherCodeLast4('7KQ4M2XP9T3HW8RD')).toBe('W8RD')
    expect(testVoucherCodeHash('7kq4-m2xp 9t3h w8rd')).toBe(testVoucherCodeHash('7KQ4M2XP9T3HW8RD'))
  })
})

describe('The voucher PDF (G-V13)', () => {
  it('prints the value, the code, the date and how to use it, with diacritics, on one page', async () => {
    const pdf = await renderVoucherPdf(PDF_INPUT, null)
    const text = pdfText(pdf)
    expect(pdfPages(pdf)).toBe(1)
    for (const expected of [
      'Dárkový poukaz',
      'Sportcentrum Jih',
      'Hodnota',
      '1 000 Kč',
      'Kód poukazu',
      '7KQ4 M2XP 9T3H W8RD',
      'Platí do 31. 10. 2027',
      'Uplatníte při platbě rezervace online nebo na recepci.',
      'Sportcentrum Jih · +420 500 100 200 · recepce@sportcentrum-jih.cz',
    ])
      expect(text).toContain(expected)
    expect(text).not.toContain('TESTOVACÍ')
  })

  it('leaves the date out when there is none, and promises nothing about expiry', async () => {
    const text = pdfText(await renderVoucherPdf({ ...PDF_INPUT, validUntil: null }, null))
    expect(text).not.toContain('Platí do')
    for (const never of ['vrátit', 'Nevratn', 'propadá', 'expir']) expect(text).not.toContain(never)
  })

  it('carries the test watermark on a test sale', async () => {
    const pdf = await renderVoucherPdf({ ...PDF_INPUT, testMode: true }, null)
    expect(pdfText(pdf)).toContain('TESTOVACÍ POUKAZ')
    expect(pdfPages(pdf)).toBe(1)
  })

  it('speaks the language and looks like the centre', async () => {
    const pdf = await renderVoucherPdf(
      {
        ...PDF_INPUT,
        language: 'en',
        currency: 'EUR',
        valueMinor: 4000,
        look: {
          centreName: 'Sportcentrum Sever',
          accentColor: '#F5D547',
          fontPairKey: 'outfit_inter',
          phone: '+421220900100',
          email: null,
        },
      },
      null,
    )
    const text = pdfText(pdf)
    for (const expected of [
      'Gift voucher',
      'Value',
      '€40',
      'Voucher code',
      'Valid until 31 Oct 2027',
      'Redeem it when paying for a booking online or at the desk.',
      'Sportcentrum Sever · +421 220 900 100',
    ])
      expect(text).toContain(expected)
  })

  it('does not put the code in the document metadata', async () => {
    const raw = (await renderVoucherPdf(PDF_INPUT, null)).toString('latin1')
    expect(raw).not.toContain(PDF_INPUT.code)
  })
})

/** Passes design §2.4, §8.5, §14, plan V6. */
describe('Issuing a voucher', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let fixtures: ReturnType<typeof saleFixtures>
  let issuer: VoucherIssuer
  let task: ProductsWorkTask
  let product: Product

  const api = () => request(app.getHttpServer())
  const row = (id: string) =>
    fixtures.onJih((tx) =>
      tx.giftVoucher.findUniqueOrThrow({
        where: { id },
        select: { codeHash: true, codeLast4: true, documentId: true, purchaserProfileId: true },
      }),
    )
  /** A voucher sold and fulfilled, not prepared; its money is cleared so it blocks no later test. */
  const sold = async (data: Partial<Product> = {}): Promise<string> => {
    const chosen = Object.keys(data).length === 0 ? product : await fixtures.voucher(data)
    const { lineId } = await fixtures.sell(chosen, JANA)
    const voucher = await fixtures.onJih((tx) =>
      tx.giftVoucher.findFirstOrThrow({ where: { centreId: JIH, orderLineId: lineId }, select: { id: true } }),
    )
    return voucher.id
  }
  const check = (code: string) =>
    api()
      .post(centreUrl('jih', `/${CODES_PATH}/${CHECK_PATH}`))
      .set(getAuthHeader('test-customer-watch'))
      .send({ code, activityId: CATALOGUE_IDS.activities.squash })
  const download = async (id: string): Promise<Buffer> => {
    const res = await api().get(meUrl(id)).set(getAuthHeader('test-customer')).buffer().parse(binary)
    expect({ status: res.status, type: res.headers['content-type'] }).toEqual({
      status: 200,
      type: 'application/pdf',
    })
    return res.body as Buffer
  }
  const clearAttempts = () => fixtures.onJih((tx) => tx.codeAttempt.deleteMany({ where: { centreId: JIH } }))
  const unprepared = (centreId: string) =>
    inCentre(db, centreId, (tx) => tx.giftVoucher.count({ where: { centreId, codeHash: null, voidedAt: null } }))
  /** A voucher with no sale behind it, as the worker's batch sees it. */
  const plantVouchers = (centreId: string, count: number, productId: string) =>
    inCentre(db, centreId, (tx) =>
      tx.giftVoucher.createMany({
        data: Array.from({ length: count }, () => ({
          centreId,
          productId,
          faceValueMinor: 100_000,
          currency: 'CZK' as const,
        })),
      }),
    )
  const clearUnprepared = async () => {
    for (const centreId of [JIH, SEVER])
      await inCentre(db, centreId, async (tx) => {
        await tx.giftVoucher.updateMany({
          where: { centreId, codeHash: null, voidedAt: null },
          data: { voidedAt: new Date() },
        })
      })
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    fixtures = saleFixtures(app, db)
    issuer = app.get(VoucherIssuer, { strict: false })
    task = new ProductsWorkTask(
      app.get(TransactionHost),
      app.get(TenantDb),
      issuer,
      app.get(CustomLogger, { strict: false }),
    )
    product = await fixtures.voucher({ validityMonths: 12 })
  })

  beforeEach(clearAttempts)

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('a voucher before prepare', () => {
    it('has no hash and no way to be redeemed, and its PDF answers 409', async () => {
      const id = await sold()
      expect(await row(id)).toEqual({
        codeHash: null,
        codeLast4: null,
        documentId: null,
        purchaserProfileId: JANA,
      })
      const res = await api().get(meUrl(id)).set(getAuthHeader('test-customer'))
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'VOUCHER_NOT_READY',
        message: 'This voucher is not ready yet.',
      })
      const desk = await api().get(deskUrl(id)).set(getAuthHeader('test-reception'))
      expect(desk.status).toBe(409)
      // No code exists yet to try: a guess reads as wrong.
      const guess = await check(generateVoucherCode())
      expect(guess.body).toEqual(expect.objectContaining({ kind: null, reason: 'not_valid' }))
    })
  })

  describe('prepare', () => {
    it('a code issued before the pepper, stored as the plain hash, still passes the gate (review 2, finding 3)', async () => {
      const id = await sold()
      expect(await issuer.prepare(JIH, id)).toBe(true)
      const code = codeIn(await download(id))
      // As a code issued before the pepper was stored; past the guard that keeps a code from changing.
      await fixtures.onJih(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`
        await tx.giftVoucher.update({ where: { id }, data: { codeHash: plainVoucherCodeHash(code) } })
      })
      const checked = await api()
        .post(centreUrl('jih', `/reception/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code })
      expect(checked.body).toEqual(
        expect.objectContaining({ kind: 'voucher', last4: code.slice(-4), remainingMinor: 100_000 }),
      )
    })

    it('stores the PDF, keeps only the hash and last 4, and the printed code passes the gate', async () => {
      const id = await sold()
      expect(await issuer.prepare(JIH, id)).toBe(true)
      const pdf = await download(id)
      const code = codeIn(pdf)
      expect(code).toMatch(CODE_SHAPE)
      const text = pdfText(pdf).replaceAll(NBSP, ' ')
      expect(text).toContain('Dárkový poukaz')
      expect(text).toContain('1 000 Kč')
      expect(await row(id)).toEqual({
        codeHash: testVoucherCodeHash(code),
        codeLast4: code.slice(-4),
        documentId: expect.any(String),
        purchaserProfileId: JANA,
      })
      const document = await fixtures.onJih((tx) =>
        tx.document.findFirstOrThrow({
          where: { giftVouchers: { some: { id } } },
          select: { kind: true, sensitivity: true, subjectProfileId: true, retainUntil: true, contentType: true },
        }),
      )
      expect(document).toEqual({
        kind: 'voucher_pdf',
        sensitivity: 'internal',
        subjectProfileId: null,
        retainUntil: null,
        contentType: 'application/pdf',
      })
      const checked = await api()
        .post(centreUrl('jih', `/reception/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code: printedVoucherCode(code).toLowerCase() })
      expect(checked.body).toEqual(
        expect.objectContaining({ kind: 'voucher', last4: code.slice(-4), remainingMinor: 100_000 }),
      )
    })

    it('never changes the hash: a second prepare does nothing', async () => {
      const id = await sold()
      await issuer.prepare(JIH, id)
      const first = await row(id)
      expect(await issuer.prepare(JIH, id)).toBe(false)
      expect(await row(id)).toEqual(first)
    })

    it('prepares nothing for a voided voucher', async () => {
      const id = await sold()
      await fixtures.onJih((tx) => tx.giftVoucher.update({ where: { id }, data: { voidedAt: new Date() } }))
      expect(await issuer.prepare(JIH, id)).toBe(false)
      expect((await row(id)).codeHash).toBeNull()
    })

    it('a crash between store and commit, then a retry, gives a new code and only that one is valid', async () => {
      const id = await sold()
      const documents = app.get(DocumentService, { strict: false })
      const store = documents.storePdf.bind(documents)
      const rendered: Buffer[] = []
      jest.spyOn(documents, 'storePdf').mockImplementationOnce(async (input, link) => {
        rendered.push(input.bytes)
        await store(input, async (tx) => {
          await link(tx)
          throw new Error('crash before the commit')
        })
      })
      await expect(issuer.prepare(JIH, id)).rejects.toThrow('crash before the commit')
      expect((await row(id)).codeHash).toBeNull()
      const dead = codeIn(rendered[0] ?? Buffer.alloc(0))

      expect(await issuer.prepare(JIH, id)).toBe(true)
      const live = codeIn(await download(id))
      expect(live).not.toBe(dead)
      expect((await check(dead)).body).toEqual(expect.objectContaining({ kind: null, reason: 'not_valid' }))
      expect((await check(live)).body).toEqual(expect.objectContaining({ kind: 'voucher' }))
    })

    it('of two runs in parallel, the PDF stored is the winner: its code is the valid one', async () => {
      const id = await sold()
      const documents = app.get(DocumentService, { strict: false })
      const store = documents.storePdf.bind(documents)
      const second: Promise<boolean>[] = []
      let losersKey = ''
      // The second run starts and finishes between the first's render and its write, as the desk's and the worker's can.
      jest.spyOn(documents, 'storePdf').mockImplementationOnce(async (input, link) => {
        losersKey = join(JIH, `${input.id}.pdf`)
        second.push(issuer.prepare(JIH, id))
        await Promise.all(second)
        await store(input, link)
      })
      expect(await issuer.prepare(JIH, id)).toBe(false)
      expect(await Promise.all(second)).toEqual([true])
      const code = codeIn(await download(id))
      expect((await row(id)).codeHash).toBe(testVoucherCodeHash(code))
      expect((await check(code)).body).toEqual(expect.objectContaining({ kind: 'voucher' }))
      // The loser's row rolled back with it, and its file went.
      const dir = app.get(AppConfigService, { strict: false }).documentStore.dir
      expect(existsSync(join(dir, losersKey))).toBe(false)
      const rows = await fixtures.onJih((tx) =>
        tx.document.count({ where: { centreId: JIH, storageKey: losersKey.replace('\\', '/') } }),
      )
      expect(rows).toBe(0)
    })

    it('marks a voucher sold with test money', async () => {
      const { orderId, lineId } = await fixtures.sell(product, JANA)
      const { id } = await fixtures.onJih((tx) =>
        tx.giftVoucher.findFirstOrThrow({ where: { centreId: JIH, orderLineId: lineId }, select: { id: true } }),
      )
      await fixtures.onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: JANA,
            heldOrderId: orderId,
            tender: 'cash',
            status: 'paid',
            paidAt: new Date(),
            amountMinor: 100_000,
            currency: 'CZK',
            testMode: true,
            updatedBy: 'seed',
          },
        }),
      )
      await issuer.prepare(JIH, id)
      expect(pdfText(await download(id))).toContain('TESTOVACÍ POUKAZ')
    })

    it('prints in the buyer language and the sold validity', async () => {
      const id = await sold()
      await fixtures.onJih((tx) => tx.customerProfile.update({ where: { id: JANA }, data: { language: 'en' } }))
      try {
        await issuer.prepare(JIH, id)
      } finally {
        await fixtures.onJih((tx) => tx.customerProfile.update({ where: { id: JANA }, data: { language: 'cs' } }))
      }
      const text = pdfText(await download(id))
      expect(text).toContain('Gift voucher')
      expect(text).toMatch(/Valid until \d+ \w+ \d{4}/)
    })

    it('a voucher of an erased buyer stays with the desk, unlogged for lack of a customer to name', async () => {
      const id = await sold()
      await issuer.prepare(JIH, id)
      await fixtures.onJih((tx) => tx.giftVoucher.update({ where: { id }, data: { purchaserProfileId: null } }))
      const desk = await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer().parse(binary)
      expect(desk.status).toBe(200)
      const mine = await api().get(meUrl(id)).set(getAuthHeader('test-customer'))
      expect(mine.status).toBe(404)
    })
  })

  describe('the downloads', () => {
    let id: string

    beforeAll(async () => {
      id = await sold()
      await issuer.prepare(JIH, id)
    })

    const accessLog = () =>
      fixtures.onJih((tx) =>
        tx.personalDataAccess.count({ where: { centreId: JIH, kind: 'document_download', customerProfileId: JANA } }),
      )

    it('both routes are protected', async () => {
      await expectSignedIn(app, 'get', meUrl(NIL))
      await expectStaffProtected(app, 'get', deskUrl(NIL), { minRole: StaffRoleEnum.RECEPTION })
    })

    it('the buyer gets the file, as an attachment that is never sniffed or cached', async () => {
      const res = await api().get(meUrl(id)).set(getAuthHeader('test-customer')).buffer().parse(binary)
      expect(res.status).toBe(200)
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="poukaz-[0-9A-Z]{4}\.pdf"$/)
      expect(res.headers['cache-control']).toContain('no-store')
    })

    it("another customer's voucher is 404, and so is a missing one", async () => {
      const other = await api().get(meUrl(id)).set(getAuthHeader('test-customer-watch'))
      expect(other.status).toBe(404)
      const missing = await api().get(meUrl(NIL)).set(getAuthHeader('test-customer'))
      expect(missing.status).toBe(404)
    })

    it("a merged duplicate's voucher is the survivor's to download", async () => {
      const duplicate = PEOPLE_IDS.martinKratky
      const bought = await sold()
      await issuer.prepare(JIH, bought)
      await fixtures.onJih(async (tx) => {
        await tx.giftVoucher.update({ where: { id: bought }, data: { purchaserProfileId: duplicate } })
        await tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: JANA, mergedAt: new Date() },
        })
      })
      const res = await api().get(meUrl(bought)).set(getAuthHeader('test-customer')).buffer().parse(binary)
      expect(res.status).toBe(200)
    })

    it('every staff download names the voucher and the staff member, and never the code', async () => {
      const id = await sold()
      await issuer.prepare(JIH, id)
      const entries = () =>
        fixtures.onJih((tx) =>
          tx.auditLogEntry.findMany({
            where: { entityType: 'GiftVoucher', entityId: id },
            select: { actorAccountId: true, actorKind: true, newValues: true },
          }),
        )
      const before = (await entries()).length
      expect((await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer().parse(binary)).status).toBe(
        200,
      )
      const after = await entries()
      expect(after).toHaveLength(before + 1)
      const entry = after[after.length - 1]
      expect(entry).toMatchObject({ actorKind: 'staff', actorAccountId: expect.any(String) as string })
      expect(entry?.newValues).toMatchObject({ pdfDownloaded: true })
      const { codeHash } = await fixtures.onJih((tx) =>
        tx.giftVoucher.findUniqueOrThrow({ where: { id }, select: { codeHash: true } }),
      )
      expect(JSON.stringify(after)).not.toContain(codeHash ?? 'no hash')
    })

    it('a voucher whose buyer was erased still leaves that line', async () => {
      const id = await sold()
      await issuer.prepare(JIH, id)
      await fixtures.onJih((tx) => tx.giftVoucher.update({ where: { id }, data: { purchaserProfileId: null } }))
      expect((await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer().parse(binary)).status).toBe(
        200,
      )
      const count = await fixtures.onJih((tx) =>
        tx.auditLogEntry.count({ where: { entityType: 'GiftVoucher', entityId: id } }),
      )
      expect(count).toBe(1)
    })

    it('sever cannot read a voucher of jih', async () => {
      const res = await api()
        .get(centreUrl('sever', `/reception/vouchers/${id}/pdf`))
        .set(getAuthHeader('test-sever-reception'))
      expect(res.status).toBe(404)
    })

    it('an imported voucher has a code and no PDF: 404', async () => {
      const imported = await fixtures.onJih((tx) =>
        tx.giftVoucher.create({
          data: {
            centreId: JIH,
            productId: product.id,
            faceValueMinor: 50_000,
            currency: 'CZK',
            codeHash: testVoucherCodeHash('IMPORTED-CODE'),
            codeLast4: 'CODE',
          },
          select: { id: true },
        }),
      )
      const res = await api().get(deskUrl(imported.id)).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(404)
    })

    it("the desk's download is logged each time; the buyer's own is not", async () => {
      const before = await accessLog()
      await api().get(meUrl(id)).set(getAuthHeader('test-customer')).buffer().parse(binary)
      expect(await accessLog()).toBe(before)
      for (const expected of [before + 1, before + 2]) {
        const res = await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer().parse(binary)
        expect(res.status).toBe(200)
        expect(res.headers['x-content-type-options']).toBe('nosniff')
        expect(await accessLog()).toBe(expected)
      }
    })
  })

  describe('the secrecy of the code', () => {
    it('reaches no column, log, audit value or outbox row', async () => {
      const logger = app.get(CustomLogger, { strict: false })
      const spies = [
        jest.spyOn(logger, 'log'),
        jest.spyOn(logger, 'warn'),
        jest.spyOn(logger, 'error'),
        jest.spyOn(logger, 'errorWithCapture'),
      ]
      const id = await sold()
      await issuer.prepare(JIH, id)
      const code = codeIn(await download(id))
      const answers = [(await api().get(centreUrl('jih', '/me/holdings')).set(getAuthHeader('test-customer'))).body]
      await check(code)
      const stored = await fixtures.onJih(async (tx) => ({
        vouchers: await tx.giftVoucher.findMany({ where: { centreId: JIH } }),
        documents: await tx.document.findMany({ where: { centreId: JIH } }),
        audit: await tx.auditLogEntry.findMany({ where: { centreId: JIH } }),
        outbox: await tx.notificationOutbox.findMany({ where: { centreId: JIH } }),
        attempts: await tx.codeAttempt.findMany({ where: { centreId: JIH } }),
        lines: await tx.orderLine.findMany({ where: { centreId: JIH } }),
      }))
      const serialise = (value: unknown) =>
        JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? item.toString() : item))
      const printed = printedVoucherCode(code)
      const haystacks = {
        logged: serialise(spies.flatMap((spy) => spy.mock.calls)),
        answered: serialise(answers),
        stored: serialise(stored),
      }
      for (const [where, text] of Object.entries(haystacks)) {
        expect({ where, code: text.includes(code) }).toEqual({ where, code: false })
        expect({ where, printed: text.includes(printed) }).toEqual({ where, printed: false })
      }
      expect(serialise(stored.vouchers)).toContain(testVoucherCodeHash(code))
      // The hash is the row's alone: it reaches no log, answer, audit value or outbox row either.
      const hash = testVoucherCodeHash(code)
      for (const text of [haystacks.logged, haystacks.answered, serialise(stored.audit), serialise(stored.outbox)])
        expect(text.includes(hash)).toBe(false)
    })
  })

  describe('ProductsWorkTask', () => {
    beforeEach(clearUnprepared)

    it('prepares at most 50 of a centre in one run, then the rest', async () => {
      await plantVouchers(JIH, 51, product.id)
      await task.run()
      expect(await unprepared(JIH)).toBe(1)
      await task.run()
      expect(await unprepared(JIH)).toBe(0)
    })

    it('prunes failed attempts older than an hour, in every centre, a suspended one too', async () => {
      const now = new Date('2026-11-10T12:00:00.000Z')
      const hourAgo = new Date(now.getTime() - 60 * 60_000)
      const justAfter = new Date(hourAgo.getTime() + 1)
      const justBefore = new Date(hourAgo.getTime() - 1)
      const plant = (centreId: string) =>
        inCentre(db, centreId, async (tx) => {
          await tx.codeAttempt.deleteMany({ where: { centreId } })
          await tx.codeAttempt.createMany({
            data: [justBefore, hourAgo, justAfter].map((createdAt) => ({
              centreId,
              ipHash: 'a'.repeat(64),
              createdAt,
            })),
          })
        })
      const left = (centreId: string) =>
        inCentre(db, centreId, async (tx) =>
          (
            await tx.codeAttempt.findMany({
              where: { centreId },
              select: { createdAt: true },
              orderBy: { createdAt: 'asc' },
            })
          ).map((attempt) => attempt.createdAt),
        )
      await plant(JIH)
      await plant(SEVER)
      await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: now } })
      try {
        await task.run(now)
      } finally {
        await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
      }
      expect(await left(JIH)).toEqual([hourAgo, justAfter])
      expect(await left(SEVER)).toEqual([hourAgo, justAfter])
    })

    it('prunes well past what a block looks back on', () => {
      expect(LOOKBACK_MS).toBe(20 * 60_000)
    })

    it('a suspended centre prepares nothing', async () => {
      const severProduct = await inCentre(db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            updatedBy: 'seed',
            kind: 'gift_voucher',
            name: 'Poukaz',
            priceMinor: 100_000,
            vatRateBp: 0,
            voucherValueMinor: 100_000,
            soldOnline: true,
            soldAtDesk: true,
          },
          select: { id: true },
        }),
      )
      await plantVouchers(SEVER, 1, severProduct.id)
      await db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: new Date() } })
      try {
        await task.run()
        expect(await unprepared(SEVER)).toBe(1)
      } finally {
        await db.centre.update({ where: { id: SEVER }, data: { status: 'active', suspendedAt: null } })
      }
      await task.run()
      expect(await unprepared(SEVER)).toBe(0)
    })

    it('a failing centre is logged by id and skipped, the others go on, and the run ends non-zero', async () => {
      const severProduct = await inCentre(db, SEVER, (tx) =>
        tx.product.findFirstOrThrow({ where: { centreId: SEVER, kind: 'gift_voucher' }, select: { id: true } }),
      )
      await plantVouchers(JIH, 2, product.id)
      await plantVouchers(SEVER, 1, severProduct.id)
      const error = jest.spyOn(app.get(CustomLogger, { strict: false }), 'error')
      const prepare = issuer.prepare.bind(issuer)
      const failing = jest
        .spyOn(issuer, 'prepare')
        .mockImplementation((centreId, voucherId, now) =>
          centreId === JIH ? Promise.reject(new TypeError('boom')) : prepare(centreId, voucherId, now),
        )
      await expect(task.run()).rejects.toThrow('Products work failed in 1 centre(s).')
      expect(await unprepared(SEVER)).toBe(0)
      expect(await unprepared(JIH)).toBe(2)
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VOUCHER_PREPARE_FAILED', centreId: JIH, reason: 'TypeError' }),
      )
      failing.mockRestore()
      await expect(task.run()).resolves.toBeUndefined()
      expect(await unprepared(JIH)).toBe(0)
    })
  })
})

describe('The products worker on its own', () => {
  it('boots alone and walks every centre, a suspended one too', async () => {
    const { context } = await createTestTaskContext(ProductsCronModule, async (owner) => {
      await owner.centre.create({
        data: {
          id: JIH,
          slug: 'jih',
          name: 'Jih',
          status: 'suspended',
          suspendedAt: new Date(),
          timezone: 'Europe/Prague',
          currency: 'CZK',
          defaultLanguage: 'cs',
        },
      })
    })
    try {
      await expect(context.get(ProductsWorkTask).run()).resolves.toBeUndefined()
    } finally {
      await context.close()
    }
  })
})
