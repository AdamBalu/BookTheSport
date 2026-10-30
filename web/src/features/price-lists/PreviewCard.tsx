import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Divider, Skeleton, Typography } from '@mui/material'

import { tokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { SearchIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { AppSelect } from 'src/components/select/AppSelect'
import { StackCard } from 'src/components/StackCard'
import { errorMessageKey } from 'src/utils/apiError'

import { defaultDate, previewCaption, type Slot } from './preview.format'
import { PreviewSlotPopover } from './PreviewSlotPopover'
import { PreviewResult, PreviewTitle } from './PriceListsView.styles'
import { usePricePreview } from './usePricePreview'

import type { ActivityDto, CustomerGroupDto, ResourceDto, SavePriceListDto } from 'src/api/model'

const MINOR_PER_MAJOR = 100
const DEFAULT_MINUTES = 60

type PreviewCardProps = {
  activity: ActivityDto
  courts: readonly ResourceDto[]
  groups: readonly CustomerGroupDto[]
  body: SavePriceListDto | null
  today: string
}

// PRC-9 "Náhled ceny": what a group pays for one slot under the form as it is on screen, priced by the server; a
// new group or slot glides the figure (design-language rule 3), an unpriced slot reads "Bez ceny" and why.
export const PreviewCard = ({ activity, courts, groups, body, today }: PreviewCardProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const [chosen, setChosen] = useState<Partial<Slot>>({})
  const [groupId, setGroupId] = useState<string | null>(null)
  const firstRow = body?.rows[0]
  const lengths = activity.offeredMinutes
  const defaults: Slot = {
    date: defaultDate(today, body?.validFrom ?? today, body?.validTo ?? '', firstRow?.weekdays ?? []),
    startMinute: firstRow?.startMinute ?? 0,
    minutes: lengths.includes(DEFAULT_MINUTES) ? DEFAULT_MINUTES : (lengths[0] ?? activity.minMinutes),
    resourceId: courts[0]?.id ?? '',
  }
  const slot = { ...defaults, ...chosen }
  if (!courts.some((court) => court.id === slot.resourceId)) slot.resourceId = defaults.resourceId
  const group = groups.find((entry) => entry.id === groupId) ?? groups[0]
  const request =
    body && group && slot.resourceId !== '' ? { activityId: activity.id, list: body, ...slot, groupId: group.id } : null
  const preview = usePricePreview(request)
  const data = preview.data
  const total = data?.priced === true ? data.totalMinor : null

  const unpricedReason = () => {
    if (slot.resourceId === '') return t('priceLists.courts.none')
    if (preview.isError) return t(errorMessageKey(preview.error))
    return data?.reason ? t(`pricing.preview.reason.${data.reason}`) : ''
  }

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
      <PreviewResult aria-live="polite">
        <Typography variant="caption" component="p">
          {t('priceLists.preview.pays')}
        </Typography>
        {request !== null && preview.isPending && (
          <Skeleton variant="text" width="50%" height={tokens.type.figure.size * tokens.type.figure.lineHeight} />
        )}
        {data && total !== null ? (
          <>
            <Typography variant="figure">
              <NumberGlide value={total} format={money} step={MINOR_PER_MAJOR} />
            </Typography>
            <Typography variant="caption" component="p">
              {previewCaption(data, slot.minutes, money, i18n.language, t)}
            </Typography>
          </>
        ) : (
          (preview.isFetched || slot.resourceId === '') && (
            <>
              <Typography variant="figure" className="unpriced">
                {t('priceLists.preview.unpriced')}
              </Typography>
              <Typography variant="caption" component="p">
                {unpricedReason()}
              </Typography>
            </>
          )
        )}
      </PreviewResult>
    </StackCard>
  )
}
