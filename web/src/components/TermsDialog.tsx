import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, IconButton, Typography } from '@mui/material'

import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { Header } from 'src/components/AppDialog.styles'
import { CentreTextSkeleton } from 'src/components/CentreTextSkeleton'
import { CloseIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { TermsVersion } from 'src/components/TermsVersion'

import { DialogBody, DialogHeading, DialogText } from './TermsDialog.styles'

// The centre's terms from a terms consent card ("Zobrazit podmínky": onboarding, checkout), read-only, as on
// screen-public-text.
export const TermsDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation()
  const titleId = useId()
  const site = usePublicSiteGet()
  const terms = site.data?.terms ?? null
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth>
      <DialogBody>
        <Header>
          <DialogHeading>
            <Typography id={titleId} variant="h2" component="h2">
              {t('centreText.title.terms')}
            </Typography>
            {terms && <TermsVersion terms={terms} />}
          </DialogHeading>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Header>
        {site.isPending && (
          <LateSkeleton>
            <CentreTextSkeleton />
          </LateSkeleton>
        )}
        {site.isError && (
          <Typography variant="caption" component="p">
            {t('common.error.retryLater')}
          </Typography>
        )}
        {site.isSuccess && <DialogText text={terms?.text ?? null} />}
      </DialogBody>
    </Dialog>
  )
}
