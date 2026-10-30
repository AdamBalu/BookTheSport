import { z } from 'zod'

import { PriceListsCreateBody, priceListsCreateBodyNameMax } from 'src/api/zod/price-lists/price-lists.zod'
import { plainName } from 'src/utils/plainText'

import type { CustomerGroupDto, PriceListDto, SavePriceListDto } from 'src/api/model'

// G2: no VAT rate is preselected unless the sport already has a list (design §2.3), so the admin picks one.
export const newListSchema = z
  .object({
    name: plainName(priceListsCreateBodyNameMax),
    validFrom: z.string(),
    validTo: z.string(),
    vatRateBp: z.string().min(1, 'priceLists.newDialog.vatRequired'),
    unit: PriceListsCreateBody.shape.unit,
    basedOn: z.string(),
  })
  .superRefine((values, context) => {
    if (values.validTo !== '' && values.validTo < values.validFrom) {
      context.addIssue({ code: 'custom', path: ['validTo'], message: 'priceLists.header.validToBeforeFrom' })
    }
  })
export type NewListValues = z.input<typeof newListSchema>

// A new draft, empty or copied from `source` (bands, prices of the open groups, surcharges, the court filter).
export const newListBody = (
  values: NewListValues,
  source: PriceListDto | null,
  groups: readonly CustomerGroupDto[],
): SavePriceListDto & { supersedesId: null } => {
  const open = new Set(groups.filter((group) => group.archivedAt === null).map((group) => group.id))
  return {
    name: values.name.normalize('NFC').trim(),
    validFrom: values.validFrom,
    validTo: values.validTo === '' ? null : values.validTo,
    vatRateBp: Number(values.vatRateBp),
    unit: values.unit,
    surfaceFilter: source?.surfaceFilter ?? null,
    indoorFilter: source?.indoorFilter ?? null,
    rows: (source?.rows ?? []).map(({ id: _id, cells, ...row }) => ({
      ...row,
      cells: cells.filter((cell) => open.has(cell.groupId)),
    })),
    surcharges: (source?.surcharges ?? []).map(({ id: _id, ...surcharge }) => surcharge),
    supersedesId: null,
  }
}
