import {
  BillingDocumentKind,
  Language,
  NotificationKind,
  OrderLineKind,
  PaymentStatus,
  RefundReason,
  RefundStatus,
  Tender,
} from '../../../generated/prisma'
import { mailMoney } from '../../notifications/mail/mail-format'
import {
  MailCentre,
  MailContent,
  MailDeferred,
  NotificationSource,
  OutboxRowView,
  TenantTx,
} from '../../notifications/notification-source.port'
import { documentFileName } from '../documents/document-file-name'

/** The "Moje platby" screen (G-P6), reached from a row in Profil. */
const MY_PAYMENTS_PATH = '/profile/payments'
/** Until the worker's next run: the mail waits for its PDF (§2.13). */
const RENDER_RETRY_MS = 60_000

interface PaymentMailCopy {
  greeting: string
  myPayments: string
  receipt: { subject: (number: string) => string; heading: string; body: (amount: string) => string }
  topUp: { heading: string; body: (amount: string, centre: string) => string }
  product: { heading: string; body: (product: string) => string }
  refund: {
    subject: (amount: string) => string
    heading: string
    gateway: (amount: string) => string
    credit: (amount: string, centre: string) => string
    cash: (amount: string) => string
    terminal: (amount: string) => string
    voucher: (amount: string) => string
  }
  late: { subject: string; heading: string; body: (amount: string) => string; bookAgain: string }
  lateProduct: { subject: string; body: (amount: string) => string }
}

/** Payments design §10.3, binding; frames G-P9. Gender-neutral, no names, and "vráceno" only where the money moved. */
const PAYMENT_MAIL_COPY: Readonly<Record<Language, PaymentMailCopy>> = {
  cs: {
    greeting: 'Dobrý den,',
    myPayments: 'Moje platby',
    receipt: {
      subject: (number) => `Doklad o platbě ${number}`,
      heading: 'Platba přijata',
      body: (amount) => `Platbu ${amount} jsme přijali. Doklad je v příloze.`,
    },
    topUp: {
      heading: 'Kredit dobitý',
      body: (amount, centre) => `Kredit u ${centre} jsme dobili o ${amount}. Doklad je v příloze.`,
    },
    product: {
      heading: 'Zakoupeno z kreditu',
      body: (product) => `Zakoupili jste ${product} z kreditu. Doklad je v příloze.`,
    },
    refund: {
      subject: (amount) => `Vrácení ${amount}`,
      heading: 'Vrácení platby',
      gateway: (amount) => `Vrácení ${amount} jsme zadali platební bráně. Na účet dorazí podle lhůt vaší banky.`,
      credit: (amount, centre) => `${amount} jsme vrátili na váš kredit u ${centre}.`,
      cash: (amount) => `${amount} vám bylo vráceno hotově na recepci.`,
      terminal: (amount) => `${amount} vám bylo vráceno na kartu přes terminál na recepci.`,
      voucher: (amount) => `${amount} jsme vrátili na poukaz.`,
    },
    late: {
      subject: 'Platba dorazila po vypršení rezervace',
      heading: 'Vracíme vaši platbu',
      body: (amount) =>
        `Platba ${amount} dorazila po vypršení rezervace. Celou ji vracíme platební bráně; termín už není držený.`,
      bookAgain: 'Rezervovat znovu',
    },
    lateProduct: {
      subject: 'Vracíme vaši platbu',
      body: (amount) => `Platba ${amount} dorazila, ale produkt už nešlo vydat. Celou ji vracíme platební bráně.`,
    },
  },
  en: {
    greeting: 'Hello,',
    myPayments: 'My payments',
    receipt: {
      subject: (number) => `Receipt for payment ${number}`,
      heading: 'Payment received',
      body: (amount) => `We have received your payment of ${amount}. The receipt is attached.`,
    },
    topUp: {
      heading: 'Credit topped up',
      body: (amount, centre) => `We have topped up your credit at ${centre} by ${amount}. The receipt is attached.`,
    },
    product: {
      heading: 'Bought with credit',
      body: (product) => `You have bought ${product} with your credit. The receipt is attached.`,
    },
    refund: {
      subject: (amount) => `Refund of ${amount}`,
      heading: 'Refund of your payment',
      gateway: (amount) =>
        `We have asked the payment gateway to refund ${amount}. It reaches your account according to your bank's timing.`,
      credit: (amount, centre) => `${amount} has been returned to your credit at ${centre}.`,
      cash: (amount) => `${amount} was refunded to you in cash at the reception.`,
      terminal: (amount) => `${amount} was refunded to your card through the terminal at the reception.`,
      voucher: (amount) => `${amount} has been returned to the voucher.`,
    },
    late: {
      subject: 'Your payment arrived after the booking expired',
      heading: 'We are returning your payment',
      body: (amount) =>
        `Your payment of ${amount} arrived after the booking expired. We are returning all of it through the payment gateway; the time is no longer held.`,
      bookAgain: 'Book again',
    },
    lateProduct: {
      subject: 'We are returning your payment',
      body: (amount) =>
        `Your payment of ${amount} arrived, but the product could no longer be issued. We are returning all of it through the payment gateway.`,
    },
  },
}

