import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getDemoGetAllQueryKey, useDemoCreate } from 'src/api/endpoints/demo-items/demo-items'
import { DemoCreateBody } from 'src/api/zod/demo-items/demo-items.zod'

// Derived from the generated request schema; only the i18n messages are attached here.
const DemoFormSchema = DemoCreateBody.extend({
  name: z.string().trim().min(1, 'validation.required'),
})
type DemoFormValues = z.infer<typeof DemoFormSchema>

const TITLE_ID = 'demo-form-dialog-title'

// agent-stack:sample-feature (deletable) — demonstrates the conventions. Delete the folder, its route and its i18n keys.
export const DemoFormDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { control, handleSubmit, reset } = useForm<DemoFormValues>({
    resolver: zodResolver(DemoFormSchema),
    defaultValues: { name: '' },
  })
  const createItem = useDemoCreate({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getDemoGetAllQueryKey() }),
    },
  })

  const close = () => {
    reset()
    onClose()
  }

  const onSubmit = handleSubmit((values) => {
    createItem.mutate(
      { data: values },
      {
        onSuccess: () => {
          enqueueSnackbar(t('demo.form.created'), { variant: 'success' })
          close()
        },
        onError: () => enqueueSnackbar(t('common.error.save'), { variant: 'error' }),
      },
    )
  })

  return (
    <Dialog open={open} onClose={close} aria-labelledby={TITLE_ID}>
      <form noValidate onSubmit={(event) => void onSubmit(event)}>
        <DialogTitle id={TITLE_ID}>{t('demo.form.title')}</DialogTitle>
        <DialogContent>
          <Controller
            name="name"
            control={control}
            render={({ field, fieldState }) => (
              <TextField
                {...field}
                label={t('demo.form.name')}
                error={fieldState.error !== undefined}
                helperText={fieldState.error?.message && t(fieldState.error.message)}
                margin="dense"
                fullWidth
              />
            )}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>{t('common.action.cancel')}</Button>
          <Button type="submit" variant="contained" loading={createItem.isPending}>
            {t('common.action.save')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
