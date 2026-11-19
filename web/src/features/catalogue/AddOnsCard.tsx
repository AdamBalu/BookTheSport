import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useAddOnsGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { PlusIcon, TagIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { SectionCard } from 'src/components/SectionCard'
import { Price, RowText } from 'src/components/SplitList.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { AddOnRow } from './AddOnRow'
import { ADD_ON_LIST, addOnCaption } from './catalogue.format'
import { EmptyNote, ItemButton } from './ResourcesView.styles'

import type { ActivityDto, AddOnDto } from 'src/api/model'

const SKELETON_ROWS = 2

type AddOnsCardProps = { activity: ActivityDto; onOpen: (addOn: AddOnDto | null) => void }

// Mockup "Doplňky" (RES-5): each add-on with where it is offered, its price and the online toggle that applies on
// the tap; no stock is kept. The payment-methods caption waits for BKG-3 (D1).
export const AddOnsCard = ({ activity, onOpen }: AddOnsCardProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const addOns = useAddOnsGetAll(activity.id, ADD_ON_LIST)
  const all = addOns.data?.data ?? []
  const active = all.filter((addOn) => addOn.archivedAt === null)
  const archived = all.filter((addOn) => addOn.archivedAt !== null)
  const editable = activity.archivedAt === null

  return (
    <SectionCard
      title={t('catalogue.addOns.title')}
      aside={
        editable && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              onOpen(null)
            }}
          >
            {t('catalogue.addOns.add')}
          </Button>
        )
      }
    >
      <LoadSwap
        loading={addOns.isPending}
        skeleton={
          <Skeleton
            variant="rounded"
            height={mockupTokens.space.listItemHeight * SKELETON_ROWS}
            aria-label={t('common.loading')}
          />
        }
      >
        {addOns.isError && <EmptyNote role="alert">{t('catalogue.loadError')}</EmptyNote>}
        {addOns.isSuccess &&
          (active.length === 0 ? (
            <EmptyBlock>
              <TagIcon />
              <Typography variant="caption" component="p">
                {t('catalogue.addOns.empty')}
              </Typography>
            </EmptyBlock>
          ) : (
            <ListSurface>
              {active.map((addOn) => (
                <AddOnRow key={addOn.id} addOn={addOn} onOpen={onOpen} />
              ))}
            </ListSurface>
          ))}
      </LoadSwap>
      <ArchivedTail count={archived.length}>
        {archived.map((addOn) => (
          <ItemButton
            key={addOn.id}
            archived
            onClick={() => {
              onOpen(addOn)
            }}
          >
            <TagIcon />
            <RowText>
              <Typography variant="subtitle1" component="span" noWrap>
                {addOn.name}
              </Typography>
              <Typography variant="caption">{addOnCaption(addOn, t)}</Typography>
            </RowText>
            <Price muted>{money(addOn.priceMinor)}</Price>
            <StatusBadge tone="neutral">{t('catalogue.archivedBadge')}</StatusBadge>
          </ItemButton>
        ))}
      </ArchivedTail>
      {active.length > 0 && (
        <Typography variant="caption" component="p">
          {t('catalogue.addOns.stockNote')}
        </Typography>
      )}
    </SectionCard>
  )
}
