import { useState } from 'react'
import { Typography } from '@mui/material'

import { useSupportGrantsDecline } from 'src/api/endpoints/support-grants/support-grants'
import { ApproveSupportGrantReqDtoHours, type SupportGrantDto } from 'src/api/model'
import { Button } from 'src/components/Button'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { ApproveDialog } from './ApproveDialog'
import { GrantHeader } from './GrantHeader'
import { joinCaption } from './supportAccess.format'
import { ActionRow } from './SupportAccessView.styles'
import { useGrantFeedback } from './useGrantFeedback'

type Hours = `${ApproveSupportGrantReqDtoHours}`

const HOURS = Object.values(ApproveSupportGrantReqDtoHours)
const SEGMENT: Record<ApproveSupportGrantReqDtoHours, Hours> = { 24: '24', 48: '48', 72: '72' }
const segmentOf = (hours: ApproveSupportGrantReqDtoHours) => SEGMENT[hours]

// A request waiting for the centre admin (G-S1): who, why and when; the 24 / 48 / 72 h choice (24 h first), decline,
// or approve through its confirm dialog.
export const PendingRequestCard = ({ grant }: { grant: SupportGrantDto }) => {
  const { t, when, succeeded, failed } = useGrantFeedback()
  const decline = useSupportGrantsDecline()
  const [hours, setHours] = useState<ApproveSupportGrantReqDtoHours>(ApproveSupportGrantReqDtoHours.NUMBER_24)
  const [approving, setApproving] = useState(false)
  const onDecline = () => {
    decline.mutate(
      { grantId: grant.id },
      {
        onSuccess: () => {
          succeeded(t('supportAccess.toast.declined'))
        },
        onError: failed,
      },
    )
  }
  return (
    <StackCard>
      <GrantHeader
        grant={grant}
        caption={joinCaption(grant.grantee?.email, t('supportAccess.requested', { when: when(grant.requestedAt) }))}
        badge={<StatusBadge tone="pending">{t('supportAccess.badge.pending')}</StatusBadge>}
      />
      <ActionRow>
        <Typography variant="subtitle1" component="span">
          {t('supportAccess.duration.label')}
        </Typography>
        <SegmentedControl<Hours>
          label={t('supportAccess.duration.aria')}
          value={segmentOf(hours)}
          options={HOURS.map((value) => ({
            value: segmentOf(value),
            label: t('supportAccess.duration.option', { hours: value }),
          }))}
          onChange={(value) => {
            setHours(HOURS.find((option) => segmentOf(option) === value) ?? hours)
          }}
          onSurface
        />
        <span className="grow" />
        <Button variant="text" size="small" onClick={onDecline} loading={decline.isPending}>
          {t('supportAccess.decline')}
        </Button>
        <Button
          size="small"
          disabled={decline.isPending}
          onClick={() => {
            setApproving(true)
          }}
        >
          {t('supportAccess.approve.open')}
        </Button>
      </ActionRow>
      <Typography variant="caption" component="p">
        {t('supportAccess.lapseNote')}
      </Typography>
      <ApproveDialog
        grant={grant}
        hours={hours}
        open={approving}
        onClose={() => {
          setApproving(false)
        }}
      />
    </StackCard>
  )
}
