import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { CardPaperButton } from 'src/components/PaperButton'
import { QrCode } from 'src/components/QrCode'

import { CodeCard, CodeTitle, EnlargeButton, EnlargedCode } from './EntryCodeCard.styles'
import { EntryCodeSkeleton } from './EntryCodeSkeleton'
import { useEntryCode, useEntryCodeShown } from './useEntryCode'

const Title = () => {
  const { t } = useTranslation()
  return (
    <CodeTitle>
      <Typography variant="h2">{t('entries.code.title')}</Typography>
    </CodeTitle>
  )
}

const Caption = () => {
  const { t } = useTranslation()
  return (
    <Typography variant="caption" component="p">
      {t('entries.code.caption')}
    </Typography>
  )
}

// screen-account-passes with Rezervace off (G-CM7): the customer's one code at this centre, above what they hold. Dark on
// white in both themes, as the desk's camera reads it off a phone. Tapping enlarges it.
export const EntryCodeCard = () => {
  const { t } = useTranslation()
  const shown = useEntryCodeShown()
  const code = useEntryCode(shown)
  const [enlarged, setEnlarged] = useState(false)
  if (!shown) return null
  if (code.isPending) return <EntryCodeSkeleton />
  if (code.isError)
    return (
      <CodeCard>
        <Title />
        <Typography variant="caption" component="p" role="alert">
          {t('entries.code.loadError')}
        </Typography>
        <CardPaperButton
          size="small"
          loading={code.isFetching}
          onClick={() => {
            void code.refetch()
          }}
        >
          {t('entries.code.retry')}
        </CardPaperButton>
      </CodeCard>
    )
  return (
    <CodeCard>
      <Title />
      <EnlargeButton
        aria-label={t('entries.code.enlarge')}
        onClick={() => {
          setEnlarged(true)
        }}
      >
        <QrCode value={code.data.token} scanLight />
      </EnlargeButton>
      <Caption />
      <AppDialog
        open={enlarged}
        onClose={() => {
          setEnlarged(false)
        }}
        title={t('entries.code.title')}
        onSubmit={(event) => {
          event.preventDefault()
        }}
        submitLabel={t('common.action.close')}
        noSubmit
        noCancel
        submitting={false}
        sheetOnPhone
      >
        <EnlargedCode>
          <QrCode value={code.data.token} size={mockupTokens.checkout.qrLarge} scanLight />
          <Caption />
        </EnlargedCode>
      </AppDialog>
    </CodeCard>
  )
}
