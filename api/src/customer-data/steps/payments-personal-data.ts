import { LedgerAccountKind } from '../../../generated/prisma'
import { shownExpiryDateOf } from '../../sales/credit/credit-anchor'
import { protectingPaymentWhere } from '../../sales/orders/orders.service'
import { ErasureBlockerEnum } from '../erasure/erasure.enum'
import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../personal-data.port'

/**
 * The payments step of an erasure (payments design §7.4): money stays, now anonymous. It clears the account from the two
 * tables a customer's own write can stamp and blanks the refund note, the only free text; ledger rows, parts and
 * documents hold no account (ERD Choice 95). Only rows of the erased profiles: a person who is also staff keeps their
 * staff work. The issued documents' PDFs are the retention sweep's.
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class PaymentsPersonalData implements PersonalDataStep {
  readonly name = 'payments'

  /**
   * §7.4: a positive credit balance, whose `count` is the balance in minor units, and a live payment, whose money may
   * still arrive: one reconcile has given up on no longer can, so it stops blocking, as it stops protecting a hold. The
   * ledger is read directly: a step injects nothing.
   */
  async blockers(tx: TenantTx, input: PersonalDataInput): Promise<StepBlocker[]> {
    const profileIds = { in: [...input.profileIds] }
    const credit = await tx.ledgerEntry.aggregate({
      where: { account: { kind: LedgerAccountKind.customer_credit, customerProfileId: profileIds } },
      _sum: { amountMinor: true },
    })
    // Credit-normal: what the centre owes is negative in the entries.
    const creditMinor = -Number(credit._sum.amountMinor ?? 0)
    const livePayments = await tx.payment.count({
      where: { customerProfileId: profileIds, ...protectingPaymentWhere(input.now) },
    })
    return [
      ...(creditMinor > 0 ? [{ blocker: ErasureBlockerEnum.CREDIT, count: creditMinor }] : []),
      ...(livePayments > 0 ? [{ blocker: ErasureBlockerEnum.PENDING_PAYMENT, count: livePayments }] : []),
    ]
  }

  /** The copy (§7.4): payments, refunds, documents and credit. No staff id, no `updatedBy`, no gateway reference. */
  async export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    const profileIds = { in: [...input.profileIds] }
    const payments = await tx.payment.findMany({
      where: { customerProfileId: profileIds },
      select: {
        id: true,
        customerProfileId: true,
        tender: true,
        status: true,
        amountMinor: true,
        roundingMinor: true,
        tenderedMinor: true,
        currency: true,
        testMode: true,
        paidAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const refunds = await tx.refund.findMany({
      where: { order: { customerProfileId: profileIds } },
      select: {
        id: true,
        orderId: true,
        paymentId: true,
        bookingId: true,
        target: true,
        tender: true,
        status: true,
        reason: true,
        note: true,
        amountMinor: true,
        acceptedAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    // A receipt names no subject, so it is theirs through its payment; a credit note without a buyer, through its refund.
    const billingDocuments = await tx.billingDocument.findMany({
      where: {
        OR: [
          { subjectProfileId: profileIds },
          { payment: { customerProfileId: profileIds } },
          { refund: { order: { customerProfileId: profileIds } } },
        ],
      },
      select: {
        id: true,
        documentId: true,
        subjectProfileId: true,
        paymentId: true,
        refundId: true,
        number: true,
        kind: true,
        totalMinor: true,
        currency: true,
        buyer: true,
        testMode: true,
        issuedAt: true,
      },
      orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    })
    const creditAccounts = await tx.ledgerAccount.findMany({
      where: { kind: 'customer_credit', customerProfileId: profileIds },
      select: {
        centreId: true,
        customerProfileId: true,
        currency: true,
        entries: {
          select: { amountMinor: true, transaction: { select: { kind: true, occurredAt: true } } },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    })
    const credit = []
    for (const account of creditAccounts) {
      // As the customer reads it: what the centre owes them is positive here, not debit positive.
      const entries = account.entries.map((entry) => ({
        amountMinor: Number(-entry.amountMinor),
        kind: entry.transaction.kind,
        occurredAt: entry.transaction.occurredAt,
      }))
      const balanceMinor = entries.reduce((sum, entry) => sum + entry.amountMinor, 0)
      credit.push({
        customerProfileId: account.customerProfileId,
        currency: account.currency,
        balanceMinor,
        expiresOn: balanceMinor > 0 ? await this.expiresOn(tx, account, input.timezone) : null,
        entries,
      })
    }
    return { payments, refunds, billingDocuments, credit }
  }

  /** So the copy states what the customer has and until when (credit design §8.3): null with no rule. */
  private async expiresOn(
    tx: TenantTx,
    account: { centreId: string; customerProfileId: string | null },
    timezone: string,
  ): Promise<string | null> {
    if (account.customerProfileId === null) return null
    const settings = await tx.centreSettings.findUnique({
      where: { centreId: account.centreId },
      select: { creditExpiryMonths: true, creditExpiryChangedAt: true },
    })
    return shownExpiryDateOf(tx, account.customerProfileId, {
      months: settings?.creditExpiryMonths ?? null,
      timezone,
      changedAt: settings?.creditExpiryChangedAt ?? null,
    })
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = { in: [...input.profileIds] }
    const ownRefund = { order: { customerProfileId: profileIds } }
    const refundNotes = await tx.refund.updateMany({
      where: { ...ownRefund, note: { not: null } },
      data: { note: null },
    })
    if (input.accountId !== null) {
      const updatedBy = input.accountId
      const data = { updatedBy: null }
      await tx.payment.updateMany({ where: { customerProfileId: profileIds, updatedBy }, data })
      await tx.refund.updateMany({ where: { ...ownRefund, updatedBy }, data })
    }
    return { refundNotes: refundNotes.count }
  }
}
