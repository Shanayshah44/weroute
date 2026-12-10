import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  Marker,
  type CameraRef,
  type MapRef,
  type StyleSpecification,
} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../../theme';
import { MemberPin } from '../MemberPin';
import { boundsOf, circlePolygon } from './geometry';
import type { GroupMapProps, MapPoint } from './types';

// Free map tiles built from OpenStreetMap: no API key, no account (https://openfreemap.org).
// Any MapLibre style URL works here (e.g. a self-hosted or commercial one) – update ATTRIBUTION to match.
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
// Must stay visible on the map (OpenStreetMap licence); tapping it opens the full credits.
const ATTRIBUTION = 'OpenFreeMap © OpenMapTiles © OpenStreetMap';
// Used when the map style can't be downloaded (e.g. first start without internet), so members still show.
const PLAIN_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#E2E8F0' } }],
};
const FOCUS_ZOOM = 15.5;
const SINGLE_POINT_ZOOM = 14.5;
// The map never asks to turn Location on (the sharing card does); the request starts delivering once it's on.
const OWN_POSITION_OPTIONS: Location.LocationOptions = {
  accuracy: Location.Accuracy.High,
  timeInterval: 2_000,
  distanceInterval: 2,
  mayShowUserSettingsDialog: false,
};

/**
 * Android: MapLibre with OpenFreeMap tiles (iOS uses Apple Maps, see RNMapsGroupMap.tsx). The own-position dot
 * comes from expo-location, so MapLibre's own location engine is never started.
 */
