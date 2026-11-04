import { useId, useState } from 'react'
import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { DisclosureButton } from 'src/components/DisclosureButton'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { ChevronDownIcon } from 'src/components/icons/icons'
import { SectionColumn } from 'src/components/SectionColumn'
import { StackCard } from 'src/components/StackCard'
import { readDevice, writeDevice } from 'src/utils/deviceStorage'

import { AutosaveCell } from './AutosaveCell'
import { parseWhole } from './bookingRules.format'
import { MoreHead, RuleRow } from './BookingRulesView.styles'
import { CourtLimitCard } from './CourtLimitCard'
import { LateCancelCard } from './LateCancelCard'
import { TopUpRuleRow } from './TopUpRuleRow'

import type { RulesForm } from './useRulesForm'
import type { AppSelectOption } from 'src/components/select/selectOption'

// Per device: whether the admin left "Další pravidla" open.
const OPEN_KEY = 'bts-booking-rules-more'

// "Držet termín během platby" (BKG-5): one line.
const HoldRow = ({ form }: { form: RulesForm }) => {
  const { t } = useTranslation()
  const errorId = useId()
  const error = form.methods.formState.errors.holdMinutes?.message
  return (
    <>
      <RuleRow columns="wide">
        <div>
          <Typography variant="subtitle1">{t('bookingRules.hold.label')}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.hold.caption')}
          </Typography>
        </div>
        <AutosaveCell
          form={form}
          name="holdMinutes"
          label={t('bookingRules.hold.cellLabel')}
          codec={form.format.minutes}
          read={(body) => body.holdMinutes}
          write={(body, holdMinutes) => ({ ...body, holdMinutes })}
          errorId={errorId}
        />
      </RuleRow>
      {error && <ErrorText id={errorId}>{t(error)}</ErrorText>}
    </>
  )
}

// G-N1 "Připomenout před začátkem": how long before a booking its reminder goes out, in whole hours; 0 sends none.
const ReminderRow = ({ form }: { form: RulesForm }) => {
  const { t } = useTranslation()
  return (
    <RuleRow columns="wide">
      <div>
        <Typography variant="subtitle1">{t('bookingRules.reminder.label')}</Typography>
        <Typography variant="caption" component="p">
          {t('bookingRules.reminder.caption')}
        </Typography>
      </div>
      <AutosaveCell
        form={form}
        name="reminderLeadHours"
        label={t('bookingRules.reminder.cellLabel')}
        codec={form.format.hours}
        read={(body) => body.reminderLeadHours}
        write={(body, reminderLeadHours) => ({ ...body, reminderLeadHours })}
      />
    </RuleRow>
  )
}

type MoreRulesProps = { form: RulesForm; groupOptions: readonly AppSelectOption[]; creditOn: boolean }

// Plan §3, "Další pravidla": the rules a centre seldom changes, collapsed at first, every one still there. The caption
// names the optional ones that are on, so nothing switched on hides unseen. Each line saves on its own, as above.
export const MoreRules = ({ form, groupOptions, creditOn }: MoreRulesProps) => {
  const { t } = useTranslation()
  const regionId = useId()
  const [open, setOpen] = useState(() => readDevice(OPEN_KEY) === 'open')
  const { control } = form.methods
  const lateCancelOn = (parseWhole(useWatch({ control, name: 'count' })) ?? 0) > 0
  const topUpMode = useWatch({ control, name: 'topUpMode' })
  const on = [
    ...(creditOn && topUpMode !== 'off' ? [t('bookingRules.topUp.label')] : []),
    ...(lateCancelOn ? [t('bookingRules.lateCancel.title')] : []),
  ]
  return (
    <>
      <MoreHead>
        <DisclosureButton
          variant="text"
          aria-expanded={open}
          aria-controls={regionId}
          endIcon={<ChevronDownIcon />}
          onClick={() => {
            writeDevice(OPEN_KEY, open ? 'closed' : 'open')
            setOpen(!open)
          }}
        >
          {t('bookingRules.more.toggle')}
        </DisclosureButton>
        {on.length > 0 && (
          <Typography variant="caption" component="p">
            {t('bookingRules.more.on', { rules: on.join(', ') })}
          </Typography>
        )}
      </MoreHead>
      {open && (
        <ColumnsGrid id={regionId}>
          <SectionColumn>
            <StackCard component="section" aria-label={t('bookingRules.more.toggle')}>
              <HoldRow form={form} />
              <ReminderRow form={form} />
              {creditOn && <TopUpRuleRow form={form} />}
            </StackCard>
          </SectionColumn>
          <SectionColumn>
            <CourtLimitCard form={form} groupOptions={groupOptions} />
            <LateCancelCard form={form} />
          </SectionColumn>
        </ColumnsGrid>
      )}
    </>
  )
}
