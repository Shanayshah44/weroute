export interface LocationRow {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  speed: number | null;
  battery: number | null;
  is_mocked: boolean | null;
  recorded_at: Date | null;
  received_at: Date | null;
}

export interface LocationDto {
  lat: number;
  lng: number;
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  speed: number | null;
  battery: number | null;
  mocked: boolean;
  recordedAt: string;
  receivedAt: string;
}

export const LOCATION_COLUMNS =
  'l.lat, l.lng, l.accuracy, l.altitude, l.heading, l.speed, l.battery, l.is_mocked, l.recorded_at, l.received_at';

export function toLocationDto(row: LocationRow): LocationDto | null {
  if (row.lat === null || row.lng === null || row.recorded_at === null || row.received_at === null) return null;
  return {
    lat: row.lat,
    lng: row.lng,
    accuracy: row.accuracy,
    altitude: row.altitude,
    heading: row.heading,
    speed: row.speed,
    battery: row.battery,
    mocked: row.is_mocked ?? false,
    recordedAt: row.recorded_at.toISOString(),
    receivedAt: row.received_at.toISOString(),
  };
}
