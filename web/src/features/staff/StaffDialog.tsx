import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useStaffCreate, useStaffUpdate } from 'src/api/endpoints/staff/staff'
import { useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { ChoiceCards } from 'src/components/form/ChoiceCards'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { ShieldIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { errorMessageKey } from 'src/utils/apiError'

import { staffName, type StaffWithLogin } from './staff.format'
import { splitName, staffDialogSchema, type StaffDialogValues, staffEditSchema } from './staff.schema'
import { ReadOnly, RowText } from './StaffDialog.styles'
import { useStaffRefresh } from './useStaffRefresh'

import type { StaffRole } from 'src/api/model'

type StaffDialogProps = { member: StaffWithLogin | null; open: boolean; onClose: () => void }

const PERMISSIONS = ['canRefund', 'canExport'] as const
const PERMISSION_COPY = {
  canRefund: { title: 'staff.permission.refund', caption: 'staff.permission.refundCaption' },
  canExport: { title: 'staff.permission.export', caption: 'staff.permission.exportCaption' },
} as const

const defaultsFor = (member: StaffWithLogin | null): StaffDialogValues => ({
  name: member ? staffName(member) : '',
  email: member?.email ?? '',
  role: member?.role ?? 'reception',
  canRefund: member?.canRefund ?? false,
  canExport: member?.canExport ?? false,
})

// screen-admin-staff, second state: invite (member null) or edit a member's role and extra permissions.
export const StaffDialog = ({ member, open, onClose }: StaffDialogProps) => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useStaffRefresh()
  const editing = member !== null
  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { dirtyFields },
  } = useForm<StaffDialogValues>({
    resolver: zodResolver(editing ? staffEditSchema : staffDialogSchema),
    values: defaultsFor(member),
  })
  const role = useWatch({ control, name: 'role' })
  const admin = role === 'centre_admin'
  const createStaff = useStaffCreate()
  const updateStaff = useStaffUpdate()

  const close = () => {
    reset(defaultsFor(member))
    onClose()
  }
  const onError = (error: unknown) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
  const access = (values: StaffDialogValues) => ({
    role: values.role,
    canRefund: admin || values.canRefund,
    canExport: admin || values.canExport,
  })
  // A centre admin has every permission; stepping down to reception starts from none, not from "all".
  const changeRole = (next: string) => {
    if (next !== 'reception' || role !== 'centre_admin') return
    setValue('canRefund', false, { shouldDirty: true })
    setValue('canExport', false, { shouldDirty: true })
  }
  // An edit sends only what the admin changed.
  const changedAccess = (values: StaffDialogValues) => {
    const all = access(values)
    return {
      ...(dirtyFields.role && { role: all.role }),
      ...(dirtyFields.canRefund && { canRefund: all.canRefund }),
      ...(dirtyFields.canExport && { canExport: all.canExport }),
    }
  }

  const onSubmit = handleSubmit((values) => {
    if (member) {
      const data = changedAccess(values)
      if (Object.keys(data).length === 0) {
        onClose()
        return
      }
      updateStaff.mutate(
        { staffMemberId: member.id, data },
        {
          onSuccess: () => {
            enqueueSnackbar(t('staff.toast.saved'), { variant: 'success' })
            onClose()
          },
          onError,
          onSettled: refresh,
        },
      )
      return
    }
    createStaff.mutate(
      { data: { ...splitName(values.name), email: values.email, ...access(values) } },
      {
        onSuccess: (created) => {
          if (created.invitationSentAt === null) {
            enqueueSnackbar(t('staff.toast.invitedNoMail'), { variant: 'warning', persist: true })
          } else {
            enqueueSnackbar(t('staff.toast.invited', { email: created.email }), { variant: 'success' })
          }
          close()
        },
        onError,
        onSettled: refresh,
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(editing ? 'staff.dialog.editTitle' : 'staff.dialog.inviteTitle')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(editing ? 'common.action.save' : 'staff.dialog.send')}
      submitting={createStaff.isPending || updateStaff.isPending}
    >
      {member ? (
        <ReadOnly>
          <Typography variant="subtitle1">{staffName(member)}</Typography>
          {staffName(member) !== member.email && <Typography variant="caption">{member.email}</Typography>}
        </ReadOnly>
      ) : (
        <Grid2 stackOnPhone>
          <FormTextField control={control} name="name" label={t('staff.dialog.name')} autoComplete="off" onSurface />
          <FormTextField
            control={control}
            name="email"
            type="email"
            inputMode="email"
            label={t('staff.dialog.email')}
            autoComplete="off"
            onSurface
          />
        </Grid2>
      )}
      <ChoiceCards
        control={control}
        name="role"
        label={t('staff.dialog.role')}
        onChange={changeRole}
        options={(['reception', 'centre_admin'] satisfies StaffRole[]).map((value) => ({
          value,
          title: t(`staff.role.${value}`),
          caption: t(
            value === 'reception' && !reservations ? 'staff.roleShort.receptionNoBooking' : `staff.roleShort.${value}`,
          ),
        }))}
      />
      <ListSurface>
        {PERMISSIONS.map((permission) => (
          <ListRow key={permission}>
            <RowText id={`staff-${permission}`}>
              <Typography variant="subtitle1">{t(PERMISSION_COPY[permission].title)}</Typography>
              <Typography variant="caption">{t(PERMISSION_COPY[permission].caption)}</Typography>
            </RowText>
            <Controller
              name={permission}
              control={control}
              render={({ field }) => (
                <ToggleSwitch
                  checked={admin || field.value}
                  disabled={admin}
                  onChange={(_, checked) => {
                    field.onChange(checked)
                  }}
                  slotProps={{ input: { 'aria-labelledby': `staff-${permission}` } }}
                />
              )}
            />
          </ListRow>
        ))}
      </ListSurface>
      {!editing && (
        <CaptionNote>
          <ShieldIcon />
          {t('staff.dialog.twoFactorNote')}
        </CaptionNote>
      )}
    </AppDialog>
  )
}
