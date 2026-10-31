import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { CardPaperButton } from 'src/components/PaperButton'

import { cardActions } from './cardActions'
import { CheckInAction } from './CheckInAction'
import { ActionRow } from './CustomerCardView.styles'

import type { CustomerCardDto } from 'src/api/model'

// The header's action row (mockup .row.wrap of .btn.secondary); hidden while no action is visible (D2) or for support.
export const CardActionRow = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const actions = card.viewer.support ? [] : cardActions.filter((action) => action.visible(card))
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
            action.onSelect(card, navigate)
          }}
        >
          {t(action.labelKey)}
        </CardPaperButton>
      ))}
    </ActionRow>
  )
}
