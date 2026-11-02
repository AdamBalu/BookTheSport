import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { useCentreModules } from 'src/centre/useCentre'
import { TopUpDialog } from 'src/components/credit/TopUpDialog'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { CardPaperButton } from 'src/components/PaperButton'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'

import { cardActions } from './cardActions'
import { CheckInAction } from './CheckInAction'
import { ActionBone, ActionRow } from './CustomerCardView.styles'

import type { CustomerCardDto } from 'src/api/model'

type CardActionRowProps = { card: CustomerCardDto; onSell: () => void }

// The header's action row (mockup .row.wrap of .btn.secondary); hidden while no action is visible (D2) or for support.
export const CardActionRow = ({ card, onSell }: CardActionRowProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [paying, setPaying] = useState(false)
  const [toppingUp, setToppingUp] = useState(false)
  const modules = useCentreModules()
  const readsCredit = modules.credit && !card.viewer.support
  const reading = useCustomerCreditGet(card.id, { query: { enabled: readsCredit } })
  const { data: credit } = reading
  const holding = useSkeletonHold(reading.isPending && readsCredit)
  const actions = card.viewer.support
    ? []
    : cardActions.filter((action) => action.visible(card, holding ? undefined : credit, modules))
  if (actions.length === 0) return null
  return (
    <ActionRow>
      {modules.reservations && modules.checkIn && <CheckInAction customerId={card.id} />}
      {actions.map((action) => (
        <CardPaperButton
          key={action.key}
          size="small"
          startIcon={action.icon}
          onClick={() => {
            action.onSelect(card, {
              navigate,
              takePayment: () => {
                setPaying(true)
              },
              topUp: () => {
                setToppingUp(true)
              },
              sell: onSell,
            })
          }}
        >
          {t(action.labelKey)}
        </CardPaperButton>
      ))}
      {holding && (
        <LateSkeleton>
          <ActionBone variant="rounded" />
        </LateSkeleton>
      )}
      <TakePaymentDialog
        query={paying ? { customerId: card.id } : null}
        onClose={() => {
          setPaying(false)
        }}
      />
      {credit && (
        <TopUpDialog
          open={toppingUp}
          customerId={card.id}
          customerName={`${card.firstName} ${card.lastName}`}
          credit={credit}
          onClose={() => {
            setToppingUp(false)
          }}
        />
      )}
    </ActionRow>
  )
}
