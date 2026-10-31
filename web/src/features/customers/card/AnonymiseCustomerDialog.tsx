import { useForm } from 'react-hook-form'
import { useSnackbar } from 'notistack'
import { Skeleton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getRetentionGetQueryKey,
  useCustomerErasureAnonymise,
  useCustomerErasurePreview,
} from 'src/api/endpoints/customer-data/customer-data'
import {
  getCalendarGetDayQueryKey,
  getCalendarGetWeekQueryKey,
} from 'src/api/endpoints/reception-calendar/reception-calendar'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { Avatar } from 'src/components/Avatar'
import { CaptionError } from 'src/components/CaptionError'
import { SelectableCard } from 'src/components/form/SelectableCard'
import { AlertIcon } from 'src/components/icons/icons'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { errorMessageKey, isTransientError } from 'src/utils/apiError'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { DebtSurface, FlatCard, Grow, IconRow, SkeletonLines } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'
import { useCardRefresh } from './useCardRefresh'

import type { CustomerCardDto } from 'src/api/model'

type AnonymiseCustomerDialogProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

const FAILED = 'customers.anonymise.failed'

// G-D3, a centre admin's. Refused while bookings are upcoming; a debt must be left without a name on purpose. The login
// line says nothing of where else the login is used: another centre is not this centre's business (XC-3).
export const AnonymiseCustomerDialog = ({ card, open, onClose }: AnonymiseCustomerDialogProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useCardRefresh(card.id)
  const beat = useConfirmBeat()
  const preview = useCustomerErasurePreview(card.id, { query: { enabled: open, staleTime: 0 } })
  const anonymise = useCustomerErasureAnonymise()
  const { control, handleSubmit, reset, watch } = useForm({ defaultValues: { keepDebt: false } })
  const facts = preview.isFetching ? undefined : preview.data
  const refused = (facts?.upcomingBookings ?? 0) > 0
  const debtMinor = facts?.debtMinor ?? 0
  const close = () => {
    reset()
    anonymise.reset()
    onClose()
  }
  const onSubmit = handleSubmit(({ keepDebt }) => {
    anonymise.mutate(
      { customerId: card.id, data: { acceptDebt: debtMinor > 0 && keepDebt } },
      {
        onSuccess: () => {
          beat.play(() => {
            enqueueSnackbar(t('customers.anonymise.done'), { variant: 'success' })
            close()
            refresh()
            for (const queryKey of [
              getRetentionGetQueryKey(),
              getCalendarGetDayQueryKey().slice(0, 1),
              getCalendarGetWeekQueryKey().slice(0, 1),
            ]) {
              void queryClient.invalidateQueries({ queryKey })
            }
          })
        },
        onError: (error) => {
          if (isTransientError(error)) return
          void preview.refetch()
          refresh()
        },
      },
    )
  })
  const failure = anonymise.error
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('customers.anonymise.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('customers.anonymise.confirm')}
      doneLabel={t('customers.anonymise.confirmDone')}
      done={beat.done}
      submitting={anonymise.isPending}
      submitDisabled={!facts || refused || (debtMinor > 0 && !watch('keepDebt'))}
      closeDisabled={anonymise.isPending || beat.done}
      width={mockupTokens.customerCard.anonymiseDialogWidth}
      danger
    >
      <FlatCard>
        <Avatar aria-hidden>{initials(card.firstName, card.lastName)}</Avatar>
        <Grow>
          <Typography variant="subtitle1">{`${card.firstName} ${card.lastName}`}</Typography>
          <Typography variant="caption" component="p" className="tnum">
            {copy.join(card.phoneE164 && formatPhone(card.phoneE164), card.email)}
          </Typography>
        </Grow>
      </FlatCard>
      {preview.isFetching && (
        <SkeletonLines aria-busy>
          <Skeleton width="100%" />
          <Skeleton width="88%" />
          <Skeleton width="48%" />
        </SkeletonLines>
      )}
      {!preview.isFetching && preview.isError && (
        <CaptionError role="alert">
          <AlertIcon />
          {t('customers.anonymise.previewFailed')}
        </CaptionError>
      )}
      {facts && refused && (
        <DebtSurface>
          <IconRow>
            <AlertIcon className="alert" />
            <Typography variant="body1" className="grow">
              {t('customers.anonymise.upcoming', { count: facts.upcomingBookings })}
            </Typography>
          </IconRow>
        </DebtSurface>
      )}
      {facts && !refused && (
        <>
          <Typography variant="body1">{t('customers.anonymise.body')}</Typography>
          {debtMinor > 0 && (
            <>
              <DebtSurface>
                <IconRow>
                  <AlertIcon className="alert" />
                  <Typography variant="subtitle1" className="grow">
                    {t('customerCard.debt.title')}
                  </Typography>
                  <Typography variant="subtitle1" className="tnum">
                    {copy.money(debtMinor)}
                  </Typography>
                </IconRow>
              </DebtSurface>
              <SelectableCard control={control} name="keepDebt" flat>
                <Typography variant="subtitle1">{t('customers.anonymise.keepDebt')}</Typography>
                <Typography variant="caption" component="p">
                  {t('customers.anonymise.keepDebtCaption')}
                </Typography>
              </SelectableCard>
              <Typography variant="caption" component="p">
                {t('customers.anonymise.waiveFirst')}
              </Typography>
            </>
          )}
          {facts.hasLogin && <Typography variant="subtitle1">{t('customers.anonymise.login')}</Typography>}
          {facts.mergedProfiles > 0 && (
            <Typography variant="subtitle1">
              {t('customers.anonymise.merged', { count: facts.mergedProfiles })}
            </Typography>
          )}
        </>
      )}
      {failure && (
        <CaptionError role="alert">
          <AlertIcon />
          {t(isTransientError(failure) ? FAILED : errorMessageKey(failure, FAILED))}
        </CaptionError>
      )}
    </AppDialog>
  )
}
