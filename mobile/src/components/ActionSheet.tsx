import { Modal, Pressable, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../theme';

export interface SheetAction {
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

/** Cross-platform action sheet (Android alerts are limited to three buttons). */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title?: string; actions: SheetAction[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={() => undefined}>
          {title ? <Text style={styles.title}>{title}</Text> : null}
          {actions.map((a) => (
            <Pressable
              key={a.label}
              accessibilityRole="button"
              style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}
              onPress={() => {
                onClose();
                a.onPress();
              }}
            >
              <Text style={[styles.actionText, a.destructive ? { color: colors.danger } : null]}>{a.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" style={[styles.action, styles.cancel]} onPress={onClose}>
            <Text style={[styles.actionText, { fontWeight: '700' }]}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingTop: spacing.md, paddingHorizontal: spacing.lg },
  title: { fontSize: 14, color: colors.muted, textAlign: 'center', paddingVertical: spacing.sm },
  action: { paddingVertical: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  actionText: { fontSize: 17, textAlign: 'center', color: colors.primary },
  cancel: { marginTop: spacing.xs },
});
