import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useOpeningExceptionsGetAll } from 'src/api/endpoints/opening-hours/opening-hours'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, CalendarIcon, PlusIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { SectionCard } from 'src/components/SectionCard'
import { StateView } from 'src/components/StateView'
import { StatusBadge } from 'src/components/StatusBadge'

import { ExceptionDialog } from './ExceptionDialog'
import { RowText } from './HoursCards.styles'
import { ListCardSkeleton } from './ListCardSkeleton'
import { EXCEPTION_SKELETON_ROWS, LIST_PAGE_SIZE } from './openingHours.constants'
import { courtChoices, type Courts, formatDates, formatRange, formatShortRange } from './openingHours.format'

import type { OpeningExceptionDto } from 'src/api/model'

type DialogState = { open: false } | { open: true; exception: OpeningExceptionDto | null }

// "Výjimky": every exception ending today or later, the centre's and the courts' (D5, the scope in the caption);
// a row opens it, "Přidat výjimku" a new one.
export const ExceptionsCard = ({ courts, today }: { courts: Courts; today: string }) => {
  const { t, i18n } = useTranslation()
  const exceptions = useOpeningExceptionsGetAll({ pageSize: LIST_PAGE_SIZE })
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const context = { language: i18n.language, today }
  const holding = useSkeletonHold(exceptions.isPending)

  if (holding || exceptions.isPending)
    return (
      <LateSkeleton>
        <ListCardSkeleton rows={EXCEPTION_SKELETON_ROWS} />
      </LateSkeleton>
    )

  const scopeName = ({ resourceId }: OpeningExceptionDto) =>
    resourceId === null ? t('openingHours.scope.centre') : courts.label(resourceId)
  const caption = (exception: OpeningExceptionDto) => {
    if (!exception.range) return scopeName(exception)
    const hours = t('openingHours.exception.changedHours', { hours: formatRange(exception.range) })
    return exception.resourceId === null
      ? hours
      : t('openingHours.exception.scoped', { scope: scopeName(exception), hours })
  }

  return (
    <SectionCard
      title={t('openingHours.exception.title')}
      aside={
        <Button
          variant="text"
          size="small"
          startIcon={<PlusIcon />}
          onClick={() => {
            setDialog({ open: true, exception: null })
          }}
        >
          {t('openingHours.exception.add')}
        </Button>
      }
    >
      {exceptions.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('openingHours.exception.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={exceptions.isFetching}
              onClick={() => {
                void exceptions.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      {exceptions.isSuccess && exceptions.data.data.length === 0 && (
        <EmptyBlock dense>
          <CalendarIcon />
          <Typography variant="caption" component="p">
            {t('openingHours.exception.empty')}
          </Typography>
        </EmptyBlock>
      )}
      {exceptions.isSuccess && exceptions.data.data.length > 0 && (
        <ListSurface>
          {exceptions.data.data.map((exception) => (
            <ListRowButton
              key={exception.id}
              onClick={() => {
                setDialog({ open: true, exception })
              }}
            >
              <CalendarIcon />
              <RowText>
                <Typography variant="subtitle1" component="span">
                  {t('openingHours.exception.row', {
                    dates: formatDates(exception.dateFrom, exception.dateTo, context, t),
                    reason: exception.reason,
                  })}
                </Typography>
                <Typography variant="caption">{caption(exception)}</Typography>
              </RowText>
              {exception.range ? (
                <StatusBadge tone="pending">{formatShortRange(exception.range)}</StatusBadge>
              ) : (
                <StatusBadge tone="danger">{t('openingHours.exception.closed')}</StatusBadge>
              )}
            </ListRowButton>
          ))}
        </ListSurface>
      )}
      <ExceptionDialog
        open={dialog.open}
        exception={dialog.open ? dialog.exception : null}
        resourceChoices={courtChoices(courts, dialog.open ? (dialog.exception?.resourceId ?? null) : null)}
        today={today}
        onClose={() => {
          setDialog({ open: false })
        }}
      />
    </SectionCard>
  )
}
