import { type CSSProperties, type KeyboardEvent, useEffect, useEffectEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { ClickAwayListener } from '@mui/material'

import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { px } from 'src/app/theme'
import { useMe } from 'src/auth/useMe'
import { SearchIcon } from 'src/components/icons/icons'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { Anchor, Kbd, PanelPopper, SearchInput, VIEWPORT_HEIGHT_VAR } from './CustomerSearchField.styles'
import { CUSTOMER_SEARCH_ATTRIBUTE } from './customerSearchShortcut'
import { NewCustomerDialog } from './NewCustomerDialog'
import { SearchPanel } from './SearchPanel'
import { SEARCH_POPPER_MODIFIERS, SEARCH_POPPER_OPTIONS } from './searchPanelPopper'
import { isSearchable, type PickedCustomer, searchQueryOf, useCustomerSearch } from './useCustomerSearch'
import { useVisualViewportHeight } from './useVisualViewportHeight'

type CustomerSearchFieldProps = {
  // navigate: the search box opens the card; pick: the booking picker gets the profile back.
  mode?: 'navigate' | 'pick'
  onPick?: (customer: PickedCustomer) => void
  focusOnMount?: boolean
  limit?: number
  // The field's own hint (the check-in screen's "Bez kódu: …"), else the search's.
  placeholder?: string
  // Without the "Nový zákazník" row: the search only finds someone who already has a booking.
  allowNew?: boolean
  // A pick field on the page's canvas instead of on a card or dialog: it keeps the paper fill.
  onPage?: boolean
  // The pick stays elsewhere (a chip): the field empties for the next search, and a pasted code does not linger.
  clearOnPick?: boolean
}

const focusNode = (node: HTMLInputElement | null) => {
  node?.focus()
}

// In a phone's dialog the panel opens below the fold, and an on-screen keyboard covers what is left: the dialog scrolls
// its field (the panel's parent) to the top. A ref, so it runs when the panel appears and not on every keystroke.
const revealInDialog = (panel: HTMLDivElement | null) => {
  if (panel?.closest('[role="dialog"]')) panel.parentElement?.scrollIntoView({ block: 'start' })
}

// screen-reception-customer-search: the field with its floating, keyboard-driven results panel.
export const CustomerSearchField = ({
  mode = 'navigate',
  onPick,
  focusOnMount = false,
  limit,
  placeholder,
  allowNew = true,
  onPage = false,
  clearOnPick = false,
}: CustomerSearchFieldProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const listboxId = useId()
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [creating, setCreating] = useState<string | null>(null)
  const [enterPending, setEnterPending] = useState(false)
  const { query, enabled, search, settling, answered } = useCustomerSearch(text, limit)
  const viewportHeight = useVisualViewportHeight()
  const phone = useSheetLayout()
  // Platform support reads the desk without staff: no new customer from the search (G-S3).
  const staff = useMe().data?.staff ?? null
  const canCreate = allowNew && staff !== null
  const visible = open && isSearchable(searchQueryOf(text)) && enabled
  const items = search.data?.items ?? []
  const last = canCreate ? items.length : Math.max(0, items.length - 1)
  const selected = Math.min(active, last)
  const optionId = (index: number) => `${listboxId}-${index.toString()}`

  const close = () => {
    setOpen(false)
    setEnterPending(false)
  }
  const choose = (customer: PickedCustomer) => {
    close()
    if (clearOnPick) setText('')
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
    if (canCreate) setCreating(searchQueryOf(text))
  }
  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, last))
    setActive(next)
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
  }

  // Enter never acts on rows of an earlier query (they stay on screen while a new one settles): it waits for the answer
  // to the text as typed. That is also what makes a scan work, whose characters and Enter arrive in one burst.
  const answerEnter = useEffectEvent(() => {
    setEnterPending(false)
    if (search.isSuccess) chooseIndex(selected)
  })
  useEffect(() => {
    if (enterPending && answered) answerEnter()
  }, [enterPending, answered])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      // Stopped from bubbling, so that the first Esc closes the results and not the dialog around them.
      if (visible) {
        event.preventDefault()
        event.stopPropagation()
      }
      close()
      return
    }
    const step: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 }
    const delta = step[event.key]
    if (delta !== undefined) {
      event.preventDefault()
      if (!open) setOpen(true)
      else if (answered) move(active + delta)
      return
    }
    if (event.key === 'Enter' && open && isSearchable(searchQueryOf(text))) {
      event.preventDefault()
      setEnterPending(true)
    }
  }

  const panel = (
    <SearchPanel
      panelRef={phone ? revealInDialog : undefined}
      floating={!phone}
      listboxId={listboxId}
      optionId={optionId}
      query={query}
      result={search.data}
      loading={search.isFetching && !search.data}
      refreshing={(search.isFetching || settling) && search.data !== undefined}
      failed={search.isError}
      activeIndex={selected}
      showFullList={mode === 'navigate'}
      showNewCustomer={canCreate}
      retrying={search.isFetching}
      onRetry={() => void search.refetch()}
      onChoose={chooseIndex}
      onHover={(index) => {
        if (answered) setActive(index)
      }}
      onFullList={() => {
        close()
        void navigate(CUSTOMERS_ROUTE, { state: { query } })
      }}
    />
  )

  return (
    <>
      <ClickAwayListener onClickAway={close}>
        <Anchor
          ref={setAnchor}
          block={mode === 'pick'}
          style={
            viewportHeight === undefined ? undefined : ({ [VIEWPORT_HEIGHT_VAR]: px(viewportHeight) } as CSSProperties)
          }
        >
          <SearchInput
            onSurface={mode === 'pick' && !onPage}
            inputRef={focusOnMount ? focusNode : undefined}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              move(0)
              setOpen(true)
              setEnterPending(false)
            }}
            onFocus={() => {
              setOpen(true)
            }}
            onBlur={close}
            onKeyDown={onKeyDown}
            placeholder={placeholder ?? t('customers.search.placeholder')}
            startAdornment={<SearchIcon />}
            endAdornment={mode === 'navigate' && <Kbd aria-hidden>Esc</Kbd>}
            inputProps={{
              role: 'combobox',
              autoComplete: 'off',
              'aria-label': t('customers.search.label'),
              'aria-expanded': visible,
              'aria-controls': visible ? listboxId : undefined,
              'aria-autocomplete': 'list',
              'aria-activedescendant': visible && search.data ? optionId(selected) : undefined,
              [CUSTOMER_SEARCH_ATTRIBUTE]: '',
            }}
          />
          {visible && !phone && (
            <PanelPopper
              open
              anchorEl={anchor}
              placement="bottom"
              modifiers={SEARCH_POPPER_MODIFIERS}
              popperOptions={SEARCH_POPPER_OPTIONS}
            >
              {panel}
            </PanelPopper>
          )}
          {visible && phone && panel}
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
