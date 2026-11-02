import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { IconButton, Typography } from '@mui/material'

import { useProductsCreate } from 'src/api/endpoints/products/products'
import { productsCreateBodyItemsMax } from 'src/api/zod/products/products.zod'
import { ADMIN_CUSTOMER_GROUPS_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { Button } from 'src/components/Button'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { CloseIcon, PlusIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { AppSelect } from 'src/components/select/AppSelect'
import { errorMessageKey } from 'src/utils/apiError'
import { centreToday } from 'src/utils/localTime'
import { currencySymbol } from 'src/utils/money'

import { newProductBody, newProductDefaults, newProductSchema, type NewProductValues } from './product.schema'
import { KIND_KEY, UNTIL_DATE, validityOptions } from './products.format'
import { AddItemRow, EditorGrid, ItemGrid, ItemsColumn, WholeRow } from './ProductsView.styles'
import { usePriceCopy } from './usePriceCopy'
import { useMembershipGroups, useProductActivities, useVatOptions } from './useProductChoices'
import { useProductsRefresh } from './useProductWrites'

import type { Control } from 'react-hook-form'
import type { ProductDto, ProductKind } from 'src/api/model'

type NewProductDialogProps = {
  open: boolean
  kind: ProductKind
  onClose: () => void
  onCreated: (product: ProductDto) => void
}

const ItemRows = ({ control }: { control: Control<NewProductValues> }) => {
  const { t } = useTranslation()
  const activities = useProductActivities()
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const chosen = useWatch({ control, name: 'items' })
  const single = fields.length === 1
  return (
    <ItemsColumn>
      <Typography variant="subtitle1" component="p">
        {t('products.items.title')}
      </Typography>
      {fields.map((field, index) => (
        <ItemGrid key={field.id} single={single}>
          <Controller
            control={control}
            name={`items.${String(index)}.activityId` as `items.${number}.activityId`}
            render={({ field: select, fieldState }) => (
              <div>
                <AppSelect
                  field
                  onSurface
                  label={t('products.items.service')}
                  sheetTitle={t('products.items.service')}
                  placeholder={t('products.items.servicePlaceholder')}
                  value={select.value}
                  onChange={select.onChange}
                  options={activities
                    .filter(
                      (activity) =>
                        activity.id === select.value || !chosen.some((item) => item.activityId === activity.id),
                    )
                    .map((activity) => ({ value: activity.id, label: activity.name }))}
                />
                {fieldState.error?.message && <ErrorText role="alert">{t(fieldState.error.message)}</ErrorText>}
              </div>
            )}
          />
          <FormTextField
            control={control}
            name={`items.${String(index)}.uses` as `items.${number}.uses`}
            label={t('products.items.uses', { name: '' })}
            hiddenLabel
            inputMode="numeric"
            unit="×"
            autoComplete="off"
            onSurface
          />
          {!single && (
            <IconButton
              aria-label={t('products.items.remove', {
                name: activities.find((activity) => activity.id === chosen[index]?.activityId)?.name ?? '',
              })}
              onClick={() => {
                remove(index)
              }}
            >
              <CloseIcon />
            </IconButton>
          )}
        </ItemGrid>
      ))}
      {fields.length < productsCreateBodyItemsMax && (
        <AddItemRow>
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              append({ activityId: null, uses: '' })
            }}
          >
            {t('products.items.add')}
          </Button>
        </AddItemRow>
      )}
    </ItemsColumn>
  )
}

