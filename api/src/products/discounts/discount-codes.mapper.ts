import { Injectable } from '@nestjs/common'

import { DiscountKind, Prisma } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { DiscountCodeDto } from './discount-codes.dto'
import { DiscountKindEnum } from './discount-codes.enum'

/** A code with its rule and its count of uses, as every route answers it. */
export const WITH_RULE = {
  discountRule: { select: { kind: true, value: true, activityId: true, activity: { select: { name: true } } } },
  _count: { select: { redemptions: true } },
} as const satisfies Prisma.DiscountCodeInclude

export type DiscountCodeWithRule = Prisma.DiscountCodeGetPayload<{ include: typeof WITH_RULE }>

const KINDS: Record<DiscountKind, DiscountKindEnum> = {
  [DiscountKind.percent]: DiscountKindEnum.PERCENT,
  [DiscountKind.amount]: DiscountKindEnum.AMOUNT,
}

const DISCOUNT_KINDS: Record<DiscountKindEnum, DiscountKind> = {
  [DiscountKindEnum.PERCENT]: DiscountKind.percent,
  [DiscountKindEnum.AMOUNT]: DiscountKind.amount,
}

const localDate = (value: Date | null): string | null => (value === null ? null : toLocalDate(value))

@Injectable()
export class DiscountCodesMapper {
  mapDiscountCodeToDto(code: DiscountCodeWithRule): DiscountCodeDto {
    const rule = code.discountRule
    return {
      id: code.id,
      code: code.code,
      kind: KINDS[rule.kind],
      value: rule.value,
      activityId: rule.activityId,
      activityName: rule.activity?.name ?? null,
      validFrom: localDate(code.validFrom),
      validTo: localDate(code.validTo),
      maxUses: code.maxUses,
      usedCount: code._count.redemptions,
      maxUsesPerCustomer: code.maxUsesPerCustomer,
      archivedAt: code.archivedAt,
    }
  }

  kindOfDto(kind: DiscountKindEnum): DiscountKind {
    return DISCOUNT_KINDS[kind]
  }
}
