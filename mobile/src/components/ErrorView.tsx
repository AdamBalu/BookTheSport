import { useTranslation } from 'react-i18next'
import { Button, Text } from 'react-native-paper'
import * as Updates from 'expo-updates'

import { FullPageCenter } from './FullPageCenter'

// Full-page error view with a reload action; rendered by the error boundary, never a white screen.
export const ErrorView = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <Text variant="headlineSmall" accessibilityRole="header">
        {t('common.error.unexpected')}
      </Text>
      <Button
        mode="contained"
        testID="common.error.reloadButton"
        onPress={() => {
          void Updates.reloadAsync()
        }}
      >
        {t('common.action.reload')}
      </Button>
    </FullPageCenter>
  )
}
