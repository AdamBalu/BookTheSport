import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCheckInLookup as useLookupMutation } from 'src/api/endpoints/check-in/check-in'
import { checkInLookupBodyQrRegExp } from 'src/api/zod/check-in/check-in.zod'
import { apiErrorCode, apiErrorStatus, errorMessageKey } from 'src/utils/apiError'

import type { CheckInVia, CheckInViewDto } from 'src/api/model'

export type CheckInTarget = { qr: string } | { bookingId: string }

type CheckInNote = 'changed' | 'undone' | null

export type ShownCheckIn = {
  view: CheckInViewDto
  // How the shown booking was opened: an undo or a re-read keeps its badge (D5).
  via: CheckInVia
  note: CheckInNote
  // A student was re-verified from this result (G-K5).
  renewed: boolean
  // Checked in from this result, not found checked in by a scan (G-K7, G-K8).
  acted: boolean
}

export type CheckInResult = { kind: 'idle' | 'loading' | 'unknown' | 'off' } | ({ kind: 'view' } & ShownCheckIn)

type LookupOptions = { onOpened?: (bookingId: string) => void; onCleared?: () => void }

// What the panel shows, whichever opened it. Only the latest request may change it: each one takes a ticket, and an
// answer whose ticket has been passed by a newer scan or a write is dropped, so a slow answer can never bring back a
// booking the desk has already moved on from. The same code on a booking that is on screen re-reads it in place.
export const useCheckInLookup = ({ onOpened, onCleared }: LookupOptions = {}) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const mutation = useLookupMutation()
  const [result, setResult] = useState<CheckInResult>({ kind: 'idle' })
  const ticket = useRef(0)
  const writing = useRef(false)
  const shownCode = useRef<string | null>(null)

  const next = () => {
    ticket.current += 1
    return ticket.current
  }

  const show = (fields: { view: CheckInViewDto } & Partial<ShownCheckIn>) => {
    setResult((current) => ({
      kind: 'view',
      via: fields.via ?? (current.kind === 'view' ? current.via : fields.view.via),
      note: fields.note ?? null,
      renewed:
        fields.renewed ??
        (current.kind === 'view' && current.view.bookingId === fields.view.bookingId && current.renewed),
      acted:
        fields.acted ?? (current.kind === 'view' && current.view.bookingId === fields.view.bookingId && current.acted),
      view: fields.view,
    }))
  }

  const clear = () => {
    next()
    shownCode.current = null
    setResult({ kind: 'idle' })
    onCleared?.()
  }

  const off = () => {
    next()
    setResult({ kind: 'off' })
  }

  // A re-read of what is on screen: nothing disappears meanwhile, and a failed one leaves it as it was.
  const reload = (target: CheckInTarget, fields: Partial<Pick<ShownCheckIn, 'note' | 'renewed'>> = {}) => {
    const mine = next()
    mutation.mutate(
      { data: target },
      {
        onSuccess: (view) => {
          if (mine === ticket.current) show({ view, note: fields.note ?? null, renewed: fields.renewed })
        },
        onError: (error) => {
          if (mine === ticket.current && apiErrorCode(error) === 'CHECK_IN_OFF') off()
        },
      },
    )
  }

  const open = (target: CheckInTarget) => {
    const code = 'qr' in target ? target.qr : null
    if (code !== null && code === shownCode.current && result.kind === 'view') {
      if (!writing.current) reload(target, { note: result.note })
      return
    }
    const mine = next()
    shownCode.current = code
    if (code !== null && !checkInLookupBodyQrRegExp.test(code)) {
      setResult({ kind: 'unknown' })
      onCleared?.()
      return
    }
    setResult({ kind: 'loading' })
    mutation.mutate(
      { data: target },
      {
        onSuccess: (view) => {
          if (mine !== ticket.current) return
          show({ view, via: view.via, renewed: false, acted: false })
          onOpened?.(view.bookingId)
        },
        onError: (error) => {
          if (mine !== ticket.current) return
          if (apiErrorCode(error) === 'CHECK_IN_OFF') {
            off()
            return
          }
          shownCode.current = null
          if (code !== null && apiErrorStatus(error) === 404) {
            setResult({ kind: 'unknown' })
            onCleared?.()
            return
          }
          setResult({ kind: 'idle' })
          onCleared?.()
          enqueueSnackbar(t(errorMessageKey(error, 'checkIn.panel.lookupFailed')), {
            variant: 'error',
            preventDuplicate: true,
          })
        },
      },
    )
  }

  return {
    result,
    open,
    reload,
    clear,
    off,
    // A write starts: it passes every read still under way, and a held code does not re-read until it has finished.
    beginWrite: () => {
      writing.current = true
      return next()
    },
    endWrite: () => {
      writing.current = false
    },
    isCurrent: (mine: number) => mine === ticket.current,
    show,
    // An answered write made outside the ticketed flow (the undo's dialog): it passes every read under way.
    replace: (fields: { view: CheckInViewDto } & Partial<ShownCheckIn>) => {
      next()
      show(fields)
    },
  }
}

export type CheckInLookup = ReturnType<typeof useCheckInLookup>
