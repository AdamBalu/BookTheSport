import { CentreStatus, ImportBatchStatus } from '../../../generated/prisma'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ImportRefusal } from '../refusal'
import { CheckCounts, StageCounts } from '../stage/batch-counts'

const SHA8_LENGTH = 8
/** Design §7.7's own sentence, in a word a person reads. */
const FILE_WORD: Readonly<Record<string, string>> = {
  credit_balances: 'credit',
  debts: 'debts',
  passes: 'passes',
  memberships: 'memberships',
  gift_vouchers: 'gift vouchers',
  billing_documents: 'billing documents',
  products: 'products',
  discount_codes: 'discount codes',
  bookings: 'bookings',
  visits: 'visits',
  past_payments: 'past payments',
}

export interface CommittableBatch {
  status: ImportBatchStatus
  purgedAt: Date | null
  reportSha256: string | null
  preImportSnapshotId: string | null
  checkedAt: Date | null
  counts: { stage?: StageCounts; check?: CheckCounts }
}

export interface CommitPreconditions {
  batch: CommittableBatch
  reportSha8: string
  acceptSkips: number
  centreStatus: CentreStatus
  schemaFingerprint: string
  /** What is off at the centre now, against what the check stamped (centre modules design §12). */
  modulesOff: readonly CentreModuleEnum[]
  /** Archiving deleted the tombstones (design §10.3), so a load could bring someone back. */
  sourceArchived: boolean
  /** People erased here since the check: the plans may still write them (design §10.3). */
  tombstonesSinceCheck: number
  /** Files with rows that no step of this release loads. */
  filesWithoutStep: readonly string[]
  otherBatches: readonly { status: ImportBatchStatus; committedAt: Date | null }[]
}

const refuse = (code: string, message: string): never => {
  throw new ImportRefusal(code, message)
}

const sameSet = (a: readonly string[] | undefined, b: readonly string[]): boolean =>
  a?.length === b.length && a.every((item) => b.includes(item))

/** Design §8.1's first step, and plan P16: a batch being written resumes on the same report. */
export function assertReportCurrent(batch: CommittableBatch, reportSha8: string, acceptSkips: number): CheckCounts {
  const { check } = batch.counts
  if (!check || !batch.reportSha256) {
    return refuse('NOT_CHECKED', 'This batch has no report. Run check first.')
  }
  if (reportSha8.length !== SHA8_LENGTH || !batch.reportSha256.startsWith(reportSha8)) {
    return refuse('REPORT_STALE', 'This is not the latest report of the batch. Read the latest and use its hash.')
  }
  if (acceptSkips !== check.skipCount) {
    return refuse(
      'SKIPS_NOT_ACCEPTED',
      `The report has ${String(check.skipCount)} rows that will not move. Accept that count.`,
    )
  }
  return check
}

/** Design §8.1, plan M11, P16, I8's note: refuses before anything is written, and says what to do. */
export function assertCommittable(input: CommitPreconditions): void {
  const { batch, centreStatus, schemaFingerprint, filesWithoutStep, otherBatches } = input
  if (batch.purgedAt) refuse('BATCH_PURGED', 'This batch was purged. Run stage again.')
  if (input.sourceArchived) refuse('SOURCE_ARCHIVED', 'This source was archived. It takes no more.')
  const fresh = batch.status === ImportBatchStatus.dry_run_reported
  const resuming = batch.status === ImportBatchStatus.committing || batch.status === ImportBatchStatus.failed
  if (!fresh && !resuming) {
    refuse('BATCH_NOT_COMMITTABLE', `A batch that is ${batch.status} cannot be committed. Run check first.`)
  }
  const check = assertReportCurrent(batch, input.reportSha8, input.acceptSkips)
  if (check.blockerCount > 0) {
    refuse('BLOCKERS', `The report has ${String(check.blockerCount)} problems to fix. Fix them and stage again.`)
  }
  if (centreStatus !== CentreStatus.prelive && centreStatus !== CentreStatus.suspended) {
    refuse('CENTRE_ACTIVE', 'A live centre takes no import. Suspend it first.')
  }
  if (check.schemaFingerprint !== schemaFingerprint) {
    refuse('SCHEMA_CHANGED', 'The database schema changed since the check. Run check again.')
  }
  if (!sameSet(check.modulesOff, input.modulesOff)) {
    // Check refuses a batch that is committing, so "run check" would be no way out of a dead run.
    const way =
      batch.status === ImportBatchStatus.committing
        ? 'Set them back and run commit again, or revert.'
        : 'Run check again.'
    refuse('MODULES_CHANGED', `The centre's modules changed since the check. ${way}`)
  }
  // A dead run resumes on its own plans: check refuses a batch that is committing, so this would hold it for ever.
  if (input.tombstonesSinceCheck > 0 && batch.status !== ImportBatchStatus.committing) {
    refuse('REPORT_STALE', 'Someone was erased at this centre since this check. Run check again.')
  }
  const [firstMissing] = filesWithoutStep
  if (firstMissing) {
    const word = FILE_WORD[firstMissing] ?? firstMissing
    refuse('FILE_NOT_LOADABLE_YET', `This export has ${word}, and this release cannot load it yet.`)
  }
  if (
    otherBatches.some(({ status }) => status === ImportBatchStatus.committing || status === ImportBatchStatus.failed)
  ) {
    refuse('OTHER_BATCH_UNFINISHED', 'Another batch of this centre is half written. Finish it, or revert it, first.')
  }
  const checkedAt = batch.checkedAt
  if (checkedAt && otherBatches.some(({ committedAt }) => committedAt !== null && committedAt > checkedAt)) {
    refuse('REPORT_STALE', 'Another batch of this centre was committed since this check. Run check again.')
  }
}
