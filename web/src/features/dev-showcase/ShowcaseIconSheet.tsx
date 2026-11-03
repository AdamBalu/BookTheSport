import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CourtSurface, SportPreset } from 'src/api/model'
import {
  BenefitCardIcon,
  BookingsIcon,
  GroupIcon,
  MembershipIcon,
  MergeIcon,
  ModulesIcon,
  NoteIcon,
  RefundIcon,
  RulesIcon,
  SettingsIcon,
  WalletIcon,
} from 'src/components/icons/icons'
import { SportIcon } from 'src/components/icons/SportIcon'
import { SURFACE_ICON } from 'src/components/icons/surfaceIcon'

import { IconRow, IconSheet, LargeIcon, Section } from './ComponentShowcase.styles'

import type { ReactNode } from 'react'

const OWN_ICONS = {
  rules: <RulesIcon />,
  refund: <RefundIcon />,
  bookings: <BookingsIcon />,
  group: <GroupIcon />,
  membership: <MembershipIcon />,
  modules: <ModulesIcon />,
  note: <NoteIcon />,
  merge: <MergeIcon />,
  settings: <SettingsIcon />,
  wallet: <WalletIcon />,
  benefitCard: <BenefitCardIcon />,
}

const row = (key: string, icon: ReactNode, label: string) => (
  <IconRow key={key} data-testid={`icon-${key}`}>
    <LargeIcon>{icon}</LargeIcon>
    {icon}
    <Typography variant="caption">{label}</Typography>
  </IconRow>
)

export const ShowcaseIconSheet = () => {
  const { t } = useTranslation()
  return (
    <Section aria-labelledby="icons-title">
      <Typography id="icons-title" variant="h2">
        {t('devShowcase.icons.title')}
      </Typography>
      <IconSheet>
        {Object.values(SportPreset).map((preset) => row(preset, <SportIcon preset={preset} />, preset))}
        {row('generic', <SportIcon preset={null} />, t('devShowcase.icons.generic'))}
        {Object.values(CourtSurface).map((surface) =>
          row(`surface-${surface}`, SURFACE_ICON[surface], t(`catalogue.surface.${surface}`)),
        )}
        {Object.entries(OWN_ICONS).map(([key, icon]) => row(key, icon, t(`devShowcase.icons.own.${key}`)))}
      </IconSheet>
    </Section>
  )
}
