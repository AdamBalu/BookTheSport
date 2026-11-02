import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getCustomerCardGetQueryKey } from 'src/api/endpoints/customer-desk/customer-desk'
import {
  getEntriesGetTodayQueryKey,
  useEntriesArrive,
  useEntriesTake,
  useEntriesUndo,
} from 'src/api/endpoints/entries/entries'
import { getReceptionHoldingsGetOfCustomerQueryKey } from 'src/api/endpoints/holdings/holdings'
import { entriesArriveBodyQrRegExp } from 'src/api/zod/entries/entries.zod'
import { apiErrorCode, apiErrorDetails, apiErrorStatus, errorMessageKey, isTransientError } from 'src/utils/apiError'

import { optionIds, optionKey } from './entries.format'

import type { EntryOptionDto, EntryRowDto, EntryVia, EntryViewDto } from 'src/api/model'

type EntryTarget = { qr: string } | { customerProfileId: string }

export type ShownEntry = { view: EntryViewDto; via: EntryVia; undoRefused: boolean }

type ViewResult = { kind: 'view' } & ShownEntry

type EntryResult = { kind: 'idle' | 'loading' | 'unknown' } | ViewResult

const NOT_FOUND = 404
// The option went away or someone else got there first: what can be taken now has to be asked again.
const ASK_AGAIN = new Set(['PASS_NOT_APPLICABLE', 'HOLDING_VOID', 'CONFLICT'])

// One action's clientRequestId: the same action tried again after a failure that may have reached the api keeps it, so
// the api answers the first write rather than making a second.
const useActionId = () => {
  const held = useRef<{ action: string; id: string } | null>(null)
  return {
    of: (action: string) => {
      if (held.current?.action !== action) held.current = { action, id: crypto.randomUUID() }
      return held.current.id
    },
    settle: () => {
      held.current = null
    },
    failed: (error: unknown) => {
      if (!isTransientError(error)) held.current = null
    },
  }
}