// "Nová permanentka", "Nové členství", "Nový poukaz" (G-V4, G-V1, G-V2): the fields a product cannot exist without, as a
// half-made product is not valid for autosave. VAT has nothing preselected (ADR-0046). With no group for a membership
// there is nothing to create yet, and the link goes to the groups.
export const NewProductDialog = ({ open, kind, onClose, onCreated }: NewProductDialogProps) => {
  const { t, i18n } = useTranslation()
  const { onlinePayments } = useCentreModules()
  const { enqueueSnackbar } = useSnackbar()
  const { currency, timezone } = useCentre()
  const refresh = useProductsRefresh()
  const create = useProductsCreate()
  const vatOptions = useVatOptions()
  const groups = useMembershipGroups(kind === 'membership').filter((group) => group.archivedAt === null)
  const priceCopy = usePriceCopy(kind)
  const { control, handleSubmit, reset } = useForm<NewProductValues>({
    resolver: zodResolver(newProductSchema(priceCopy)),
    values: newProductDefaults(kind),
  })
  const validity = useWatch({ control, name: 'validity' })
  const key = KIND_KEY[kind]
  const noGroup = kind === 'membership' && groups.length === 0
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    create.mutate(
      { data: newProductBody(values) },
      {
        onSuccess: (created) => {
          enqueueSnackbar(t('products.created', { name: created.name }), { variant: 'success' })
          close()
          onCreated(created)
        },
        onError: (error) => {
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: refresh,
      },
    )
  })
  const price = (
    <FormTextField
      control={control}
      name="price"
      label={t(kind === 'gift_voucher' ? 'products.voucher.value' : 'products.price')}
      hint={kind === 'gift_voucher' ? t('products.voucher.valueHint') : undefined}
      inputMode="decimal"
      unit={currencySymbol(currency, i18n.language)}
      autoComplete="off"
      onSurface
    />
  )
  const vat = (
    <FormSelectField
      control={control}
      name="vatRate"
      label={t('products.vat')}
      placeholder={t('products.vatPlaceholder')}
      options={vatOptions}
      onSurface
    />
  )
  const validityField = (
    <FormSelectField
      control={control}
      name="validity"
      label={t('products.validity.label')}
      options={validityOptions(t)}
      onSurface
    />
  )
  const untilDate = (
    <Controller
      control={control}
      name="untilDate"
      render={({ field, fieldState }) => (
        <DatePickerField
          label={t('products.validity.untilLabel')}
          value={field.value}
          onChange={field.onChange}
          minDate={centreToday(timezone)}
          timezone={timezone}
          onSurface
          error={fieldState.error?.message && t(fieldState.error.message)}
        />
      )}
    />
  )
  const byDate = validity === UNTIL_DATE
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(`products.${key}.new`)}
      sheetOnPhone
      width={mockupTokens.products.dialogWidth}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('products.create')}
      submitting={create.isPending}
      submitDisabled={noGroup}
      closeDisabled={create.isPending}
    >
      <FormTextField
        control={control}
        name="name"
        label={t('products.name')}
        placeholder={t(`products.${key}.namePlaceholder`)}
        autoComplete="off"
        onSurface
      />
      {kind === 'pass' && (
        <>
          <ItemRows control={control} />
          <EditorGrid>
            {byDate ? (
              <>
                {validityField}
                {untilDate}
              </>
            ) : (
              <WholeRow>{validityField}</WholeRow>
            )}
            {price}
            {vat}
          </EditorGrid>
        </>
      )}
      {kind === 'membership' && (
        <>
          <EditorGrid>
            <FormTextField
              control={control}
              name="period"
              label={t('products.membership.period')}
              inputMode="numeric"
              unit={t('products.membership.monthsUnit')}
              onSurface
            />
            <FormSelectField
              control={control}
              name="groupId"
              label={t('products.membership.group')}
              placeholder={t(noGroup ? 'products.membership.noGroup' : 'products.membership.groupPlaceholder')}
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
              disabled={noGroup}
              onSurface
            />
            {price}
            {vat}
          </EditorGrid>
          {noGroup && (
            <AddItemRow>
              <Typography variant="caption">{t('products.membership.noGroupCaption')}</Typography>
              <Button variant="text" size="small" component={Link} to={ADMIN_CUSTOMER_GROUPS_ROUTE}>
                {t('nav.customerGroups')}
              </Button>
            </AddItemRow>
          )}
        </>
      )}
      {kind === 'gift_voucher' && (
        <EditorGrid>
          {price}
          {validityField}
          {byDate && untilDate}
        </EditorGrid>
      )}
      <ListSurface>
        {onlinePayments && <FormSwitchRow control={control} name="soldOnline" title={t('products.soldOnline')} />}
        <FormSwitchRow control={control} name="soldAtDesk" title={t('products.soldAtDesk')} />
      </ListSurface>
    </AppDialog>
  )
}
