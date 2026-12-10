import { useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Circle } from 'react-native-maps';
import { MemberMarker } from '../MemberMarker';
import type { GroupMapProps } from './types';

/**
 * react-native-maps: Apple Maps on iOS, and Google Maps inside Expo Go on Android (Expo Go has no MapLibre).
 * Android builds use MapLibreGroupMap.tsx.
 */
export function RNMapsGroupMap({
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
  const map = useRef<MapView>(null);

  useImperativeHandle(
    ref,
    () => ({
      focus: (point) =>
        map.current?.animateToRegion({ latitude: point.lat, longitude: point.lng, latitudeDelta: 0.012, longitudeDelta: 0.012 }, 500),
      fit: (points, padding, animated) => {
        const coords = points.map((p) => ({ latitude: p.lat, longitude: p.lng }));
        const first = coords[0];
        if (!first) return;
        if (coords.length === 1) {
          map.current?.animateToRegion({ ...first, latitudeDelta: 0.02, longitudeDelta: 0.02 }, animated ? 500 : 1);
          return;
        }
        map.current?.fitToCoordinates(coords, { edgePadding: padding, animated });
      },
    }),
    [],
  );

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      showsUserLocation={showsUserLocation}
      showsMyLocationButton={false}
      showsCompass
      toolbarEnabled={false}
      mapPadding={{ top: 0, right: 0, bottom: bottomInset, left: 0 }}
      onUserLocationChange={(e) => {
        const c = e.nativeEvent.coordinate;
        if (c) onUserLocation({ lat: c.latitude, lng: c.longitude });
      }}
      onPress={onMapPress}
    >
      {markers.map((m) => (
        <MemberMarker key={m.userId} member={m} now={now} selected={m.userId === selectedId} onPress={() => onMarkerPress(m)} />
      ))}
      {accuracyCircle ? (
        <Circle
          center={{ latitude: accuracyCircle.center.lat, longitude: accuracyCircle.center.lng }}
          radius={accuracyCircle.radius}
          strokeColor="rgba(11,95,255,0.5)"
          fillColor="rgba(11,95,255,0.12)"
        />
      ) : null}
    </MapView>
  );
}
