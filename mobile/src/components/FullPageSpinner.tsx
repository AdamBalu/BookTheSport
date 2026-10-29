import { useTranslation } from 'react-i18next'
import { ActivityIndicator } from 'react-native-paper'

import { FullPageCenter } from './FullPageCenter'

export const FullPageSpinner = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <ActivityIndicator accessibilityLabel={t('common.loading')} testID="common.fullPageSpinner" />
    </FullPageCenter>
  )
}
