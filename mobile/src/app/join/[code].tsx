import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { setPendingJoinCode } from '../../auth/pendingJoin';
import { Loading } from '../../components/ui';
import { normalizeJoinCode } from '../../utils/format';

/**
 * Invite deep link: weroute://join/ABCD2345 (the GitHub Pages invite page opens this).
 * The code is remembered and the home screen opens the join screen – after sign-in if needed.
 */
export default function JoinLink() {
  const { code } = useLocalSearchParams<{ code: string }>();

  useEffect(() => {
    const normalized = normalizeJoinCode(String(code ?? ''));
    if (normalized) setPendingJoinCode(normalized);
    router.replace('/');
  }, [code]);

  return <Loading label="Opening invite…" />;
}
