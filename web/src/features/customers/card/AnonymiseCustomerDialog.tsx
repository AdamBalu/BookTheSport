import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useSnackbar } from 'notistack'
import { Skeleton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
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
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Avatar } from 'src/components/Avatar'
import { CaptionError } from 'src/components/CaptionError'
import { PayoutDialog } from 'src/components/credit/PayoutDialog'
import { SelectableCard } from 'src/components/form/SelectableCard'
import { AlertIcon, TicketIcon, WalletIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { mayRefund } from 'src/components/payment/mayRefund'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { errorMessageKey, isTransientError } from 'src/utils/apiError'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'

import { Between, DebtSurface, FlatCard, Grow, IconRow, SkeletonLines } from './CustomerCardView.styles'
import { type AnonymiseChoices, KeepFigure } from './KeepFigure'
import { useCardCopy } from './useCardCopy'
import { useCardRefresh } from './useCardRefresh'

import type { CustomerCardDto } from 'src/api/model'

type AnonymiseCustomerDialogProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

const FAILED = 'customers.anonymise.failed'

// G-D3, G-KC10, a centre admin's. Refused while bookings are upcoming or a payment runs; a debt, a credit balance and a
// pass's value must each be left without a name on purpose. The login line says nothing of where else the login is used:
// another centre is not this centre's business (XC-3).
export const AnonymiseCustomerDialog = ({ card, open, onClose }: AnonymiseCustomerDialogProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useCardRefresh(card.id)
  const beat = useConfirmBeat()
  const preview = useCustomerErasurePreview(card.id, { query: { enabled: open, staleTime: 0 } })
  const anonymise = useCustomerErasureAnonymise()
  const { control, handleSubmit, reset, watch } = useForm<AnonymiseChoices>({
    defaultValues: { keepDebt: false, keepCredit: false, keepPass: false },
  })
  const facts = preview.isFetching ? undefined : preview.data
  const waiting = useSkeletonHold(preview.isFetching)
  const paymentRunning = facts?.blockers.includes('pending_payment') ?? false
  const refused = (facts?.upcomingBookings ?? 0) > 0 || paymentRunning
  const debtMinor = facts?.debtMinor ?? 0
  const creditMinor = facts?.creditMinor ?? 0
  const passMinor = facts?.passMinor ?? 0
  const staff = useMe().data?.staff
  const modules = useCentreModules()
  const [paying, setPaying] = useState(false)
  const credit = useCustomerCreditGet(card.id, {
    query: { enabled: modules.credit && (facts?.payoutAllowed ?? false) && creditMinor > 0 && mayRefund(staff) },
  })
  const payable = facts?.payoutAllowed && mayRefund(staff) && (credit.data?.availableMinor ?? 0) > 0
  const close = () => {
    reset()
    anonymise.reset()
    onClose()
  }
  const onSubmit = handleSubmit(({ keepDebt, keepCredit, keepPass }) => {
    anonymise.mutate(
      {
        customerId: card.id,
        data: {
          acceptDebt: debtMinor > 0 && keepDebt,
          acceptCredit: creditMinor > 0 && keepCredit,
          acceptPass: passMinor > 0 && keepPass,
        },
      },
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
  const unchosen =
    (debtMinor > 0 && !watch('keepDebt')) ||
    (creditMinor > 0 && !watch('keepCredit')) ||
    (passMinor > 0 && !watch('keepPass'))
  return (
    <>
      <AppDialog
        open={open}
        onClose={close}
        title={t('customers.anonymise.title')}
        onSubmit={(event) => void onSubmit(event)}
        submitLabel={t('customers.anonymise.confirm')}
        doneLabel={t('customers.anonymise.confirmDone')}
        done={beat.done}
        submitting={anonymise.isPending}
        submitDisabled={!facts || refused || unchosen}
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
        {waiting && (
          <LateSkeleton>
            <SkeletonLines aria-busy>
              <Skeleton width="100%" />
              <Skeleton width="88%" />
              <Skeleton width="48%" />
            </SkeletonLines>
          </LateSkeleton>
        )}
        {!waiting && preview.isError && (
          <CaptionError role="alert">
            <AlertIcon />
            {t('customers.anonymise.previewFailed')}
          </CaptionError>
        )}
        {!waiting && facts && refused && (
          <DebtSurface>
            {facts.upcomingBookings > 0 && (
              <IconRow>
                <AlertIcon className="alert" />
                <Typography variant="body1" className="grow">
                  {t('customers.anonymise.upcoming', { count: facts.upcomingBookings })}
                </Typography>
              </IconRow>
            )}
            {paymentRunning && (
              <IconRow>
                <AlertIcon className="alert" />
                <Typography variant="body1" className="grow">
                  {t('customers.anonymise.pendingPayment')}
                </Typography>
              </IconRow>
            )}
          </DebtSurface>
        )}
        {!waiting && facts && !refused && (
          <>
            <Typography variant="body1">
              {t(modules.reservations ? 'customers.anonymise.body' : 'customers.anonymise.bodyNoBookings')}
            </Typography>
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
            {creditMinor > 0 && (
              <>
                <KeepFigure
                  control={control}
                  name="keepCredit"
                  icon={<WalletIcon />}
                  label={t('customers.anonymise.credit')}
                  amount={copy.money(creditMinor)}
                  keepLabel={t('customers.anonymise.keepCredit')}
                  keepCaption={t('customers.anonymise.keepCreditCaption', { amount: copy.money(creditMinor) })}
                />
                {payable && (
                  <Between>
                    <Typography variant="caption" component="p">
                      {t('customers.anonymise.payoutFirst')}
                    </Typography>
                    <SecondaryButton
                      size="small"
                      onClick={() => {
                        setPaying(true)
                      }}
                    >
                      {t('customers.anonymise.payout')}
                    </SecondaryButton>
                  </Between>
                )}
              </>
            )}
            {passMinor > 0 && (
              <KeepFigure
                control={control}
                name="keepPass"
                icon={<TicketIcon />}
                label={t('customers.anonymise.pass')}
                amount={copy.money(passMinor)}
                keepLabel={t('customers.anonymise.keepPass')}
                keepCaption={t('customers.anonymise.keepPassCaption', { amount: copy.money(passMinor) })}
              />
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
      {credit.data && (
        <PayoutDialog
          open={paying}
          customerId={card.id}
          customerName={`${card.firstName} ${card.lastName}`}
          availableMinor={credit.data.availableMinor}
          payoutCashMinor={credit.data.payoutCashMinor}
          onClose={() => {
            setPaying(false)
          }}
        />
      )}
    </>
  )
}
