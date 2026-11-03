import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { PaymentAmount, PaymentDocs, PaymentItem, PaymentText } from './PaymentRow.styles'

import type { ReactNode } from 'react'
import type { BillingDocumentDto } from 'src/api/model'

type ImportedDocumentRowProps = {
  document: BillingDocumentDto
  // The customer's route or the desk's.
  documentLink: (document: BillingDocumentDto) => ReactNode
}

// A document the old system issued, in the native payment row's frame (mockup .item.py-pay, no frame of its own): its
// kind, its date marked as from the previous system, its total, and its number as the PDF link, or plain with none.
export const ImportedDocumentRow = ({ document, documentLink }: ImportedDocumentRowProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const date = formatCalendarDate(document.issuedAt, timezone, i18n.language)
  return (
    <PaymentItem>
      <PaymentText>
        <Typography variant="subtitle1" component="p">
          {t(`account.payments.imported.kind.${document.kind}`)}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {`${date} · ${t('account.payments.imported.source')}`}
        </Typography>
      </PaymentText>
      <PaymentAmount>
        <Typography variant="subtitle1" component="span" className="tnum">
          {money(document.totalMinor)}
        </Typography>
      </PaymentAmount>
      <PaymentDocs>
        {document.ready ? (
          documentLink(document)
        ) : (
          <Typography variant="caption" component="p" className="tnum">
            {t('account.payments.imported.noPdf', { number: document.number })}
          </Typography>
        )}
      </PaymentDocs>
    </PaymentItem>
  )
}
