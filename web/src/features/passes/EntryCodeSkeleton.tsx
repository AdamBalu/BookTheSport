import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { CodeCard, CodeTitle } from './EntryCodeCard.styles'
import { useEntryCodeShown } from './useEntryCode'

// G-CM7 loading: the card as it will stand, with a square of the code's size.
export const EntryCodeSkeleton = () => {
  const { t } = useTranslation()
  const shown = useEntryCodeShown()
  if (!shown) return null
  return (
    <CodeCard role="status" aria-busy="true" aria-label={t('entries.code.loading')}>
      <CodeTitle>
        <Typography variant="h2" component="p">
          {t('entries.code.title')}
        </Typography>
      </CodeTitle>
      <Skeleton variant="rounded" width={mockupTokens.checkout.qr} height={mockupTokens.checkout.qr} />
      <Typography variant="caption" component="p">
        {t('entries.code.caption')}
      </Typography>
    </CodeCard>
  )
}
