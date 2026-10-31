import { Prisma } from '../../../generated/prisma'

/** The columns `laterMembershipWhere` reads a membership by. */
export const SPAN_OF_GROUP = {
  customerProfileId: true,
  endsOn: true,
} as const satisfies Prisma.MembershipSelect

type SpanOfGroup = Prisma.MembershipGetPayload<{ select: typeof SPAN_OF_GROUP }> & {
  product: { grantsGroupId: string | null }
}

/**
 * MEM-2: a later live membership of the same group means this end isn't the customer's end, so no reminder goes, at the
 * sweep and again at send. A membership product always names its group (CHECK `product_kind_columns`).
 */
export const laterMembershipWhere = ({
  customerProfileId,
  endsOn,
  product,
}: SpanOfGroup): Prisma.MembershipWhereInput => ({
  customerProfileId,
  voidedAt: null,
  endsOn: { gt: endsOn },
  product: { grantsGroupId: product.grantsGroupId },
})
