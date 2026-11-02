import { useTranslation } from 'react-i18next'
import { create } from 'qrcode'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

const Frame = styled('div', { shouldForwardProp: (prop) => prop !== 'size' && prop !== 'scanLight' })<{
  size: number
  scanLight: boolean
}>(({ theme, size, scanLight }) => ({
  width: size,
  maxWidth: '100%',
  aspectRatio: '1',
  flexShrink: 0,
  padding: theme.spacing(6),
  borderRadius: tokens.space.radius,
  backgroundColor: scanLight ? tokens.color.light.surface : theme.vars.palette.background.paper,
  color: scanLight ? tokens.color.light.text : theme.vars.palette.text.primary,
  '& > svg': { display: 'block', width: '100%', height: '100%' },
}))

const modulePath = (text: string) => {
  const { modules } = create(text, { errorCorrectionLevel: 'M' })
  const cells: string[] = []
  for (let row = 0; row < modules.size; row += 1)
    for (let column = 0; column < modules.size; column += 1)
      if (modules.get(row, column)) cells.push(`M${String(column)} ${String(row)}h1v1h-1z`)
  return { size: modules.size, path: cells.join('') }
}

type QrCodeProps = { value: string; size?: number; scanLight?: boolean }

// Mockup .qr: the booking's check-in token (CHK-1) as an SVG QR code in the text colour; the frame's padding is the
// quiet zone. `scanLight` keeps it dark on white in both themes (G-CM7): the desk's scanner reads only dark on light.
export const QrCode = ({ value, size = mockupTokens.checkout.qr, scanLight = false }: QrCodeProps) => {
  const { t } = useTranslation()
  const { size: cells, path } = modulePath(value)
  return (
    <Frame size={size} scanLight={scanLight}>
      <svg
        role="img"
        aria-label={t('components.qrCode.label')}
        viewBox={`0 0 ${String(cells)} ${String(cells)}`}
        shapeRendering="crispEdges"
      >
        <path d={path} fill="currentColor" />
      </svg>
    </Frame>
  )
}
