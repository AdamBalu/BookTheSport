import { useState } from 'react'
import { Skeleton, Typography } from '@mui/material'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { mockupTokens } from 'src/app/tokens'
import { ChevronRightIcon, WalletIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'

import { CreditDrawer } from './CreditDrawer'
import { Grow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

// G-KC6: "Kredit", the last top-up and the balance; the row opens the drawer. Platform support sees no money (§4).
export const CreditRow = ({ card }: { card: CustomerCardDto }) => {
  const copy = useCardCopy()
  const { t } = copy
  const [open, setOpen] = useState(false)
  const reading = useCustomerCreditGet(card.id, { query: { enabled: !card.viewer.support } })
  if (card.viewer.support || reading.isError) return null
  if (reading.isPending) return <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
  const credit = reading.data
  const last = credit.lastTopUp
  const tender = last?.tender ? t(`creditDesk.row.tender.${last.tender}`) : null
  return (
    <>
      <ListSurface>
        <ListRowButton
          onClick={() => {
            setOpen(true)
          }}
        >
          <WalletIcon />
          <Grow>
            <Typography variant="subtitle1" component="span">
              {t('creditDesk.row.title')}
            </Typography>
            {last && (
              <Typography variant="caption" component="span" className="tnum">
                {t('creditDesk.row.lastTopUp', {
                  date: copy.instantShortDate(last.at),
                  details: [copy.money(last.amountMinor), tender].filter(Boolean).join(' '),
                })}
              </Typography>
            )}
          </Grow>
          <Typography variant="subtitle1" component="span" className="tnum">
            {copy.money(credit.balanceMinor)}
          </Typography>
          <ChevronRightIcon />
        </ListRowButton>
      </ListSurface>
      <CreditDrawer
        card={card}
        credit={credit}
        open={open}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}
