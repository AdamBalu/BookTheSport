import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'
import { DESK_TENDER_TILES } from 'src/components/payment/deskTenders'
import { TileLine } from 'src/components/payment/TakePayment.styles'

import type { DeskTopUpTender } from 'src/api/model'

type TenderChoiceProps = { tender: DeskTopUpTender; onChange: (tender: DeskTopUpTender) => void }

const isOutside = (tender: string): tender is DeskTopUpTender => tender === 'cash' || tender === 'card_terminal'

// G-KC5, G-KC6: Hotově or Terminál, one of them, for money that moves in or out of the credit.
export const TenderChoice = ({ tender: chosen, onChange }: TenderChoiceProps) => {
  const { t } = useTranslation()
  const name = useId()
  return (
    <Grid2 role="radiogroup" aria-label={t('takePayment.method')}>
      {DESK_TENDER_TILES.map(({ tender, icon: Icon, labelKey }) =>
        isOutside(tender) ? (
          <Card key={tender}>
            <HiddenInput
              type="radio"
              name={name}
              checked={chosen === tender}
              onChange={() => {
                onChange(tender)
              }}
            />
            <TileLine>
              <Icon />
              <Typography variant="subtitle1" component="span" className="grow">
                {t(labelKey)}
              </Typography>
            </TileLine>
            <Check round aria-hidden>
              <CheckIcon />
            </Check>
          </Card>
        ) : null,
      )}
    </Grid2>
  )
}
