import { useTranslation } from 'react-i18next'

import { SearchInput } from 'src/components/customer-search/CustomerSearchField.styles'
import { CUSTOMER_SEARCH_ATTRIBUTE } from 'src/components/customer-search/customerSearchShortcut'
import { SearchIcon } from 'src/components/icons/icons'

import { FieldBox } from './CustomersListView.styles'

type ListSearchFieldProps = { value: string; onChange: (value: string) => void }

const focusNode = (node: HTMLInputElement | null) => {
  node?.focus()
}

// The list's own search (list mode): it filters the table instead of opening the results panel, and "/" focuses it
// like the desk search; it is focused on arrival, so a query carried from "Celý seznam" can be refined at once.
export const ListSearchField = ({ value, onChange }: ListSearchFieldProps) => {
  const { t } = useTranslation()
  return (
    <FieldBox>
      <SearchInput
        inputRef={focusNode}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        placeholder={t('customers.search.placeholder')}
        startAdornment={<SearchIcon />}
        inputProps={{
          autoComplete: 'off',
          'aria-label': t('customers.search.label'),
          [CUSTOMER_SEARCH_ATTRIBUTE]: '',
        }}
      />
    </FieldBox>
  )
}
