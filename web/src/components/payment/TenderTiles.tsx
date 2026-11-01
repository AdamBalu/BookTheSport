import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'

import { Section, TenderColumn, TenderGrid, TenderGrid4, TileLabel, TileLine } from './TakePayment.styles'

import type { DESK_TENDER_TILES } from './deskTenders'
import type { DeskTender } from 'src/api/model'

type TenderTilesProps = {
  tiles: typeof DESK_TENDER_TILES
  // The credit tile's figure; nothing to draw leaves the tile unpickable.
  creditMinor: number | null
  isPicked: (tender: DeskTender) => boolean
  onToggle: (tender: DeskTender) => void
}

// G-P3, G-KC5, G-V10: the methods as tiles, any of them. Two stand wide, three take three columns and four two by two,
// each holding its icon over its label, the server's figure on the label's line.
export const TenderTiles = ({ tiles, creditMinor, isPicked, onToggle }: TenderTilesProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const columns = tiles.length > 2
  const Tiles = tiles.length > 3 ? TenderGrid4 : columns ? TenderGrid : Grid2
  const Inside = columns ? TenderColumn : TileLine
  return (
    <Section>
      <Typography variant="subtitle1">{t('takePayment.method')}</Typography>
      <Tiles>
        {tiles.map(({ tender, icon: Icon, labelKey }) => (
          <Card key={tender}>
            <HiddenInput
              type="checkbox"
              checked={isPicked(tender)}
              disabled={tender === 'credit' && creditMinor === 0}
              onChange={() => {
                onToggle(tender)
              }}
            />
            <Inside>
              <Icon />
              <TileLabel className="grow">
                <Typography variant="subtitle1" component="span">
                  {t(labelKey)}
                </Typography>
                {tender === 'credit' && (
                  <Typography variant="caption" component="span" className="tnum">
                    {money(creditMinor ?? 0)}
                  </Typography>
                )}
              </TileLabel>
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
