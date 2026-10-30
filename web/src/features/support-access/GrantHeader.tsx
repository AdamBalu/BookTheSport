import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Avatar } from 'src/components/Avatar'
import { InfoNote } from 'src/components/InfoNote'

import { granteeInitials, granteeName } from './supportAccess.format'
import { Grow, WhoRow } from './SupportAccessView.styles'

import type { ReactNode } from 'react'
import type { SupportGrantDto } from 'src/api/model'

type GrantHeaderProps = { grant: SupportGrantDto; caption: string; badge: ReactNode }

// The top of a pending or active card (G-S1): who asked and from where, the state badge, then the reason as written.
export const GrantHeader = ({ grant, caption, badge }: GrantHeaderProps) => {
  const { t } = useTranslation()
  return (
    <>
      <WhoRow>
        <Avatar aria-hidden>{granteeInitials(grant)}</Avatar>
        <Grow>
          <Typography variant="subtitle1" component="h3">
            {t('supportAccess.grantee', { name: granteeName(grant, t) })}
          </Typography>
          <Typography variant="caption" component="p">
            {caption}
          </Typography>
        </Grow>
        {badge}
      </WhoRow>
      <InfoNote tone="muted">
        <Typography variant="body1">{t('supportAccess.reason', { reason: grant.reason })}</Typography>
      </InfoNote>
    </>
  )
}
