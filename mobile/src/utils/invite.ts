import { Share } from 'react-native';
import type { Group } from '../api/types';
import { links } from '../config';
import { formatJoinCode } from './format';

export function inviteMessage(group: Pick<Group, 'name' | 'joinCode'>): string {
  if (!group.joinCode) return '';
  const link = links.invite(group.joinCode);
  return `Join "${group.name}" on WeRoute so we can see each other on the map.\nCode: ${formatJoinCode(group.joinCode)}${link ? `\n${link}` : ''}`;
}

export async function shareInvite(group: Pick<Group, 'name' | 'joinCode'>): Promise<void> {
  if (!group.joinCode) return;
  await Share.share({ message: inviteMessage(group) });
}
