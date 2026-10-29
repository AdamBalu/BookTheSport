import { useEffect, useRef, useState } from 'react'

import { useSiteLookCheck } from 'src/api/endpoints/site/site'

import { sameColours } from './look.format'

import type { LookCheckDto, LookColoursDto, SchemePalettesDto } from 'src/api/model'

const LOOK_CHECK_DEBOUNCE_MS = 250

type ValidCheck = LookCheckDto & { palette: SchemePalettesDto }

const isValid = (check: LookCheckDto): check is ValidCheck => check.palette !== null

const coloursOf = (check: LookCheckDto): LookColoursDto => ({
  accent: check.accent.value,
  secondary: check.secondary.value,
})

// The live contrast check: debounced, only the answer for the colours on screen counts, a failed check can be
// retried, and the preview keeps the last readable palette while a colour is rejected (design §9).
export const useLookCheck = (initial: LookCheckDto, fallbackPalette: SchemePalettesDto) => {
  const { mutate } = useSiteLookCheck()
  const [latest, setLatest] = useState(initial)
  const [valid, setValid] = useState<ValidCheck>(isValid(initial) ? initial : { ...initial, palette: fallbackPalette })
  const [failed, setFailed] = useState<LookColoursDto | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const wanted = useRef<LookColoursDto>(coloursOf(initial))

  useEffect(
    () => () => {
      clearTimeout(timer.current)
    },
    [],
  )

  const send = (colours: LookColoursDto) => {
    mutate(
      { data: colours },
      {
        onSuccess: (result) => {
          if (!sameColours(coloursOf(result), wanted.current)) return
          setLatest(result)
          if (isValid(result)) setValid(result)
        },
        onError: () => {
          if (sameColours(colours, wanted.current)) setFailed(colours)
        },
      },
    )
  }

  const check = (colours: LookColoursDto) => {
    wanted.current = colours
    setFailed(null)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      send(colours)
    }, LOOK_CHECK_DEBOUNCE_MS)
  }

  const retry = () => {
    if (!failed) return
    setFailed(null)
    send(failed)
  }

  return { latest, valid, failed, check, retry }
}
