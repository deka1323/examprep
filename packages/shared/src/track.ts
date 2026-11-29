// GPS track maths for runs, walks and rides, kept pure (no React Native) so it is unit-tested
// here and used by the app: cleaning noisy fixes, distance, auto-pause, kilometre splits, best
// efforts over set distances, and the Google encoded polyline the server stores.

export type TrackKind = "RUN" | "WALK" | "CYCLE";

/** A raw fix from the phone. */
export interface Fix {
  lat: number;
  lng: number;
  /** Milliseconds since the epoch. */
  t: number;
  /** Horizontal accuracy in metres (null when the phone doesn't say). */
  acc: number | null;
}

/** A kept point, with distance and moving time from the start. */
export interface TrackPoint {
  lat: number;
  lng: number;
  t: number;
  /** Metres from the start. */
  d: number;
  /** Moving milliseconds from the start. */
  m: number;
}

export interface Track {
  kind: TrackKind;
  points: TrackPoint[];
  distanceM: number;
  movingMs: number;
  /** Seconds for each whole kilometre. */
  splits: number[];
  /** Moving time at the last whole kilometre. */
  lastSplitMs: number;
  /** True while the student is standing still (time isn't counted). */
  autoPaused: boolean;
}

/** Fixes worse than this are ignored. */
export const MAX_ACCURACY_M = 25;
/** Movement smaller than this is GPS jitter. */
export const MIN_STEP_M = 3;
/** Faster than this between two fixes is a GPS jump, not movement (m/s). */
export const MAX_STEP_SPEED: Record<TrackKind, number> = { RUN: 10, WALK: 4, CYCLE: 25 };
/** Slower than this counts as standing still (m/s). */
export const PAUSE_SPEED: Record<TrackKind, number> = { RUN: 0.6, WALK: 0.4, CYCLE: 1.2 };
/** A gap longer than this between fixes (signal lost, paused) adds no moving time. */
export const MAX_GAP_MS = 30_000;

const R = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function emptyTrack(kind: TrackKind): Track {
  return {
    kind,
    points: [],
    distanceM: 0,
    movingMs: 0,
    splits: [],
    lastSplitMs: 0,
    autoPaused: false,
  };
}

/**
 * Adds one fix. Inaccurate fixes, jitter and impossible jumps are dropped; standing still
 * pauses the clock. Returns the same track when the fix is dropped.
 */
export function addFix(track: Track, fix: Fix): Track {
  if (fix.acc !== null && fix.acc > MAX_ACCURACY_M) return track;
  const last = track.points.at(-1);
  if (!last) {
    return { ...track, points: [{ lat: fix.lat, lng: fix.lng, t: fix.t, d: 0, m: 0 }] };
  }
  const dt = fix.t - last.t;
  if (dt <= 0) return track;
  const step = haversine(last, fix);
  const speed = step / (dt / 1000);
  if (speed > MAX_STEP_SPEED[track.kind]) return track;
  if (step < MIN_STEP_M) {
    // Not moving enough to count: after a few seconds still, pause the clock.
    const still = dt > 5_000 && speed < PAUSE_SPEED[track.kind];
    return still === track.autoPaused ? track : { ...track, autoPaused: still };
  }
  const moving = speed >= PAUSE_SPEED[track.kind] && dt <= MAX_GAP_MS;
  const movingMs = track.movingMs + (moving ? dt : 0);
  const distanceM = track.distanceM + step;
  const point: TrackPoint = { lat: fix.lat, lng: fix.lng, t: fix.t, d: distanceM, m: movingMs };

  // A kilometre boundary crossed: its time, interpolated inside this step.
  const splits = [...track.splits];
  let lastSplitMs = track.lastSplitMs;
  while (distanceM >= (splits.length + 1) * 1000) {
    const boundary = (splits.length + 1) * 1000;
    const fraction = (boundary - track.distanceM) / step;
    const at = track.movingMs + (movingMs - track.movingMs) * fraction;
    splits.push(Math.max(1, Math.round((at - lastSplitMs) / 1000)));
    lastSplitMs = at;
  }
  return {
    ...track,
    points: [...track.points, point],
    distanceM,
    movingMs,
    splits,
    lastSplitMs,
    autoPaused: !moving,
  };
}

/** Builds a track from fixes in order (e.g. after the app restarts mid-run). */
export function buildTrack(kind: TrackKind, fixes: Fix[]): Track {
  return fixes.reduce(addFix, emptyTrack(kind));
}

/**
 * The fastest moving time (seconds) over any stretch of at least `distance` metres, or null
 * when the track is shorter. Interpolated at the far end so the stretch is exactly `distance`.
 */
export function bestEffort(points: TrackPoint[], distance: number): number | null {
  if (points.length < 2 || points.at(-1)!.d < distance) return null;
  let best = Infinity;
  let j = 0;
  for (let i = 0; i < points.length; i++) {
    const start = points[i]!;
    while (j < points.length && points[j]!.d - start.d < distance) j++;
    if (j >= points.length) break;
    const end = points[j]!;
    const prev = points[j - 1]!;
    const over = end.d - start.d - distance;
    const span = end.d - prev.d;
    const endMs = span > 0 ? end.m - ((end.m - prev.m) * over) / span : end.m;
    best = Math.min(best, endMs - start.m);
  }
  return Number.isFinite(best) ? Math.max(1, Math.round(best / 1000)) : null;
}

/** Best efforts for each distance the track covers, keyed by metres. */
export function bestEfforts(points: TrackPoint[], distances: readonly number[]) {
  const out: Record<string, number> = {};
  for (const distance of distances) {
    const seconds = bestEffort(points, distance);
    if (seconds !== null) out[String(distance)] = seconds;
  }
  return out;
}

function encodeValue(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = "";
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

/** Google's encoded polyline format (5 decimal places). */
export function encodePolyline(points: Array<{ lat: number; lng: number }>): string {
  let lat = 0;
  let lng = 0;
  let out = "";
  for (const p of points) {
    const la = Math.round(p.lat * 1e5);
    const ln = Math.round(p.lng * 1e5);
    out += encodeValue(la - lat) + encodeValue(ln - lng);
    lat = la;
    lng = ln;
  }
  return out;
}

export function decodePolyline(text: string): Array<{ lat: number; lng: number }> {
  const out: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = text.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) {
    lat += next();
    lng += next();
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

/** Keeps every point but thins long tracks to at most `max` for upload (always the ends). */
export function thin<T>(points: T[], max: number): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]!);
}

/** Pace as m:ss per kilometre from seconds and metres ("–" when not moving yet). */
export function pace(seconds: number, metres: number): string {
  if (metres < 10 || seconds <= 0) return "–";
  const perKm = Math.round((seconds * 1000) / metres);
  if (perKm >= 60 * 60) return "–";
  return `${Math.floor(perKm / 60)}:${String(perKm % 60).padStart(2, "0")}`;
}

/** h:mm:ss or m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}
