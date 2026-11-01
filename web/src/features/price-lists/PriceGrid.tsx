import { useId } from 'react'
import { type Control, type UseFormSetValue, useFormState, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { priceListsCreateBodyRowsItemCellsItemAmountMinorMax } from 'src/api/zod/price-lists/price-lists.zod'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { TableFrame } from 'src/components/DataTable.styles'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { PlusIcon } from 'src/components/icons/icons'
import { formatBand, formatDaySet, shortBand } from 'src/utils/daySet'
import { currencySymbol } from 'src/utils/money'

import { PriceCellInput } from './PriceCellInput'
import { PriceColumnFill } from './PriceColumnFill'
import { priceProblems } from './priceList.schema'
import { GridActions, GridColumn, PriceTable, RowLabel } from './PriceListsView.styles'

import type { PriceListValues, RowValues } from './priceList.schema'
import type { CustomerGroupDto, PriceUnit } from 'src/api/model'

const MINUTES_PER_DAY = 1440

type PriceGridProps = {
  control: Control<PriceListValues>
  setValue: UseFormSetValue<PriceListValues>
  columns: readonly CustomerGroupDto[]
  defaultGroup: CustomerGroupDto
  unit: PriceUnit
  readOnly: boolean
  disabled: boolean
  flagMissing: boolean
  onEditRow: (index: number) => void
  onAddBand: () => void
  onAddDaySet: () => void
}

// "Po–Pá 7–15", or "Svátky" for a whole-day band: the name a cell is announced by (mockup aria-label).
const rowName = (row: RowValues, days: string) =>
  row.startMinute === 0 && row.endMinute === MINUTES_PER_DAY
    ? days
    : `${days} ${shortBand(row.startMinute, row.endMinute)}`

// The price grid (PRC-2): one row per day set and band, one column per customer group (default first); a tap on a
// row label edits it (G4). An archived list shows the prices as text.
export const PriceGrid = ({
  control,
  setValue,
  columns,
  defaultGroup,
  unit,
  readOnly,
  disabled,
  flagMissing,
  onEditRow,
  onAddBand,
  onAddDaySet,
}: PriceGridProps) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const money = useMoney()
  const rows = useWatch({ control, name: 'rows' })
  const { errors } = useFormState({ control, name: 'rows' })
  const errorId = useId()
  const priceInvalid = errors.rows !== undefined
  return (
    <GridColumn>
      <TableFrame>
        <PriceTable aria-label={t('priceLists.grid.label')}>
          <thead>
            <tr>
              <th scope="col">{t('priceLists.grid.dayTime')}</th>
              {columns.map((group) => (
                <th key={group.id} scope="col" className="num" aria-label={group.name}>
                  {readOnly || group.id === defaultGroup.id || group.archivedAt !== null ? (
                    group.name
                  ) : (
                    <PriceColumnFill
                      control={control}
                      setValue={setValue}
                      rows={rows}
                      group={group}
                      defaultGroup={defaultGroup}
                      disabled={disabled}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const days = formatDaySet(row.weekdays, row.publicHoliday, t)
              const label = (
                <>
                  <Typography variant="subtitle1" component={readOnly ? 'p' : 'span'}>
                    {days}
                  </Typography>
                  <Typography variant="caption" component={readOnly ? 'p' : 'span'}>
                    {formatBand(row.startMinute, row.endMinute, t)}
                  </Typography>
                </>
              )
              return (
                <tr key={row.key}>
                  <th scope="row">
                    {readOnly ? (
                      label
                    ) : (
                      <RowLabel
                        aria-label={t('priceLists.grid.editRow', { row: rowName(row, days) })}
                        onClick={() => {
                          onEditRow(index)
                        }}
                      >
                        {label}
                      </RowLabel>
                    )}
                  </th>
                  {columns.map((group) => {
                    const price = row.cells[group.id] ?? ''
                    return readOnly ? (
                      <td key={group.id} className="num">
                        {price === '' ? (
                          <span className="muted">{t('priceLists.grid.noPrice')}</span>
                        ) : (
                          <span className="price">{price}</span>
                        )}
                      </td>
                    ) : (
                      <td key={group.id}>
                        <PriceCellInput
                          control={control}
                          row={index}
                          groupId={group.id}
                          label={t('priceLists.grid.cell', { row: rowName(row, days), group: group.name })}
                          missing={flagMissing && group.id === defaultGroup.id}
                          disabled={disabled}
                          errorId={errorId}
                        />
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </PriceTable>
      </TableFrame>
      {priceInvalid && (
        <ErrorText id={errorId} role="alert">
          {priceProblems(errors.rows)
            .map((problem) => t(problem, { limit: money(priceListsCreateBodyRowsItemCellsItemAmountMinorMax) }))
            .join(' ')}
        </ErrorText>
      )}
      <GridActions>
        {!readOnly && (
          <>
            <Button
              variant="text"
              size="small"
              startIcon={<PlusIcon />}
              onClick={onAddBand}
              disabled={rows.length === 0}
            >
              {t('priceLists.grid.addBand')}
            </Button>
            <Button variant="text" size="small" startIcon={<PlusIcon />} onClick={onAddDaySet}>
              {t('priceLists.grid.addDaySet')}
            </Button>
          </>
        )}
        <Typography variant="caption" component="p">
          {t('priceLists.grid.caption', {
            currency: currencySymbol(currency, i18n.language),
            unit: t(`priceLists.grid.unit.${unit}`),
            group: defaultGroup.name,
          })}
        </Typography>
      </GridActions>
    </GridColumn>
  )
}
