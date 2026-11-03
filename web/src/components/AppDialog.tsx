import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Fade, IconButton, Modal, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import {
  Actions,
  DangerButton,
  ExtraAction,
  Frame,
  Header,
  HeaderNote,
  SecondaryButton,
  Surface,
  TitleRow,
  TitleText,
} from './AppDialog.styles'
import { Button } from './Button'
import { ConfirmLabel } from './ConfirmLabel'
import { CloseIcon } from './icons/icons'
import { Grabber, Sheet } from './surface/ResponsiveSurface.styles'
import { useSheetLayout } from './surface/useSheetLayout'
import { useSurfaceDurations } from './surface/useSurfaceDurations'
import { toastFloor } from './toastFloor'

import type { ReactNode, SubmitEventHandler } from 'react'

type AppDialogProps = {
  open: boolean
  onClose: () => void
  title: string
  titleIcon?: ReactNode
  // A short note at the header's end (mockup .row > .cap: who a payment is from).
  titleNote?: ReactNode
  // One caption line under the title (mockup .row > div > .t-card + .cap: whose switches these are).
  titleCaption?: string
  onSubmit: SubmitEventHandler<HTMLFormElement>
  submitLabel: string
  // Nothing to confirm: a refusal or an empty state, only the way out stays.
  noSubmit?: boolean
  submitting: boolean
  submitDisabled?: boolean
  submittingLabel?: string
  closeDisabled?: boolean
  doneLabel?: string
  done?: boolean
  cancelLabel?: string
  // One way out: the filled action alone (a confirmation with nothing to cancel).
  noCancel?: boolean
  danger?: boolean
  wide?: boolean
  width?: number
  extraAction?: ReactNode
  sheetOnPhone?: boolean
  children: ReactNode
}

// A form dialog: title with a close button, the fields, then Zrušit and the one filled action (mockup .dialog);
// `wide` is the 600 px dialog of a long text, `width` one the mockup sizes itself. `submittingLabel` names the
// action for assistive technology while its loader stands in for the label; `closeDisabled` holds the dialog open meanwhile.
// `extraAction` sits alone at the footer's start (an edit dialog's Smazat); `danger` is a confirm that removes
// something (mockup .dialog .btn.danger). `doneLabel` is the confirm interaction (design language 5.2/2): once `done`,
// the action calms into the success tint with a check and that label, at the width it reserved from the start.
// `sheetOnPhone` opens it as the bottom sheet the mockup draws there. On a phone a toast rises above the actions.
export const AppDialog = ({
  open,
  onClose,
  title,
  titleIcon,
  titleNote,
  titleCaption,
  onSubmit,
  submitLabel,
  noSubmit = false,
  submitting,
  submitDisabled = false,
  submittingLabel,
  closeDisabled = false,
  doneLabel,
  done = false,
  cancelLabel,
  noCancel = false,
  danger = false,
  wide = false,
  width,
  extraAction,
  sheetOnPhone = false,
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
  const Submit = danger ? DangerButton : Button
  const form = (
    <Surface noValidate onSubmit={onSubmit} flush={sheet}>
      <Header>
        <TitleRow>
          {titleIcon}
          <TitleText>
            <Typography id={titleId} variant="h2" component="h2">
              {title}
            </Typography>
            {titleCaption !== undefined && (
              <Typography variant="caption" component="p">
                {titleCaption}
              </Typography>
            )}
          </TitleText>
        </TitleRow>
        {titleNote && <HeaderNote>{titleNote}</HeaderNote>}
        <IconButton aria-label={t('common.action.close')} onClick={onClose} disabled={closeDisabled}>
          <CloseIcon />
        </IconButton>
      </Header>
      {children}
      {(!noSubmit || !noCancel || extraAction) && (
        <Actions stacked={sheet} ref={phone ? toastFloor : undefined}>
          {extraAction && <ExtraAction>{extraAction}</ExtraAction>}
          {!noCancel && (
            <SecondaryButton size="small" fullWidth={sheet} onClick={onClose} disabled={closeDisabled}>
              {cancelLabel ?? t('common.action.cancel')}
            </SecondaryButton>
          )}
          {!noSubmit && (
            <Submit
              type="submit"
              size="small"
              fullWidth={sheet}
              loading={submitting}
              disabled={submitDisabled}
              aria-label={submitting ? submittingLabel : undefined}
              data-done={done}
            >
              {doneLabel === undefined ? (
                submitLabel
              ) : (
                <ConfirmLabel label={submitLabel} doneLabel={doneLabel} done={done} />
              )}
            </Submit>
          )}
        </Actions>
      )}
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
