import type { StravaActivity } from "@/types/strava";

// Everything getStravaData() returns is public: the page, /api/strava and the
// snapshot in Blob storage. Ride ends give away where someone lives or works,
// so they are removed here, before any of it is built.

const HIDE_METERS = 1200;
const GRID_DEGREES = 0.01; // about 1.1 km

type Point = [number, number]; // [lat, lng]

export function decodePolyline(encoded: string): Point[] {
  const points: Point[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  const next = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };

  while (index < encoded.length) {
    lat += next();
    lng += next();
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

export function encodePolyline(points: Point[]): string {
  let out = "";
  let prevLat = 0;
  let prevLng = 0;

  const write = (delta: number) => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };

  for (const [lat, lng] of points) {
    const a = Math.round(lat * 1e5);
    const b = Math.round(lng * 1e5);
    write(a - prevLat);
    write(b - prevLng);
    prevLat = a;
    prevLng = b;
  }
  return out;
}

function meters(a: Point, b: Point): number {
  const x = (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  const y = (a[0] - b[0]) * 111320;
  return Math.hypot(x, y);
}

// The hidden circle is centered on a coarse grid square, not on the real spot.
// Otherwise the cut ends of many rides would draw a circle around it.
function hiddenCenter(p: Point): Point {
  const snap = (v: number) =>
    (Math.floor(v / GRID_DEGREES) + 0.5) * GRID_DEGREES;
  return [snap(p[0]), snap(p[1])];
}

const hidden = (p: Point, zones: Point[]) =>
  zones.some((z) => meters(p, z) < HIDE_METERS);

/**
 * Remove every part of a route that is inside a hidden zone. The line joins up
 * across a gap in the middle. Returns "" when nothing is left, which the UI
 * shows as a ride with no map.
 */
export function hideZones(polyline: string, zones: Point[]): string {
  const kept = decodePolyline(polyline).filter((p) => !hidden(p, zones));
  return kept.length < 2 ? "" : encodePolyline(kept);
}

// Where a ride starts and ends. The summary line can begin a little away from
// the recorded start, so both count.
function rideEnds(activity: StravaActivity): Point[] {
  const line = decodePolyline(activity.map?.summary_polyline ?? "");
  return [
    activity.start_latlng,
    activity.end_latlng,
    line[0],
    line[line.length - 1],
  ].filter((p): p is Point => p?.length === 2);
}

/**
 * Copies that are safe to publish: no coordinates, and routes with the area
 * around their own start and end removed. Places several rides start or end at
 * are hidden in every ride, also when it only passes by.
 */
export function publicActivities(
  activities: StravaActivity[]
): StravaActivity[] {
  const ownZones = activities.map((a) => {
    const unique = new Map(
      rideEnds(a).map((p) => {
        const z = hiddenCenter(p);
        return [z.join(), z] as const;
      })
    );
    return [...unique.values()];
  });

  const rides = new Map<string, number>();
  for (const z of ownZones.flat()) {
    rides.set(z.join(), (rides.get(z.join()) ?? 0) + 1);
  }
  const regular = ownZones.flat().filter((z) => rides.get(z.join())! >= 2);

  return activities.map((a, i) => ({
    ...a,
    start_latlng: null,
    end_latlng: null,
    map: {
      ...a.map,
      summary_polyline: hideZones(a.map?.summary_polyline ?? "", [
        ...ownZones[i],
        ...regular,
      ]),
    },
  }));
}
