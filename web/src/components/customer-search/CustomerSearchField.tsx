import { type KeyboardEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { ClickAwayListener } from '@mui/material'

import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { useMe } from 'src/auth/useMe'
import { SearchIcon } from 'src/components/icons/icons'

import { Anchor, Kbd, SearchInput } from './CustomerSearchField.styles'
import { CUSTOMER_SEARCH_ATTRIBUTE } from './customerSearchShortcut'
import { NewCustomerDialog } from './NewCustomerDialog'
import { SearchPanel } from './SearchPanel'
import { isSearchable, type PickedCustomer, searchQueryOf, useCustomerSearch } from './useCustomerSearch'

type CustomerSearchFieldProps = {
  // navigate: the search box opens the card; pick: the booking picker gets the profile back.
  mode?: 'navigate' | 'pick'
  onPick?: (customer: PickedCustomer) => void
  focusOnMount?: boolean
  limit?: number
}

const focusNode = (node: HTMLInputElement | null) => {
  node?.focus()
}

// screen-reception-customer-search: the field with its floating, keyboard-driven results panel.
export const CustomerSearchField = ({
  mode = 'navigate',
  onPick,
  focusOnMount = false,
  limit,
}: CustomerSearchFieldProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const listboxId = useId()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [creating, setCreating] = useState<string | null>(null)
  const { query, enabled, search, settling } = useCustomerSearch(text, limit)
  // Platform support reads the desk without staff: no new customer from the search (G-S3).
  const canCreate = (useMe().data?.staff ?? null) !== null
  const visible = open && isSearchable(searchQueryOf(text)) && enabled
  const items = search.data?.items ?? []
  const last = canCreate ? items.length : Math.max(0, items.length - 1)
  const optionId = (index: number) => `${listboxId}-${index.toString()}`

  const close = () => {
    setOpen(false)
  }
  const choose = (customer: PickedCustomer) => {
    close()
    if (mode === 'pick') onPick?.(customer)
    else void navigate(generatePath(CUSTOMER_ROUTE, { customerId: customer.id }))
  }
  const chooseIndex = (index: number) => {
    const hit = items[index]
    if (hit) {
      choose(hit)
      return
    }
    close()
    if (canCreate) setCreating(query)
  }
  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, last))
    setActive(next)
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      if (visible) event.preventDefault()
      close()
      return
    }
    const step: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 }
    const delta = step[event.key]
    if (delta !== undefined) {
      event.preventDefault()
      if (!open) setOpen(true)
      else move(active + delta)
      return
    }
    if (event.key === 'Enter' && visible && search.data) {
      event.preventDefault()
      chooseIndex(active)
    }
  }

  return (
    <>
      <ClickAwayListener onClickAway={close}>
        <Anchor block={mode === 'pick'}>
          <SearchInput
            onSurface={mode === 'pick'}
            inputRef={focusOnMount ? focusNode : undefined}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setActive(0)
              setOpen(true)
            }}
            onFocus={() => {
              setOpen(true)
            }}
            onBlur={close}
            onKeyDown={onKeyDown}
            placeholder={t('customers.search.placeholder')}
            startAdornment={<SearchIcon />}
            endAdornment={mode === 'navigate' && <Kbd aria-hidden>Esc</Kbd>}
            inputProps={{
              role: 'combobox',
              autoComplete: 'off',
              'aria-label': t('customers.search.label'),
              'aria-expanded': visible,
              'aria-controls': visible ? listboxId : undefined,
              'aria-autocomplete': 'list',
              'aria-activedescendant': visible && search.data ? optionId(Math.min(active, last)) : undefined,
              [CUSTOMER_SEARCH_ATTRIBUTE]: '',
            }}
          />
          {visible && (
            <SearchPanel
              listboxId={listboxId}
              optionId={optionId}
              query={query}
              result={search.data}
              loading={search.isFetching && !search.data}
              refreshing={(search.isFetching || settling) && search.data !== undefined}
              failed={search.isError}
              activeIndex={Math.min(active, last)}
              showFullList={mode === 'navigate'}
              showNewCustomer={canCreate}
              onRetry={() => void search.refetch()}
              onChoose={chooseIndex}
              onHover={setActive}
              onFullList={() => {
                close()
                void navigate(CUSTOMERS_ROUTE, { state: { query } })
              }}
            />
          )}
        </Anchor>
      </ClickAwayListener>
      <NewCustomerDialog
        open={creating !== null}
        query={creating ?? ''}
        onClose={() => {
          setCreating(null)
        }}
        onCreated={(customer) => {
          setCreating(null)
          choose(customer)
        }}
      />
    </>
  )
}
