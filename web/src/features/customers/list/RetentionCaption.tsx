import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Skeleton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getRetentionGetQueryKey,
  retentionImpact,
  useRetentionGet,
  useRetentionSave,
} from 'src/api/endpoints/customer-data/customer-data'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { AppSelect } from 'src/components/select/AppSelect'
import { useConfirmBeat } from 'src/components/useConfirmBeat'

import { RetentionRow } from './CustomersListView.styles'
import { type Shortening, ShortenRetentionDialog } from './ShortenRetentionDialog'

import type { RetentionDto } from 'src/api/model'

// What the dropdown offers (§2.6); the api takes any month count between 12 and 120, so another one still shows.
const PERIODS = [12, 24, 36, 48, 60, 84, 120]

const RetentionField = ({ retention }: { retention: RetentionDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const save = useRetentionSave()
  const beat = useConfirmBeat()
  const saved = retention.anonymiseAfterMonths
  const [months, setMonths] = useState(saved)
  const [shortening, setShortening] = useState<Shortening | null>(null)
  const autosave = useFieldAutosave<number>({
    initial: saved,
    save: (value) =>
      save.mutateAsync({ data: { anonymiseAfterMonths: value } }).then(
        (answer) => {
          queryClient.setQueryData(getRetentionGetQueryKey(), answer)
          if (shortening) {
            beat.play(() => {
              setShortening(null)
            })
          }
        },
        (error: unknown) => {
          setShortening(null)
          throw error
        },
      ),
    describe: () => ({ message: t('components.fieldSave.failed'), action: 'retry' }),
  })
  const choose = (value: number) => {
    setMonths(value)
    autosave.commit(value)
  }
  // Measured against what is saved, not what is shown: after a failed save the field shows a value nobody confirmed.
  const pick = async (value: number) => {
    if (value === months) return
    if (value > saved) {
      choose(value)
      return
    }
    try {
      const { affected } = await retentionImpact({ months: value })
      if (affected > 0) setShortening({ months: value, affected })
      else choose(value)
    } catch {
      enqueueSnackbar(t('components.fieldSave.failed'), { variant: 'error' })
    }
  }
  const label = t('customers.retention.label')
  const periods = PERIODS.includes(months) ? PERIODS : [...PERIODS, months].sort((a, b) => a - b)
  return (
    <RetentionRow>
      <Typography variant="caption">{t('customers.retention.lead')}</Typography>
      <AppSelect
        label={label}
        sheetTitle={label}
        value={String(months)}
        options={periods.map((period) => ({
          value: String(period),
          label: PERIODS.includes(period)
            ? t(`customers.retention.after.${String(period)}`)
            : t('customers.retention.afterMonths', { count: period }),
        }))}
        onChange={(value) => void pick(Number(value))}
      />
      <FieldSaveAnchor>
        <Typography variant="caption" className="tnum">
          {t('customers.retention.nextRun', { count: retention.nextRunCount })}
        </Typography>
        <FieldSaveStatus place="after" status={autosave.status} onAction={autosave.retry} />
      </FieldSaveAnchor>
      <ShortenRetentionDialog
        shortening={shortening}
        pending={save.isPending}
        done={beat.done}
        onConfirm={() => {
          if (shortening) choose(shortening.months)
        }}
        onClose={() => {
          setShortening(null)
        }}
      />
    </RetentionRow>
  )
}

// G-D4, a centre admin's: when inactive customers are anonymised and how many the next run takes.
export const RetentionCaption = () => {
  const retention = useRetentionGet()
  const holding = useSkeletonHold(retention.isPending)
  if (holding || retention.isPending) {
    return (
      <Typography variant="caption" component="p" aria-busy>
        <LateSkeleton inline>
          <Skeleton width="60%" />
        </LateSkeleton>
      </Typography>
    )
  }
  if (retention.isError) return null
  return <RetentionField retention={retention.data} />
}
