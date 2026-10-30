import { useTranslation } from 'react-i18next'

import { Floating, Pill } from './SelectionSummary.styles'

import type { ReactNode } from 'react'

// The desktop's summary (owner 2026-10-30): after the picker in the DOM, fixed bottom right; "Vyberte volný čas" until
// something is chosen, then the summary card. A polite live region, so the change is heard.
export const FloatingSummary = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  return <Floating aria-live="polite">{children ?? <Pill>{t('booking.summary.pickPill')}</Pill>}</Floating>
}
