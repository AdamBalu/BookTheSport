import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@mui/material'
import { styled } from '@mui/material/styles'

import { visuallyHidden } from 'src/components/visuallyHidden'

import { type FieldSavePlace, Hit, Slot, TipHint, tooltipSlotProps } from './FieldSaveStatus.styles'
import { moveFocusOff } from './moveFocusOff'

import type { FieldSaveState } from './fieldSave'

const LiveRegion = styled('span')(visuallyHidden)

type FieldSaveStatusProps = {
  status: FieldSaveState
  onAction?: () => void
  place?: FieldSavePlace
  insideButton?: boolean
}

// screen-component-field-save: the status of a control that saves on its own, placed around a positioned parent
// (FieldSaveAnchor) without taking space. The X of an error is a button with the error and what a click does in its
// tooltip; the live region reads the state to screen readers. Without an
// error it is an inert, hidden button, so it never keeps focus: not when the X goes away under it (a retry), and not
// when a Tab out of the corrected field lands on it, because that blur has already taken the error away.
// insideButton: the status of a row that is itself the button (no X of its own), so the mark is a span, as HTML
// allows no button inside a button.
export const FieldSaveStatus = ({ status, onAction, place = 'beside', insideButton = false }: FieldSaveStatusProps) => {
  const { t } = useTranslation()
  const error = status.state === 'error' ? status.error : null
  const hit = useRef<HTMLButtonElement>(null)
  const hasError = error !== null
  useLayoutEffect(() => {
    if (!hasError && hit.current && document.activeElement === hit.current) moveFocusOff(hit.current)
  }, [hasError])
  const live =
    status.state === 'saving'
      ? t('components.fieldSave.saving')
      : status.state === 'saved'
        ? t('components.fieldSave.saved')
        : (error?.message ?? '')
  return (
    <Slot
      data-state={status.state}
      place={place}
      onFocus={
        hasError
          ? undefined
          : (event) => {
              moveFocusOff(event.target)
            }
      }
    >
      <Tooltip
        describeChild
        placement="top-end"
        slotProps={tooltipSlotProps}
        title={
          error && (
            <>
              {error.message}
              <TipHint>{t(`components.fieldSave.hint.${error.action}`)}</TipHint>
            </>
          )
        }
      >
        <Hit
          ref={hit}
          {...(insideButton && { component: 'span', nativeButton: false, role: 'presentation' })}
          aria-label={error ? t(`components.fieldSave.action.${error.action}`) : undefined}
          aria-hidden={error ? undefined : true}
          tabIndex={error ? 0 : -1}
          disableRipple
          onClick={error ? onAction : undefined}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <g className="spin">
              <circle className="ring" cx="12" cy="12" r="9" pathLength={100} />
            </g>
            <path className="ok" d="M8 12.4l2.8 2.8 5.4-5.6" pathLength={100} />
            <path className="x1" d="M9.4 9.4l5.2 5.2" pathLength={100} />
            <path className="x2" d="M14.6 9.4l-5.2 5.2" pathLength={100} />
          </svg>
        </Hit>
      </Tooltip>
      <LiveRegion role="status">{live}</LiveRegion>
    </Slot>
  )
}
