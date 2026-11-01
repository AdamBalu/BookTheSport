import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'

import { useMyHoldingsGetMyDates } from 'src/api/endpoints/holdings/holdings'

import type { ShopProductDto } from 'src/api/model'

// "Platí od" at checkout: today unless the customer picks another day, what that day gives from the server, the last
// answer kept while the next one comes. Nothing for a product whose start can't be chosen.
export const useChosenStart = (product: ShopProductDto) => {
  const earliest = product.startChoice?.earliest ?? ''
  const [picked, setPicked] = useState(earliest)
  const dates = useMyHoldingsGetMyDates(
    product.id,
    { validFrom: picked },
    { query: { enabled: earliest !== '', placeholderData: keepPreviousData } },
  )
  return { validFrom: earliest === '' ? null : picked, pick: setPicked, dates: dates.data ?? null }
}
