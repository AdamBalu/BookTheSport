import { useTranslation } from 'react-i18next'
import { create } from 'qrcode'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'

const Frame = styled('div', { shouldForwardProp: (prop) => prop !== 'size' })<{ size: number }>(({ theme, size }) => ({
  width: size,
  maxWidth: '100%',
  aspectRatio: '1',
  flexShrink: 0,
  padding: theme.spacing(6),
  borderRadius: tokens.space.radius,
  backgroundColor: tokens.color.light.surface,
  color: tokens.color.light.text,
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

type QrCodeProps = { value: string; size?: number }

// Mockup .qr: a check-in token (CHK-1) as an SVG QR code; the frame's padding is the quiet zone. It stays dark on a
// light surface in both themes (G-CM7): phone cameras and plenty of scanners read only dark on light.
export const QrCode = ({ value, size = mockupTokens.checkout.qr }: QrCodeProps) => {
  const { t } = useTranslation()
  const { size: cells, path } = modulePath(value)
  return (
    <Frame size={size}>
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
