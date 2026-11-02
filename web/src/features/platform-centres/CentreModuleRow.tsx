import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getPlatformCentresGetModulesQueryKey, usePlatformCentresPutModule } from 'src/api/endpoints/platform/platform'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { IDLE, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AlertIcon } from 'src/components/icons/icons'
import { RowText } from 'src/components/SplitList.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'

import { LiveWhileOff, LockedSwitch, ModuleRowFrame, ModuleSwitchAnchor, Refusal } from './CentreModulesDialog.styles'
import { liveItemsText, moduleNames, parseLiveDetails } from './moduleLive.format'
import { useCentresRefresh } from './useCentresRefresh'

import type { TFunction } from 'i18next'
import type { ModuleLiveItemDto, PlatformCentreModuleDto } from 'src/api/model'

// A refused or failed value springs back, so committing it again has to save again.
const neverSame = () => false

const blockCaption = ({ blockReason, blockedBy }: PlatformCentreModuleDto, t: TFunction) => {
  if (blockReason === null) return null
  if (blockReason === 'core') return t('platform.centres.modules.core')
  const names = moduleNames(blockedBy, t)
  return blockReason === 'needs'
    ? t('platform.centres.modules.needs', { names })
    : t('platform.centres.modules.neededBy', { names })
}

type CentreModuleRowProps = { centreId: string; row: PlatformCentreModuleDto }

// One switch of G-CM2 to G-CM4. The api's refusal to switch off is a sentence under the row, not an X: it stays until
// the next action here. Every other failure is the X, with the switch back where the api has it.
export const CentreModuleRow = ({ centreId, row }: CentreModuleRowProps) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const refreshCentres = useCentresRefresh()
  const put = usePlatformCentresPutModule()
  const toggle = useRef<HTMLInputElement>(null)
  const captionId = useId()
  const [pending, setPending] = useState<boolean | null>(null)
  const [refused, setRefused] = useState<ModuleLiveItemDto[] | null>(null)
  const queryKey = getPlatformCentresGetModulesQueryKey(centreId)

  const save = async (enabled: boolean) => {
    setPending(enabled)
    setRefused(null)
    try {
      const modules = await put.mutateAsync({ centreId, module: row.module, data: { enabled } })
      queryClient.setQueryData(queryKey, modules)
      void refreshCentres()
    } catch (error) {
      if (apiErrorCode(error) === 'MODULE_LIVE') setRefused(parseLiveDetails(apiErrorDetails(error)))
      throw error
    } finally {
      setPending(null)
      // Two switches can save at once and their answers can cross; the read settles it, and a stale dialog catches up.
      void queryClient.invalidateQueries({ queryKey })
    }
  }
  const autosave = useFieldAutosave<boolean>({
    initial: row.enabled,
    same: neverSame,
    save,
    describe: (error) => describeSaveError(t, error),
  })

  const label = t(`platform.modules.${row.module}`)
  const checked = pending ?? row.enabled
  const locked = row.blockReason !== null
  const refusal = refused && liveItemsText(refused, t)
  const live = checked ? '' : liveItemsText(row.live, t)
  const block = blockCaption(row, t)
  const refusedId = `${captionId}-refused`
  const liveId = `${captionId}-live`
  const blockId = `${captionId}-block`
  const describedBy = [refused && refusedId, live && liveId, block && blockId].filter(Boolean).join(' ') || undefined
  const Control = locked ? LockedSwitch : ToggleSwitch

  return (
    <ModuleRowFrame>
      <RowText>
        <Typography variant="subtitle1" component="span">
          {label}
        </Typography>
        {refused && (
          <Refusal id={refusedId} role="alert">
            {refusal ? t('platform.centres.modules.refused', { items: refusal }) : t('errors.MODULE_LIVE')}
          </Refusal>
        )}
        {live && (
          <LiveWhileOff id={liveId}>
            <AlertIcon />
            <span>{t('platform.centres.modules.liveWhileOff', { items: live })}</span>
          </LiveWhileOff>
        )}
        {block && (
          <Typography id={blockId} variant="caption">
            {block}
          </Typography>
        )}
      </RowText>
      <ModuleSwitchAnchor>
        <Control
          checked={checked}
          onChange={(_, next) => {
            if (!locked) autosave.commit(next)
          }}
          slotProps={{
            input: {
              'aria-label': label,
              'aria-disabled': locked || undefined,
              'aria-describedby': describedBy,
              ref: toggle,
            },
          }}
        />
        <FieldSaveStatus
          status={refused ? IDLE : autosave.status}
          onAction={() => {
            runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => toggle.current?.focus() })
          }}
        />
      </ModuleSwitchAnchor>
    </ModuleRowFrame>
  )
}
