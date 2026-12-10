import type { MapPoint } from './types';

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Bounding box in MapLibre's order: [west, south, east, north]. */
export function boundsOf(points: MapPoint[]): [number, number, number, number] {
  const lngs = points.map((p) => p.lng);
  const lats = points.map((p) => p.lat);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}

/** A circle of `radius` metres as a closed GeoJSON polygon (MapLibre circles are sized in pixels, not metres). */
export function circlePolygon(center: MapPoint, radius: number, steps = 64): GeoJSON.Feature<GeoJSON.Polygon> {
  const lat = toRad(center.lat);
  const lng = toRad(center.lng);
  const angle = radius / EARTH_RADIUS_M;
  const ring: GeoJSON.Position[] = [];
  for (let i = 0; i < steps; i++) {
    const bearing = (2 * Math.PI * i) / steps;
    const lat2 = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing));
    const lng2 = lng + Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(lat2));
    ring.push([toDeg(lng2), toDeg(lat2)]);
  }
  const first = ring[0];
  if (first) ring.push([...first]);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}
