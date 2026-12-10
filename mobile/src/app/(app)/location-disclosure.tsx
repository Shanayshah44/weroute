import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { explainStartResult } from '../../components/SharingCard';
import { Button, Screen, type IconName } from '../../components/ui';
import { links } from '../../config';
import { useSharing } from '../../state/SharingProvider';
import { colors, font, spacing } from '../../theme';

/**
 * Prominent disclosure shown before the first location permission request
 * (required by Google Play's User Data policy and good practice on iOS).
 */
export default function LocationDisclosure() {
  const sharing = useSharing();
  const [loading, setLoading] = useState(false);

  const agree = async () => {
    setLoading(true);
    try {
      const result = await sharing.acceptDisclosure();
      router.back();
      if (result !== 'started') setTimeout(() => explainStartResult(result), 400);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <View style={styles.icon}>
        <Ionicons name="location" size={40} color={colors.white} />
      </View>
      <Text style={[font.title, { textAlign: 'center' }]}>Share your location with your group</Text>
      <Item icon="people-outline" text="WeRoute collects your device's location and shares it only with the members of groups you choose to share with." />
      <Item
        icon="phone-portrait-outline"
        text={
          Platform.OS === 'android'
            ? 'While sharing is on, your location keeps being collected and shared even when WeRoute is closed or not in use. A notification is shown the whole time.'
            : 'While sharing is on, your location keeps being collected and shared even when WeRoute is in the background. iOS shows a location indicator the whole time.'
        }
      />
      <Item
        icon="settings-outline"
        text={
          Platform.OS === 'android'
            ? 'Next, allow location "While using the app" and allow notifications so you can always see that sharing is on.'
            : 'Next, allow location "While Using the App". iPhone then asks about "Always" – choose "Change to Always Allow" so sharing keeps working even if iOS closes WeRoute.'
        }
      />
      <Item icon="time-outline" text="Only your latest position is stored, and it is deleted automatically within 24 hours, or immediately when you stop sharing." />
      <Item icon="hand-left-outline" text="You can stop sharing at any time, hide yourself from a single group, or leave it." />
      <Item icon="battery-half-outline" text="Continuous location sharing uses more battery. Battery saver mode is available in your profile." />
      {links.privacy ? (
        <Text style={[font.small, { textAlign: 'center' }]} onPress={() => Linking.openURL(links.privacy)}>
          Read the <Text style={{ color: colors.primary, fontWeight: '600' }}>privacy policy</Text>
        </Text>
      ) : null}
      <Button title="Continue" onPress={agree} loading={loading} style={{ marginTop: spacing.md }} />
      <Button title="Not now" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}

function Item({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.item}>
      <Ionicons name={icon} size={22} color={colors.primary} style={{ marginTop: 1 }} />
      <Text style={[font.body, { flex: 1, lineHeight: 22 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { alignSelf: 'center', width: 76, height: 76, borderRadius: 38, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: spacing.md },
  item: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
});
