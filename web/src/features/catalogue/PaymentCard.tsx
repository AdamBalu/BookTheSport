import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { usePaymentGatewayGet } from 'src/api/endpoints/payment-gateway/payment-gateway'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

import { RowText } from './ResourcesView.styles'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto, PaymentMethod } from 'src/api/model'

const GATEWAY: PaymentMethod = 'gateway'

// G-P10 "Platba online": the switch saves by itself, unlike the sport's other settings. It changes only the gateway in the
// sport's methods. With no gateway on the centre nothing is offered until it is connected, and the caption says so.
export const PaymentCard = ({ activity }: { activity: ActivityDto }) => {
  const { t } = useTranslation()
  const refresh = useCatalogueRefresh()
  const update = useActivitiesUpdate()
  const gateway = usePaymentGatewayGet()
  const toggle = useRef<HTMLInputElement>(null)
  const saved = activity.paymentMethods.includes(GATEWAY)
  const [online, setOnline] = useState(saved)
  const save = useFieldAutosave<boolean>({
    initial: saved,
    save: (next) => {
      const others = activity.paymentMethods.filter((method) => method !== GATEWAY)
      return update
        .mutateAsync({
          activityId: activity.id,
          data: { paymentMethods: next ? [GATEWAY, ...others] : others },
        })
        .finally(() => {
          refresh({ activityIds: [activity.id] })
        })
    },
    describe: (error) => describeSaveError(t, error),
  })
  const label = t('catalogue.payment.online')
  const caption = !online
    ? 'catalogue.payment.atDesk'
    : gateway.data?.account === null
      ? 'catalogue.payment.noGateway'
      : 'catalogue.payment.withGateway'

  return (
    <SectionCard title={t('catalogue.payment.title')}>
      <ListSurface>
        <ListRow>
          <RowText>
            <Typography variant="subtitle1" component="span">
              {label}
            </Typography>
            <Typography variant="caption">{t(caption)}</Typography>
          </RowText>
          <FieldSaveAnchor>
            <ToggleSwitch
              edge="end"
              checked={online}
              onChange={(_, checked) => {
                setOnline(checked)
                save.commit(checked)
              }}
              slotProps={{ input: { 'aria-label': label, ref: toggle } }}
            />
            <FieldSaveStatus
              place="label"
              status={save.status}
              onAction={() => {
                runFieldSaveAction(save.status, { retry: save.retry, fix: () => toggle.current?.focus() })
              }}
            />
          </FieldSaveAnchor>
        </ListRow>
      </ListSurface>
    </SectionCard>
  )
}
