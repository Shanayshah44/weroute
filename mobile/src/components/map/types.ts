import type { Ref } from 'react';
import type { Member } from '../../api/types';

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface GroupMapHandle {
  /** Centres the map on a point at street level. */
  focus(point: MapPoint): void;
  /** Frames all points; a single point is shown at neighbourhood level. */
  fit(points: MapPoint[], padding: MapPadding, animated: boolean): void;
}

/** Props of both map implementations: RNMapsGroupMap (iOS, Expo Go) and MapLibreGroupMap (Android builds). */
export interface GroupMapProps {
  ref?: Ref<GroupMapHandle>;
  /** Members to draw (all have a location). */
  markers: Member[];
  now: number;
  selectedId: string | null;
  onMarkerPress(member: Member): void;
  onMapPress(): void;
  /** Show the device's own position (location permission is granted). */
  showsUserLocation: boolean;
  onUserLocation(point: MapPoint): void;
  /** Height of the member panel covering the bottom of the map. */
  bottomInset: number;
  /** Accuracy halo around the selected member. */
  accuracyCircle: { center: MapPoint; radius: number } | null;
}
