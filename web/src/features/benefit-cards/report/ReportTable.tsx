import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { TableFrame } from 'src/components/DataTable.styles'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatMoney } from 'src/utils/money'

import { NameLine, ReportDataTable } from './BenefitReport.styles'

import type { ReactNode } from 'react'
import type { BenefitProviderDto, BenefitReportDto } from 'src/api/model'

const FIGURES = 4
const SKELETON_ROWS = 4

type Figures = { visits: number; cards: number; noShows: number; remainderMinor: number }

const Frame = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  return (
    <TableFrame>
      <ReportDataTable>
        <thead>
          <tr>
            <th>{t('benefitCards.report.provider')}</th>
            <th className="num">{t('benefitCards.report.visits')}</th>
            <th className="num">{t('benefitCards.report.cards')}</th>
            <th className="num">{t('benefitCards.report.noShows')}</th>
            <th className="num">{t('benefitCards.report.remainder')}</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </ReportDataTable>
    </TableFrame>
  )
}

const FigureCells = ({ figures }: { figures: Figures }) => {
  const { i18n } = useTranslation()
  const { currency } = useCentre()
  return (
    <>
      <td className="num">{figures.visits}</td>
      <td className="num">{figures.cards}</td>
      <td className="num">{figures.noShows}</td>
      <td className="num">{formatMoney(figures.remainderMinor, currency, i18n.language)}</td>
    </>
  )
}

type ReportTableProps = { report: BenefitReportDto; providers: readonly BenefitProviderDto[] }

// G-B2: per provider, then its activities (D7); a provider that is off keeps its row with "Vypnuto".
export const ReportTable = ({ report, providers }: ReportTableProps) => {
  const { t } = useTranslation()
  const isOff = (providerId: string) => providers.find((provider) => provider.id === providerId)?.enabled === false
  return (
    <Frame>
      {report.providers.flatMap((provider) => [
        <tr key={provider.providerId}>
          <td>
            <NameLine>
              <Typography variant="subtitle1" component="span">
                {provider.name}
              </Typography>
              {isOff(provider.providerId) && (
                <StatusBadge tone="neutral">{t('benefitCards.report.providerOff')}</StatusBadge>
              )}
            </NameLine>
          </td>
          <FigureCells figures={provider} />
        </tr>,
        ...provider.activities.map((activity) => (
          <tr key={`${provider.providerId}-${activity.activityId}`} className="sub">
            <td>{activity.name}</td>
            <FigureCells figures={activity} />
          </tr>
        )),
      ])}
    </Frame>
  )
}

// The table's shape while a month loads.
export const ReportTableSkeleton = () => (
  <Frame>
    {Array.from({ length: SKELETON_ROWS }, (_, row) => (
      <tr key={row} aria-hidden>
        <td>
          <Skeleton variant="text" />
        </td>
        {Array.from({ length: FIGURES }, (_figure, figure) => (
          <td key={figure} className="num">
            <Skeleton variant="text" />
          </td>
        ))}
      </tr>
    ))}
  </Frame>
)
