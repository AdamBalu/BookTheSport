import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import {
  Actions,
  ConfirmLabels,
  DangerButton,
  ExtraAction,
  Frame,
  Header,
  SecondaryButton,
  Surface,
} from './AppDialog.styles'
import { CheckIcon, CloseIcon } from './icons/icons'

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
  doneLabel?: string
  done?: boolean
  cancelLabel?: string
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
// something (mockup .dialog .btn.danger). `doneLabel` is the confirm interaction (design language 5.2/2): once `done`,
// the action calms into the success tint with a check and that label, at the width it reserved from the start.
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
  doneLabel,
  done = false,
  cancelLabel,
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
            {cancelLabel ?? t('common.action.cancel')}
          </SecondaryButton>
          <Submit
            type="submit"
            size="small"
            loading={submitting}
            loadingPosition={progress ? 'start' : 'center'}
            disabled={submitDisabled}
            data-done={done}
          >
            {doneLabel === undefined ? (
              progress ? (
                submittingLabel
              ) : (
                submitLabel
              )
            ) : (
              <ConfirmLabels>
                <span aria-hidden={done}>{submitLabel}</span>
                <span className="done" aria-hidden={!done}>
                  <CheckIcon />
                  {doneLabel}
                </span>
              </ConfirmLabels>
            )}
          </Submit>
        </Actions>
      </Surface>
    </Frame>
  )
}
