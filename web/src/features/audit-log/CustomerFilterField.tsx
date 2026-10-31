import { useTranslation } from 'react-i18next'
import { IconButton } from '@mui/material'

import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { Field, Label } from 'src/components/form/FormTextField.styles'
import { CloseIcon, SearchIcon } from 'src/components/icons/icons'

import { CustomerBox, PickedInput } from './AuditLogView.styles'

import type { AuditCustomer } from './useAuditFilters'

type CustomerFilterFieldProps = { customer: AuditCustomer | null; onChange: (customer: AuditCustomer | null) => void }

// "Zákazník" (G-A1): the customer search that finds, never creates; a pick stays in the field with its clear button.
export const CustomerFilterField = ({ customer, onChange }: CustomerFilterFieldProps) => {
  const { t } = useTranslation()
  return (
    <CustomerBox>
      <Field>
        <Label as="span">{t('auditLog.filter.customer')}</Label>
        {customer ? (
          <PickedInput
            readOnly
            value={customer.name}
            startAdornment={<SearchIcon />}
            inputProps={{ 'aria-label': t('auditLog.filter.customer') }}
            endAdornment={
              <IconButton
                aria-label={t('auditLog.filter.clearCustomer')}
                onClick={() => {
                  onChange(null)
                }}
              >
                <CloseIcon />
              </IconButton>
            }
          />
        ) : (
          <CustomerSearchField
            mode="pick"
            onPage
            clearOnPick
            allowNew={false}
            placeholder={t('auditLog.filter.customerPlaceholder')}
            onPick={(hit) => {
              onChange({ id: hit.id, name: `${hit.firstName} ${hit.lastName}` })
            }}
          />
        )}
      </Field>
    </CustomerBox>
  )
}
