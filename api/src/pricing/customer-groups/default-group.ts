import { GroupJoinRule, GroupValidityKind, Language, Prisma } from '../../../generated/prisma'

/**
 * The default group's name by the centre's default language (pricing design §2.1). The pricing migration's backfill
 * writes the same names for the centres that existed before it.
 */
const DEFAULT_GROUP_NAMES: Readonly<Record<Language, string>> = {
  [Language.cs]: 'Všichni',
  [Language.en]: 'Everyone',
}

/**
 * The default group of a centre: `automatic` (everyone, guests included, is in it), `permanent`, first column. Created
 * with every centre in `PlatformCentresService.create`'s transaction and by the seed; exactly one per centre (partial
 * unique `pricing_customer_group_one_default`).
 */
export function defaultGroupRow(centreId: string, language: Language): Prisma.CustomerGroupUncheckedCreateInput {
  return {
    centreId,
    name: DEFAULT_GROUP_NAMES[language],
    sortOrder: 0,
    joinRule: GroupJoinRule.automatic,
    validityKind: GroupValidityKind.permanent,
  }
}
