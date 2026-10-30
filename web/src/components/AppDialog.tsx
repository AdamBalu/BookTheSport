import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { Actions, DangerButton, ExtraAction, Frame, Header, SecondaryButton, Surface } from './AppDialog.styles'
import { CloseIcon } from './icons/icons'

import type { ReactNode, SubmitEventHandler } from 'react'

type AppDialogProps = {
  open: boolean
  onClose: () => void
  title: string
  onSubmit: SubmitEventHandler<HTMLFormElement>
  submitLabel: string
  submitting: boolean
  submitDisabled?: boolean
  submittingLabel?: string
  closeDisabled?: boolean
  danger?: boolean
  wide?: boolean
  width?: number
  extraAction?: ReactNode
  children: ReactNode
}

// A form dialog: title with a close button, the fields, then Zrušit and the one filled action (mockup .dialog);
// `wide` is the 600 px dialog of a long text, `width` one the mockup sizes itself. `submittingLabel` keeps the
// action's progress readable beside its spinner (mockup data-confirm); `closeDisabled` holds the dialog open meanwhile.
// `extraAction` sits alone at the footer's start (an edit dialog's Smazat); `danger` is a confirm that removes
// something (mockup .dialog .btn.danger).
export const AppDialog = ({
  open,
  onClose,
  title,
  onSubmit,
  submitLabel,
  submitting,
  submitDisabled = false,
  submittingLabel,
  closeDisabled = false,
  danger = false,
  wide = false,
  width,
  extraAction,
  children,
}: AppDialogProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const paperWidth = width ?? (wide ? mockupTokens.editor.textDialogWidth : undefined)
  const close = () => {
    if (!closeDisabled) onClose()
  }
  const progress = submitting && submittingLabel !== undefined
  const Submit = danger ? DangerButton : Button
  return (
    <Frame open={open} onClose={close} aria-labelledby={titleId} fullWidth paperWidth={paperWidth}>
      <Surface noValidate onSubmit={onSubmit}>
        <Header>
          <Typography id={titleId} variant="h2" component="h2">
            {title}
          </Typography>
          <IconButton aria-label={t('common.action.close')} onClick={onClose} disabled={closeDisabled}>
            <CloseIcon />
          </IconButton>
        </Header>
        {children}
        <Actions>
          {extraAction && <ExtraAction>{extraAction}</ExtraAction>}
          <SecondaryButton size="small" onClick={onClose} disabled={closeDisabled}>
            {t('common.action.cancel')}
          </SecondaryButton>
          <Submit
            type="submit"
            size="small"
            loading={submitting}
            loadingPosition={progress ? 'start' : 'center'}
            disabled={submitDisabled}
          >
            {progress ? submittingLabel : submitLabel}
          </Submit>
        </Actions>
      </Surface>
    </Frame>
  )
}
