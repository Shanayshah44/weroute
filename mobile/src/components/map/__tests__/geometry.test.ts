import { distanceMeters } from '../../../utils/format';
import { circlePolygon } from '../geometry';

describe('map geometry', () => {
  it('draws the accuracy circle as a closed ring at the given distance from the centre', () => {
    const center = { lat: 12.9716, lng: 77.5946 };
    const ring = circlePolygon(center, 150).geometry.coordinates[0] ?? [];

    expect(ring).toHaveLength(65);
    expect(ring[ring.length - 1]).toEqual(ring[0]);
    for (const [lng = NaN, lat = NaN] of ring) {
      expect(distanceMeters(center, { lat, lng })).toBeCloseTo(150, 0);
    }
  });
});