/**
 * Whether a paid payment gets its receipt mail. One predicate, because later tenders add their cases here. Late money is
 * refunded at once, so its one mail is the refund's, with both documents attached (G-P9); "Platbu jsme přijali" moments
 * before "Celou ji vracíme" would only confuse. A voucher's draw has a receipt and no mail: the customer is at the desk or
 * has the booking's own confirmation, and no outside money moved (passes design §3). So does a draw on credit: "Platbu
 * jsme přijali" would claim money arrived that the customer already had (credit design §2.4), and the booking has its own
 * mail. A product bought with credit alone has no other, so without this it leaves no record at all; beside other money,
 * that payment's receipt is the one mail. A test top-up voided at the switch to live added nothing, so nothing says it did
 * (§2.9).
 */
export const receiptMailWanted = (payment: {
  tender: Tender
  refunds: readonly { reason: RefundReason }[]
  testCreditVoidedAt?: Date | null
  soleOnProductOrder?: boolean
}): boolean =>
  payment.tender !== Tender.voucher &&
  (payment.tender !== Tender.credit || payment.soleOnProductOrder === true) &&
  (payment.testCreditVoidedAt ?? null) === null &&
  !payment.refunds.some(({ reason }) => reason === RefundReason.payment_too_late)

/** Whether this payment paid for a product with no other money beside it. */
export const soleOnProductOrder = async (tx: TenantTx, paymentId: string): Promise<boolean> => {
  const parts = await tx.paymentPart.findMany({ where: { paymentId }, select: { orderId: true } })
  const orderIds = [...new Set(parts.map((part) => part.orderId))]
  const products = await tx.orderLine.count({ where: { orderId: { in: orderIds }, kind: OrderLineKind.product } })
  if (products === 0) return false
  const others = await tx.payment.count({
    where: { id: { not: paymentId }, status: PaymentStatus.paid, parts: { some: { orderId: { in: orderIds } } } },
  })
  return others === 0
}

/** A top-up's receipt says what the money became: the customer holds credit now, not a settled booking (credit design §2.3). */
const isTopUp = async (tx: TenantTx, paymentId: string): Promise<boolean> =>
  (await tx.orderLine.count({
    where: { kind: OrderLineKind.credit_top_up, order: { paymentParts: { some: { paymentId } } } },
  })) > 0

/**
 * What a draw on credit bought, online or at the desk: its receipt says so, because "we have received your payment" would
 * claim money arrived that the customer already had. Null for any other receipt.
 */
const boughtByCredit = async (tx: TenantTx, paymentId: string): Promise<string | null> => {
  const payment = await tx.payment.findFirst({ where: { id: paymentId }, select: { tender: true } })
  if (payment?.tender !== Tender.credit) return null
  const line = await tx.orderLine.findFirst({
    where: { kind: OrderLineKind.product, order: { paymentParts: { some: { paymentId } } } },
    select: { label: true },
  })
  return line?.label ?? null
}

const DOCUMENT_SELECT = { id: true, number: true, documentId: true } as const

const attachmentOf = (document: { documentId: string | null; number: string }) =>
  document.documentId === null ? null : { documentId: document.documentId, filename: documentFileName(document.number) }

/** The sentence for where a refund went, by target and tender. Exhaustive: a new tender must say what it writes. */
const refundText = (
  copy: PaymentMailCopy['refund'],
  refund: { target: string; tender: Tender | null },
  amount: string,
  centreName: string,
): string => {
  if (refund.target === 'credit' || refund.tender === null) return copy.credit(amount, centreName)
  switch (refund.tender) {
    case Tender.gateway:
      return copy.gateway(amount)
    case Tender.cash:
      return copy.cash(amount)
    case Tender.card_terminal:
      return copy.terminal(amount)
    case Tender.credit:
      return copy.credit(amount, centreName)
    case Tender.voucher:
      return copy.voucher(amount)
  }
}

