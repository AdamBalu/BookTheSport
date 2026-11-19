import { type Control, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { BulbIcon, ChevronRightIcon, PlusIcon, TagIcon } from 'src/components/icons/icons'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { StackCard } from 'src/components/StackCard'

import { surchargeCaption, surchargeTitle } from './priceLists.format'
import { CardTitleRow, SurchargeText } from './PriceListsView.styles'

import type { PriceListValues, SurchargeValues } from './priceList.schema'

type SurchargesCardProps = {
  control: Control<PriceListValues>
  readOnly: boolean
  onEdit: (surcharge: SurchargeValues | null) => void
}

// "Příplatky" (G5): one row per surcharge (a tap edits it), the same for every group; the empty copy is D2.
export const SurchargesCard = ({ control, readOnly, onEdit }: SurchargesCardProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const surcharges = useWatch({ control, name: 'surcharges' })
  const text = (surcharge: SurchargeValues) => (
    <SurchargeText>
      <Typography variant="subtitle1" component="span">
        {surchargeTitle(surcharge, money, t)}
      </Typography>
      <Typography variant="caption" component="span">
        {surchargeCaption(surcharge, t)}
      </Typography>
    </SurchargeText>
  )
  return (
    <StackCard>
      <CardTitleRow>
        <Typography variant="h2">{t('priceLists.surcharges.title')}</Typography>
        {!readOnly && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              onEdit(null)
            }}
          >
            {t('priceLists.surcharges.add')}
          </Button>
        )}
      </CardTitleRow>
      {surcharges.length === 0 ? (
        <EmptyBlock dense>
          <TagIcon />
          <Typography variant="caption" component="p">
            {t('priceLists.surcharges.empty')}
          </Typography>
        </EmptyBlock>
      ) : (
        <ListSurface>
          {surcharges.map((surcharge) =>
            readOnly ? (
              <ListRow key={surcharge.key}>
                <BulbIcon />
                {text(surcharge)}
              </ListRow>
            ) : (
              <ListRowButton
                key={surcharge.key}
                onClick={() => {
                  onEdit(surcharge)
                }}
              >
                <BulbIcon />
                {text(surcharge)}
                <ChevronRightIcon />
              </ListRowButton>
            ),
          )}
        </ListSurface>
      )}
    </StackCard>
  )
}
