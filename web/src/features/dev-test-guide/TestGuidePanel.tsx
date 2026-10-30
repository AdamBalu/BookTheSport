import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { CloseIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SheetHeader } from 'src/components/surface/ResponsiveSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import guide from '../../../../docs/testing-guide.md?raw'
import { parseMarkdown } from './guide.markdown'
import { GuideMarkdown } from './GuideMarkdown'
import { GuideDrawer } from './TestGuide.styles'

const blocks = parseMarkdown(guide)

type TestGuidePanelProps = { open: boolean; onClose: () => void; title: string }

// A bottom sheet on phones; from `sm` up a side drawer, since the guide is too long for a popover.
export const TestGuidePanel = ({ open, onClose, title }: TestGuidePanelProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const sheet = useSheetLayout()
  const content = <GuideMarkdown blocks={blocks} />
  if (sheet) {
    return (
      <ResponsiveSurface open={open} onClose={onClose} anchorEl={null} title={title}>
        {content}
      </ResponsiveSurface>
    )
  }
  return (
    <GuideDrawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId } }}
    >
      <SheetHeader>
        <Typography id={titleId} variant="h2" component="h2">
          {title}
        </Typography>
        <IconButton aria-label={t('common.action.close')} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </SheetHeader>
      {content}
    </GuideDrawer>
  )
}
