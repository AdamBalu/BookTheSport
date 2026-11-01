import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { FLOAT_ROOM } from 'src/components/floatingRoom'
import { ChevronUpIcon, MinusIcon } from 'src/components/icons/icons'
import { useElementSize } from 'src/components/useElementSize'

import {
  Expanded,
  FloatContent,
  Floating,
  FloatSpacer,
  FloatSurface,
  HideButton,
  Pill,
  PillButton,
} from './SelectionSummary.styles'

import type { ReactNode } from 'react'

const { calendar } = mockupTokens
const SHORT = `(max-height: ${px(calendar.shortViewport - 1)})`

type FloatingSummaryProps = { children: ReactNode; count: number; selectionKey: string; foldOnChange?: boolean }

// The desktop's summary in both modes (owner 2026-10-31): after the picker in the DOM, fixed at the bottom centre, a
// polite live region; "Vyberte volný čas" until something is chosen, then the wide, low bar. The page keeps room for it
// under the content, so every cell can scroll clear of it. It folds to a pill with its minimise; in the calendar on a
// short screen (under 820 px) it folds by itself whenever a tap changes the selection, so the grid stays free to tap.
export const FloatingSummary = ({ children, count, selectionKey, foldOnChange = false }: FloatingSummaryProps) => {
  const { t } = useTranslation()
  const short = useMediaQuery(SHORT, { noSsr: true })
  const { width, height, ref } = useElementSize()
  const [fold, setFold] = useState({ collapsed: false, key: selectionKey })
  if (fold.key !== selectionKey) setFold({ collapsed: foldOnChange && short, key: selectionKey })
  const toggle = (collapsed: boolean) => {
    setFold({ collapsed, key: selectionKey })
  }
  return (
    <>
      <FloatSpacer
        aria-hidden
        style={{ height: `max(0px, ${px(height + calendar.floatBottom)} - var(${FLOAT_ROOM}, 0px))` }}
      />
      <Floating data-floats aria-live="polite">
        <FloatSurface style={height > 0 ? { width, height } : undefined}>
          <FloatContent ref={ref}>
            {!children ? (
              <Pill>{t('booking.summary.pickPill')}</Pill>
            ) : fold.collapsed ? (
              <PillButton
                onClick={() => {
                  toggle(false)
                }}
              >
                {t('booking.summary.collapsedPill', { courts: t('booking.summary.courts', { count }) })}
                <ChevronUpIcon />
              </PillButton>
            ) : (
              <Expanded>
                {children}
                <Tooltip title={t('booking.summary.hide')} placement="top">
                  <HideButton
                    aria-label={t('booking.summary.hide')}
                    onClick={() => {
                      toggle(true)
                    }}
                  >
                    <MinusIcon />
                  </HideButton>
                </Tooltip>
              </Expanded>
            )}
          </FloatContent>
        </FloatSurface>
      </Floating>
    </>
  )
}