/**
 * Payments design §2.13, §10.3: the two mails of a document, read on every attempt under the tenant transaction. A row
 * holds the document's id only; the amount and the number come from the document, the bytes by id from the send task.
 * Injects nothing (notifications §7.1), so the worker's root module provides it.
 */
export class PaymentMailSource implements NotificationSource {
  readonly kinds = [NotificationKind.payment_receipt, NotificationKind.refund_issued]

  async load(
    tx: TenantTx,
    { kind, payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | MailDeferred | null> {
    const documentId = (payload as Readonly<Record<string, unknown>> | null)?.billingDocumentId
    if (typeof documentId !== 'string') return null
    const document = await tx.billingDocument.findFirst({
      where: { id: documentId },
      select: {
        ...DOCUMENT_SELECT,
        kind: true,
        totalMinor: true,
        currency: true,
        paymentId: true,
        refund: { select: { status: true, target: true, tender: true, reason: true, orderId: true } },
      },
    })
    if (document === null) return null
    const copy = PAYMENT_MAIL_COPY[language]
    const amount = mailMoney(document.totalMinor, document.currency, language)
    const base = { codes: [], attachments: [], caption: null }
    const myPayments = { label: copy.myPayments, href: `${centre.origin}${MY_PAYMENTS_PATH}` }
    if (kind === NotificationKind.payment_receipt) {
      const attachment = attachmentOf(document)
      if (attachment === null) return { deferUntil: new Date(now.getTime() + RENDER_RETRY_MS) }
      const topUp = document.paymentId !== null && (await isTopUp(tx, document.paymentId))
      const product = document.paymentId === null ? null : await boughtByCredit(tx, document.paymentId)
      const said = () => {
        if (product !== null) return { heading: copy.product.heading, text: copy.product.body(product) }
        return topUp
          ? { heading: copy.topUp.heading, text: copy.topUp.body(amount, centre.name) }
          : { heading: copy.receipt.heading, text: copy.receipt.body(amount) }
      }
      const { heading, text } = said()
      return {
        ...base,
        subject: copy.receipt.subject(document.number),
        heading,
        blocks: [
          { kind: 'text', text: copy.greeting },
          { kind: 'text', text },
        ],
        action: myPayments,
        documents: [attachment],
      }
    }
    const { refund } = document
    // A refund later found failed is no longer true: this row must not say it was made.
    if (refund?.status !== RefundStatus.accepted) return null
    const late = refund.reason === RefundReason.payment_too_late
    const receipts =
      late && document.paymentId !== null
        ? await tx.billingDocument.findMany({
            where: { paymentId: document.paymentId, kind: BillingDocumentKind.receipt },
            select: DOCUMENT_SELECT,
          })
        : []
    const attachments = [...receipts, document].map(attachmentOf)
    const documents = attachments.filter((attachment) => attachment !== null)
    if (documents.length < attachments.length) return { deferUntil: new Date(now.getTime() + RENDER_RETRY_MS) }
    const lateProduct =
      late && (await tx.orderLine.count({ where: { orderId: refund.orderId, kind: OrderLineKind.product } })) > 0
    if (lateProduct)
      return {
        ...base,
        subject: copy.lateProduct.subject,
        heading: copy.late.heading,
        blocks: [
          { kind: 'text', text: copy.greeting },
          { kind: 'text', text: copy.lateProduct.body(amount) },
        ],
        action: myPayments,
        documents,
      }
    return late
      ? {
          ...base,
          subject: copy.late.subject,
          heading: copy.late.heading,
          blocks: [
            { kind: 'text', text: copy.greeting },
            { kind: 'text', text: copy.late.body(amount) },
          ],
          action: { label: copy.late.bookAgain, href: `${centre.origin}/` },
          documents,
        }
      : {
          ...base,
          subject: copy.refund.subject(amount),
          heading: copy.refund.heading,
          blocks: [
            { kind: 'text', text: copy.greeting },
            { kind: 'text', text: refundText(copy.refund, refund, amount, centre.name) },
          ],
          action: myPayments,
          documents,
        }
  }
}
