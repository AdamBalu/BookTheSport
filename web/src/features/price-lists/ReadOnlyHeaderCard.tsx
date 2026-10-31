import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Field, Label } from 'src/components/form/FormTextField.styles'
import { Grid2 } from 'src/components/Grid2'
import { StackCard } from 'src/components/StackCard'
import { formatLocalDate } from 'src/utils/localTime'
import { formatVatRate } from 'src/utils/vatRates'

import { surfaceLabel } from './priceLists.format'
import { ValueRow, ValueText } from './PriceListsView.styles'

import type { PriceListDto } from 'src/api/model'

// G6 archived: the header card as text; "Platí pro kurty" only when the list filters the courts.
export const ReadOnlyHeaderCard = ({ list }: { list: PriceListDto }) => {
  const { t, i18n } = useTranslation()
  const date = (value: string | null) =>
    value === null ? t('priceLists.noEnd') : formatLocalDate(value, i18n.language, true)
  const fields = [
    [t('priceLists.header.name'), list.name],
    [t('priceLists.header.vat'), formatVatRate(list.vatRateBp, i18n.language)],
    [t('priceLists.header.validFrom'), date(list.validFrom)],
    [t('priceLists.header.validTo'), date(list.validTo)],
  ] as const
  const filter = [
    list.indoorFilter !== null && t(list.indoorFilter ? 'priceLists.courts.indoor' : 'priceLists.courts.outdoor'),
    list.surfaceFilter && surfaceLabel(list.surfaceFilter, t, i18n.language),
  ].filter(Boolean)
  return (
    <StackCard>
      <Grid2 stackOnPhone>
        {fields.map(([label, value]) => (
          <Field key={label}>
            <Label as="span">{label}</Label>
            <ValueText>{value}</ValueText>
          </Field>
        ))}
      </Grid2>
      <ValueRow>
        <Typography variant="subtitle1" component="span">
          {t('priceLists.header.unit')}
        </Typography>
        <Typography component="span" color="textSecondary">
          {t(`priceLists.unit.${list.unit}`)}
        </Typography>
      </ValueRow>
      {filter.length > 0 && (
        <ValueRow>
          <Typography variant="subtitle1" component="span">
            {t('priceLists.courts.title')}
          </Typography>
          <Typography component="span" color="textSecondary">
            {filter.join(' · ')}
          </Typography>
        </ValueRow>
      )}
    </StackCard>
  )
}
