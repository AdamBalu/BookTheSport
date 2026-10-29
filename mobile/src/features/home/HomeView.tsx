import { useTranslation } from 'react-i18next'
import { Text } from 'react-native-paper'

import { FullPageCenter } from 'src/components/FullPageCenter'

// Placeholder landing screen of the signed-in shell; the customer app screens arrive with P7.
export const HomeView = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <Text variant="headlineSmall" accessibilityRole="header" testID="home.title">
        {t('home.signedIn')}
      </Text>
    </FullPageCenter>
  )
}
