import { useTranslation } from 'react-i18next'
import { Button, Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { SkeletonStack } from './NewBookingDialog.styles'

const { space } = mockupTokens

type NewBookingSkeletonProps = { failed: boolean; onRetry: () => void }

// While the activity and the day load (the calendar beneath usually has them): the slot card, the length and the
// customer field as blocks; a failed read says so with "Zkusit znovu".
export const NewBookingSkeleton = ({ failed, onRetry }: NewBookingSkeletonProps) => {
  const { t } = useTranslation()
  if (failed)
    return (
      <Notice tone="caution" role="alert">
        <AlertIcon />
        <Typography variant="body1">{t('receptionBooking.new.loadFailed')}</Typography>
        <Button variant="text" size="small" onClick={onRetry}>
          {t('receptionBooking.new.retry')}
        </Button>
      </Notice>
    )
  return (
    <SkeletonStack aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="rounded" height={space.listItemHeight + tokens.space.cardPadding} />
      <Skeleton variant="text" width="20%" />
      <Skeleton variant="rounded" height={space.controlHeight} />
      <Skeleton variant="text" width="20%" />
      <Skeleton variant="rounded" height={space.controlHeight} />
    </SkeletonStack>
  )
}
