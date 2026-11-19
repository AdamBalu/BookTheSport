import { useState } from 'react'
import { IconButton, Skeleton, Typography } from '@mui/material'

import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { entryLabel } from 'src/components/credit/creditEntryLabel'
import { PayoutDialog } from 'src/components/credit/PayoutDialog'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { CloseIcon, WalletIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { mayRefund } from 'src/components/payment/mayRefund'
import { SidePanel } from 'src/components/surface/SidePanel'
import { PanelHead } from 'src/components/surface/SidePanel.styles'
import { distinctPaged } from 'src/utils/paging'

import { DrawerActions, EntriesBlock, EntryAmount, EntryLines, EntryRow } from './CreditDrawer.styles'
import { useCreditEntries } from './creditEntries.queries'
import { RestoreCreditDialog } from './RestoreCreditDialog'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto, CustomerCreditDto } from 'src/api/model'

type CreditDrawerProps = { card: CustomerCardDto; credit: CustomerCreditDto; open: boolean; onClose: () => void }

const EntriesSkeleton = () => (
  <EntryLines aria-hidden>
    <Skeleton variant="rounded" height={44} />
    <Skeleton variant="rounded" height={44} />
    <Skeleton variant="rounded" height={44} />
  </EntryLines>
)

// G-KC6: the account's rows, and the two rare actions for whoever may take them. No permission, no action: the api
// checks the same.
export const CreditDrawer = ({ card, credit, open, onClose }: CreditDrawerProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const staff = useMe().data?.staff
  const entries = useCreditEntries(card.id, open)
  const [dialog, setDialog] = useState<'payout' | 'restore' | null>(null)
  const name = `${card.firstName} ${card.lastName}`
  const rows = distinctPaged(entries.data?.pages.map((page) => page.data) ?? [], (entry) => entry.id)
  const canPayout = mayRefund(staff) && credit.payoutAllowed && credit.availableMinor > 0
  const canRestore =
    card.viewer.role !== null && hasStaffRole(card.viewer.role, 'centre_admin') && credit.restorableMinor > 0
  const close = () => {
    setDialog(null)
  }
  return (
    <>
      <SidePanel open={open} label={t('creditDesk.drawer.label', { name })} onClose={onClose}>
        <PanelHead>
          <div>
            <Typography variant="h2" component="h2" className="tnum">
              {copy.money(credit.balanceMinor)}
            </Typography>
            <Typography variant="caption" component="p">
              {t('creditDesk.drawer.caption', { name })}
            </Typography>
          </div>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </PanelHead>
        <EntriesBlock>
          <Typography variant="subtitle1" component="h3">
            {t('wallet.entries')}
          </Typography>
          <LoadSwap loading={entries.isPending} skeleton={<EntriesSkeleton />}>
            {entries.isError && <Typography variant="caption">{t('wallet.entriesError')}</Typography>}
            {entries.isSuccess && rows.length === 0 && (
              <EmptyBlock dense>
                <WalletIcon />
                <Typography variant="caption" component="p">
                  {t('wallet.empty')}
                </Typography>
              </EmptyBlock>
            )}
            {rows.length > 0 && (
              <EntryLines>
                {rows.map((entry) => (
                  <EntryRow key={entry.id}>
                    <div>
                      <Typography variant="body1">{entryLabel(entry, t)}</Typography>
                      <Typography variant="caption" component="p" className="tnum">
                        {copy.instantDate(entry.at)}
                      </Typography>
                      {entry.document && <DocumentDownload document={entry.document} />}
                    </div>
                    <EntryAmount in={entry.amountMinor > 0}>
                      {`${entry.amountMinor > 0 ? '+' : '−'}${copy.money(Math.abs(entry.amountMinor))}`}
                    </EntryAmount>
                  </EntryRow>
                ))}
              </EntryLines>
            )}
          </LoadSwap>
          {entries.hasNextPage && (
            <Button
              variant="text"
              size="small"
              loading={entries.isFetchingNextPage}
              onClick={() => {
                void entries.fetchNextPage()
              }}
            >
              {t('common.loadMore')}
            </Button>
          )}
        </EntriesBlock>
        {(canPayout || canRestore) && (
          <DrawerActions>
            {canPayout && (
              <SecondaryButton
                fullWidth
                onClick={() => {
                  setDialog('payout')
                }}
              >
                {t('creditDesk.payout.title')}
              </SecondaryButton>
            )}
            {canRestore && (
              <SecondaryButton
                fullWidth
                onClick={() => {
                  setDialog('restore')
                }}
              >
                {t('creditDesk.restore.action', { amount: copy.money(credit.restorableMinor) })}
              </SecondaryButton>
            )}
          </DrawerActions>
        )}
      </SidePanel>
      <PayoutDialog
        open={dialog === 'payout'}
        customerId={card.id}
        customerName={name}
        availableMinor={credit.availableMinor}
        payoutCashMinor={credit.payoutCashMinor}
        onClose={close}
      />
      <RestoreCreditDialog
        open={dialog === 'restore'}
        customerId={card.id}
        customerName={name}
        restorableMinor={credit.restorableMinor}
        expiredAt={rows.find((entry) => entry.kind === 'expiry')?.at ?? null}
        onClose={close}
      />
    </>
  )
}
