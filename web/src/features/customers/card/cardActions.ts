import type { ReactNode } from 'react'
import type { CustomerCardDto } from 'src/api/model'

export type CardAction = {
  key: string
  labelKey: string
  icon: ReactNode
  visible: (card: CustomerCardDto) => boolean
  onSelect: (card: CustomerCardDto) => void
}

// §7.5: the card's quick-action row, in the drawn order (Check-in, Přijmout platbu, Nová rezervace, Dobít kredit,
// Prodat permanentku). Each later card adds its entry with its flow; until then the row is hidden (D2).
export const cardActions: readonly CardAction[] = []
