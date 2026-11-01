import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { AlertIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { errorMessageKey } from 'src/utils/apiError'

import { ImpactSurface, ImpactTitle } from './GroupDialog.styles'

import type { GroupValues } from './group.schema'
import type { GroupImpact } from './useGroupImpact'
import type { GroupValidityDto, GroupValidityImpactDto } from 'src/api/model'

type ImpactCardProps = {
  control: Control<GroupValues>
  memberCount: number
  rule: GroupValidityDto
  impact: GroupImpact
}

const outcomeKey = (rule: GroupValidityDto, impact: GroupValidityImpactDto) => {
  if (impact.memberCount === 0) return 'customerGroups.impact.recomputeNone'
  if (rule.kind === 'permanent') return 'customerGroups.impact.recomputePermanent'
  if (rule.kind === 'months') return 'customerGroups.impact.recomputeMonths'
  return 'customerGroups.impact.recomputeRule'
}

// The edit state's warning card (XC-26): the changed rule applies to new members, or — explicitly — is recomputed
// for today's members with what /impact says it does; a document's expiry cannot be recomputed (G9), nor a rule that
// would overlap a member's other membership.
export const ImpactCard = ({ control, memberCount, rule, impact }: ImpactCardProps) => {
  const { t, i18n } = useTranslation()
  const { status, impact: answer } = impact
  const holding = useSkeletonHold(status !== 'document' && status !== 'conflict' && status !== 'failed' && !answer)
  const recomputeCaption = () => {
    if (status === 'document') return t('customerGroups.impact.documentCaption')
    if (status === 'conflict') return t('customerGroups.impact.conflictCaption')
    if (status === 'failed') return t(errorMessageKey(impact.error, 'customerGroups.impact.loadError'))
    if (holding || !answer)
      return (
        <LateSkeleton inline>
          <Skeleton variant="text" role="status" aria-busy="true" aria-label={t('common.loading')} />
        </LateSkeleton>
      )
    const count = answer.memberCount
    const outcome =
      answer.uniformValidUntil && count > 0
        ? t('customerGroups.impact.recomputeTo', {
            count,
            date: formatDate(dayjs(answer.uniformValidUntil), i18n.language),
          })
        : t(outcomeKey(rule, answer), { count })
    return answer.endEarlierCount > 0
      ? `${outcome}${t('customerGroups.impact.endEarlier', { count: answer.endEarlierCount })}`
      : outcome
  }

  return (
    <ImpactSurface>
      <ImpactTitle>
        <AlertIcon />
        <Typography variant="subtitle1" component="p">
          {t('customerGroups.impact.title', { count: answer?.memberCount ?? memberCount })}
        </Typography>
      </ImpactTitle>
      <Controller
        name="scope"
        control={control}
        render={({ field }) => (
          <ChoiceGroup
            name={field.name}
            label={t('customerGroups.impact.label')}
            srOnlyLabel
            stacked
            raised
            value={status === 'ready' ? field.value : 'new'}
            onChange={field.onChange}
            onBlur={field.onBlur}
            options={[
              {
                value: 'new',
                title: t('customerGroups.impact.newOnly'),
                caption: t('customerGroups.impact.newOnlyCaption'),
              },
              {
                value: 'existing',
                title: t('customerGroups.impact.recompute'),
                caption: recomputeCaption(),
                disabled: status !== 'ready',
              },
            ]}
          />
        )}
      />
      {status === 'document' && (
        <Typography variant="caption" component="p">
          {t('customerGroups.impact.documentNote')}
        </Typography>
      )}
    </ImpactSurface>
  )
}
