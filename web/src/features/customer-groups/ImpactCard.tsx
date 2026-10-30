import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { AlertIcon } from 'src/components/icons/icons'

import { ImpactSurface, ImpactTitle } from './GroupDialog.styles'

import type { GroupValues } from './group.schema'
import type { GroupValidityDto, GroupValidityImpactDto } from 'src/api/model'

type ImpactCardProps = {
  control: Control<GroupValues>
  memberCount: number
  rule: GroupValidityDto
  impact: GroupValidityImpactDto | undefined
  recomputable: boolean
}

// The edit state's warning card (XC-26): the changed rule applies to new members, or — explicitly — is recomputed
// for today's members with what /impact says it does; a document's expiry cannot be recomputed (G9).
export const ImpactCard = ({ control, memberCount, rule, impact, recomputable }: ImpactCardProps) => {
  const { t, i18n } = useTranslation()
  const recomputeCaption = () => {
    if (!recomputable) return t('customerGroups.impact.documentCaption')
    if (!impact) return <Skeleton variant="text" aria-label={t('common.loading')} />
    const count = impact.memberCount
    const outcome = impact.uniformValidUntil
      ? t('customerGroups.impact.recomputeTo', {
          count,
          date: formatDate(dayjs(impact.uniformValidUntil), i18n.language),
        })
      : t(
          rule.kind === 'permanent'
            ? 'customerGroups.impact.recomputePermanent'
            : 'customerGroups.impact.recomputeMonths',
          {
            count,
          },
        )
    return impact.endEarlierCount > 0
      ? `${outcome}${t('customerGroups.impact.endEarlier', { count: impact.endEarlierCount })}`
      : outcome
  }

  return (
    <ImpactSurface>
      <ImpactTitle>
        <AlertIcon />
        <Typography variant="subtitle1" component="p">
          {t('customerGroups.impact.title', { count: memberCount })}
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
            value={recomputable ? field.value : 'new'}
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
                disabled: !recomputable,
              },
            ]}
          />
        )}
      />
      {!recomputable && (
        <Typography variant="caption" component="p">
          {t('customerGroups.impact.documentNote')}
        </Typography>
      )}
    </ImpactSurface>
  )
}
