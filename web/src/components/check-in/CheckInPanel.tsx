import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AlertIcon, QrIcon, ScanIcon } from 'src/components/icons/icons'
import { StateIcon } from 'src/components/StateIcon'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { HiddenText } from 'src/components/visuallyHidden'

import { PanelBody, PanelEmpty, Stack, Who } from './CheckInPanel.styles'
import { CheckInResultView } from './CheckInResultView'

import type { CheckInLookup } from './useCheckInLookup'

const { checkIn: ck } = mockupTokens

type CheckInPanelProps = {
  lookup: CheckInLookup
  // The confirm beat of "Odbavit" has played and no card remainder is left to read (the bottom sheet closes).
  onDone?: () => void
}

const ResultSkeleton = () => {
  const { t } = useTranslation()
  return (
    <PanelBody>
      <HiddenText role="status">{t('checkIn.panel.loading')}</HiddenText>
      <Skeleton variant="rounded" width={ck.skeletonBadge} height={mockupTokens.space.badgeHeight} aria-hidden />
      <Who aria-hidden>
        <Skeleton variant="circular" width={ck.avatar} height={ck.avatar} />
        <div className="grow">
          <Skeleton variant="text" width={ck.skeletonName} />
          <Skeleton variant="text" width={ck.skeletonLine} />
          <Skeleton variant="text" width={ck.skeletonLine} />
        </div>
      </Who>
      <Stack aria-hidden>
        <Skeleton variant="text" width={ck.skeletonLine} />
        <Skeleton variant="rounded" height={ck.actionHeight} />
      </Stack>
      <Skeleton variant="rounded" height={ck.actionHeight} aria-hidden />
    </PanelBody>
  )
}

// The shared result (CHK-2, CHK-3): before anything is picked, while it loads, a code that is not this centre's, the
// off state, or the booking. While a lookup is under way nothing of the previous booking stays on screen, so "Odbavit"
// can only ever act on the booking it names.
export const CheckInPanel = ({ lookup, onDone }: CheckInPanelProps) => {
  const { t } = useTranslation()
  const { result } = lookup
  const { showLoader } = useLoaderVisibility(result.kind === 'loading')
  if (showLoader) return <ResultSkeleton />
  if (result.kind === 'view')
    return <CheckInResultView key={result.view.bookingId} shown={result} lookup={lookup} onDone={onDone} />
  if (result.kind === 'loading') return <PanelBody aria-busy="true" />
  if (result.kind === 'unknown')
    return (
      <PanelEmpty paddingY={ck.refusalPaddingY} role="alert">
        <StateIcon warn>
          <AlertIcon />
        </StateIcon>
        <Typography variant="subtitle1">{t('checkIn.unknown.title')}</Typography>
        <Typography variant="caption" component="p">
          {t('checkIn.unknown.body')}
        </Typography>
      </PanelEmpty>
    )
  if (result.kind === 'off')
    return (
      <PanelEmpty paddingY={ck.refusalPaddingY}>
        <StateIcon>
          <ScanIcon />
        </StateIcon>
        <Typography variant="subtitle1">{t('checkIn.off.title')}</Typography>
      </PanelEmpty>
    )
  return (
    <PanelEmpty paddingY={ck.emptyPaddingY}>
      <StateIcon>
        <QrIcon />
      </StateIcon>
      <Typography variant="subtitle1">{t('checkIn.panel.idle')}</Typography>
    </PanelEmpty>
  )
}
