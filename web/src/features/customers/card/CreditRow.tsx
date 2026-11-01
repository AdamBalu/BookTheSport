import { useState } from 'react'
import { Skeleton, Typography } from '@mui/material'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { mockupTokens } from 'src/app/tokens'
import { ChevronRightIcon, WalletIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'

import { CreditDrawer } from './CreditDrawer'
import { Grow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto, CustomerCreditDto } from 'src/api/model'

// G-KC6: "Kredit", the last top-up and the balance; the row opens the drawer. Platform support sees no money (§4).
const CreditRowContent = ({ card, credit }: { card: CustomerCardDto; credit: CustomerCreditDto }) => {
  const copy = useCardCopy()
  const { t } = copy
  const [open, setOpen] = useState(false)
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

export const CreditRow = ({ card }: { card: CustomerCardDto }) => {
  const reading = useCustomerCreditGet(card.id, { query: { enabled: !card.viewer.support } })
  if (card.viewer.support || reading.isError) return null
  return (
    <LoadSwap
      loading={reading.isPending}
      skeleton={<Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />}
    >
      {reading.data && <CreditRowContent card={card} credit={reading.data} />}
    </LoadSwap>
  )
}
