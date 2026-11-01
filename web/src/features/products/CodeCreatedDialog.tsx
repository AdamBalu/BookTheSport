import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { CheckIcon, CopyIcon } from 'src/components/icons/icons'
import { useLastNonNull } from 'src/components/useLastNonNull'

import { codeWhat } from './products.format'
import { CodeBox, CodeText } from './ProductsView.styles'
import { useCopyCode } from './useCopyCode'

import type { DiscountCodeDto } from 'src/api/model'

// G-V3 "Kód je vytvořený": the generated code with its copy button. The button keeps "Zkopírováno" while the dialog is open.
export const CodeCreatedDialog = ({ code, onClose }: { code: DiscountCodeDto | null; onClose: () => void }) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const { copied, copy } = useCopyCode()
  const shown = useLastNonNull(code)
  if (!shown) return null
  return (
    <AppDialog
      open={code !== null}
      onClose={onClose}
      title={t('products.codes.createdTitle')}
      sheetOnPhone
      noCancel
      submitLabel={t('products.codes.done')}
      submitting={false}
      onSubmit={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <Typography variant="caption" component="p">
        {codeWhat(shown, currency, i18n.language, t)}
      </Typography>
      <CodeBox>
        <CodeText>{shown.code}</CodeText>
        <SecondaryButton
          size="small"
          startIcon={copied ? <CheckIcon /> : <CopyIcon />}
          onClick={() => {
            copy(shown.code)
          }}
        >
          {t(copied ? 'products.codes.copied' : 'products.codes.copy')}
        </SecondaryButton>
      </CodeBox>
    </AppDialog>
  )
}
