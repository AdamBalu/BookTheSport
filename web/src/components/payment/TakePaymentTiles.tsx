import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'

import { Section, TenderColumn, TenderGrid, TileLine } from './TakePayment.styles'

import type { TakePayment } from './useTakePayment'

// G-P3, G-KC5: the methods as tiles, any of them. With the credit tile three columns, each holding its icon and label
// over the server's figure; an anonymised person has no credit and the two wide tiles stand.
export const TakePaymentTiles = ({ pay }: { pay: TakePayment }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const credit = pay.creditMinor !== null
  const Tiles = credit ? TenderGrid : Grid2
  const Inside = credit ? TenderColumn : TileLine
  return (
    <Section>
      <Typography variant="subtitle1">{t('takePayment.method')}</Typography>
      <Tiles>
        {pay.tiles.map(({ tender, icon: Icon, labelKey }) => (
          <Card key={tender}>
            <HiddenInput
              type="checkbox"
              checked={pay.isPicked(tender)}
              disabled={tender === 'credit' && pay.creditMinor === 0}
              onChange={() => {
                pay.toggleTender(tender)
              }}
            />
            <Inside>
              <Icon />
              <Typography variant="subtitle1" component="span" className="grow">
                {t(labelKey)}
              </Typography>
              {tender === 'credit' && (
                <Typography variant="caption" component="span" className="tnum">
                  {money(pay.creditMinor ?? 0)}
                </Typography>
              )}
            </Inside>
            <Check round aria-hidden>
              <CheckIcon />
            </Check>
          </Card>
        ))}
      </Tiles>
    </Section>
  )
}
