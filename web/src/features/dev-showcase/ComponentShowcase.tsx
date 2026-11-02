import { useState } from 'react'
import { Typography } from '@mui/material'
import { useColorScheme } from '@mui/material/styles'

import { AvailabilityDatePicker } from 'src/components/date/AvailabilityDatePicker'
import { formatDate } from 'src/components/date/dateFormat'
import { DateRangeCalendar } from 'src/components/date/DateRangeCalendar'
import { type Dayjs, dayjs } from 'src/components/date/dayjs'
import { CarpetIcon, ClayIcon, HardIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { useBundledTranslation } from 'src/i18n/useBundledTranslation'

import { Anchor, Page, Section, Stage, Toolbar } from './ComponentShowcase.styles'
import cs from './locales/cs.json'
import en from './locales/en.json'
import { customerOptions, SHOWCASE_TIMEZONE, showcaseAvailability } from './showcase.data'
import { CourtIcon, IndoorIcon, SunIcon } from './showcaseIcons'
import { ShowcaseIconSheet } from './ShowcaseIconSheet'

import type { DateRange } from 'src/components/date/dateRange'

type Scheme = 'system' | 'light' | 'dark'
type Language = 'cs' | 'en'

const SPORTS = ['squash', 'badminton', 'padel', 'tennis'] as const
const availability = showcaseAvailability()
const today = dayjs().tz(SHOWCASE_TIMEZONE).startOf('day')

export const ComponentShowcase = () => {
  const { t, i18n } = useBundledTranslation('devShowcase', { cs, en })
  const { mode, setMode } = useColorScheme()
  const [sport, setSport] = useState('squash')
  const [court, setCourt] = useState('court-3')
  const [customer, setCustomer] = useState<string | null>(null)
  const [day, setDay] = useState<Dayjs | null>(null)
  const [range, setRange] = useState<DateRange>([today.add(5, 'day'), today.add(11, 'day')])

  const sportOptions = [
    ...SPORTS.map((value) => ({ value, label: t(`devShowcase.sport.${value}`), icon: <CourtIcon /> })),
    {
      value: 'beachVolleyball',
      label: t('devShowcase.sport.beachVolleyball'),
      icon: <SunIcon />,
      disabledReason: t('devShowcase.dropdown.outOfSeason'),
    },
  ]
  const attribute = (key: 'carpet' | 'indoor' | 'hard' | 'clay' | 'outdoor') => {
    const icons = { carpet: CarpetIcon, indoor: IndoorIcon, hard: HardIcon, clay: ClayIcon, outdoor: SunIcon }
    const Icon = icons[key]
    return { key, icon: <Icon />, label: t(`devShowcase.court.${key}`) }
  }
  const courtOptions = [
    { number: 3, attributes: [attribute('carpet'), attribute('indoor')] },
    { number: 4, attributes: [attribute('hard'), attribute('indoor')] },
    { number: 1, attributes: [attribute('clay'), attribute('outdoor')] },
  ].map(({ number, attributes }) => ({
    value: `court-${number.toString()}`,
    label: t('devShowcase.court.name', { number }),
    adornment: <OptionAttributes items={attributes} />,
  }))

  return (
    <Page>
      <Typography variant="h1">{t('devShowcase.title')}</Typography>
      <Toolbar>
        <AppSelect<Scheme>
          label={t('devShowcase.scheme.label')}
          sheetTitle={t('devShowcase.scheme.label')}
          value={mode ?? 'system'}
          onChange={setMode}
          options={(['system', 'light', 'dark'] as const).map((value) => ({
            value,
            label: t(`devShowcase.scheme.${value}`),
          }))}
        />
        <AppSelect<Language>
          label={t('devShowcase.language')}
          sheetTitle={t('devShowcase.language')}
          value={i18n.language as Language}
          onChange={(language) => void i18n.changeLanguage(language)}
          options={(['cs', 'en'] as const).map((value) => ({ value, label: t(`devShowcase.languages.${value}`) }))}
        />
      </Toolbar>

      <Section aria-labelledby="dropdown-title">
        <Typography id="dropdown-title" variant="h2">
          {t('devShowcase.dropdown.title')}
        </Typography>
        <Stage>
          <AppSelect
            label={t('devShowcase.dropdown.activity')}
            sheetTitle={t('devShowcase.dropdown.activity')}
            value={sport}
            onChange={setSport}
            icon={<CourtIcon />}
            options={sportOptions}
          />
          <Anchor>
            <Typography variant="caption">{t('devShowcase.dropdown.courtSlot')}</Typography>
            <AppSelect
              label={t('devShowcase.dropdown.courtLabel')}
              heading={t('devShowcase.dropdown.courtHeading')}
              sheetTitle={t('devShowcase.dropdown.courtSheetTitle')}
              sheetSubtitle={t('devShowcase.dropdown.courtSheetSubtitle')}
              value={court}
              onChange={setCourt}
              options={courtOptions}
            />
          </Anchor>
          <AppSelect
            label={t('devShowcase.dropdown.customer')}
            placeholder={t('devShowcase.dropdown.customer')}
            sheetTitle={t('devShowcase.dropdown.customerSheetTitle')}
            value={customer}
            onChange={setCustomer}
            options={customerOptions}
          />
        </Stage>
      </Section>

      <Section aria-labelledby="date-title">
        <Typography id="date-title" variant="h2">
          {t('devShowcase.datePicker.title')}
        </Typography>
        <Typography variant="caption">{t('devShowcase.datePicker.staticData')}</Typography>
        <Stage>
          <AvailabilityDatePicker
            name={t('devShowcase.datePicker.fieldName')}
            label={day ? formatDate(day, i18n.language) : t('devShowcase.datePicker.trigger')}
            sheetTitle={t('devShowcase.datePicker.sheetTitle')}
            value={day}
            onChange={setDay}
            availability={availability}
            timezone={SHOWCASE_TIMEZONE}
          />
          <DateRangeCalendar
            value={range}
            onChange={setRange}
            startLabel={t('devShowcase.datePicker.validFrom')}
            endLabel={t('devShowcase.datePicker.validTo')}
            timezone={SHOWCASE_TIMEZONE}
            onApply={() => undefined}
          />
        </Stage>
      </Section>

      <ShowcaseIconSheet />
    </Page>
  )
}
