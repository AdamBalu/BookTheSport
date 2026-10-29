import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, HelperText, Portal, TextInput } from 'react-native-paper'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'

import { getDemoGetAllQueryKey, useDemoCreate } from 'src/api/endpoints/demo-items/demo-items'
import { DemoCreateBody } from 'src/api/zod/demo-items/demo-items.zod'
import { showSnackbar } from 'src/common/snackbar.store'
import { useIsOnline } from 'src/offline/network'
import { enqueue } from 'src/offline/outbox'

import { DEMO_CREATE } from './demo.outbox'

// Derived from the generated request schema; only the i18n messages are attached here.
const DemoFormSchema = DemoCreateBody.extend({
  name: z.string().trim().min(1, 'validation.required'),
})
type DemoFormValues = z.infer<typeof DemoFormSchema>

// agent-stack:sample-feature (deletable) — demonstrates the conventions. Delete the folder, its routes and its i18n keys.
export const DemoFormDialog = ({ visible, onDismiss }: { visible: boolean; onDismiss: () => void }) => {
  const { t } = useTranslation()
  const online = useIsOnline()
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
    onDismiss()
  }

  const onSubmit = handleSubmit((values) => {
    if (!online) {
      enqueue(DEMO_CREATE, values)
      showSnackbar(t('offline.queued'), 'info')
      close()
      return
    }
    createItem.mutate(
      { data: values },
      {
        onSuccess: () => {
          showSnackbar(t('demo.form.created'), 'success')
          close()
        },
        onError: () => {
          showSnackbar(t('common.error.save'), 'error')
        },
      },
    )
  })

  return (
    <Portal>
      <Dialog visible={visible} onDismiss={close} testID="demo.form">
        <Dialog.Title>{t('demo.form.title')}</Dialog.Title>
        <Dialog.Content>
          <Controller
            name="name"
            control={control}
            render={({ field, fieldState }) => (
              <>
                <TextInput
                  label={t('demo.form.name')}
                  accessibilityLabel={t('demo.form.name')}
                  testID="demo.form.nameInput"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error !== undefined}
                />
                <HelperText type="error" visible={fieldState.error !== undefined} testID="demo.form.nameError">
                  {fieldState.error?.message && t(fieldState.error.message)}
                </HelperText>
              </>
            )}
          />
        </Dialog.Content>
        <Dialog.Actions>
          <Button testID="demo.form.cancelButton" onPress={close}>
            {t('common.action.cancel')}
          </Button>
          <Button
            mode="contained"
            testID="demo.form.saveButton"
            loading={createItem.isPending}
            disabled={createItem.isPending}
            onPress={() => void onSubmit()}
          >
            {t('common.action.save')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  )
}
