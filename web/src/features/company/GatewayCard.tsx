import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { CardIcon, EditIcon } from 'src/components/icons/icons'
import { PaperButton } from 'src/components/PaperButton'
import { ReadRow } from 'src/components/ReadRow'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { GatewayActions, GatewayHead, Muted } from './CompanyView.styles'
import { CredentialsDialog } from './CredentialsDialog'
import { DisconnectGatewayDialog } from './DisconnectGatewayDialog'
import { GatewayModeRow } from './GatewayModeRow'

import type { PaymentGatewayDto } from 'src/api/model'

type GatewayCardProps = { gateway: PaymentGatewayDto; companyComplete: boolean }

// "Platební brána Comgate" (G-P7): the mask, the mode and the date the secret changed, never the secret. Nothing here
// claims a live account unless the account is live.
export const GatewayCard = ({ gateway, companyComplete }: GatewayCardProps) => {
  const { t, i18n } = useTranslation()
  const { timezone, trial } = useCentre()
  const [dialog, setDialog] = useState<'credentials' | 'disconnect' | null>(null)
  // The dialogs are mounted for their exit; each opening starts with empty fields.
  const opening = useRef(0)
  const open = (next: 'credentials' | 'disconnect') => {
    opening.current += 1
    setDialog(next)
  }
  const close = () => {
    setDialog(null)
  }
  const { account } = gateway

  return (
    <StackCard component="section" aria-label={t('company.gateway.title')}>
      <GatewayHead>
        <CardIcon />
        <Typography variant="h2">{t('company.gateway.title')}</Typography>
        {account === null ? (
          <StatusBadge tone="neutral">{t('company.gateway.disconnected')}</StatusBadge>
        ) : account.testMode ? (
          <StatusBadge tone="pending">{t('company.gateway.testMode')}</StatusBadge>
        ) : (
          <StatusBadge tone="accent">{t('company.gateway.liveMode')}</StatusBadge>
        )}
      </GatewayHead>
      {account === null ? (
        <>
          <Muted>{t('company.gateway.noGateway')}</Muted>
          {!companyComplete && (
            <Typography variant="caption" component="p">
              {t('company.gateway.afterCompany')}
            </Typography>
          )}
          <div>
            <PaperButton
              size="small"
              disabled={!companyComplete}
              onClick={() => {
                open('credentials')
              }}
            >
              {t('company.gateway.connect')}
            </PaperButton>
          </div>
        </>
      ) : (
        <>
          <div>
            <ReadRow>
              <Muted>{t('company.gateway.merchantId')}</Muted>
              <Typography variant="subtitle1" component="span">
                {account.merchantIdMasked}
              </Typography>
            </ReadRow>
            <ReadRow>
              <Muted>{t('company.gateway.secret')}</Muted>
              <span>
                {t('company.gateway.secretChanged', {
                  date: formatCalendarDate(account.secretChangedAt, timezone, i18n.language),
                })}
              </span>
            </ReadRow>
          </div>
          {trial === null && <GatewayModeRow testMode={account.testMode} liveAllowed={gateway.liveAllowed} />}
          <GatewayActions>
            <PaperButton
              size="small"
              startIcon={<EditIcon />}
              onClick={() => {
                open('credentials')
              }}
            >
              {t('company.gateway.changeKeys')}
            </PaperButton>
            <DangerTextButton
              variant="text"
              size="small"
              onClick={() => {
                open('disconnect')
              }}
            >
              {t('company.gateway.disconnect')}
            </DangerTextButton>
          </GatewayActions>
        </>
      )}
      <CredentialsDialog
        key={`credentials-${String(opening.current)}`}
        open={dialog === 'credentials'}
        connected={account !== null}
        onClose={close}
      />
      <DisconnectGatewayDialog open={dialog === 'disconnect'} onClose={close} />
    </StackCard>
  )
}
