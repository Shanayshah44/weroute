import { StyleSheet, Text, View } from 'react-native';
import type { Member } from '../api/types';
import { colorFor, freshness, initials } from '../utils/format';

/** Round initials badge for a member on the map; fades out as the position gets older. */
export function MemberPin({ member, now, selected }: { member: Member; now: number; selected: boolean }) {
  const fresh = member.location ? freshness(member.location.recordedAt, now) : 'old';
  return (
    <View
      style={[
        styles.pin,
        {
          backgroundColor: colorFor(member.userId),
          opacity: fresh === 'live' ? 1 : fresh === 'stale' ? 0.75 : 0.45,
          borderColor: selected ? '#0F172A' : '#FFFFFF',
          transform: [{ scale: selected ? 1.15 : 1 }],
        },
      ]}
    >
      <Text style={styles.text}>{initials(member.displayName)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pin: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 4,
  },
  text: { color: '#fff', fontWeight: '800', fontSize: 14 },
});
