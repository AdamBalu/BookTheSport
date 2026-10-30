import { Typography } from '@mui/material'

import { useSupportGrantsRevoke } from 'src/api/endpoints/support-grants/support-grants'
import { ConfirmSecondaryButton } from 'src/components/AppDialog.styles'
import { ConfirmLabel } from 'src/components/ConfirmLabel'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { shortStaffName } from 'src/utils/shortName'

import { GrantHeader } from './GrantHeader'
import { joinCaption } from './supportAccess.format'
import { ActionRow } from './SupportAccessView.styles'
import { useGrantFeedback } from './useGrantFeedback'

import type { SupportGrantDto } from 'src/api/model'

// The grant support holds now (G-S1): until when and who approved it, what it lets support see, and "Zrušit přístup",
// which confirms in place before the grant moves to Historie (G-S1-revoke).
export const ActiveGrantCard = ({ grant }: { grant: SupportGrantDto }) => {
  const { t, when, succeeded, failed } = useGrantFeedback()
  const revoke = useSupportGrantsRevoke()
  const beat = useConfirmBeat()
  const approver = grant.approvedByName && shortStaffName(grant.approvedByName)
  const onRevoke = () => {
    revoke.mutate(
      { grantId: grant.id },
      {
        onSuccess: () => {
          beat.play(() => {
            succeeded(t('supportAccess.toast.revoked'))
          })
        },
        onError: failed,
      },
    )
  }
  return (
    <StackCard>
      <GrantHeader
        grant={grant}
        caption={joinCaption(
          grant.grantee?.email,
          approver ? t('supportAccess.approvedBy', { name: approver }) : t('supportAccess.approved'),
        )}
        badge={
          grant.validUntil && (
            <StatusBadge tone="done">
              {t('supportAccess.badge.activeUntil', { when: when(grant.validUntil, { absolute: true }) })}
            </StatusBadge>
          )
        }
      />
      <ActionRow>
        <Typography variant="caption" component="p" className="grow">
          {t('supportAccess.activeNote')}
        </Typography>
        <ConfirmSecondaryButton size="small" onClick={onRevoke} loading={revoke.isPending} data-done={beat.done}>
          <ConfirmLabel label={t('supportAccess.revoke')} doneLabel={t('supportAccess.revoked')} done={beat.done} />
        </ConfirmSecondaryButton>
      </ActionRow>
    </StackCard>
  )
}
