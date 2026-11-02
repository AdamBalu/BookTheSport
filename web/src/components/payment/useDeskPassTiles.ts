import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueries, useQueryClient } from '@tanstack/react-query'

import {
  getReceptionBookingsPassOptionsQueryKey,
  getReceptionBookingsPassOptionsQueryOptions,
  useReceptionBookingsApplyPass,
  useReceptionBookingsReturnPass,
} from 'src/api/endpoints/reception-bookings/reception-bookings'
import { useCentreModules } from 'src/centre/useCentre'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import type { DeskDueItemDto, PassOfferDto } from 'src/api/model'

type PassTile = { bookingId: string; place: string | null; offer: PassOfferDto }
type CoveredBooking = { bookingId: string; place: string; passName: string; uses: number }

type DeskPassOptions = {
  items: readonly DeskDueItemDto[]
  // Something moved between the pass and the booking: what is due, the panels, the calendar and the customer.
  onChanged: (bookingId: string) => void
}

// G-V10: a pass per booking, from the booking's own options. A tap draws the uses at once, not at "Přijmout", so the
// booking leaves what is due and stands under "Permanentkou" with its way back for as long as the dialog is open.
export const useDeskPassTiles = ({ items, onChanged }: DeskPassOptions) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const [covered, setCovered] = useState<readonly CoveredBooking[]>([])
  const [refused, setRefused] = useState(false)
  const apply = useReceptionBookingsApplyPass()
  const giveBack = useReceptionBookingsReturnPass()
  const charges = items.filter((item) => item.kind !== 'fee')
  const { reservations, passes } = useCentreModules()
  // An old debt can name a booking after Rezervace went off: the pass routes need both modules.
  const bookingIds =
    reservations && passes
      ? [...new Set(charges.flatMap((item) => (item.bookingId === null ? [] : [item.bookingId])))]
      : []
  const options = useQueries({
    queries: bookingIds.map((bookingId) => getReceptionBookingsPassOptionsQueryOptions(bookingId)),
  })
  const tiles: PassTile[] = bookingIds.flatMap((bookingId, index) =>
    (options[index]?.data ?? []).map((offer) => ({
      bookingId,
      offer,
      place: charges.find((item) => item.bookingId === bookingId)?.resourceName ?? null,
    })),
  )
  const reread = () => {
    for (const bookingId of new Set([...bookingIds, ...covered.map((row) => row.bookingId)]))
      void queryClient.invalidateQueries({ queryKey: getReceptionBookingsPassOptionsQueryKey(bookingId) })
  }
  return {
    tiles,
    covered,
    refused,
    busy: apply.isPending || giveBack.isPending,
    applying: ({ bookingId, offer }: PassTile) =>
      apply.isPending && apply.variables.bookingId === bookingId && apply.variables.data.passId === offer.passId,
    returning: (bookingId: string) => giveBack.isPending && giveBack.variables.bookingId === bookingId,
    applyTile: ({ bookingId, offer }: PassTile) => {
      if (apply.isPending) return
      setRefused(false)
      apply.mutate(
        { bookingId, data: { passId: offer.passId, expectedUses: offer.usesNeeded } },
        {
          onSuccess: (booking) => {
            const passName = booking.passUse?.passName ?? offer.name
            const uses = booking.passUse?.uses ?? offer.usesNeeded
            setCovered((rows) => [...rows, { bookingId, place: booking.resource.name, passName, uses }])
            onChanged(bookingId)
            reread()
          },
          onError: (error) => {
            if (apiErrorCode(error) === 'PASS_NOT_APPLICABLE') setRefused(true)
            else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            reread()
          },
        },
      )
    },
    returnUses: (bookingId: string) => {
      if (giveBack.isPending) return
      giveBack.mutate(
        { bookingId },
        {
          onSuccess: () => {
            setCovered((rows) => rows.filter((row) => row.bookingId !== bookingId))
            onChanged(bookingId)
            reread()
          },
          onError: (error) => {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            onChanged(bookingId)
          },
        },
      )
    },
  }
}

export type DeskPassTiles = ReturnType<typeof useDeskPassTiles>
