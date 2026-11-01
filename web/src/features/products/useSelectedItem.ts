import { useSearchParams } from 'react-router'

import { useSheetLayout } from 'src/components/surface/useSheetLayout'

export const ITEM_PARAM = 'item'

// The tab's selected row, kept in the address so that a phone's back returns from the editor to the list (DV2: two
// views there). The desktop has both side by side and starts on the first row.
export const useSelectedItem = <T extends { id: string }>(items: readonly T[]) => {
  const [params, setParams] = useSearchParams()
  const phone = useSheetLayout()
  const id = params.get(ITEM_PARAM)
  return {
    phone,
    selected: items.find((item) => item.id === id) ?? (phone ? null : (items[0] ?? null)),
    select: (next: string) => {
      setParams({ [ITEM_PARAM]: next })
    },
    clear: () => {
      setParams({})
    },
  }
}
