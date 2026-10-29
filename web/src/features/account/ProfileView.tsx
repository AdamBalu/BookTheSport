import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { useMeSetMarketingConsent } from 'src/api/endpoints/me/me'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { EditIcon, LogoutIcon } from 'src/components/icons/icons'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { ProfileEditDialog } from './ProfileEditDialog'
import { ProfileSettings } from './ProfileSettings'
import { Columns, Group, Grow, IdentityCard, TitleBar } from './ProfileView.styles'
import { useMeRefresh } from './useMeRefresh'

const MARKETING_LABEL_ID = 'profile-marketing-label'

// screen-account-profile, the sections this card owns: identity, language, appearance, marketing, sign-out.
export const ProfileView = () => {
  const { t } = useTranslation()
  const refresh = useMeRefresh()
  const { signOut } = useAuthActions()
  const profile = useMe().data?.profile
  const [editOpen, setEditOpen] = useState(false)
  const setMarketing = useMeSetMarketingConsent()

  if (!profile) return null
  const contact = [profile.email, profile.phone && formatPhone(profile.phone)].filter(Boolean).join(' · ')

  const changeMarketing = (granted: boolean) => {
    setMarketing.mutate({ data: { granted } }, refresh)
  }
  // The switch shows the new value at once and falls back to the profile's value if the request fails.
  const marketing = setMarketing.isPending ? setMarketing.variables.data.granted : profile.marketingConsent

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
          <ProfileSettings />
        </SectionColumn>
        <SectionColumn>
          <Group>
            <Typography variant="subtitle1" component="h2">
              {t('account.profile.notifications')}
            </Typography>
            <ListSurface>
              <ListRow>
                <Grow id={MARKETING_LABEL_ID}>{t('account.profile.marketing')}</Grow>
                <ToggleSwitch
                  checked={marketing}
                  slotProps={{ input: { 'aria-labelledby': MARKETING_LABEL_ID } }}
                  onChange={(_, granted) => {
                    changeMarketing(granted)
                  }}
                />
              </ListRow>
            </ListSurface>
          </Group>
          <Group>
            <Typography variant="subtitle1" component="h2">
              {t('account.profile.myData')}
            </Typography>
            <ListSurface>
              <ListRowButton onClick={() => void signOut()}>
                <LogoutIcon />
                {t('account.profile.signOut')}
              </ListRowButton>
            </ListSurface>
          </Group>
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
