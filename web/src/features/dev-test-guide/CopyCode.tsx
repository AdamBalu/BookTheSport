import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CheckIcon } from 'src/components/icons/icons'

import { CopyButton, InlineCode } from './TestGuide.styles'
import { CopyIcon } from './testGuideIcons'

export const CopyCode = ({ value }: { value: string }) => {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true)
      },
      () => {
        setCopied(false)
      },
    )
  }
  return (
    <>
      <InlineCode>{value}</InlineCode>
      <CopyButton
        size="small"
        aria-label={copied ? t('devTestGuide.copied') : t('devTestGuide.copy', { value })}
        onClick={copy}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </CopyButton>
    </>
  )
}
