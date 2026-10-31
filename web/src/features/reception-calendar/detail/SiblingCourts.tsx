import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useSearchParams } from 'react-router'
import { Typography } from '@mui/material'

import { SiblingLine } from './BookingPanel.styles'

import type { BookingSiblingDto } from 'src/api/model'

type SiblingCourtsProps = { siblings: readonly BookingSiblingDto[]; onOpen: () => void }

// The order's other courts still taking place, each opening its own panel. Like every calendar change the link replaces
// the history entry and keeps the location's state (useCalendarParams).
export const SiblingCourts = ({ siblings, onOpen }: SiblingCourtsProps) => {
  const { t } = useTranslation()
  const [search] = useSearchParams()
  const { state } = useLocation() as { state: unknown }
  const searchOf = (id: string) => {
    const next = new URLSearchParams(search)
    next.set('booking', id)
    return `?${next.toString()}`
  }
  return (
    <SiblingLine>
      <Typography variant="caption" component="p">
        {t('receptionBooking.panel.together')}{' '}
        {siblings.map((sibling, index) => (
          <Fragment key={sibling.id}>
            {index > 0 && ', '}
            <Link to={{ search: searchOf(sibling.id) }} replace state={state} onClick={onOpen}>
              {sibling.resourceName}
            </Link>
          </Fragment>
        ))}
      </Typography>
    </SiblingLine>
  )
}
