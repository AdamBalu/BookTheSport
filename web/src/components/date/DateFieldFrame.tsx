import { useTranslation } from 'react-i18next'

import { ErrorText, Field, Label } from 'src/components/form/FormTextField.styles'
import { CalendarIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'

import type { MouseEvent, ReactNode } from 'react'

type DateFieldFrameProps = {
  label: string
  text: string
  anchorEl: HTMLElement | null
  onOpen: (event: MouseEvent<HTMLElement>) => void
  onClose: () => void
  title?: string
  hiddenLabel: boolean
  onSurface: boolean
  invalid: boolean
  error?: string
  footer?: ReactNode
  children: ReactNode
}

// A date in a form (mockup .field with .ad-sel and the calendar icon): the label above, the day as text, and the
// surface it opens (a popover under the field, a sheet on a phone).
export const DateFieldFrame = ({
  label,
  text,
  anchorEl,
  onOpen,
  onClose,
  title = label,
  hiddenLabel,
  onSurface,
  invalid,
  error,
  footer,
  children,
}: DateFieldFrameProps) => {
  const { t } = useTranslation()
  return (
    <Field>
      <Label as="span" srOnly={hiddenLabel}>
        {label}
      </Label>
      <SurfaceTrigger
        aria-haspopup="dialog"
        aria-label={t('components.select.trigger', { label, value: text })}
        aria-invalid={invalid}
        expanded={anchorEl !== null}
        field
        onSurface={onSurface}
        endIcon={<CalendarIcon />}
        text={text}
        onClick={onOpen}
      />
      {error && <ErrorText>{error}</ErrorText>}
      <ResponsiveSurface open={anchorEl !== null} anchorEl={anchorEl} onClose={onClose} title={title} footer={footer}>
        {children}
      </ResponsiveSurface>
    </Field>
  )
}
