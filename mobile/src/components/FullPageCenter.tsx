import { StyleSheet, View } from 'react-native'
import { useTheme } from 'react-native-paper'

import { spacing } from 'src/app/theme'

import type { ReactNode } from 'react'

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing(2), padding: spacing(2) },
})

// Full-screen centred column: spinners and full-page messages.
export const FullPageCenter = ({ children }: { children: ReactNode }) => {
  const theme = useTheme()
  return <View style={[styles.root, { backgroundColor: theme.colors.background }]}>{children}</View>
}
