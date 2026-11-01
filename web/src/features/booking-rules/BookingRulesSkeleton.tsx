import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'

const { cardBones } = mockupTokens

// The rules page's shape while the rules, sports and groups load: its real title, the cards at their usual heights.
export const BookingRulesSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('bookingRules.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.caption')}
          </Typography>
        </TitleBlock>
      </PageHeader>
      <ColumnsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
        {[cardBones.bookingRulesLeft, cardBones.bookingRulesRight].map((cards, column) => (
          <SectionColumn key={column}>
            {cards.map((size, card) => (
              <CardBone key={card} size={size} />
            ))}
          </SectionColumn>
        ))}
      </ColumnsGrid>
    </>
  )
}
