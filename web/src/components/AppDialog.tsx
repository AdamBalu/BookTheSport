import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, IconButton, Typography } from '@mui/material'

import { Actions, Header, SecondaryButton, Surface, WideDialog } from './AppDialog.styles'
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
  wide?: boolean
  children: ReactNode
}

// A form dialog: title with a close button, the fields, then Zrušit and the one filled action (mockup .dialog);
// `wide` is the 600 px dialog of a long text.
export const AppDialog = ({
  open,
  onClose,
  title,
  onSubmit,
  submitLabel,
  submitting,
  submitDisabled = false,
  wide = false,
  children,
}: AppDialogProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const Frame = wide ? WideDialog : Dialog
  return (
    <Frame open={open} onClose={onClose} aria-labelledby={titleId} fullWidth>
      <Surface noValidate onSubmit={onSubmit}>
        <Header>
          <Typography id={titleId} variant="h2" component="h2">
            {title}
          </Typography>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Header>
        {children}
        <Actions>
          <SecondaryButton size="small" onClick={onClose}>
            {t('common.action.cancel')}
          </SecondaryButton>
          <Button type="submit" size="small" loading={submitting} disabled={submitDisabled}>
            {submitLabel}
          </Button>
        </Actions>
      </Surface>
    </Frame>
  )
}