export function MapLibreGroupMap({
  ref,
  markers,
  now,
  selectedId,
  onMarkerPress,
  onMapPress,
  showsUserLocation,
  onUserLocation,
  bottomInset,
  accuracyCircle,
}: GroupMapProps) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  // MapLibre attaches the camera (and markers) only once a style has loaded, and drops camera moves sent earlier:
  // the latest one waits until then.
  const styleLoaded = useRef(false);
  const pendingMove = useRef<(() => void) | null>(null);
  const [styleFailed, setStyleFailed] = useState(false);
  const me = useOwnPosition(showsUserLocation, onUserLocation);

  useImperativeHandle(
    ref,
    () => {
      const move = (action: () => void) => {
        if (styleLoaded.current) action();
        else pendingMove.current = action;
      };
      // Keeps a focused point clear of the member panel.
      const aboveBottomPanel = { top: 0, right: 0, bottom: bottomInset, left: 0 };
      return {
        focus: (point) =>
          move(() => camera.current?.easeTo({ center: [point.lng, point.lat], zoom: FOCUS_ZOOM, padding: aboveBottomPanel, duration: 500 })),
        fit: (points, padding, animated) => {
          const first = points[0];
          if (!first) return;
          const duration = animated ? 500 : 0;
          move(() => {
            if (points.length === 1) {
              camera.current?.easeTo({ center: [first.lng, first.lat], zoom: SINGLE_POINT_ZOOM, padding: aboveBottomPanel, duration });
            } else {
              camera.current?.fitBounds(boundsOf(points), { padding, duration });
            }
          });
        },
      };
    },
    [bottomInset],
  );

  const onStyleLoaded = () => {
    styleLoaded.current = true;
    const action = pendingMove.current;
    pendingMove.current = null;
    action?.();
  };

  const circleLat = accuracyCircle?.center.lat;
  const circleLng = accuracyCircle?.center.lng;
  const circleRadius = accuracyCircle?.radius;
  const circle = useMemo(
    () =>
      circleLat !== undefined && circleLng !== undefined && circleRadius !== undefined
        ? circlePolygon({ lat: circleLat, lng: circleLng }, circleRadius)
        : null,
    [circleLat, circleLng, circleRadius],
  );
  const ownPoint = useMemo<GeoJSON.Feature<GeoJSON.Point> | null>(
    () => (me ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [me.lng, me.lat] } } : null),
    [me],
  );
  // The selected member is drawn last, so it stays on top.
  const ordered = useMemo(
    () => [...markers].sort((a, b) => Number(a.userId === selectedId) - Number(b.userId === selectedId)),
    [markers, selectedId],
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <MapLibreMap
        ref={map}
        style={StyleSheet.absoluteFill}
        mapStyle={styleFailed ? PLAIN_STYLE : MAP_STYLE_URL}
        attribution={false}
        logo={false}
        compass={false}
        touchRotate={false}
        touchPitch={false}
        onPress={onMapPress}
        onDidFinishLoadingStyle={onStyleLoaded}
        onDidFailLoadingMap={() => {
          if (!styleLoaded.current) setStyleFailed(true);
        }}
      >
        <Camera ref={camera} />
        {circle ? (
          <GeoJSONSource id="accuracy" data={circle}>
            <Layer type="fill" id="accuracy-fill" paint={{ 'fill-color': 'rgba(11,95,255,0.12)' }} />
            <Layer type="line" id="accuracy-outline" paint={{ 'line-color': 'rgba(11,95,255,0.5)', 'line-width': 1 }} />
          </GeoJSONSource>
        ) : null}
        {ownPoint ? (
          // A layer rather than a Marker: markers take taps first and would hide a member standing at the same spot.
          <GeoJSONSource id="own-position" data={ownPoint}>
            <Layer
              type="circle"
              id="own-position-dot"
              paint={{ 'circle-radius': 7, 'circle-color': colors.primary, 'circle-stroke-width': 3, 'circle-stroke-color': '#FFFFFF' }}
            />
          </GeoJSONSource>
        ) : null}
        {ordered.map((m) =>
          m.location ? (
            <Marker
              key={m.userId}
              id={m.userId}
              lngLat={[m.location.lng, m.location.lat]}
              anchor="center"
              onPress={() => onMarkerPress(m)}
              accessibilityLabel={`${m.displayName ?? 'Member'} location`}
            >
              <MemberPin member={m} now={now} selected={m.userId === selectedId} />
            </Marker>
          ) : null,
        )}
      </MapLibreMap>
      {styleFailed ? (
        <Text style={[styles.attribution, styles.attributionText, { bottom: bottomInset + spacing.xs }]}>
          Map unavailable – check your internet connection and reopen the map
        </Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Map data credits"
          hitSlop={8}
          onPress={() => void map.current?.showAttribution()}
          style={[styles.attribution, { bottom: bottomInset + spacing.xs }]}
        >
          <Text style={styles.attributionText}>{ATTRIBUTION}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The device's position while the map is on screen; paused while the app is in the background. */
function useOwnPosition(enabled: boolean, onPosition: (point: MapPoint) => void): MapPoint | null {
  const [position, setPosition] = useState<MapPoint | null>(null);
  const latest = useRef(onPosition);
  useEffect(() => {
    latest.current = onPosition;
  }, [onPosition]);

  useEffect(() => {
    if (!enabled) return;
    let subscription: Location.LocationSubscription | null = null;
    let starting = false;
    let cancelled = false;
    const start = async () => {
      if (subscription || starting || AppState.currentState !== 'active') return;
      starting = true;
      try {
        const sub = await Location.watchPositionAsync(OWN_POSITION_OPTIONS, (loc) => {
          const point = { lat: loc.coords.latitude, lng: loc.coords.longitude };
          setPosition(point);
          latest.current(point);
        });
        if (cancelled || AppState.currentState !== 'active') sub.remove();
        else subscription = sub;
      } catch (err) {
        console.warn('[map] own position unavailable', err);
      } finally {
        starting = false;
      }
    };
    const stop = () => {
      subscription?.remove();
      subscription = null;
    };
    void start();
    const appState = AppState.addEventListener('change', (state) => (state === 'active' ? void start() : stop()));
    return () => {
      cancelled = true;
      appState.remove();
      stop();
    };
  }, [enabled]);

  return enabled ? position : null;
}

const styles = StyleSheet.create({
  attribution: {
    position: 'absolute',
    left: spacing.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.8)',
  },
  attributionText: { fontSize: 10, color: '#333333' },
});
