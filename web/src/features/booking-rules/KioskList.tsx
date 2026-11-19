import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useInstantText } from 'src/common/useInstantText'
import { Button } from 'src/components/Button'
import { ScanIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { formatLocalDate, wallClock } from 'src/utils/localTime'

import { EmptyKiosks, GrowText, KioskDate, KioskStack, PayLaterRow } from './BookingRulesView.styles'
import { RevokeKioskDialog } from './RevokeKioskDialog'

import type { KioskDto } from 'src/api/model'

// G-K20: the paired tablets, newest first; this page is for centre admins only, and each of them may disconnect one.
export const KioskList = ({ kiosks }: { kiosks: readonly KioskDto[] }) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const instant = useInstantText(timezone)
  const [revoking, setRevoking] = useState<{ kiosk: KioskDto; paired: string } | null>(null)
  const [revokeOpen, setRevokeOpen] = useState(false)
  return (
    <KioskStack>
      <Typography variant="subtitle1">{t('bookingRules.checkIn.kiosks.title')}</Typography>
      {kiosks.length === 0 ? (
        <EmptyKiosks dense>
          <ScanIcon />
          <Typography variant="caption" component="p">
            {t('bookingRules.checkIn.kiosks.empty')}
          </Typography>
        </EmptyKiosks>
      ) : (
        <ListSurface>
          {kiosks.map((kiosk) => {
            const paired = formatLocalDate(wallClock(kiosk.createdAt, timezone).date, i18n.language, true)
            const used = kiosk.lastUsedAt
              ? t('bookingRules.checkIn.kiosks.lastUsed', { when: instant(kiosk.lastUsedAt) })
              : t('bookingRules.checkIn.kiosks.neverUsed')
            return (
              <PayLaterRow key={kiosk.id}>
                <ScanIcon />
                <GrowText component="div">
                  <KioskDate>{t('bookingRules.checkIn.kiosks.paired', { date: paired })}</KioskDate>
                  <Typography variant="caption" component="p">
                    {kiosk.createdByName ? `${kiosk.createdByName} · ${used}` : used}
                  </Typography>
                </GrowText>
                <Button
                  variant="text"
                  size="small"
                  aria-label={t('bookingRules.checkIn.kiosks.revokeLabel', { date: paired })}
                  onClick={() => {
                    setRevoking({ kiosk, paired })
                    setRevokeOpen(true)
                  }}
                >
                  {t('bookingRules.checkIn.kiosks.revoke')}
                </Button>
              </PayLaterRow>
            )
          })}
        </ListSurface>
      )}
      {revoking && (
        <RevokeKioskDialog
          kiosk={revoking.kiosk}
          paired={revoking.paired}
          open={revokeOpen}
          onClose={() => {
            setRevokeOpen(false)
          }}
        />
      )}
    </KioskStack>
  )
}
