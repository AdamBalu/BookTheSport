import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useSiteLookCheck } from 'src/api/endpoints/site/site'

import type { LookCheckDto, LookColoursDto, SchemePalettesDto } from 'src/api/model'

const LOOK_CHECK_DEBOUNCE_MS = 250

type ValidCheck = LookCheckDto & { palette: SchemePalettesDto }

const isValid = (check: LookCheckDto): check is ValidCheck => check.palette !== null

// The live contrast check: debounced, only the answer for the colours on screen counts, and the preview keeps the
// last readable palette while a colour is rejected (design §9).
export const useLookCheck = (initial: LookCheckDto, fallbackPalette: SchemePalettesDto) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { mutate } = useSiteLookCheck()
  const [latest, setLatest] = useState(initial)
  const [valid, setValid] = useState<ValidCheck>(isValid(initial) ? initial : { ...initial, palette: fallbackPalette })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const wanted = useRef<LookColoursDto>({ accent: initial.accent.value, secondary: initial.secondary.value })

  useEffect(
    () => () => {
      clearTimeout(timer.current)
    },
    [],
  )

  const check = (colours: LookColoursDto) => {
    wanted.current = colours
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      mutate(
        { data: colours },
        {
          onSuccess: (result) => {
            const current = wanted.current
            if (result.accent.value !== current.accent || result.secondary.value !== current.secondary) return
            setLatest(result)
            if (isValid(result)) setValid(result)
          },
          onError: () => enqueueSnackbar(t('look.checkFailed'), { variant: 'error' }),
        },
      )
    }, LOOK_CHECK_DEBOUNCE_MS)
  }

  return { latest, valid, check }
}
