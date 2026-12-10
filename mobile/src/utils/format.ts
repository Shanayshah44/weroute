import { memberPalette } from '../theme';

const JOIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const VALID_CODE = new RegExp(`^[${JOIN_CODE_ALPHABET}]{8}$`);

/** Same rules as the server: case-insensitive, ignores spaces/dashes, O→0 and I/L→1. */
export function normalizeJoinCode(input: string): string | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return VALID_CODE.test(cleaned) ? cleaned : null;
}

export function formatJoinCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Pulls a join code out of pasted text such as an invite message or link. */
export function extractJoinCode(text: string): string | null {
  const fromLink = /[?&]code=([0-9A-Za-z-]{8,9})/.exec(text)?.[1] ?? /join\/([0-9A-Za-z-]{8,9})/.exec(text)?.[1];
  if (fromLink) {
    const code = normalizeJoinCode(fromLink);
    if (code) return code;
  }
  const match = /\b([0-9A-Za-z]{4})-?([0-9A-Za-z]{4})\b/.exec(text);
  return match ? normalizeJoinCode(`${match[1]}${match[2]}`) : null;
}

export function timeAgo(iso: string | number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 15) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function formatDistance(meters: number, imperial = false): string {
  if (imperial) {
    const feet = meters * 3.28084;
    if (feet < 1000) return `${Math.round(feet / 10) * 10} ft`;
    const miles = meters / 1609.344;
    return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatSpeed(metersPerSecond: number | null, imperial = false): string | null {
  if (metersPerSecond === null || metersPerSecond < 0.5) return null;
  return imperial ? `${Math.round(metersPerSecond * 2.23694)} mph` : `${Math.round(metersPerSecond * 3.6)} km/h`;
}

/** Great-circle distance in meters. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function colorFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return memberPalette[Math.abs(hash) % memberPalette.length] ?? memberPalette[0]!;
}

/** How fresh a member's position is: live (<2 min), stale (<30 min) or old. */
export function freshness(iso: string, now = Date.now()): 'live' | 'stale' | 'old' {
  const age = now - new Date(iso).getTime();
  if (age < 2 * 60_000) return 'live';
  if (age < 30 * 60_000) return 'stale';
  return 'old';
}

export function remaining(iso: string, now = Date.now()): string {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return 'ended';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h left`;
  return `${Math.round(hours / 24)} days left`;
}
