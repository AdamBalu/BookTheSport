import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getPaymentGatewayGetQueryKey,
  usePaymentGatewayPatchMode,
} from 'src/api/endpoints/payment-gateway/payment-gateway'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { PaperButton } from 'src/components/PaperButton'

import { ModeRow } from './CompanyView.styles'
import { GoLiveDialog } from './GoLiveDialog'

import type { PaymentGatewayDto } from 'src/api/model'

// The mode the account has may have changed under this row (a change of keys), so a tap always saves.
const neverSame = () => false

// "Režim" (G-P7): the switch saves by itself, after the confirmation of what it takes back. Until the security review the
// deployment allows no live payments, so the way to live is off and says so. Going live is one-way: once live, the row only
// says so.
export const GatewayModeRow = ({ testMode, liveAllowed }: { testMode: boolean; liveAllowed: boolean }) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const button = useRef<HTMLButtonElement>(null)
  const patch = usePaymentGatewayPatchMode({
    mutation: {
      onSuccess: (answer) => {
        queryClient.setQueryData<PaymentGatewayDto>(getPaymentGatewayGetQueryKey(), answer)
      },
    },
  })
  const save = useFieldAutosave<boolean>({
    initial: testMode,
    same: neverSame,
    save: (next) => patch.mutateAsync({ data: { testMode: next } }),
    describe: (error) => describeSaveError(t, error),
  })
  const blocked = testMode && !liveAllowed
  const [confirming, setConfirming] = useState(false)

  return (
    <ModeRow>
      <div>
        <Typography component="p">{t('company.gateway.mode')}</Typography>
        {blocked && (
          <Typography variant="caption" component="p">
            {t('company.gateway.liveNotAllowed')}
          </Typography>
        )}
        {!testMode && (
          <Typography variant="caption" component="p">
            {t('company.gateway.wentLive')}
          </Typography>
        )}
      </div>
      <FieldSaveAnchor>
        {testMode && (
          <PaperButton
            ref={button}
            size="small"
            disabled={blocked}
            onClick={() => {
              setConfirming(true)
            }}
          >
            {t('company.gateway.toLive')}
          </PaperButton>
        )}
        <FieldSaveStatus
          status={save.status}
          onAction={() => {
            runFieldSaveAction(save.status, { retry: save.retry, fix: () => button.current?.focus() })
          }}
        />
      </FieldSaveAnchor>
      <GoLiveDialog
        open={confirming}
        onClose={() => {
          setConfirming(false)
        }}
        onConfirm={() => {
          save.commit(false)
        }}
      />
    </ModeRow>
  )
}
