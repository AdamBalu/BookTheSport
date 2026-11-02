import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { useMe } from 'src/auth/useMe'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { Avatar } from 'src/components/Avatar'
import { EditIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { DocumentStatusRow } from './DocumentStatusRow'
import { MyDataSection } from './MyDataSection'
import { ProfileEditDialog } from './ProfileEditDialog'
import { ProfileSettings } from './ProfileSettings'
import { Columns, Group, Grow, IdentityCard, TitleBar } from './ProfileView.styles'
import { useMarketingSetting } from './useMarketingSetting'
import { useReminderSetting } from './useReminderSetting'

const MARKETING_LABEL_ID = 'profile-marketing-label'
const REMINDER_LABEL_ID = 'profile-reminder-label'

// screen-account-profile, the sections this card owns: identity, document status, language, appearance, marketing, my data.
export const ProfileView = () => {
  const { t } = useTranslation()
  const profile = useMe().data?.profile
  const { reservations, studentStatus } = useCentreModules()
  const { documentGroup } = useCentre().offers
  const [editOpen, setEditOpen] = useState(false)
  const marketing = useMarketingSetting(profile?.marketingConsent ?? false)
  const reminder = useReminderSetting(profile?.reminderEmails ?? false)

  if (!profile) return null
  const contact = [profile.email, profile.phone && formatPhone(profile.phone)].filter(Boolean).join(' · ')
  const statuses = studentStatus ? profile.documentStatuses : []

  return (
    <>
      <TitleBar>
        <Typography variant="h1">{t('account.profile.title')}</Typography>
      </TitleBar>
      <Columns>
        <SectionColumn>
          <IdentityCard>
            <Avatar aria-hidden>{initials(profile.firstName, profile.lastName)}</Avatar>
            <Grow>
              <Typography variant="subtitle1">{`${profile.firstName} ${profile.lastName}`}</Typography>
              <Typography variant="caption" component="p">
                {contact}
              </Typography>
            </Grow>
            <IconButton
              aria-label={t('account.profile.edit')}
              onClick={() => {
                setEditOpen(true)
              }}
            >
              <EditIcon />
            </IconButton>
          </IdentityCard>
          {statuses.map((status) => (
            <DocumentStatusRow key={status.groupId} status={status} />
          ))}
          {!reservations && documentGroup && statuses.length === 0 && (
            <Typography variant="caption" component="p">
              {t('publicHome.student')}
            </Typography>
          )}
          <ProfileSettings />
        </SectionColumn>
        <SectionColumn>
          <Group>
            <Typography variant="subtitle1" component="h2">
              {t('account.profile.notifications')}
            </Typography>
            <ListSurface>
              {reservations && profile.reminderLeadHours > 0 && (
                <ListRow>
                  <Grow id={REMINDER_LABEL_ID}>
                    {t('account.profile.reminder', { hours: profile.reminderLeadHours })}
                  </Grow>
                  <ToggleSwitch
                    checked={reminder.value}
                    slotProps={{ input: { 'aria-labelledby': REMINDER_LABEL_ID } }}
                    onChange={(_, enabled) => {
                      reminder.change(enabled)
                    }}
                  />
                </ListRow>
              )}
              <ListRow>
                <Grow id={MARKETING_LABEL_ID}>{t('account.profile.marketing')}</Grow>
                <ToggleSwitch
                  checked={marketing.value}
                  slotProps={{ input: { 'aria-labelledby': MARKETING_LABEL_ID } }}
                  onChange={(_, granted) => {
                    marketing.change(granted)
                  }}
                />
              </ListRow>
            </ListSurface>
          </Group>
          <MyDataSection />
        </SectionColumn>
      </Columns>
      <ProfileEditDialog
        profile={profile}
        open={editOpen}
        onClose={() => {
          setEditOpen(false)
        }}
      />
    </>
  )
}
