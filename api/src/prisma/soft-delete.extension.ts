import { Prisma } from '../../generated/prisma'

/** Models that are soft-deleted. Reads are filtered to active rows; use softDelete() instead of delete. */
// None yet: ERD Choice 7 limits it to CustomerNote, OpeningException and BookingWatch, which arrive with their cards.
const SOFT_DELETE_MODELS: readonly string[] = []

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
