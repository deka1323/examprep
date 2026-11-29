import { describe, expect, it } from "vitest";

import {
  addFix,
  bestEffort,
  bestEfforts,
  buildTrack,
  clock,
  decodePolyline,
  emptyTrack,
  encodePolyline,
  haversine,
  pace,
  thin,
  type Fix,
} from "./track.ts";

// Moving north: 0.001° of latitude is about 111.2 m.
const LAT_M = 111.195;
const start = { lat: 26.14, lng: 91.74 };

/** Fixes every `everyS` seconds at `speed` m/s for `seconds`. */
function line(speed: number, seconds: number, everyS = 2, t0 = 0, from = start): Fix[] {
  return Array.from({ length: Math.floor(seconds / everyS) + 1 }, (_, i) => ({
    lat: from.lat + (speed * i * everyS) / LAT_M / 1000,
    lng: from.lng,
    t: t0 + i * everyS * 1000,
    acc: 5,
  }));
}

describe("distance", () => {
  it("measures great-circle distance", () => {
    expect(haversine(start, { lat: start.lat + 0.001, lng: start.lng })).toBeCloseTo(LAT_M, 0);
  });

  it("adds up a steady run with moving time", () => {
    const track = buildTrack("RUN", line(3, 600));
    expect(track.distanceM).toBeCloseTo(1800, -1);
    expect(track.movingMs).toBe(600_000);
    expect(track.splits).toHaveLength(1);
    expect(track.splits[0]).toBeCloseTo(333, -1);
  });
});

describe("cleaning", () => {
  it("ignores inaccurate fixes and GPS jumps", () => {
    let track = buildTrack("RUN", line(3, 10));
    const before = track.distanceM;
    track = addFix(track, { lat: start.lat + 0.01, lng: start.lng, t: 12_000, acc: 5 }); // ~1 km in 2 s
    track = addFix(track, { lat: start.lat + 0.0003, lng: start.lng, t: 14_000, acc: 80 });
    expect(track.distanceM).toBe(before);
  });

  it("pauses the clock while standing still", () => {
    const run = line(3, 60);
    const last = run.at(-1)!;
    const standing: Fix[] = Array.from({ length: 10 }, (_, i) => ({
      ...last,
      t: last.t + (i + 1) * 3000,
    }));
    const track = buildTrack("RUN", [...run, ...standing]);
    expect(track.movingMs).toBe(60_000);
    expect(track.autoPaused).toBe(true);
    const moving = addFix(track, { ...last, lat: last.lat + 0.0001, t: last.t + 33_000 });
    // After a long gap the first step adds distance but no moving time, then the clock resumes.
    expect(moving.movingMs).toBe(60_000);
  });
});

describe("best efforts", () => {
  it("finds the fastest stretch inside a run", () => {
    // 800 m easy (2 m/s), then 1600 m fast (5 m/s), then easy again.
    const easy = line(2, 400);
    const end1 = easy.at(-1)!;
    const fast = line(5, 320, 2, end1.t, end1).slice(1);
    const end2 = fast.at(-1)!;
    const cool = line(2, 200, 2, end2.t, end2).slice(1);
    const track = buildTrack("RUN", [...easy, ...fast, ...cool]);
    expect(bestEffort(track.points, 1600)).toBeCloseTo(320, -1);
    expect(bestEffort(track.points, 10_000)).toBeNull();
    expect(Object.keys(bestEfforts(track.points, [400, 1600, 5000]))).toEqual(["400", "1600"]);
  });
});

describe("polyline", () => {
  it("encodes Google's reference example and decodes it back", () => {
    const points = [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ];
    expect(encodePolyline(points)).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual(points);
  });

  it("thins long tracks keeping both ends", () => {
    const points = Array.from({ length: 1000 }, (_, i) => i);
    const out = thin(points, 100);
    expect(out).toHaveLength(100);
    expect(out[0]).toBe(0);
    expect(out.at(-1)).toBe(999);
  });
});

describe("formatting", () => {
  it("formats pace and time", () => {
    expect(pace(300, 1000)).toBe("5:00");
    expect(pace(462, 1600)).toBe("4:49");
    expect(pace(10, 0)).toBe("–");
    expect(clock(65)).toBe("1:05");
    expect(clock(3725)).toBe("1:02:05");
  });

  it("starts empty", () => {
    expect(emptyTrack("WALK")).toMatchObject({ distanceM: 0, points: [] });
  });
});
