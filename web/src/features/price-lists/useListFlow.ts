import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { incompleteRows, priceListBody, type PriceListValues } from './priceList.schema'
import { supersedeProblem } from './priceLists.errors'

import type { usePriceListWrites } from './usePriceListWrites'
import type { UseFormGetValues, UseFormHandleSubmit } from 'react-hook-form'
import type { PriceListDto } from 'src/api/model'

type ListFlowInput = {
  list: PriceListDto
  writes: ReturnType<typeof usePriceListWrites>
  form: { handleSubmit: UseFormHandleSubmit<PriceListValues>; getValues: UseFormGetValues<PriceListValues> }
  dirty: boolean
  validFrom: string
  // A superseding draft (saved or on screen) starts today at the earliest (409 PRICE_LIST_PAST otherwise).
  earliestValidFrom: string | null
  defaultGroupId: string | undefined
  onList: (listId: string | null) => void
}

export type ListProblems = Partial<Record<'validFrom' | 'validTo' | 'filter', string>>

// The editor's writes as the admin meets them (G6): "Uložit koncept"; "Zveřejnit změny" checks every band has a
// default price, asks in the publish dialog, saves a dirty form and publishes; the ⋯ actions, confirmed. A failure
// is the api's copy; a broken date or supersede rule also marks the field it concerns (until that field changes).
// A superseding draft created on the way stays on screen when its publish fails.
export const useListFlow = (input: ListFlowInput) => {
  const { list, writes, form, dirty, validFrom, earliestValidFrom, defaultGroupId, onList } = input
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [publishing, setPublishing] = useState(false)
  const [action, setAction] = useState<'delete' | 'archive' | null>(null)
  const [flagMissing, setFlagMissing] = useState(false)
  const [problems, setProblems] = useState<ListProblems>({})
  const { handleSubmit, getValues } = form

  const clearProblem = (field: keyof ListProblems) => {
    setProblems((current) => ({ ...current, [field]: undefined }))
  }
  const failed = (error: unknown) => {
    const problem = supersedeProblem(error, t, i18n.language)
    const code = apiErrorCode(error)
    if (problem) setProblems((current) => ({ ...current, [problem.field]: problem.message }))
    if (code === 'PRICE_LIST_PAST') setProblems((current) => ({ ...current, validFrom: t('errors.PRICE_LIST_PAST') }))
    if (code === 'PRICE_LIST_INCOMPLETE') setFlagMissing(true)
    enqueueSnackbar(problem?.message ?? t(errorMessageKey(error)), { variant: 'error' })
  }
  // The dates the form schema cannot see: the effective "Platí od" of a superseding draft, and "Platí do" after it.
  const datesValid = (data: PriceListValues) => {
    const next: ListProblems = {}
    if (earliestValidFrom !== null && validFrom < earliestValidFrom)
      next.validFrom = t('priceLists.problem.validFromPast')
    if (data.validTo !== '' && data.validTo < validFrom) next.validTo = t('priceLists.header.validToBeforeFrom')
    if (next.validFrom === undefined && next.validTo === undefined) return true
    setProblems((current) => ({ ...current, ...next }))
    enqueueSnackbar(next.validFrom ?? next.validTo, { variant: 'error' })
    return false
  }
  const invalid = () => {
    enqueueSnackbar(t('priceLists.toast.invalid'), { variant: 'error' })
  }
  const save = (data: PriceListValues) => writes.save(priceListBody(data, validFrom))
  const onSave = handleSubmit(async (data) => {
    if (!datesValid(data)) return
    try {
      const saved = await save(data)
      enqueueSnackbar(t('priceLists.toast.saved', { name: saved.name }), { variant: 'success' })
      if (saved.id !== list.id) onList(saved.id)
    } catch (error) {
      failed(error)
    }
  }, invalid)
  const askPublish = handleSubmit((data) => {
    if (!defaultGroupId || data.rows.length === 0 || incompleteRows(data, defaultGroupId).length > 0) {
      setFlagMissing(true)
      enqueueSnackbar(t('errors.PRICE_LIST_INCOMPLETE'), { variant: 'error' })
      return
    }
    if (datesValid(data)) setPublishing(true)
  }, invalid)
  const publish = async () => {
    let target = list
    try {
      if (dirty) target = await save(getValues())
      const published = await writes.publish(target.id, target.supersedesId)
      enqueueSnackbar(t('priceLists.toast.published', { name: published.name }), { variant: 'success' })
      setPublishing(false)
      if (published.id !== list.id) onList(published.id)
    } catch (error) {
      setPublishing(false)
      failed(error)
      if (target.id !== list.id) onList(target.id)
    }
  }
  const runAction = async () => {
    try {
      if (action === 'delete') {
        await writes.remove()
        enqueueSnackbar(t('priceLists.toast.deleted', { name: list.name }), { variant: 'success' })
        onList(list.supersedesId)
      } else {
        await writes.archive()
        enqueueSnackbar(t('priceLists.toast.archived', { name: list.name }), { variant: 'success' })
      }
    } catch (error) {
      failed(error)
    } finally {
      setAction(null)
    }
  }
  return {
    publishing,
    setPublishing,
    action,
    setAction,
    flagMissing,
    problems,
    clearProblem,
    onSave,
    askPublish,
    publish,
    runAction,
  }
}
