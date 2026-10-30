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
  defaultGroupId: string | undefined
  onList: (listId: string | null) => void
}

// The editor's writes as the admin meets them (G6): "Uložit koncept"; "Zveřejnit změny" checks every band has a
// default price, asks in the publish dialog, saves a dirty form and publishes; the ⋯ actions, confirmed. A failure
// is the api's copy; a broken supersede rule also marks the field it concerns. A superseding draft created on the
// way stays on screen when its publish fails.
export const useListFlow = ({ list, writes, form, dirty, validFrom, defaultGroupId, onList }: ListFlowInput) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [publishing, setPublishing] = useState(false)
  const [action, setAction] = useState<'delete' | 'archive' | null>(null)
  const [flagMissing, setFlagMissing] = useState(false)
  const [validToProblem, setValidToProblem] = useState<string | undefined>()
  const { handleSubmit, getValues } = form

  const failed = (error: unknown) => {
    const problem = supersedeProblem(error, t, i18n.language)
    if (problem?.field === 'validTo') setValidToProblem(problem.message)
    if (apiErrorCode(error) === 'PRICE_LIST_INCOMPLETE') setFlagMissing(true)
    enqueueSnackbar(problem?.message ?? t(errorMessageKey(error)), { variant: 'error' })
  }
  const save = (data: PriceListValues) => writes.save(priceListBody(data, validFrom))
  const onSave = handleSubmit(async (data) => {
    try {
      const saved = await save(data)
      enqueueSnackbar(t('priceLists.toast.saved', { name: saved.name }), { variant: 'success' })
      if (saved.id !== list.id) onList(saved.id)
    } catch (error) {
      failed(error)
    }
  })
  const askPublish = handleSubmit((data) => {
    if (!defaultGroupId || data.rows.length === 0 || incompleteRows(data, defaultGroupId).length > 0) {
      setFlagMissing(true)
      enqueueSnackbar(t('errors.PRICE_LIST_INCOMPLETE'), { variant: 'error' })
      return
    }
    setPublishing(true)
  })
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
    validToProblem,
    onSave,
    askPublish,
    publish,
    runAction,
  }
}
