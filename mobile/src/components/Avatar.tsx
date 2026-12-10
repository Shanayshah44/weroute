import { StyleSheet, Text, View } from 'react-native';
import { colorFor, initials } from '../utils/format';

export function Avatar({ id, name, size = 40, dimmed = false }: { id: string; name: string | null; size?: number; dimmed?: boolean }) {
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colorFor(id), opacity: dimmed ? 0.45 : 1 },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Text style={[styles.text, { fontSize: size * 0.38 }]}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  text: { color: '#fff', fontWeight: '700' },
});
