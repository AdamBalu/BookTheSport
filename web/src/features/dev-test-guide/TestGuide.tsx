import { useState } from 'react'

import { useBundledTranslation } from 'src/i18n/useBundledTranslation'

import cs from './locales/cs.json'
import en from './locales/en.json'
import { LauncherButton } from './TestGuide.styles'
import { QuestionIcon } from './testGuideIcons'
import { TestGuidePanel } from './TestGuidePanel'

export const TestGuide = () => {
  const { t } = useBundledTranslation('devTestGuide', { cs, en })
  const [open, setOpen] = useState(false)
  return (
    <>
      <LauncherButton
        aria-label={t('devTestGuide.open')}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
        }}
      >
        <QuestionIcon />
      </LauncherButton>
      <TestGuidePanel
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        title={t('devTestGuide.title')}
      />
    </>
  )
}
