import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { PlusIcon } from 'src/components/icons/icons'
import { useSettled } from 'src/components/motion/useSettled'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { CustomerHitRow } from './CustomerHitRow'
import {
  BusyLine,
  Divider,
  Footer,
  Kbd,
  Message,
  NewRow,
  Panel,
  Row,
  Rows,
  RowText,
  ScrollArea,
  SkeletonText,
} from './CustomerSearchField.styles'

import type { Ref } from 'react'
import type { CustomerSearchResultDto } from 'src/api/model'

const SKELETON_ROWS = 4

type SearchPanelProps = {
  panelRef?: Ref<HTMLDivElement>
  floating: boolean
  listboxId: string
  optionId: (index: number) => string
  query: string
  result: CustomerSearchResultDto | undefined
  loading: boolean
  refreshing: boolean
  failed: boolean
  activeIndex: number
  showFullList: boolean
  showNewCustomer: boolean
  retrying: boolean
  onRetry: () => void
  onChoose: (index: number) => void
  onHover: (index: number) => void
  onFullList: () => void
}

const KeyHints = () => {
  const { t } = useTranslation()
  return (
    <span className="keys" aria-hidden>
      <Kbd>↑</Kbd>
      <Kbd>↓</Kbd>
      {t('customers.search.keySelect')}
      <Kbd>Enter</Kbd>
      {t('customers.search.keyOpen')}
      <Kbd>Esc</Kbd>
      {t('customers.search.keyClose')}
    </span>
  )
}

const keepFocus = (event: { preventDefault: () => void }) => {
  event.preventDefault()
}

// The floating results (screen-reception-customer-search, G-Q1–G-Q5): skeleton rows on the first load, the previous
// rows under a progress line on later keystrokes, the hits, the footer and, for staff, the "Nový zákazník" row (support
// reads only, G-S3).
export const SearchPanel = ({
  panelRef,
  floating,
  listboxId,
  optionId,
  query,
  result,
  loading,
  refreshing,
  failed,
  activeIndex,
  showFullList,
  showNewCustomer,
  retrying,
  onRetry,
  onChoose,
  onHover,
  onFullList,
}: SearchPanelProps) => {
  const { t } = useTranslation()
  const settled = useSettled()
  const { showLoader } = useLoaderVisibility(loading)
  const items = result?.items ?? []
  const newIndex = items.length

  if (failed)
    return (
      <Panel ref={panelRef} floating={floating} role="alert">
        <Message>
          <span>{t('customers.search.failed')}</span>
          <Button variant="text" size="small" loading={retrying} onMouseDown={keepFocus} onClick={onRetry}>
            {t('customers.search.retry')}
          </Button>
        </Message>
      </Panel>
    )
  if (!result)
    return showLoader ? (
      <Panel ref={panelRef} floating={floating} aria-busy="true" aria-label={t('common.loading')}>
        <Rows stagger={false} aria-hidden>
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <Row key={index}>
              <Skeleton variant="circular" width={mockupTokens.space.avatar} height={mockupTokens.space.avatar} />
              <SkeletonText>
                <Skeleton variant="text" />
                <Skeleton variant="text" />
              </SkeletonText>
            </Row>
          ))}
        </Rows>
        <Footer>
          <span />
          <KeyHints />
        </Footer>
      </Panel>
    ) : null

  const more = result.total > items.length
  return (
    <Panel
      ref={panelRef}
      floating={floating}
      id={listboxId}
      role="listbox"
      aria-label={t('customers.search.results')}
      aria-busy={refreshing}
    >
      {refreshing && <BusyLine aria-hidden />}
      {/* keepFocus: pressing the scrollbar must not blur the field, which would close the panel. */}
      <ScrollArea role="presentation" settled={settled} onMouseDown={keepFocus}>
        <Rows role="presentation" stagger={!settled}>
          {items.map((hit, index) => (
            <CustomerHitRow
              key={hit.id}
              id={optionId(index)}
              hit={hit}
              query={query}
              active={index === activeIndex}
              onChoose={() => {
                onChoose(index)
              }}
              onHover={() => {
                onHover(index)
              }}
            />
          ))}
        </Rows>
        {items.length === 0 && <Message role="presentation">{t('customers.search.none', { query })}</Message>}
        {items.length > 0 && (
          <Footer role="presentation">
            {more ? (
              <>
                <span>{t('customers.search.more', { shown: items.length, total: result.total })}</span>
                {showFullList && (
                  <Button variant="text" size="small" onMouseDown={keepFocus} onClick={onFullList}>
                    {t('customers.search.fullList')}
                  </Button>
                )}
              </>
            ) : (
              <>
                <span>{t('customers.search.count', { count: result.total })}</span>
                <KeyHints />
              </>
            )}
          </Footer>
        )}
      </ScrollArea>
      {showNewCustomer && <Divider role="presentation" />}
      {showNewCustomer && (
        <NewRow
          id={optionId(newIndex)}
          role="option"
          aria-selected={activeIndex === newIndex}
          data-active={activeIndex === newIndex}
          onMouseDown={keepFocus}
          onClick={() => {
            onChoose(newIndex)
          }}
          onMouseMove={() => {
            onHover(newIndex)
          }}
        >
          <PlusIcon />
          <RowText>{t('customers.search.newCustomer')}</RowText>
          <span className="caption">{t('customers.search.newCustomerHint')}</span>
        </NewRow>
      )}
    </Panel>
  )
}