// What the desk shows, whichever way the person was found. Only the latest request may change it, as in the check-in
// lookup: each one takes a ticket, and an answer whose ticket has been passed is dropped from the panel, though what it
// wrote still refreshes the lists. Nothing here writes on its own but a scan's `arrive` and the entry of a sale.
export const useEntryDesk = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const arriveCall = useEntriesArrive()
  const takeCall = useEntriesTake()
  const undoCall = useEntriesUndo()
  const reads = useActionId()
  const takes = useActionId()
  const [result, setResult] = useState<EntryResult>({ kind: 'idle' })
  const [taking, setTaking] = useState(false)
  const [undoingId, setUndoingId] = useState<string | null>(null)
  const [selling, setSelling] = useState(false)
  const [settlingSale, setSettlingSale] = useState(false)
  const [saleOf, setSaleOf] = useState<{ id: string; name: string } | null>(null)
  const ticket = useRef(0)
  const writing = useRef(false)
  const shownCode = useRef<string | null>(null)

  const next = () => {
    ticket.current += 1
    return ticket.current
  }

  const toast = (error: unknown) => {
    enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error', preventDuplicate: true })
  }

  const refresh = (customerId: string) => {
    for (const queryKey of [
      getEntriesGetTodayQueryKey(),
      getReceptionHoldingsGetOfCustomerQueryKey(customerId),
      getCustomerCardGetQueryKey(customerId),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }

  const show = (view: EntryViewDto, via: EntryVia) => {
    setResult({ kind: 'view', view, via, undoRefused: false })
  }

  const read = async (target: EntryTarget, via: EntryVia, mine: number, inPlace = false) => {
    const clientRequestId = reads.of(JSON.stringify(target))
    try {
      const view = await arriveCall.mutateAsync({ data: { ...target, clientRequestId } })
      reads.settle()
      if (view.outcome === 'entered') refresh(view.customerProfileId)
      if (mine === ticket.current) show(view, via)
    } catch (error) {
      reads.failed(error)
      if (mine !== ticket.current) return
      if (inPlace) {
        toast(error)
        return
      }
      const unknownCode = 'qr' in target && apiErrorStatus(error) === NOT_FOUND && apiErrorCode(error) !== 'MODULE_OFF'
      if (!unknownCode) toast(error)
      shownCode.current = null
      setResult({ kind: unknownCode ? 'unknown' : 'idle' })
    }
  }

  // A read by name, which never writes, of what is on screen: nothing disappears meanwhile, and a failed one leaves it.
  const askAgain = async (customerProfileId: string, via: EntryVia, mine: number) => {
    try {
      const view = await arriveCall.mutateAsync({ data: { customerProfileId, clientRequestId: crypto.randomUUID() } })
      if (mine !== ticket.current) return null
      show(view, via)
      return view
    } catch (error) {
      if (mine === ticket.current) toast(error)
      return null
    }
  }

  const takeFrom = async (view: EntryViewDto, via: EntryVia, option: EntryOptionDto) => {
    if (writing.current) return
    writing.current = true
    setTaking(true)
    const mine = next()
    const { customerProfileId } = view
    const clientRequestId = takes.of(`${customerProfileId}|${optionKey(option)}`)
    const second = view.outcome === 'already_today' ? { allowSecond: true } : {}
    try {
      const fresh = await takeCall.mutateAsync({
        data: { customerProfileId, ...optionIds(option), ...second, via, clientRequestId },
      })
      takes.settle()
      refresh(customerProfileId)
      if (mine === ticket.current) show(fresh, via)
    } catch (error) {
      takes.failed(error)
      // Another desk took today's entry first (details: when): the panel read again says so, and a toast would only blur it.
      const enteredMeanwhile = apiErrorCode(error) === 'CONFLICT' && apiErrorDetails(error).length > 0
      if (!enteredMeanwhile || mine !== ticket.current) toast(error)
      if (enteredMeanwhile) refresh(customerProfileId)
      if (mine === ticket.current && ASK_AGAIN.has(apiErrorCode(error) ?? '')) {
        await askAgain(customerProfileId, via, mine)
      }
    } finally {
      writing.current = false
      setTaking(false)
    }
  }

  const scan = (qr: string) => {
    if (qr === shownCode.current && result.kind === 'view') {
      if (writing.current) return
      // A code still in front of the camera after "Vrátit vstup" only asks: it must not take the entry straight back.
      if (result.view.outcome === 'undone') void askAgain(result.view.customerProfileId, result.via, next())
      else void read({ qr }, 'scan', next(), true)
      return
    }
    const mine = next()
    shownCode.current = qr
    if (!entriesArriveBodyQrRegExp.test(qr)) {
      setResult({ kind: 'unknown' })
      return
    }
    setResult({ kind: 'loading' })
    void read({ qr }, 'scan', mine)
  }

  const undo = async (entry: EntryRowDto) => {
    setUndoingId(entry.id)
    const fromPanel = result.kind === 'view' && result.view.entry?.id === entry.id
    const onPanel = (change: (current: ViewResult) => ViewResult) => {
      setResult((current) =>
        current.kind === 'view' && current.view.entry?.id === entry.id ? change(current) : current,
      )
    }
    const returned = () => {
      if (!fromPanel) enqueueSnackbar(t('entries.panel.undone'), { variant: 'success' })
    }
    try {
      const fresh = await undoCall.mutateAsync({ entryId: entry.id })
      onPanel((current) => ({ ...current, view: fresh, undoRefused: false }))
      returned()
    } catch (error) {
      if (apiErrorCode(error) !== 'ENTRY_NOT_UNDOABLE') {
        toast(error)
      } else if (apiErrorDetails(error)[0] === 'undone') {
        // Another desk got there first, and what is left now isn't in this answer: the words stay, the figure goes.
        const gone = { ...entry, undoable: false, remaining: null }
        onPanel((current) => ({ ...current, view: { ...current.view, outcome: 'undone', entry: gone } }))
        returned()
      } else if (fromPanel) {
        onPanel((current) => ({ ...current, undoRefused: true }))
      } else {
        toast(error)
      }
    } finally {
      refresh(entry.customerProfileId)
      setUndoingId(null)
    }
  }

  // The person sold an entry is walking in: one thing to take is taken, anything else asks, as a pick by name does.
  const afterSale = async () => {
    if (result.kind !== 'view') return
    const { view, via } = result
    setSettlingSale(true)
    const fresh = await askAgain(view.customerProfileId, via, next())
    const only = fresh?.outcome === 'choose' && !fresh.blocked && fresh.options.length === 1 ? fresh.options[0] : null
    if (fresh && only) await takeFrom(fresh, via, only)
    setSettlingSale(false)
  }

  return {
    result,
    taking,
    undoingId,
    selling,
    settlingSale,
    saleOf,
    scan,
    pick: (customerProfileId: string) => {
      const mine = next()
      shownCode.current = null
      setResult({ kind: 'loading' })
      void read({ customerProfileId }, 'manual', mine)
    },
    take: (option: EntryOptionDto) => {
      if (result.kind === 'view') void takeFrom(result.view, result.via, option)
    },
    undo: (entry: EntryRowDto) => {
      void undo(entry)
    },
    clear: () => {
      next()
      shownCode.current = null
      setResult({ kind: 'idle' })
    },
    sell: ({ customerProfileId, firstName, lastName }: EntryViewDto) => {
      setSaleOf({ id: customerProfileId, name: `${firstName} ${lastName}` })
      setSelling(true)
    },
    closeSale: () => {
      setSelling(false)
    },
    sold: () => {
      void afterSale()
    },
  }
}

export type EntryDesk = ReturnType<typeof useEntryDesk>
