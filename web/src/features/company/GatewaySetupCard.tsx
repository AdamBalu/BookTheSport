import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { CheckIcon, CopyIcon } from 'src/components/icons/icons'
import { SectionCard } from 'src/components/SectionCard'

import { SetupRow, SetupValue } from './CompanyView.styles'

import type { PaymentGatewayDto } from 'src/api/model'

const SetupItem = ({ label, value }: { label: string; value: string }) => {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <SetupRow>
      <div>
        <Typography variant="caption" component="p">
          {label}
        </Typography>
        <SetupValue>{value}</SetupValue>
      </div>
      <IconButton
        aria-label={t(copied ? 'company.setup.copied' : 'company.setup.copy', { label })}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true)
          })
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </IconButton>
    </SetupRow>
  )
}

// "Nastavení v portálu Comgate" (G-P7): what the portal needs before the first connection, so it stays while disconnected.
export const GatewaySetupCard = ({ gateway }: { gateway: PaymentGatewayDto }) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('company.setup.title')}>
      <Typography variant="caption" component="p">
        {t('company.setup.caption')}
      </Typography>
      <div>
        <SetupItem label={t('company.setup.notifyUrl')} value={gateway.notifyUrl} />
        {gateway.serverIps.map((ip) => (
          <SetupItem key={ip} label={t('company.setup.serverIp')} value={ip} />
        ))}
      </div>
    </SectionCard>
  )
}
