import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Fade, IconButton, Modal, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import {
  Actions,
  DangerButton,
  ExtraAction,
  Frame,
  Header,
  SecondaryButton,
  Surface,
  TitleRow,
} from './AppDialog.styles'
import { ConfirmLabel } from './ConfirmLabel'
import { CloseIcon } from './icons/icons'
import { Grabber, Sheet } from './surface/ResponsiveSurface.styles'
import { useSheetLayout } from './surface/useSheetLayout'
import { useSurfaceDurations } from './surface/useSurfaceDurations'

import type { ReactNode, SubmitEventHandler } from 'react'

type AppDialogProps = {
  open: boolean
  onClose: () => void
  title: string
  titleIcon?: ReactNode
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
  sheetOnPhone?: boolean
  plainActions?: boolean
  children: ReactNode
}

// A form dialog: title with a close button, the fields, then Zrušit and the one filled action (mockup .dialog);
// `wide` is the 600 px dialog of a long text, `width` one the mockup sizes itself. `submittingLabel` keeps the
// action's progress readable beside its spinner (mockup data-confirm); `closeDisabled` holds the dialog open meanwhile.
// `extraAction` sits alone at the footer's start (an edit dialog's Smazat); `danger` is a confirm that removes
// something (mockup .dialog .btn.danger). `doneLabel` is the confirm interaction (design language 5.2/2): once `done`,
// the action calms into the success tint with a check and that label, at the width it reserved from the start.
// `sheetOnPhone` opens it as the bottom sheet the mockup draws there; `plainActions` is the footer of .btn.text and
// .btn (full size) a confirm dialog draws, in place of the form dialog's small buttons.
export const AppDialog = ({
  open,
  onClose,
  title,
  titleIcon,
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
  sheetOnPhone = false,
  plainActions = false,
  children,
}: AppDialogProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const phone = useSheetLayout()
  const { exitOnly, backdrop } = useSurfaceDurations()
  const sheet = sheetOnPhone && phone
  const paperWidth = width ?? (wide ? mockupTokens.editor.textDialogWidth : undefined)
  const close = () => {
    if (!closeDisabled) onClose()
  }
  const progress = submitting && submittingLabel !== undefined
  const Submit = danger ? DangerButton : Button
  const actionSize = plainActions ? 'medium' : 'small'
  const Cancel = plainActions ? Button : SecondaryButton
  const form = (
    <Surface noValidate onSubmit={onSubmit} flush={sheet}>
      <Header>
        <TitleRow>
          {titleIcon}
          <Typography id={titleId} variant="h2" component="h2">
            {title}
          </Typography>
        </TitleRow>
        <IconButton aria-label={t('common.action.close')} onClick={onClose} disabled={closeDisabled}>
          <CloseIcon />
        </IconButton>
      </Header>
      {children}
      <Actions stacked={sheet} keepWidth={plainActions && !sheet}>
        {extraAction && <ExtraAction>{extraAction}</ExtraAction>}
        <Cancel
          size={actionSize}
          variant={plainActions ? 'text' : undefined}
          fullWidth={sheet}
          onClick={onClose}
          disabled={closeDisabled}
        >
          {cancelLabel ?? t('common.action.cancel')}
        </Cancel>
        <Submit
          type="submit"
          size={actionSize}
          fullWidth={sheet}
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
            <ConfirmLabel label={progress ? submittingLabel : submitLabel} doneLabel={doneLabel} done={done} />
          )}
        </Submit>
      </Actions>
    </Surface>
  )
  if (!sheet)
    return (
      <Frame open={open} onClose={close} aria-labelledby={titleId} fullWidth paperWidth={paperWidth}>
        {form}
      </Frame>
    )
  return (
    <Modal
      open={open}
      onClose={close}
      aria-labelledby={titleId}
      slotProps={{ backdrop: { transitionDuration: backdrop } }}
    >
      <Fade in={open} timeout={exitOnly}>
        <Sheet role="dialog" aria-modal="true" aria-labelledby={titleId} elevation={0}>
          <Grabber />
          {form}
        </Sheet>
      </Fade>
    </Modal>
  )
}
