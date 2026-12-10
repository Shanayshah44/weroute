import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import type { LocationObject } from 'expo-location';
import { ApiError } from '../api/client';
import { locationsApi } from '../api/endpoints';
import type { LocationPoint } from '../api/types';
import { distanceMeters } from '../utils/format';
import { KEEPALIVE_MS, MAX_ACCEPTABLE_ACCURACY_M, MIN_MOVE_M, MIN_UPLOAD_INTERVAL_MS } from './constants';
import { stopBackgroundUpdates } from './tracking';

export interface UploadStatus {
  lastSuccessAt: number | null;
  lastError: string | null;
  /** Groups currently receiving the location (null until the first upload). */
  sharingGroups: number | null;
  /** Set when tracking stopped itself. */
  stoppedReason: 'no_groups' | 'signed_out' | null;
}

let status: UploadStatus = { lastSuccessAt: null, lastError: null, sharingGroups: null, stoppedReason: null };
const listeners = new Set<(s: UploadStatus) => void>();

function setStatus(patch: Partial<UploadStatus>): void {
  status = { ...status, ...patch };
  for (const listener of listeners) listener(status);
}

export function getUploadStatus(): UploadStatus {
  return status;
}

export function subscribeUploadStatus(listener: (s: UploadStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetUploadStatus(): void {
  setStatus({ lastError: null, stoppedReason: null });
}

export function toPoint(loc: LocationObject): LocationPoint {
  const { latitude, longitude, accuracy, altitude, heading, speed } = loc.coords;
  return {
    lat: latitude,
    lng: longitude,
    accuracy: accuracy ?? null,
    altitude: altitude ?? null,
    heading: heading !== null && heading >= 0 ? heading : null,
    speed: speed !== null && speed >= 0 ? speed : null,
    recordedAt: Math.round(loc.timestamp),
    mocked: loc.mocked ?? false,
  };
}

/** Newest fix with usable accuracy. */
export function pickBest(locations: LocationObject[]): LocationObject | null {
  let best: LocationObject | null = null;
  for (const loc of locations) {
    const accuracy = loc.coords.accuracy;
    if (accuracy !== null && accuracy > MAX_ACCEPTABLE_ACCURACY_M) continue;
    if (!best || loc.timestamp > best.timestamp) best = loc;
  }
  return best;
}

async function batteryPercent(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    return level >= 0 ? Math.round(level * 100) : null;
  } catch {
    return null;
  }
}

// Upload policy. It deliberately uses no JavaScript timers: Android pauses them while the app is in the
// background. Instead, the OS delivers fixes on a fixed cadence (also while parked, see tracking.ts) and every
// delivery decides whether to upload:
//  - never more often than MIN_UPLOAD_INTERVAL_MS (this is also the retry pace while offline)
//  - when the position moved more than max(MIN_MOVE_M, accuracy) since the last upload
//  - at least every KEEPALIVE_MS, so the group sees a parked member as live
interface Sent {
  lat: number;
  lng: number;
  timestamp: number;
  at: number;
}

let pending: LocationObject | null = null; // newest fix not uploaded yet
let lastSent: Sent | null = null;
let lastAttemptAt = 0;
let inflight: Promise<void> | null = null;
/** false after "stop sharing" (or a self-stop) so late OS deliveries are dropped. */
let accepting = true;

// When the app itself isn't running, Android starts a new JavaScript context for each delivery, which resets the
// state above. The last upload is therefore also saved, so the once-a-minute policy holds while parked.
const CHECKPOINT_KEY = 'weroute.lastUpload.v1';
let restored: Promise<void> | null = null;
/** Bumped by resumeUploads(): a checkpoint read that is still in progress must not undo a fresh start. */
let epoch = 0;

function isSent(value: unknown): value is Sent {
  const v = value as Partial<Sent> | null;
  return !!v && [v.lat, v.lng, v.timestamp, v.at].every((n) => typeof n === 'number' && Number.isFinite(n));
}

function restoreCheckpoint(): Promise<void> {
  if (!restored) {
    const startedIn = epoch;
    restored = AsyncStorage.getItem(CHECKPOINT_KEY)
      .then((raw) => {
        const saved: unknown = raw ? JSON.parse(raw) : null;
        if (!isSent(saved) || startedIn !== epoch || lastSent) return;
        // Older ones don't matter (the keep-alive is due anyway); one from the future means the clock changed.
        const age = Date.now() - saved.at;
        if (age >= 0 && age < KEEPALIVE_MS) lastSent = saved;
      })
      .catch(() => undefined);
  }
  return restored;
}

function shouldSend(fix: LocationObject, now: number): boolean {
  if (now - lastAttemptAt < MIN_UPLOAD_INTERVAL_MS) return false;
  if (!lastSent) return true;
  if (fix.timestamp <= lastSent.timestamp) return false;
  if (now - lastSent.at >= KEEPALIVE_MS) return true;
  const moved = distanceMeters(lastSent, { lat: fix.coords.latitude, lng: fix.coords.longitude });
  return moved >= Math.max(MIN_MOVE_M, fix.coords.accuracy ?? 0);
}

async function halt(reason: 'no_groups' | 'signed_out', message?: string): Promise<void> {
  accepting = false;
  pending = null;
  await stopBackgroundUpdates();
  setStatus({ stoppedReason: reason, ...(message ? { lastError: message } : {}) });
}

async function send(fix: LocationObject): Promise<void> {
  try {
    const result = await locationsApi.update({ points: [toPoint(fix)], battery: await batteryPercent() });
    lastSent = { lat: fix.coords.latitude, lng: fix.coords.longitude, timestamp: fix.timestamp, at: Date.now() };
    await AsyncStorage.setItem(CHECKPOINT_KEY, JSON.stringify(lastSent)).catch(() => undefined);
    setStatus({ lastSuccessAt: Date.now(), lastError: null, sharingGroups: result.sharingGroups, stoppedReason: null });
    // Nobody can see us (left/removed from every group, sharing hidden everywhere, groups ended): save battery.
    if (result.sharingGroups === 0) await halt('no_groups');
  } catch (err) {
    // A 401 here is definitive (the API client already tried to refresh); temporary failures arrive as status 0.
    if (err instanceof ApiError && (err.status === 401 || err.code === 'verification_required')) {
      await halt('signed_out', err.message);
      return;
    }
    // Offline, timeout, rate limit or server error: keep the newest fix, the next delivery retries it.
    const retryable = !(err instanceof ApiError) || err.status === 0 || err.status === 429 || err.status >= 500;
    if (retryable && accepting && (!pending || pending.timestamp < fix.timestamp)) pending = fix;
    setStatus({ lastError: err instanceof Error ? err.message : 'Upload failed' });
  }
}

function pump(): Promise<void> {
  if (inflight) return inflight;
  const fix = pending;
  if (!accepting || !fix) return Promise.resolve();
  const now = Date.now();
  if (!shouldSend(fix, now)) return Promise.resolve();
  pending = null;
  lastAttemptAt = now;
  inflight = send(fix).finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Entry point for both the background task and the foreground watcher. */
export async function uploadLocations(locations: LocationObject[]): Promise<void> {
  if (!accepting) return;
  await restoreCheckpoint();
  if (!accepting) return;
  const best = pickBest(locations);
  if (best && (!pending || pending.timestamp < best.timestamp)) pending = best;
  return pump();
}

/** Called when sharing (re)starts: the next fix is uploaded right away. */
export function resumeUploads(): void {
  accepting = true;
  lastSent = null;
  lastAttemptAt = 0;
  epoch += 1;
  restored = Promise.resolve();
  void AsyncStorage.removeItem(CHECKPOINT_KEY).catch(() => undefined);
}

/** Stop sharing: drop the queued fix, ignore late deliveries and wait for an upload already in flight. */
export async function stopUploads(): Promise<void> {
  accepting = false;
  pending = null;
  await inflight;
}
