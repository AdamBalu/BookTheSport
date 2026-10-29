import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, StyleSheet, View } from 'react-native'
import { ActivityIndicator, Button, List, Text, useTheme } from 'react-native-paper'
import { format } from 'date-fns'

import { useDemoGetAll } from 'src/api/endpoints/demo-items/demo-items'
import { spacing } from 'src/app/theme'
import { Role } from 'src/auth/role.enum'
import { useRoles } from 'src/auth/useRoles'
import { PendingSyncBadge } from 'src/offline/PendingSyncBadge'

import { DemoFormDialog } from './DemoFormDialog'

const PAGE = { pageSize: 50, pageNumber: 0 }

const styles = StyleSheet.create({
  root: { flex: 1, padding: spacing(2), gap: spacing(2) },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing(1),
  },
})

// agent-stack:sample-feature (deletable) — demonstrates the conventions. Delete the folder, its routes and its i18n keys.
export const DemoView = () => {
  const { t } = useTranslation()
  const theme = useTheme()
  const canCreate = useRoles().includes(Role.ProductsAdmin)
  const [formVisible, setFormVisible] = useState(false)
  // Offline-designated read: persisted to the MMKV cache and served from it when offline.
  const items = useDemoGetAll(PAGE, { query: { meta: { persist: true } } })

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View style={styles.header}>
        <Text variant="headlineSmall" accessibilityRole="header">
          {t('demo.list.title')}
        </Text>
        <PendingSyncBadge />
        {canCreate && (
          <Button
            mode="contained"
            icon="plus"
            testID="demo.list.addButton"
            onPress={() => {
              setFormVisible(true)
            }}
          >
            {t('demo.list.new')}
          </Button>
        )}
      </View>
      {items.isPending && <ActivityIndicator accessibilityLabel={t('common.loading')} testID="demo.list.loading" />}
      {items.isError && (
        <Text accessibilityRole="alert" testID="demo.list.error">
          {t('common.error.unexpected')}
        </Text>
      )}
      {items.isSuccess && (
        <FlatList
          testID="demo.list"
          data={items.data.data}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={<Text testID="demo.list.empty">{t('demo.list.empty')}</Text>}
          renderItem={({ item }) => (
            <List.Item
              testID={`demo.list.item.${String(item.id)}`}
              title={item.name}
              description={t('demo.list.createdAt', { date: format(new Date(item.createdAt), 'yyyy-MM-dd') })}
            />
          )}
        />
      )}
      <DemoFormDialog
        visible={formVisible}
        onDismiss={() => {
          setFormVisible(false)
        }}
      />
    </View>
  )
}
