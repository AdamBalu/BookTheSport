import { useTranslation } from 'react-i18next'
import { ThemeProvider, Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { CentreLogo } from 'src/components/CentreLogo'
import { StatusBadge } from 'src/components/StatusBadge'

import { Caption } from './ColoursCard.styles'
import { Between, Chips, DateChip, Phone, PhoneContent, Price, SlotCard, StatusBar } from './LookPreview.styles'

import type { PreviewScheme } from './previewScheme'
import type { Theme } from '@mui/material/styles'

const DAYS = [
  { key: 'day1', date: 30 },
  { key: 'day2', date: 31 },
  { key: 'day3', date: 1 },
] as const

// One mini phone under its own scoped theme; the provider never touches the page's colour scheme or storage.
export const PreviewPhone = ({ scheme, theme }: { scheme: PreviewScheme; theme: Theme }) => {
  const { t } = useTranslation()
  return (
    <ThemeProvider theme={theme} disableNestedContext colorSchemeNode={null} storageManager={null} defaultMode={scheme}>
      <Phone data-look-preview={scheme} inert>
        <StatusBar>
          <span>{t('look.preview.time')}</span>
          <span>{t('look.preview.signal')}</span>
        </StatusBar>
        <PhoneContent>
          <CentreLogo />
          <Chips>
            {DAYS.map(({ key, date }, index) => (
              <DateChip key={key} className={index === 0 ? 'on' : undefined}>
                {t(`look.preview.${key}`)}
                <b>{date}</b>
              </DateChip>
            ))}
          </Chips>
          <SlotCard>
            <Between>
              <Typography variant="h2">{t('look.preview.slot')}</Typography>
              <StatusBadge tone="secondary">{t('look.preview.promo')}</StatusBadge>
            </Between>
            <Caption>{t('look.preview.service')}</Caption>
            <Between>
              <StatusBadge tone="accent">{t('look.preview.priceLabel')}</StatusBadge>
              <Price>{t('look.preview.price')}</Price>
            </Between>
          </SlotCard>
          <Button fullWidth>{t('look.preview.continue')}</Button>
        </PhoneContent>
      </Phone>
    </ThemeProvider>
  )
}
