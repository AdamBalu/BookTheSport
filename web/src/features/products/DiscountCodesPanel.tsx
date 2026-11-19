import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import {
  type DiscountCodesGetAllQueryResult,
  useDiscountCodesGetAll,
} from 'src/api/endpoints/discount-codes/discount-codes'
import { useCentre } from 'src/centre/useCentre'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { HiddenInput } from 'src/components/form/SelectableCard.styles'
import { PlusIcon, TagIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { ListColumn, RowText, SelectRow } from 'src/components/SplitList.styles'

import { CodeCreatedDialog } from './CodeCreatedDialog'
import { DiscountCodeEditor } from './DiscountCodeEditor'
import { NewCodeDialog } from './NewCodeDialog'
import { codeCaption, codeUsage } from './products.format'
import { ProductsListSkeleton } from './ProductsListSkeleton'
import { TabLayout, TabLoadError } from './ProductsTabParts'
import { CodeText, NewItemButton } from './ProductsView.styles'
import { useSelectedItem } from './useSelectedItem'

import type { UseQueryResult } from '@tanstack/react-query'
import type { DiscountCodeDto } from 'src/api/model'

// G-V3 "Slevové kódy": every code with what it gives and how often it was used, beside its editor. An archived code has
// no way back: it stays in the tail, as a row with nothing to open.
const DiscountCodesContent = ({ codes }: { codes: UseQueryResult<DiscountCodesGetAllQueryResult, unknown> }) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<DiscountCodeDto | null>(null)
  const live = (codes.data ?? []).filter((code) => code.archivedAt === null)
  const archived = (codes.data ?? []).filter((code) => code.archivedAt !== null)
  const { phone, selected, select, clear } = useSelectedItem(live)

  if (codes.isError)
    return (
      <TabLoadError
        retrying={codes.isFetching}
        onRetry={() => {
          void codes.refetch()
        }}
      />
    )
  if (codes.isPending) return null

  const newButton = (
    <NewItemButton
      size="small"
      startIcon={<PlusIcon />}
      onClick={() => {
        setCreating(true)
      }}
    >
      {t('products.codes.new')}
    </NewItemButton>
  )
  const editor = selected && <DiscountCodeEditor key={selected.id} code={selected} onArchived={clear} />
  const list = (
    <ListColumn>
      {live.length > 0 ? (
        <>
          <ListSurface role="radiogroup" aria-label={t('products.tabs.codes')}>
            {live.map((code) => (
              <SelectRow key={code.id}>
                <HiddenInput
                  type="radio"
                  name="discount-code"
                  value={code.id}
                  checked={code.id === selected?.id}
                  onChange={() => {
                    select(code.id)
                  }}
                />
                <RowText>
                  <Typography variant="subtitle1" component="span">
                    <CodeText>{code.code}</CodeText>
                  </Typography>
                  <Typography variant="caption">{codeCaption(code, currency, i18n.language, t)}</Typography>
                  <Typography variant="caption">{codeUsage(code, t)}</Typography>
                </RowText>
              </SelectRow>
            ))}
          </ListSurface>
          {newButton}
        </>
      ) : (
        <Card>
          <EmptyBlock>
            <TagIcon />
            <Typography variant="subtitle1">{t('products.codes.empty')}</Typography>
            {newButton}
          </EmptyBlock>
        </Card>
      )}
      <ArchivedTail count={archived.length}>
        {archived.map((code) => (
          <ListRow key={code.id}>
            <RowText>
              <Typography variant="subtitle1" component="span" color="textSecondary">
                <CodeText>{code.code}</CodeText>
              </Typography>
              <Typography variant="caption">
                {codeCaption(code, currency, i18n.language, t)} · {codeUsage(code, t)}
              </Typography>
            </RowText>
          </ListRow>
        ))}
      </ArchivedTail>
    </ListColumn>
  )
  return (
    <>
      <TabLayout phone={phone} list={list} editor={editor} backLabel={t('products.tabs.codes')} onBack={clear} />
      <NewCodeDialog
        open={creating}
        onClose={() => {
          setCreating(false)
        }}
        onCreated={(code) => {
          setCreated(code)
          select(code.id)
        }}
      />
      <CodeCreatedDialog
        code={created}
        onClose={() => {
          setCreated(null)
        }}
      />
    </>
  )
}

export const DiscountCodesPanel = () => {
  const codes = useDiscountCodesGetAll({ includeArchived: true })
  return (
    <LoadSwap loading={codes.isPending} skeleton={<ProductsListSkeleton />}>
      <DiscountCodesContent codes={codes} />
    </LoadSwap>
  )
}
