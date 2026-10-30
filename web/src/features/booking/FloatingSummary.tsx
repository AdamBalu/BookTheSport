import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { ChevronDownIcon } from 'src/components/icons/icons'
import { useElementSize } from 'src/components/useElementSize'

import { Expanded, Floating, FloatSpacer, HideButton, Pill, PillButton } from './SelectionSummary.styles'

import type { ReactNode } from 'react'

const { calendar } = mockupTokens
const SHORT = `(max-height: ${px(calendar.shortViewport - 1)})`

type FloatingSummaryProps = { children: ReactNode; count: number; selectionKey: string; foldOnChange?: boolean }

// The desktop's summary (owner 2026-10-30): after the picker in the DOM, fixed bottom right, a polite live region;
// "Vyberte volný čas" until something is chosen, then the summary card. The page keeps room for it under the content,
// so every cell can scroll clear of it. It folds to a pill with its toggle; in the calendar on a short screen (under
// 820 px) it folds by itself whenever a tap changes the selection, so the grid stays free to tap.
export const FloatingSummary = ({ children, count, selectionKey, foldOnChange = false }: FloatingSummaryProps) => {
  const { t } = useTranslation()
  const short = useMediaQuery(SHORT, { noSsr: true })
  const { height, ref } = useElementSize()
  const [fold, setFold] = useState({ collapsed: false, key: selectionKey })
  if (fold.key !== selectionKey) setFold({ collapsed: foldOnChange && short, key: selectionKey })
  const toggle = (collapsed: boolean) => {
    setFold({ collapsed, key: selectionKey })
  }
  return (
    <>
      <FloatSpacer aria-hidden style={{ height: height + calendar.floatBottom }} />
      <Floating ref={ref} aria-live="polite">
        {!children ? (
          <Pill>{t('booking.summary.pickPill')}</Pill>
        ) : fold.collapsed ? (
          <PillButton
            onClick={() => {
              toggle(false)
            }}
          >
            {t('booking.summary.collapsedPill', { courts: t('booking.summary.courts', { count }) })}
          </PillButton>
        ) : (
          <Expanded>
            {children}
            <HideButton
              aria-label={t('booking.summary.hide')}
              onClick={() => {
                toggle(true)
              }}
            >
              <ChevronDownIcon />
            </HideButton>
          </Expanded>
        )}
      </Floating>
    </>
  )
}
