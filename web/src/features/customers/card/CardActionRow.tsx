import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { TopUpDialog } from 'src/components/credit/TopUpDialog'
import { CardPaperButton } from 'src/components/PaperButton'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'

import { cardActions } from './cardActions'
import { CheckInAction } from './CheckInAction'
import { ActionRow } from './CustomerCardView.styles'

import type { CustomerCardDto } from 'src/api/model'

type CardActionRowProps = { card: CustomerCardDto; onSell: () => void }

// The header's action row (mockup .row.wrap of .btn.secondary); hidden while no action is visible (D2) or for support.
export const CardActionRow = ({ card, onSell }: CardActionRowProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [paying, setPaying] = useState(false)
  const [toppingUp, setToppingUp] = useState(false)
  const { data: credit } = useCustomerCreditGet(card.id, { query: { enabled: !card.viewer.support } })
  const actions = card.viewer.support ? [] : cardActions.filter((action) => action.visible(card, credit))
  if (actions.length === 0) return null
  return (
    <ActionRow>
      <CheckInAction customerId={card.id} />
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
