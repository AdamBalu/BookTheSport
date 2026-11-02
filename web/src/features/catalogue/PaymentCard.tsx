import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { usePaymentGatewayGet } from 'src/api/endpoints/payment-gateway/payment-gateway'
import { useCentreModules } from 'src/centre/useCentre'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { useSaveQueue } from 'src/components/fieldSave/useSaveQueue'
import { AutosaveSwitchRow } from 'src/components/form/AutosaveSwitchRow'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'

import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto, PaymentMethod } from 'src/api/model'

const has = (methods: readonly PaymentMethod[], method: PaymentMethod) => methods.includes(method)

// G-P10, G-V12 "Platba": each switch saves by itself, unlike the sport's other settings, and changes only its own method.
// With no gateway on the centre nothing is offered online until it is connected, and the caption says so. Each save sends
// the whole list, so they run in order from what the switches say now.
export const PaymentCard = ({ activity }: { activity: ActivityDto }) => {
  const { t } = useTranslation()
  const refresh = useCatalogueRefresh()
  const update = useActivitiesUpdate()
  const { onlinePayments, credit, passes, vouchers } = useCentreModules()
  const gateway = usePaymentGatewayGet({ query: { enabled: onlinePayments } })
  const queue = useSaveQueue()
  const methods = useRef(activity.paymentMethods)
  const row = (method: PaymentMethod) => ({
    initial: has(activity.paymentMethods, method),
    describe: (error: unknown) => describeSaveError(t, error),
    save: (next: boolean) => {
      const others = methods.current.filter((other) => other !== method)
      const paymentMethods = next ? [method, ...others] : others
      methods.current = paymentMethods
      return queue(() => update.mutateAsync({ activityId: activity.id, data: { paymentMethods } })).finally(() => {
        refresh({ activityIds: [activity.id] })
      })
    },
  })

  return (
    <SectionCard title={t('catalogue.payment.title')}>
      <ListSurface>
        {onlinePayments && (
          <AutosaveSwitchRow
            label={t('catalogue.payment.online')}
            caption={(online) =>
              t(
                !online
                  ? 'catalogue.payment.atDesk'
                  : gateway.data?.account === null
                    ? 'catalogue.payment.noGateway'
                    : 'catalogue.payment.withGateway',
              )
            }
            {...row('gateway')}
          />
        )}
        {credit && (
          <AutosaveSwitchRow
            label={t('catalogue.payment.credit')}
            caption={(on) => t(on ? 'catalogue.payment.withCredit' : 'catalogue.payment.noCredit')}
            {...row('credit')}
          />
        )}
        {passes && (
          <AutosaveSwitchRow
            label={t('catalogue.payment.pass')}
            caption={t('catalogue.payment.passCaption')}
            {...row('pass')}
          />
        )}
        {vouchers && (
          <AutosaveSwitchRow
            label={t('catalogue.payment.voucher')}
            caption={t('catalogue.payment.voucherCaption')}
            {...row('voucher')}
          />
        )}
      </ListSurface>
    </SectionCard>
  )
}
