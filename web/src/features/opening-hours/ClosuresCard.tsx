import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useResourceClosuresGetAll } from 'src/api/endpoints/resource-closures/resource-closures'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, BuildingIcon, CourtIcon, LockIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { SectionCard } from 'src/components/SectionCard'
import { StateView } from 'src/components/StateView'
import { StatusBadge } from 'src/components/StatusBadge'

import { ClosureDialog } from './ClosureDialog'
import { RowText } from './HoursCards.styles'
import { ListCardSkeleton } from './ListCardSkeleton'
import { CLOSURE_SKELETON_ROWS, LIST_PAGE_SIZE } from './openingHours.constants'
import { closureWhen, courtChoices, type Courts } from './openingHours.format'

import type { ResourceClosureDto } from 'src/api/model'

type DialogState = { open: false } | { open: true; closure: ResourceClosureDto | null }

// "Uzavření kurtů": closures not yet over, each court by its label (the building icon for a multi-purpose one),
// when and why; a row opens it, "Uzavřít kurt" a new one.
export const ClosuresCard = ({ courts, today }: { courts: Courts; today: string }) => {
  const { t, i18n } = useTranslation()
  const closures = useResourceClosuresGetAll({ pageSize: LIST_PAGE_SIZE })
  const [dialog, setDialog] = useState<DialogState>({ open: false })
  const context = { language: i18n.language, today }
  const holding = useSkeletonHold(closures.isPending)

  if (holding || closures.isPending)
    return (
      <LateSkeleton>
        <ListCardSkeleton rows={CLOSURE_SKELETON_ROWS} />
      </LateSkeleton>
    )

  return (
    <SectionCard
      title={t('openingHours.closure.title')}
      aside={
        <SecondaryButton
          size="small"
          startIcon={<LockIcon />}
          disabled={courts.choices.length === 0}
          onClick={() => {
            setDialog({ open: true, closure: null })
          }}
        >
          {t('openingHours.closure.createTitle')}
        </SecondaryButton>
      }
    >
      {closures.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('openingHours.closure.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={closures.isFetching}
              onClick={() => {
                void closures.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      {closures.isSuccess && closures.data.data.length === 0 && (
        <EmptyBlock dense>
          <LockIcon />
          <Typography variant="caption" component="p">
            {t('openingHours.closure.empty')}
          </Typography>
        </EmptyBlock>
      )}
      {closures.isSuccess && closures.data.data.length > 0 && (
        <ListSurface>
          {closures.data.data.map((closure) => (
            <ListRowButton
              key={closure.id}
              onClick={() => {
                setDialog({ open: true, closure })
              }}
            >
              {courts.multiPurpose(closure.resourceId) ? <BuildingIcon /> : <CourtIcon />}
              <RowText>
                <Typography variant="subtitle1" component="span">
                  {courts.label(closure.resourceId)}
                </Typography>
                <Typography variant="caption">
                  {t('openingHours.closure.caption', {
                    when: closureWhen(closure, context, t),
                    reason: closure.reason,
                  })}
                </Typography>
              </RowText>
              <StatusBadge tone="neutral">{t(`openingHours.closure.kinds.${closure.reasonKind}`)}</StatusBadge>
            </ListRowButton>
          ))}
        </ListSurface>
      )}
      <ClosureDialog
        open={dialog.open}
        closure={dialog.open ? dialog.closure : null}
        resourceChoices={courtChoices(courts, dialog.open ? (dialog.closure?.resourceId ?? null) : null)}
        today={today}
        onClose={() => {
          setDialog({ open: false })
        }}
      />
    </SectionCard>
  )
}
