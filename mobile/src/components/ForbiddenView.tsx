import { useTranslation } from 'react-i18next'
import { Text } from 'react-native-paper'

import { FullPageCenter } from './FullPageCenter'

export const ForbiddenView = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <Text variant="headlineSmall" accessibilityRole="header" testID="common.forbidden">
        {t('common.error.forbidden')}
      </Text>
    </FullPageCenter>
  )
}
