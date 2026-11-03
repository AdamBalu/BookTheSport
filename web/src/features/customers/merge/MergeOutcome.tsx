import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { CaptionNote } from 'src/components/CaptionNote'
import {
  AlertIcon,
  BellIcon,
  CalendarIcon,
  GiftIcon,
  InfoIcon,
  LockIcon,
  MailIcon,
  MembershipIcon,
  NoteIcon,
  PhoneIcon,
  StudentIcon,
  TagIcon,
  TicketIcon,
  WalletIcon,
} from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { ListSurface } from 'src/components/ListSurface.styles'
import { formatPhone } from 'src/utils/phone'

import { Grow, Item } from '../card/CustomerCardView.styles'
import { Section } from './MergeDialog.styles'

import type { ReactNode } from 'react'
import type { CentreModulesDto, MergePreviewDto } from 'src/api/model'

// "Do profilu … se přesune": a generic list of merge-preview's counts, in this order; a later card's step adds its
// row here (and its copy), a zero row stays shown unless its module is off. Orders follow their bookings and get no row.
const MOVE_ROWS: { key: string; icon: ReactNode; module?: keyof CentreModulesDto }[] = [
  { key: 'bookings', icon: <CalendarIcon />, module: 'reservations' },
  { key: 'watches', icon: <BellIcon />, module: 'reservations' },
  { key: 'memberships', icon: <StudentIcon /> },
  { key: 'notes', icon: <NoteIcon /> },
  { key: 'passes', icon: <TicketIcon />, module: 'passes' },
  { key: 'productMemberships', icon: <MembershipIcon />, module: 'passes' },
  { key: 'vouchers', icon: <GiftIcon />, module: 'vouchers' },
  { key: 'codeRedemptions', icon: <TagIcon />, module: 'vouchers' },
]

type MergeOutcomeProps = { preview: MergePreviewDto; survivor: string; duplicate: string }

const Change = ({ icon, title, caption }: { icon: ReactNode; title: string; caption: string }) => (
  <Item top>
    {icon}
    <Grow>
      <Typography variant="body1">{title}</Typography>
      <Typography variant="caption" component="p">
        {caption}
      </Typography>
    </Grow>
  </Item>
)

// What a confirmed merge does (G-M1): the counts that move, what else changes (each row only when it applies), what
// stays, and that it cannot be undone.
export const MergeOutcome = ({ preview, survivor, duplicate }: MergeOutcomeProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const modules = useCentreModules()
  const moves = MOVE_ROWS.filter(
    ({ key, module }) => module === undefined || modules[module] || (preview.moves[key] ?? 0) > 0,
  )
  const creditMoves = modules.credit || (preview.moves.creditMinor ?? 0) > 0
  const names = { survivor, duplicate }
  const from = preview.duplicate
  const changes = [
    preview.revokedMemberships > 0 && (
      <Change
        key="memberships"
        icon={<StudentIcon />}
        title={t('customerMerge.change.memberships', { count: preview.revokedMemberships })}
        caption={t('customerMerge.change.membershipsCaption', names)}
      />
    ),
    preview.fills.includes('phone') && from.phoneE164 && (
      <Change
        key="phone"
        icon={<PhoneIcon />}
        title={t('customerMerge.change.phone', { phone: formatPhone(from.phoneE164) })}
        caption={t('customerMerge.change.phoneCaption', names)}
      />
    ),
    preview.fills.includes('email') && from.email && (
      <Change
        key="email"
        icon={<MailIcon />}
        title={t('customerMerge.change.email', { email: from.email })}
        caption={t('customerMerge.change.emailCaption', names)}
      />
    ),
    preview.carriesBlock && (
      <Change
        key="block"
        icon={<LockIcon />}
        title={t('customerMerge.change.block')}
        caption={t('customerMerge.change.blockCaption', names)}
      />
    ),
  ].filter(Boolean)
  return (
    <>
      <Section>
        <Typography variant="subtitle1" component="h3">
          {t('customerMerge.moves', names)}
        </Typography>
        <ListSurface>
          {moves.map((row) => (
            <Item key={row.key}>
              {row.icon}
              <Typography variant="body1" className="grow">
                {t(`customerMerge.move.${row.key}`)}
              </Typography>
              <Typography variant="subtitle1" className="count">
                {preview.moves[row.key] ?? 0}
              </Typography>
            </Item>
          ))}
          {creditMoves && (
            <Item>
              <WalletIcon />
              <Typography variant="body1" className="grow">
                {t('customerMerge.move.creditMinor')}
              </Typography>
              <Typography variant="subtitle1" className="count">
                {money(preview.moves.creditMinor ?? 0)}
              </Typography>
            </Item>
          )}
        </ListSurface>
      </Section>
      {changes.length > 0 && (
        <Section>
          <Typography variant="subtitle1" component="h3">
            {t('customerMerge.changes')}
          </Typography>
          <ListSurface>{changes}</ListSurface>
        </Section>
      )}
      <CaptionNote>
        <InfoIcon />
        <span>{t('customerMerge.keeps', names)}</span>
      </CaptionNote>
      <InfoNote tone="warning">
        <AlertIcon />
        <Typography variant="caption" component="p">
          {t('customerMerge.final', names)}
        </Typography>
      </InfoNote>
    </>
  )
}
