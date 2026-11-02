import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@mui/material'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { PanelCard } from 'src/components/check-in/CheckInPanel.styles'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { SellProductDialog } from 'src/components/product-sale/SellProductDialog'
import { QrScanner } from 'src/components/qr-scan/QrScanner'

import { CheckInSheet } from '../CheckInSheet'
import { Columns, ListColumn, ResultColumn, ScanColumn } from '../CheckInView.styles'
import { useDeskScanner } from '../useDeskScanner'
import { EntryPanel } from './EntryPanel'
import { TodayEntries } from './TodayEntries'
import { useEntryDesk } from './useEntryDesk'

const SEARCH_LIMIT = 6

type EntrySaleProps = { customer: { id: string; name: string }; open: boolean; onClose: () => void; onSold: () => void }

const EntrySale = ({ customer, open, onClose, onSold }: EntrySaleProps) => {
  const { credit: creditOn } = useCentreModules()
  const credit = useCustomerCreditGet(customer.id, { query: { enabled: creditOn } })
  return (
    <SellProductDialog
      open={open}
      customerId={customer.id}
      customerName={customer.name}
      creditMinor={credit.data?.availableMinor ?? null}
      onClose={onClose}
      onSold={onSold}
    />
  )
}

// G-CM8: the check-in screen's composition with no booking in it. A code, from the camera or a scanner at the desk, goes
// straight to `arrive` in the request's body and never into the URL; a picked name only ever asks.
export const EntryDeskView = () => {
  const { t } = useTranslation()
  const wide = useMediaQuery(`(min-width: ${px(mockupTokens.checkIn.twoColumns)})`, { noSsr: true })
  const desk = useEntryDesk()
  const { result } = desk
  const sheetOpen = !wide && result.kind !== 'idle'
  const scannerPaused = desk.selling || (sheetOpen && result.kind !== 'unknown')
  // A desk scan's characters landed in the search: a fresh field drops them and keeps the focus.
  const [searchResets, setSearchResets] = useState(0)
  useDeskScanner({
    paused: scannerPaused,
    onRead: () => {
      if (document.activeElement instanceof HTMLInputElement) setSearchResets((count) => count + 1)
    },
    onCode: desk.scan,
  })
  return (
    <Columns>
      <ScanColumn>
        <QrScanner caption={t('entries.desk.scanCaption')} paused={scannerPaused} onCode={desk.scan} />
      </ScanColumn>
      <ListColumn>
        <CustomerSearchField
          key={searchResets}
          focusOnMount={searchResets > 0}
          mode="pick"
          limit={SEARCH_LIMIT}
          placeholder={t('entries.desk.search')}
          onPage
          clearOnPick
          onPick={(customer) => {
            desk.pick(customer.id)
          }}
        />
        <TodayEntries undoingId={desk.undoingId} onUndo={desk.undo} />
      </ListColumn>
      {wide ? (
        <ResultColumn>
          <PanelCard>
            <EntryPanel desk={desk} />
          </PanelCard>
        </ResultColumn>
      ) : (
        <CheckInSheet open={sheetOpen} onClose={desk.clear} label={t('entries.desk.title')}>
          <EntryPanel desk={desk} />
        </CheckInSheet>
      )}
      {desk.saleOf && (
        <EntrySale customer={desk.saleOf} open={desk.selling} onClose={desk.closeSale} onSold={desk.sold} />
      )}
    </Columns>
  )
}
