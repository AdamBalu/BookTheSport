import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { RefundReason, RefundTarget, Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BookingMailSource } from '../../src/booking/notifications/booking-mail.source'
import { AppConfigService } from '../../src/config/app-config.service'
import { DocumentService } from '../../src/documents/document.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { NotificationsSendTask } from '../../src/notifications/cron/notifications-send.task'
import { MailCentreReader } from '../../src/notifications/mail-centre.reader'
import { PAYMENT_INVOICE_PATH, RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { BillingDocumentsRenderStep } from '../../src/payments/documents/billing-documents-render.step'
import { PaymentMailSource } from '../../src/payments/mail/payment-mail.source'
import { BillingService } from '../../src/sales/billing/billing.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { JIH, lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { FakeMailSender } from '../utils/fake-mail-sender'

export { JIH }

/** The two workers a mail goes through, the document's render and the send, against a fake sender. */
export function mailWorkers(app: INestApplication) {
  const logger = app.get(CustomLogger, { strict: false })
  const tenantDb = app.get(TenantDb)
  const sender = new FakeMailSender()
  const config = app.get(AppConfigService, { strict: false })
  const bytes = app.get(DocumentBytes, { strict: false })
  const render = new BillingDocumentsRenderStep(tenantDb, app.get(DocumentService, { strict: false }), bytes, logger)
  const send = new NotificationsSendTask(
    app.get(TransactionHost),
    tenantDb,
    new MailCentreReader(config),
    config,
    logger,
    bytes,
    sender,
    [new BookingMailSource(), new PaymentMailSource()],
  )
  return { sender, render, send }
}

const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)
export const BUYER = {
  companyName: 'Firma s.r.o.',
  ico: '12345678',
  dic: 'CZ12345678',
  addressLines: ['Dlouhá 1', 'Brno'],
}

interface IssuedDocument {
  id: string
  kind: string
  number: string
  documentId: string | null
}

interface PaidBooking {
  orderId: string
  bookingId: string
  paymentId: string
}

export interface DocumentHarness extends OrderFixtures {
  sender: FakeMailSender
  render: BillingDocumentsRenderStep
  send: NotificationsSendTask
  onJih: <T>(fn: (tx: OwnerTx) => Promise<T>) => Promise<T>
  /** A confirmed booking of this customer, paid at the desk through the route: its receipt is issued, not yet rendered. */
  paidBooking: (options?: {
    totalMinor?: number
    tender?: 'cash' | 'card_terminal' | 'credit'
    profileId?: string
  }) => Promise<PaidBooking>
  invoice: (paymentId: string, identity?: TestUsername) => Promise<string>
  /** A refund as T2 and T6 write it: accepted, with its credit note. Answers the credit note's id. */
  refund: (
    paid: PaidBooking,
    input: {
      target: RefundTarget
      tender: Tender | null
      reason: RefundReason
      amountMinor: number
      roundingMinor?: number
    },
  ) => Promise<string>
  documentsOf: (paymentId: string) => Promise<IssuedDocument[]>
  /** The payment's receipt; it must exist. */
  receiptOf: (paymentId: string) => Promise<IssuedDocument>
  documentOf: (id: string) => Promise<IssuedDocument>
}

/** The real route, the real issue, the real render and the real send on the app's own database, with the fake sender. */
export async function documentHarness(): Promise<DocumentHarness> {
  const fixtures = await orderFixtures()
  const { app, db } = fixtures
  await seedDefaultNumberSeries(db)
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  await onJih(async (tx) => {
    const fields = {
      legalName: 'Sportcentrum Jih s.r.o.',
      ico: '87654321',
      dic: 'CZ87654321',
      addressLines: ['Jižní 1234/5', '639 00 Brno'],
      country: 'CZ' as const,
      vatPayer: true,
    }
    await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
  })
  const { sender, render, send } = mailWorkers(app)
  let hour = 0
  const paidBooking: DocumentHarness['paidBooking'] = async ({
    totalMinor = 37000,
    tender = 'cash',
    profileId = PEOPLE_IDS.jihCustomer,
  } = {}) => {
    hour += 1
    const { orderId, bookingId } = await fixtures.confirmedBooking(1 + Math.floor(hour / 12), hour % 12, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    const duePartId = await onJih(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileId } })
      await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profileId } })
      return (await tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } })).id
    })
    const res = await request(app.getHttpServer())
      .post(PAYMENTS)
      .set(getAuthHeader('test-reception'))
      .send({
        clientRequestId: randomUUID(),
        items: [{ duePartId, bookingId, amountMinor: totalMinor }],
        tenders: [{ tender, amountMinor: totalMinor }],
      })
      .expect(201)
    return { orderId, bookingId, paymentId: res.body.payments[0].id as string }
  }
  return {
    ...fixtures,
    sender,
    render,
    send,
    onJih,
    paidBooking,
    invoice: async (paymentId, identity = 'test-reception') => {
      const res = await request(app.getHttpServer())
        .post(`${PAYMENTS}/${paymentId}/${PAYMENT_INVOICE_PATH}`)
        .set(getAuthHeader(identity))
        .send(BUYER)
        .expect(201)
      return res.body.id as string
    },
    refund: (paid, { target, tender, reason, amountMinor, roundingMinor = 0 }) =>
      onJih(async (tx) => {
        const transaction = await tx.ledgerTransaction.create({
          data: { centreId: JIH, kind: 'refund', actorKind: 'staff', currency: 'CZK', occurredAt: new Date() },
        })
        const refund = await tx.refund.create({
          data: {
            centreId: JIH,
            orderId: paid.orderId,
            paymentId: paid.paymentId,
            bookingId: paid.bookingId,
            ledgerTransactionId: transaction.id,
            actorKind: 'staff',
            target,
            tender,
            status: 'accepted',
            reason,
            amountMinor,
            roundingMinor,
            acceptedAt: new Date(),
          },
        })
        return (await app.get(BillingService).issueCreditNote(tx, refund)).id
      }),
    receiptOf: (paymentId) =>
      onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({
          where: { centreId: JIH, paymentId, kind: 'receipt' },
          select: { id: true, kind: true, number: true, documentId: true },
        }),
      ),
    documentOf: (id) =>
      onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({
          where: { centreId: JIH, id },
          select: { id: true, kind: true, number: true, documentId: true },
        }),
      ),
    documentsOf: (paymentId) =>
      onJih((tx) =>
        tx.billingDocument.findMany({
          where: { centreId: JIH, paymentId },
          select: { id: true, kind: true, number: true, documentId: true },
          orderBy: { issuedAt: 'asc' },
        }),
      ),
  }
}
