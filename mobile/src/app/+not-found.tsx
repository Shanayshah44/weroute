import { Link, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font, spacing } from '../theme';

export default function NotFound() {
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View style={styles.container}>
        <Text style={font.heading}>This screen doesn’t exist.</Text>
        <Link href="/" style={styles.link}>
          Go to the home screen
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.background },
  link: { marginTop: spacing.lg, color: colors.primary, fontSize: 16, fontWeight: '600' },
});
