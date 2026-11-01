import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Divider, Skeleton, Typography } from '@mui/material'

import { tokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { SearchIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { AppSelect } from 'src/components/select/AppSelect'
import { StackCard } from 'src/components/StackCard'
import { errorMessageKey } from 'src/utils/apiError'

import { defaultDate, previewCaption, type Slot } from './preview.format'
import { PreviewSlotPopover } from './PreviewSlotPopover'
import { LiveText, PreviewResult, PreviewTitle } from './PriceListsView.styles'
import { usePricePreview } from './usePricePreview'

import type { ActivityDto, CustomerGroupDto, ResourceDto, SavePriceListDto } from 'src/api/model'

const MINOR_PER_MAJOR = 100
const DEFAULT_MINUTES = 60

type PreviewCardProps = {
  activity: ActivityDto
  courts: readonly ResourceDto[]
  groups: readonly CustomerGroupDto[]
  body: SavePriceListDto | null
  // The form's dates and first band, which place the default Termín even while the form is invalid.
  basis: { validFrom: string; validTo: string; weekdays: readonly number[]; startMinute: number }
  today: string
}

// PRC-9 "Náhled ceny": what a group pays for one slot under the form as it is on screen, priced by the server; a
// new group or slot glides the figure (design-language rule 3), an unpriced slot reads "Bez ceny" and why. An
// answer for an older form is muted and busy until the current one arrives; screen readers hear only settled results.
export const PreviewCard = ({ activity, courts, groups, body, basis, today }: PreviewCardProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const [chosen, setChosen] = useState<Partial<Slot>>({})
  const [groupId, setGroupId] = useState<string | null>(null)
  const lengths = activity.offeredMinutes
  const defaults: Slot = {
    date: defaultDate(today, basis.validFrom, basis.validTo, basis.weekdays),
    startMinute: basis.startMinute,
    minutes: lengths.includes(DEFAULT_MINUTES) ? DEFAULT_MINUTES : (lengths[0] ?? activity.minMinutes),
    resourceId: courts[0]?.id ?? '',
  }
  const slot = { ...defaults, ...chosen }
  if (!courts.some((court) => court.id === slot.resourceId)) slot.resourceId = defaults.resourceId
  const group = groups.find((entry) => entry.id === groupId) ?? groups[0]
  const request =
    body && group && slot.resourceId !== '' ? { activityId: activity.id, list: body, ...slot, groupId: group.id } : null
  const preview = usePricePreview(request)
  const { data } = preview
  const total = data?.priced === true ? data.totalMinor : null
  const busy = request !== null && preview.settling

  const unpricedReason = () => {
    if (slot.resourceId === '') return t('priceLists.courts.none')
    if (body === null) return t('priceLists.preview.invalidForm')
    if (preview.isError) return t(errorMessageKey(preview.error))
    return data?.reason ? t(`pricing.preview.reason.${data.reason}`) : ''
  }
  const priced = request !== null && data !== undefined && total !== null
  const unpriced = request === null || (!priced && preview.isFetched)
  const holding = useSkeletonHold(!priced && !unpriced)
  const caption = priced ? previewCaption(data, slot.minutes, money, i18n.language, t) : unpricedReason()
  const figure = priced ? money(total) : t('priceLists.preview.unpriced')

  return (
    <StackCard>
      <PreviewTitle>
        <SearchIcon />
        <Typography variant="h2">{t('priceLists.preview.title')}</Typography>
      </PreviewTitle>
      <PreviewSlotPopover
        slot={slot}
        activity={activity}
        courts={courts}
        onChange={(next) => {
          setChosen((current) => ({ ...current, ...next }))
        }}
      />
      <FieldFrame label={t('priceLists.preview.group')}>
        <AppSelect
          field
          onSurface
          label={t('priceLists.preview.group')}
          sheetTitle={t('priceLists.preview.group')}
          value={group?.id ?? null}
          options={groups.map((entry) => ({ value: entry.id, label: entry.name }))}
          onChange={setGroupId}
        />
      </FieldFrame>
      <Divider />
      <PreviewResult aria-busy={busy}>
        <Typography variant="caption" component="p">
          {t('priceLists.preview.pays')}
        </Typography>
        {holding && (
          <LateSkeleton>
            <Skeleton variant="text" width="50%" height={tokens.type.figure.size * tokens.type.figure.lineHeight} />
            <Typography variant="caption" component="p">
              <Skeleton variant="text" width="80%" />
            </Typography>
          </LateSkeleton>
        )}
        {!holding && (priced || unpriced) && (
          <>
            <Typography variant="figure" aria-hidden className={priced && !busy ? undefined : 'muted'}>
              {priced ? <NumberGlide value={total} format={money} step={MINOR_PER_MAJOR} /> : figure}
            </Typography>
            <Typography variant="caption" component="p" aria-hidden>
              {caption}
            </Typography>
          </>
        )}
        <LiveText role="status">{(priced || unpriced) && !busy ? `${figure}. ${caption}` : ''}</LiveText>
      </PreviewResult>
    </StackCard>
  )
}
