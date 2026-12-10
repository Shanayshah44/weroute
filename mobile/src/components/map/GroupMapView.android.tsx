import type { JSX } from 'react';
import { isExpoGo } from '../../config';
import type { GroupMapProps } from './types';

// Android builds draw the map with MapLibre (free OpenFreeMap tiles, no API key). Expo Go doesn't contain MapLibre's
// native code but ships react-native-maps with its own Google Maps key, so it keeps that map. Only the
// implementation in use is loaded: the other one's native code isn't in the app.
/* eslint-disable @typescript-eslint/no-require-imports -- load only the implementation this app can run */
export const GroupMapView: (props: GroupMapProps) => JSX.Element = isExpoGo
  ? (require('./RNMapsGroupMap') as typeof import('./RNMapsGroupMap')).RNMapsGroupMap
  : (require('./MapLibreGroupMap') as typeof import('./MapLibreGroupMap')).MapLibreGroupMap;
/* eslint-enable @typescript-eslint/no-require-imports */
