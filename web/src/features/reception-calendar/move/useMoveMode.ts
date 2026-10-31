import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useReceptionBookingsMovePreview } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { motion } from 'src/app/motion'
import { usePanelRefresh } from 'src/components/booking-fees/usePanelRefresh'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { formatMinute } from 'src/utils/localTime'

import type { GridMove, MoveBounce, MoveTarget, MovingBooking } from './moveMode.types'
import type { MovePreviewDto } from 'src/api/model'

// Move mode (G-R20, BKG-8): "Přesunout" or a drag starts it, the grid tints where the booking fits, a target asks the
// api for the price difference and opens the confirm. Days and the activity's courts can change meanwhile; a target
// just taken springs back and the mode stays on, so another one can be picked. Esc or "Zrušit přesun" ends it.
export const useMoveMode = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { reload } = usePanelRefresh()
  const previewing = useReceptionBookingsMovePreview()
  const [moving, setMoving] = useState<MovingBooking | null>(null)
  const [target, setTarget] = useState<MoveTarget | null>(null)
  const [bounce, setBounce] = useState<MoveBounce | null>(null)
  const [preview, setPreview] = useState<MovePreviewDto | null>(null)

  const end = () => {
    setMoving(null)
    setTarget(null)
    setPreview(null)
    setBounce(null)
  }

  const bounceFrom = (from: MoveBounce) => {
    setBounce(from)
    setTimeout(() => {
      setBounce(null)
    }, motion.enter)
  }

  // The dialog's "Zpět", or a target the booking cannot take after all: back to picking.
  const back = () => {
    if (target) bounceFrom(target)
    setTarget(null)
    setPreview(null)
  }

  const taken = (where: MoveTarget) => {
    if (moving) reload(moving.id)
    enqueueSnackbar(
      t('receptionBooking.new.takenToast', { resource: where.resourceName, time: formatMinute(where.startMinute) }),
      { variant: 'error' },
    )
    bounceFrom(where)
    setTarget(null)
    setPreview(null)
  }

  const askPreview = (where: MoveTarget, shown: MovingBooking) => {
    setTarget(where)
    previewing.mutate(
      {
        bookingId: shown.id,
        data: {
          resourceId: where.resourceId,
          startsAt: where.startsAt,
          minutes: shown.endMinute - shown.startMinute,
        },
      },
      {
        onSuccess: (answer) => {
          if (!answer.allowed) {
            enqueueSnackbar(t('errors.BOOKING_NOT_MOVABLE'), { variant: 'error' })
            reload(shown.id)
            end()
          } else if (answer.slotFree) setPreview(answer)
          else taken(where)
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'SLOT_TAKEN') {
            taken(where)
            return
          }
          // The shared copy of this code speaks to a customer online.
          const message = code === 'SLOT_UNAVAILABLE' ? 'receptionBooking.new.unavailableToast' : errorMessageKey(error)
          enqueueSnackbar(t(message), { variant: 'error' })
          reload(shown.id)
          bounceFrom(where)
          setTarget(null)
          setPreview(null)
        },
      },
    )
  }

  const onEscape = useEffectEvent(() => {
    if (preview === null) end()
  })
  const active = moving !== null
  // Esc leaves move mode wherever the focus is (the confirm dialog handles its own).
  useEffect(() => {
    if (!active) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onEscape()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [active])

  const grid: GridMove = {
    moving,
    target,
    bounce,
    start: (next) => {
      setMoving(next)
      setTarget(null)
      setPreview(null)
    },
    pick: (where) => {
      if (moving) askPreview(where, moving)
    },
    bounceFrom,
  }

  return {
    grid,
    preview,
    end,
    back,
    taken,
    // The price changed under the open confirm: ask again, the dialog follows the new answer.
    repreview: () => {
      if (moving && target) askPreview(target, moving)
    },
  }
}
