import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getDiscountCodesGetAllQueryKey,
  useDiscountCodesArchive,
  useDiscountCodesUpdate,
} from 'src/api/endpoints/discount-codes/discount-codes'
import { useCentre } from 'src/centre/useCentre'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AutosaveField } from 'src/components/form/AutosaveField'
import { AutosaveFrame } from 'src/components/form/AutosaveFrame'
import { CheckIcon, CopyIcon } from 'src/components/icons/icons'
import { ReadRow } from 'src/components/ReadRow'
import { StackCard } from 'src/components/StackCard'

import { ArchiveDialog } from './ArchiveProductDialog'
import { limitSchema } from './discountCode.schema'
import { codeUsage, discountText } from './products.format'
import { CodeText, EditorFooter, EditorGrid, EditorTitle } from './ProductsView.styles'
import { useCopyCode } from './useCopyCode'

import type { DiscountCodeDto, UpdateDiscountCodeDto } from 'src/api/model'

const USES_UNIT = '×'

// G-V3: only "Platí do" and "Limit použití" can change once a code is out, each saving by itself.
export const DiscountCodeEditor = ({ code, onArchived }: { code: DiscountCodeDto; onArchived: () => void }) => {
  const { t, i18n } = useTranslation()
  const { currency, timezone } = useCentre()
  const queryClient = useQueryClient()
  const titleId = useId()
  const update = useDiscountCodesUpdate()
  const archive = useDiscountCodesArchive()
  const { copied, copy } = useCopyCode()
  const [validTo, setValidTo] = useState(code.validTo ?? '')
  const [asking, setAsking] = useState(false)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [getDiscountCodesGetAllQueryKey()[0]] })
  }
  const describe = (error: unknown) => describeSaveError(t, error)
  const patch = (data: UpdateDiscountCodeDto) => update.mutateAsync({ discountCodeId: code.id, data }).finally(refresh)
  const dateSave = useFieldAutosave<string>({
    initial: code.validTo ?? '',
    save: (date) => patch({ validTo: date === '' ? null : date }),
    describe,
  })
  const changeDate = (date: string) => {
    setValidTo(date)
    dateSave.commit(date)
  }
  const dateLabel = t('products.codes.validTo')
  const rows = [
    [t('products.codes.discount'), discountText(code, currency, i18n.language)],
    [t('products.codes.appliesTo'), code.activityName ?? t('products.codes.allSports')],
    [
      t('products.codes.perCustomer'),
      code.maxUsesPerCustomer === null ? t('products.codes.noLimit') : `${String(code.maxUsesPerCustomer)}×`,
    ],
    [t('products.codes.usedLabel'), codeUsage(code, t).replace(/^\D+/u, '')],
  ]
  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <EditorTitle>
        <Typography id={titleId} variant="h2">
          <CodeText>{code.code}</CodeText>
        </Typography>
        <IconButton
          aria-label={t(copied ? 'products.codes.copied' : 'products.codes.copyLabel')}
          onClick={() => {
            copy(code.code)
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </IconButton>
      </EditorTitle>
      <div>
        {rows.map(([label, value]) => (
          <ReadRow key={label}>
            <Typography variant="body2" color="textSecondary" component="span">
              {label}
            </Typography>
            <span>{value}</span>
          </ReadRow>
        ))}
      </div>
      <EditorGrid stackOnPhone>
        <AutosaveFrame
          label={dateLabel}
          status={dateSave.status}
          onAction={() => {
            runFieldSaveAction(dateSave.status, { retry: dateSave.retry, fix: () => undefined })
          }}
        >
          <DatePickerField
            hiddenLabel
            onSurface
            label={dateLabel}
            value={validTo}
            minDate={code.validFrom ?? undefined}
            timezone={timezone}
            onChange={changeDate}
            clear={{
              label: t('products.codes.noEnd'),
              emptyText: t('products.codes.noEnd'),
              onClear: () => {
                changeDate('')
              },
            }}
          />
        </AutosaveFrame>
        <AutosaveField
          label={t('products.codes.maxUses')}
          number={{ kind: 'whole', unit: USES_UNIT }}
          placeholder={t('products.codes.noLimit')}
          initial={code.maxUses === null ? '' : String(code.maxUses)}
          schema={limitSchema(code.usedCount)}
          format={(limit) => (limit === null ? '' : String(limit))}
          save={(maxUses) => patch({ maxUses })}
          describe={describe}
        />
      </EditorGrid>
      <EditorFooter>
        <DangerTextButton
          variant="text"
          size="small"
          onClick={() => {
            setAsking(true)
          }}
        >
          {t('products.archive')}
        </DangerTextButton>
      </EditorFooter>
      <ArchiveDialog
        open={asking}
        title={t('products.codes.archiveTitle')}
        text={t('products.codes.archiveText')}
        archived={t('products.codes.archived')}
        pending={archive.isPending}
        onConfirm={() => archive.mutateAsync({ discountCodeId: code.id }).finally(refresh)}
        onClose={() => {
          setAsking(false)
        }}
        onArchived={onArchived}
      />
    </StackCard>
  )
}
