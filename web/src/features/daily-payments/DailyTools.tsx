import { useTranslation } from 'react-i18next'

import { ConfirmLabel } from 'src/components/ConfirmLabel'
import { DownloadIcon, UsersIcon } from 'src/components/icons/icons'
import { PaperButton } from 'src/components/PaperButton'
import { AppSelect } from 'src/components/select/AppSelect'

import { useDailyExport } from './useDailyExport'

import type { DailyStaffOptionDto } from 'src/api/model'

const ALL = 'all'

type DailyToolsProps = {
  date: string
  staffMemberId: string | null
  options: readonly DailyStaffOptionDto[]
  empty: boolean
  onStaff: (staff: string | null) => void
}

// The staff filter, a dropdown because that list is open-ended, and "Export CSV", off on an empty day.
export const DailyTools = ({ date, staffMemberId, options, empty, onStaff }: DailyToolsProps) => {
  const { t } = useTranslation()
  const { run, exporting, done } = useDailyExport(date, staffMemberId)
  const label = t('dailyPayments.staff')
  return (
    <>
      <AppSelect
        label={label}
        sheetTitle={label}
        icon={<UsersIcon />}
        value={staffMemberId ?? ALL}
        options={[
          { value: ALL, label: t('dailyPayments.allStaff') },
          ...options.map(({ staffMemberId: value, name }) => ({ value, label: name })),
        ]}
        onChange={(value) => {
          onStaff(value === ALL ? null : value)
        }}
      />
      <PaperButton
        size="small"
        startIcon={<DownloadIcon />}
        disabled={empty}
        loading={exporting}
        onClick={() => void run()}
      >
        <ConfirmLabel label={t('dailyPayments.export.action')} doneLabel={t('dailyPayments.export.done')} done={done} />
      </PaperButton>
    </>
  )
}
