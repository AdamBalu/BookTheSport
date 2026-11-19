import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Card, Typography } from '@mui/material'

import { useBenefitReportGet } from 'src/api/endpoints/benefit-report/benefit-report'
import { useCentre } from 'src/centre/useCentre'
import { ConfirmLabel } from 'src/components/ConfirmLabel'
import { formatMonth } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, BenefitCardIcon, CalendarIcon, DownloadIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PaperButton } from 'src/components/PaperButton'
import { AppSelect } from 'src/components/select/AppSelect'
import { StateIcon } from 'src/components/StateIcon'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { HiddenText } from 'src/components/visuallyHidden'
import { errorMessageKey } from 'src/utils/apiError'
import { downloadFile } from 'src/utils/downloadFile'

import { ReportBar, ReportColumn, ReportTitle } from './BenefitReport.styles'
import { reportMonths, visitsCsvFile, visitsCsvPath } from './reportMonths'
import { ReportTable, ReportTableSkeleton } from './ReportTable'

import type { BenefitProviderDto } from 'src/api/model'

const noop = () => undefined

type BenefitReportProps = { providers: readonly BenefitProviderDto[] }

// "Měsíční přehled návštěv" (BEN-5, G-B2): the last finished month first, its table, the CSV of its visits and the
// unresolved count that explains a difference from the provider's statement.
export const BenefitReport = ({ providers }: BenefitReportProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { timezone } = useCentre()
  const titleId = useId()
  const months = reportMonths(timezone)
  const [month, setMonth] = useState(months[1] ?? '')
  const report = useBenefitReportGet({ month })
  const [downloading, setDownloading] = useState(false)
  const beat = useConfirmBeat()
  const monthLabel = (value: string) => formatMonth(dayjs(`${value}-01`), i18n.language)
  const data = report.data
  const rows = data?.providers ?? []
  const hasVisits = rows.some((provider) => provider.visits > 0)
  const isEmpty = !rows.some((provider) => provider.visits > 0 || provider.noShows > 0)

  const download = async () => {
    setDownloading(true)
    try {
      await downloadFile(visitsCsvPath(month), visitsCsvFile(month))
      beat.play(noop)
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }

  return (
    <ReportColumn aria-labelledby={titleId}>
      <ReportBar>
        <ReportTitle id={titleId} variant="h2">
          {t('benefitCards.report.title')}
        </ReportTitle>
        <AppSelect
          label={t('benefitCards.report.month')}
          sheetTitle={t('benefitCards.report.month')}
          icon={<CalendarIcon />}
          value={month}
          options={months.map((value) => ({ value, label: monthLabel(value) }))}
          onChange={setMonth}
        />
        <PaperButton
          size="small"
          startIcon={<DownloadIcon />}
          disabled={!hasVisits}
          loading={downloading}
          onClick={() => void download()}
        >
          <ConfirmLabel
            label={t('benefitCards.report.csv')}
            doneLabel={t('benefitCards.report.csvDone')}
            done={beat.done}
          />
        </PaperButton>
      </ReportBar>
      <LoadSwap
        loading={report.isPending}
        skeleton={
          <>
            <HiddenText role="status">{t('benefitCards.report.loading')}</HiddenText>
            <ReportTableSkeleton />
          </>
        }
      >
        {report.isError && (
          <Card>
            <EmptyBlock>
              <StateIcon warn>
                <AlertIcon />
              </StateIcon>
              <Typography variant="subtitle1">{t('benefitCards.report.loadError')}</Typography>
              <PaperButton
                loading={report.isFetching}
                size="small"
                onClick={() => {
                  void report.refetch()
                }}
              >
                {t('benefitCards.report.retry')}
              </PaperButton>
            </EmptyBlock>
          </Card>
        )}
        {data && isEmpty && (
          <Card>
            <EmptyBlock>
              <BenefitCardIcon />
              <Typography variant="subtitle1">{t('benefitCards.report.empty')}</Typography>
            </EmptyBlock>
          </Card>
        )}
        {data && !isEmpty && (
          <>
            <ReportTable report={data} providers={providers} />
            <Typography variant="caption" component="p">
              {t('benefitCards.report.note', { month: monthLabel(month) })}
            </Typography>
          </>
        )}
        {data && data.unresolved > 0 && (
          <Typography variant="caption" component="p">
            {t('benefitCards.report.unresolved', { count: data.unresolved })}
          </Typography>
        )}
      </LoadSwap>
    </ReportColumn>
  )
}
