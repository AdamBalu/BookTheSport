import { useTranslation } from 'react-i18next'

import { useAuditLogGetActors } from 'src/api/endpoints/audit-log/audit-log'
import { AuditCategory } from 'src/api/model'
import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { CaptionError } from 'src/components/CaptionError'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { Field, Label } from 'src/components/form/FormTextField.styles'
import { AlertIcon } from 'src/components/icons/icons'
import { Chips, PillChip } from 'src/components/PillChip.styles'
import { AppSelect } from 'src/components/select/AppSelect'

import { ChipRow, DateBox, FieldRow, FilterStack, StaffBox } from './AuditLogView.styles'
import { CustomerFilterField } from './CustomerFilterField'

import type { AuditFilters } from './useAuditFilters'

const ALL_STAFF = 'all'

// The filter row of screen-admin-audit-log (G-A1). Nothing to type free text into (D3), so nothing personal in a query.
export const AuditLogFilters = ({ filters }: { filters: AuditFilters }) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const actors = useAuditLogGetActors({ query: { retry: false } }).data ?? []
  const { range, problem, category, activeCount } = filters
  const staffOptions = [
    { value: ALL_STAFF, label: t('auditLog.filter.allStaff') },
    ...actors.map((actor) => ({
      value: actor.accountId,
      label: actor.name ?? t('auditLog.actor.deleted'),
      ...(actor.deactivated && { note: t('auditLog.filter.deactivated') }),
    })),
  ]
  const categories = [null, ...Object.values(AuditCategory)]

  return (
    <FilterStack>
      <FieldRow>
        <DateBox>
          <DatePickerField
            label={t('auditLog.filter.from')}
            value={range.from}
            timezone={timezone}
            onChange={(from) => {
              filters.changeRange({ ...range, from })
            }}
          />
        </DateBox>
        <DateBox>
          <DatePickerField
            label={t('auditLog.filter.to')}
            value={range.to}
            timezone={timezone}
            error={problem === null ? undefined : ''}
            onChange={(to) => {
              filters.changeRange({ ...range, to })
            }}
          />
        </DateBox>
        <StaffBox>
          <Field>
            <Label as="span">{t('auditLog.filter.staff')}</Label>
            <AppSelect
              field
              alwaysSearch
              label={t('auditLog.filter.staff')}
              sheetTitle={t('auditLog.filter.staff')}
              value={filters.actorAccountId ?? ALL_STAFF}
              options={staffOptions}
              onChange={(value) => {
                filters.setActorAccountId(value === ALL_STAFF ? null : value)
              }}
            />
          </Field>
        </StaffBox>
        <CustomerFilterField customer={filters.customer} onChange={filters.setCustomer} />
      </FieldRow>
      {problem && (
        <CaptionError role="alert">
          <AlertIcon />
          {t(`auditLog.filter.${problem}`)}
        </CaptionError>
      )}
      <ChipRow>
        <Chips role="group" aria-label={t('auditLog.filter.categories')}>
          {categories.map((value) => (
            <PillChip
              key={value ?? 'all'}
              aria-pressed={category === value}
              onClick={() => {
                filters.setCategory(value)
              }}
            >
              {t(`auditLog.category.${value ?? 'all'}`)}
            </PillChip>
          ))}
        </Chips>
        {activeCount > 0 && (
          <Button variant="text" size="small" onClick={filters.clear}>
            {t('auditLog.filter.clear', { count: activeCount })}
          </Button>
        )}
      </ChipRow>
    </FilterStack>
  )
}
