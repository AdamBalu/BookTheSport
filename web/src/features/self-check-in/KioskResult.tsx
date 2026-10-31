import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { AlertIcon, CheckIcon, ClockIcon, InfoIcon, LockIcon } from 'src/components/icons/icons'
import { StateIcon } from 'src/components/StateIcon'
import { formatWindow } from 'src/utils/bookingFormat'
import { formatMinute, wallClock } from 'src/utils/localTime'

import { KioskMessage } from './KioskMessage'
import { MessageCard, ResultEnter, ResultLine, SuccessMark } from './SelfCheckInView.styles'

import type { KioskResultOutcome } from './kioskOutcome'
import type { SelfCheckInResultDto } from 'src/api/model'

const Caption = ({ children }: { children: string }) => (
  <Typography variant="caption" component="p">
    {children}
  </Typography>
)

// The first name as stored (Czech vocatives cannot be derived reliably), then the activity, the courts and the time.
const Who = ({ result }: { result: SelfCheckInResultDto }) => (
  <>
    <Typography variant="h2" component="p">
      {result.firstName}
    </Typography>
    <ResultLine>
      {[result.activityName, result.resourceNames.join(', '), formatWindow(result.startMinute, result.endMinute)].join(
        ' · ',
      )}
    </ResultLine>
  </>
)

const Done = ({ result }: { result: SelfCheckInResultDto }) => {
  const { t } = useTranslation()
  return result.outcome === 'checked_in' ? (
    <MessageCard tone="success" role="status">
      <SuccessMark>
        <CheckIcon />
      </SuccessMark>
      <Typography variant="h1">{t('selfCheckIn.result.welcome')}</Typography>
      <Who result={result} />
    </MessageCard>
  ) : (
    <KioskMessage icon={<CheckIcon />} title={t('selfCheckIn.result.already')}>
      <Who result={result} />
    </KioskMessage>
  )
}

// G-K18, G-K19: what the customer reads after a scan; nothing names why the desk is needed.
export const KioskResult = ({ outcome }: { outcome: KioskResultOutcome }) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const view = () => {
    switch (outcome.kind) {
      case 'done':
        return <Done result={outcome.result} />
      case 'desk':
        return (
          <MessageCard tone="warning" role="status">
            <StateIcon warn>
              <InfoIcon />
            </StateIcon>
            <Typography variant="h1">{t('selfCheckIn.result.desk')}</Typography>
          </MessageCard>
        )
      case 'tooEarly':
        return (
          <KioskMessage
            icon={<ClockIcon />}
            title={t('selfCheckIn.result.tooEarly', {
              time: formatMinute(wallClock(outcome.opensAt, timezone).minute),
            })}
          >
            <Caption>{t('selfCheckIn.result.tooEarlyNote')}</Caption>
          </KioskMessage>
        )
      case 'ended':
        return (
          <KioskMessage icon={<ClockIcon />} title={t('selfCheckIn.result.ended')}>
            <Caption>{t('selfCheckIn.result.endedNote')}</Caption>
          </KioskMessage>
        )
      case 'unknown':
        return (
          <KioskMessage warn icon={<AlertIcon />} title={t('selfCheckIn.result.unknown')}>
            <Caption>{t('selfCheckIn.result.unknownNote')}</Caption>
          </KioskMessage>
        )
      case 'failed':
        return (
          <KioskMessage warn icon={<AlertIcon />} title={t('selfCheckIn.result.failed')}>
            <Caption>{t('selfCheckIn.result.failedNote')}</Caption>
          </KioskMessage>
        )
      case 'off':
        return (
          <KioskMessage icon={<LockIcon />} title={t('selfCheckIn.off.title')}>
            <Typography component="p">{t('selfCheckIn.off.body')}</Typography>
          </KioskMessage>
        )
    }
  }
  return <ResultEnter>{view()}</ResultEnter>
}
