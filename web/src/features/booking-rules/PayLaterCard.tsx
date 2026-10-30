import { useState } from 'react'
import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { CourtIcon, ShieldIcon, UsersIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { ChosenBadges, GrowText, PayLaterRow } from './BookingRulesView.styles'
import { PayLaterPickerDialog } from './PayLaterPickerDialog'

import type { BookingRulesValues } from './bookingRules.schema'
import type { AppSelectOption } from 'src/components/select/selectOption'

type Kind = 'activities' | 'groups'

type PayLaterCardProps = {
  control: Control<BookingRulesValues>
  activityOptions: readonly AppSelectOption[]
  groupOptions: readonly AppSelectOption[]
  trustedProfileCount: number
}

const FIELD = { activities: 'activityIds', groups: 'groupIds' } as const
const ICON = { activities: <CourtIcon />, groups: <UsersIcon /> }

// "Platba později" (BKG-5): pay at the desk per sport and per group, each edited in its dialog (G27); trusted customers
// are flagged on the customer card, so their row only counts them.
export const PayLaterCard = ({ control, activityOptions, groupOptions, trustedProfileCount }: PayLaterCardProps) => {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Kind | null>(null)
  // Each opening mounts a fresh dialog (its draft starts from the form); it stays mounted while it closes.
  const [openings, setOpenings] = useState(0)
  const options = { activities: activityOptions, groups: groupOptions }

  const row = (kind: Kind) => (
    <Controller
      key={kind}
      control={control}
      name={FIELD[kind]}
      render={({ field }) => {
        const chosen = options[kind].filter((option) => field.value.includes(option.value))
        return (
          <PayLaterRow>
            {ICON[kind]}
            <GrowText component="div">
              <Typography variant="subtitle1">{t(`bookingRules.payLater.${kind}.title`)}</Typography>
              {chosen.length > 0 ? (
                <ChosenBadges>
                  {chosen.map((option) => (
                    <StatusBadge key={option.value} tone="accent">
                      {option.label}
                    </StatusBadge>
                  ))}
                </ChosenBadges>
              ) : (
                <Typography variant="caption" component="p">
                  {t('bookingRules.payLater.none')}
                </Typography>
              )}
            </GrowText>
            <Button
              variant="text"
              size="small"
              aria-label={t(`bookingRules.payLater.${kind}.edit`)}
              onClick={() => {
                setOpenings(openings + 1)
                setEditing(kind)
              }}
            >
              {t('bookingRules.payLater.editLabel')}
            </Button>
            {openings > 0 && (
              <PayLaterPickerDialog
                key={openings}
                open={editing === kind}
                kind={kind}
                options={options[kind]}
                chosen={field.value}
                onApply={(ids) => {
                  field.onChange(ids)
                  setEditing(null)
                }}
                onClose={() => {
                  setEditing(null)
                }}
              />
            )}
          </PayLaterRow>
        )
      }}
    />
  )

  return (
    <SectionCard title={t('bookingRules.payLater.title')}>
      <Typography variant="caption">{t('bookingRules.payLater.caption')}</Typography>
      <ListSurface>
        {row('activities')}
        {row('groups')}
        <PayLaterRow>
          <ShieldIcon />
          <GrowText component="div">
            <Typography variant="subtitle1">{t('bookingRules.payLater.trusted.title')}</Typography>
            <Typography variant="caption" component="p">
              {t('bookingRules.payLater.trusted.caption', { count: trustedProfileCount })}
            </Typography>
          </GrowText>
        </PayLaterRow>
      </ListSurface>
    </SectionCard>
  )
}
