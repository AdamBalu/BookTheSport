import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { usePlatformCentresGetModules } from 'src/api/endpoints/platform/platform'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon } from 'src/components/icons/icons'
import { ListRowBone, ListSurface } from 'src/components/ListSurface.styles'
import { OnCardButton } from 'src/components/PaperButton'
import { StateIcon } from 'src/components/StateIcon'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { visuallyHidden } from 'src/components/visuallyHidden'

import { CentreModuleRow } from './CentreModuleRow'

import type { PlatformCentreDto } from 'src/api/model'

const StatusText = styled('span')(visuallyHidden)

// The mockup's eight lines, each about as long as the name it stands for.
const BONES = ['52%', '68%', '72%', '34%', '46%', '58%', '54%', '30%']

// The dialog's content unmounts with it and nothing is kept, so reopening recomputes what's live.
const ModulesBody = ({ centreId }: { centreId: string }) => {
  const { t } = useTranslation()
  const modules = usePlatformCentresGetModules(centreId, { query: { gcTime: 0 } })
  if (modules.data)
    return (
      <ListSurface>
        {modules.data.modules.map((row) => (
          <CentreModuleRow key={row.module} centreId={centreId} row={row} />
        ))}
      </ListSurface>
    )
  if (modules.isError)
    return (
      <EmptyBlock role="alert">
        <StateIcon warn>
          <AlertIcon />
        </StateIcon>
        <Typography variant="subtitle1">{t('platform.centres.modules.loadError')}</Typography>
        <OnCardButton
          loading={modules.isFetching}
          size="small"
          onClick={() => {
            void modules.refetch()
          }}
        >
          {t('platform.centres.modules.retry')}
        </OnCardButton>
      </EmptyBlock>
    )
  return (
    <>
      <StatusText role="status">{t('platform.centres.modules.loading')}</StatusText>
      <ListSurface aria-hidden="true">
        {BONES.map((width) => (
          <ListRowBone key={width}>
            <Skeleton variant="text" width={width} />
            <Skeleton
              variant="rounded"
              sx={{ ml: 'auto', flexShrink: 0 }}
              width={mockupTokens.space.switchWidth}
              height={mockupTokens.space.switchHeight}
            />
          </ListRowBone>
        ))}
      </ListSurface>
    </>
  )
}

type CentreModulesDialogProps = { centre: PlatformCentreDto | null; onClose: () => void }

// "Moduly" from the row menu (design §9.8, G-CM2 to G-CM4): each switch saves by itself, so the only way out is the
// close button.
export const CentreModulesDialog = ({ centre: subject, onClose }: CentreModulesDialogProps) => {
  const centre = useLastNonNull(subject)
  const { t } = useTranslation()
  return (
    <AppDialog
      open={subject !== null}
      onClose={onClose}
      title={t('platform.centres.modules.title')}
      titleCaption={centre?.name}
      onSubmit={(event) => {
        event.preventDefault()
      }}
      submitLabel=""
      noSubmit
      noCancel
      submitting={false}
      width={mockupTokens.console.modulesDialogWidth}
      sheetOnPhone
    >
      {centre && <ModulesBody centreId={centre.id} />}
    </AppDialog>
  )
}
