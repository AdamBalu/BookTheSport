import { Prisma } from '../../generated/prisma'

/** Models that are soft-deleted. Reads are filtered to active rows; use softDelete() instead of delete. */
// ERD Choice 7 (CustomerNote, customers), ResourceClosure (ERD Choice 31), BookingWatch (customer-booking) and
// Attendance (ERD Choice 68, check-in).
const SOFT_DELETE_MODELS: readonly string[] = [
  'OpeningException',
  'ResourceClosure',
  'BookingWatch',
  'CustomerNote',
  'Attendance',
]

/** The only part of a read's args this extension touches. */
interface WhereArgs {
  where?: object
}

/** The only delegate method `softDelete` calls, on whichever model it is bound to. */
interface SoftDeletableDelegate {
  update(args: { where: object; data: { deletedAt: Date } }): Promise<unknown>
}

const filterDeleted = ({
  model,
  args,
  query,
}: {
  model: string
  args: WhereArgs
  query: (args: WhereArgs) => Promise<unknown>
}) => {
  if (SOFT_DELETE_MODELS.includes(model)) {
    args.where = { deletedAt: null, ...args.where }
  }
  return query(args)
}

export const softDeleteExtension = Prisma.defineExtension({
  name: 'soft-delete',
  query: {
    $allModels: {
      findMany: filterDeleted,
      findFirst: filterDeleted,
      findFirstOrThrow: filterDeleted,
      findUnique: filterDeleted,
      findUniqueOrThrow: filterDeleted,
      count: filterDeleted,
    },
  },
  model: {
    $allModels: {
      softDelete(this: unknown, where: object): Promise<unknown> {
        // getExtensionContext is untyped for generic $allModels extensions; narrow it to the one method used.
        const delegate = Prisma.getExtensionContext(this) as SoftDeletableDelegate
        return delegate.update({ where, data: { deletedAt: new Date() } })
      },
    },
  },
})
