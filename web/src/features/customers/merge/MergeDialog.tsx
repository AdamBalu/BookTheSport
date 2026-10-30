import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useMergePreview } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { Grid2 } from 'src/components/Grid2'
import { AlertIcon, LockIcon } from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { errorMessageKey } from 'src/utils/apiError'

import { MergeOutcome } from './MergeOutcome'
import { MergeSide } from './MergeSide'
import { useMergeProfiles } from './useMergeProfiles'

import type { MergePreviewDto, ProfileSideDto } from 'src/api/model'

type MergeCandidate = Pick<ProfileSideDto, 'id' | 'hasAccount'>

// The two profiles as their caller has them: the card's own customer first, or a duplicate pair's older profile.
export type MergePair = readonly [MergeCandidate, MergeCandidate]

type MergeDialogProps = {
  open: boolean
  pair: MergePair | null
  onClose: () => void
  onMerged?: (survivorId: string) => void
}

const NO_PAIR: MergePair = [
  { id: '', hasAccount: false },
  { id: '', hasAccount: false },
]

const { customersList: list } = mockupTokens

const fullName = (side: ProfileSideDto) => `${side.firstName} ${side.lastName}`

const isOf = (preview: MergePreviewDto, [first, second]: MergePair) =>
  [preview.survivor.id, preview.duplicate.id].sort().join() === [first.id, second.id].sort().join()

// G-M1: merge one profile into another. A profile with an account always stays (locked: an account profile is never
// merged away, so the pair is oriented and "account on the duplicate" never shows); with no account on either side
// staff pick which one stays and the preview follows the choice; two accounts are refused. The counts and changes
// come from merge-preview; the confirm interaction ends in "Sloučeno".
export const MergeDialog = ({ open, pair, onClose, onMerged }: MergeDialogProps) => {
  const { t } = useTranslation()
  const radioName = useId()
  const current = pair ?? NO_PAIR
  const [first, second] = current
  const key = `${first.id}:${second.id}`
  const [choice, setChoice] = useState<{ key: string; survivorId: string } | null>(null)
  const { submit, pending, done } = useMergeProfiles((survivorId) => {
    onClose()
    onMerged?.(survivorId)
  })
  const locked = first.hasAccount !== second.hasAccount
  const selectable = !first.hasAccount && !second.hasAccount
  const survivorId =
    selectable && choice?.key === key ? choice.survivorId : locked && second.hasAccount ? second.id : first.id
  const duplicateId = survivorId === first.id ? second.id : first.id
  const preview = useMergePreview(
    survivorId,
    { duplicateId },
    { query: { enabled: open && pair !== null, placeholderData: keepPreviousData, refetchOnWindowFocus: false } },
  )
  const data = preview.data && isOf(preview.data, current) ? preview.data : undefined
  const { showLoader } = useLoaderVisibility(open && !data && !preview.isError)
  const settled = data?.survivor.id === survivorId
  const refused = data?.refusal ?? null
  if (pair === null) return null

  const sideOf = (id: string) => (data?.survivor.id === id ? data.survivor : data?.duplicate)
  const survivor = sideOf(survivorId)
  const duplicate = sideOf(duplicateId)
  const body = () => {
    if (preview.isError && !data)
      return (
        <InfoNote tone="warning" role="alert">
          <AlertIcon />
          <Typography variant="caption" component="p">
            {t(errorMessageKey(preview.error, 'customerMerge.loadError'))}
          </Typography>
        </InfoNote>
      )
    if (!data || !survivor || !duplicate)
      return showLoader ? (
        <Grid2 aria-busy="true" aria-label={t('common.loading')}>
          <Skeleton variant="rounded" height={mockupTokens.customerCard.skeletonBlock} />
          <Skeleton variant="rounded" height={mockupTokens.customerCard.skeletonBlock} />
        </Grid2>
      ) : null
    return (
      <>
        {selectable && (
          <Typography variant="caption" component="p">
            {t('customerMerge.choose')}
          </Typography>
        )}
        <Grid2 stackOnPhone role="radiogroup" aria-label={t('customerMerge.survivor')}>
          {[first, second].map(({ id }) => {
            const side = id === survivor.id ? survivor : duplicate
            return (
              <MergeSide
                key={id}
                side={side}
                name={radioName}
                role={refused ? 'account' : id === survivorId ? 'stays' : 'merges'}
                selectable={selectable && !pending && !done}
                onSelect={() => {
                  setChoice({ key, survivorId: id })
                }}
              />
            )
          })}
        </Grid2>
        {locked && !refused && (
          <CaptionNote>
            <LockIcon />
            <span>{t('customerMerge.locked')}</span>
          </CaptionNote>
        )}
        {refused ? (
          <InfoNote tone="warning" role="alert">
            <AlertIcon />
            <div>
              <Typography variant="subtitle1">{t('customerMerge.refused.title')}</Typography>
              <Typography variant="caption" component="p">
                {t(`customerMerge.refused.${refused}`)}
              </Typography>
            </div>
          </InfoNote>
        ) : (
          <MergeOutcome preview={data} survivor={fullName(survivor)} duplicate={fullName(duplicate)} />
        )}
      </>
    )
  }

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('customerMerge.title')}
      onSubmit={(event) => {
        event.preventDefault()
        if (data && settled && !refused) submit(data.survivor, data.duplicate)
      }}
      submitLabel={t('customerMerge.submit')}
      submitting={pending}
      submitDisabled={!settled || refused !== null}
      doneLabel={t('customerMerge.doneLabel')}
      done={done}
      cancelLabel={refused ? t('common.action.close') : undefined}
      closeDisabled={pending || done}
      width={refused ? list.refusedDialogWidth : list.mergeDialogWidth}
    >
      {body()}
    </AppDialog>
  )
}
