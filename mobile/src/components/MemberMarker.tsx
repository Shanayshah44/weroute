import { useEffect, useState } from 'react';
import { Marker } from 'react-native-maps';
import type { Member } from '../api/types';
import { freshness } from '../utils/format';
import { MemberPin } from './MemberPin';

/** iOS marker (react-native-maps) showing a member's initials pin. */
export function MemberMarker({ member, now, selected, onPress }: { member: Member; now: number; selected: boolean; onPress: () => void }) {
  const location = member.location;
  const fresh = location ? freshness(location.recordedAt, now) : 'old';
  // Custom marker views must be re-rasterised when their content changes, then frozen for performance:
  // track view changes until the current look has been rendered for a moment.
  const signature = `${fresh}|${selected}|${member.displayName}|${location?.mocked}`;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(signature), 500);
    return () => clearTimeout(timer);
  }, [signature]);

  if (!location) return null;
  return (
    <Marker
      identifier={member.userId}
      coordinate={{ latitude: location.lat, longitude: location.lng }}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={settled !== signature}
      onPress={onPress}
      zIndex={selected ? 10 : 1}
      accessibilityLabel={`${member.displayName ?? 'Member'} location`}
    >
      <MemberPin member={member} now={now} selected={selected} />
    </Marker>
  );
}
