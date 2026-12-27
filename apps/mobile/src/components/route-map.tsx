// Types only: the module is loaded lazily (no native module on the web or in Expo Go).
import type * as MapLibre from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, TurboModuleRegistry, View } from "react-native";
import Svg, { Circle, Polyline } from "react-native-svg";

import { Text } from "@/components/ui.tsx";
import { isExpoGo } from "@/lib/expo-go.ts";
import { useTheme } from "@/lib/theme.tsx";

type Point = { lat: number; lng: number };
type RouteProps = { points: Point[]; width: number; height: number };

/**
 * OpenFreeMap: OpenStreetMap tiles, free, no key. Requests tell it only which area is viewed;
 * the route is drawn on the phone. To move to our own tiles, change these addresses.
 */
const MAP_STYLE = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
/** Required by the map data's licence: keep it readable on the map. */
const MAP_CREDIT = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";

/**
 * MapLibre, or null when this build doesn't have it (web, Expo Go, or an older install that got
 * this code over the air). Checked before importing: a missing native module throws while the
 * module loads, which React Native treats as fatal in a release build.
 */
async function loadMapLibre(): Promise<typeof MapLibre | null> {
  if (Platform.OS === "web" || isExpoGo || !TurboModuleRegistry.get("MLRNMapViewModule"))
    return null;
  return import("@maplibre/maplibre-react-native");
}

/** The route alone, drawn from the track itself: works offline and without the map. */
function RouteDrawing({ points, width, height }: RouteProps) {
  const { c } = useTheme();
  const lat0 = points[0]!.lat;
  const xs = points.map((p) => p.lng * Math.cos((lat0 * Math.PI) / 180));
  const ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY, 1e-6);
  const pad = 20;
  const scale = Math.min(width - pad * 2, height - pad * 2) / span;
  const offX = (width - (Math.max(...xs) - minX) * scale) / 2;
  const offY = (height - (Math.max(...ys) - minY) * scale) / 2;
  const pts = xs.map((x, i) => `${(x - minX) * scale + offX},${(ys[i]! - minY) * scale + offY}`);
  const [sx, sy] = pts[0]!.split(",").map(Number);
  const [ex, ey] = pts.at(-1)!.split(",").map(Number);
  return (
    <Svg width={width} height={height} accessibilityLabel="route">
      <Polyline
        points={pts.join(" ")}
        fill="none"
        stroke={c.accent}
        strokeWidth={5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <Circle cx={sx} cy={sy} r={7} fill={c.correct} stroke={c.surface} strokeWidth={3} />
      <Circle cx={ex} cy={ey} r={7} fill={c.accent} stroke={c.surface} strokeWidth={3} />
    </Svg>
  );
}

/**
 * Where the student went, on a map they can move and zoom. The plain drawing shows until the map
 * has loaded, and stays when it can't (no connection, map service down, no native module).
 */
export function RouteMap({ points, width, height }: RouteProps) {
  const { c, name } = useTheme();
  const [lib, setLib] = useState<typeof MapLibre | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let active = true;
    loadMapLibre()
      .then((module) => {
        if (active) setLib(module);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const route = useMemo(() => {
    if (points.length < 2) return null;
    const line = points.map((p) => [p.lng, p.lat]);
    const lngs = points.map((p) => p.lng);
    const lats = points.map((p) => p.lat);
    const end = (kind: "start" | "finish", coordinates: number[]) => ({
      type: "Feature" as const,
      properties: { kind },
      geometry: { type: "Point" as const, coordinates },
    });
    return {
      bounds: [
        Math.min(...lngs),
        Math.min(...lats),
        Math.max(...lngs),
        Math.max(...lats),
      ] as MapLibre.LngLatBounds,
      line: {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "LineString" as const, coordinates: line },
      },
      ends: {
        type: "FeatureCollection" as const,
        features: [end("start", line[0]!), end("finish", line.at(-1)!)],
      },
    };
  }, [points]);

  if (!route) return null;
  const showMap = lib !== null && state !== "failed";
  return (
    <View style={{ width, height }}>
      {showMap ? (
        <lib.Map
          mapStyle={name === "dark" ? MAP_STYLE.dark : MAP_STYLE.light}
          // A texture scrolls with the page; the default surface can lag behind it.
          androidView="texture"
          style={StyleSheet.absoluteFill}
          touchRotate={false}
          touchPitch={false}
          compass={false}
          logo={false}
          attribution={false}
          onDidFinishLoadingMap={() => setState("ready")}
          onDidFailLoadingMap={() => setState("failed")}
        >
          <lib.Camera
            maxZoom={18}
            initialViewState={{
              bounds: route.bounds,
              padding: { top: 32, right: 32, bottom: 32, left: 32 },
            }}
          />
          <lib.GeoJSONSource id="route" data={route.line}>
            <lib.Layer
              id="route-casing"
              type="line"
              layout={{ "line-cap": "round", "line-join": "round" }}
              paint={{ "line-color": c.surface, "line-width": 8 }}
            />
            <lib.Layer
              id="route-line"
              type="line"
              layout={{ "line-cap": "round", "line-join": "round" }}
              paint={{ "line-color": c.accent, "line-width": 5 }}
            />
          </lib.GeoJSONSource>
          <lib.GeoJSONSource id="route-ends" data={route.ends}>
            <lib.Layer
              id="route-ends-dots"
              type="circle"
              paint={{
                "circle-radius": 7,
                "circle-color": ["match", ["get", "kind"], "start", c.correct, c.accent],
                "circle-stroke-color": c.surface,
                "circle-stroke-width": 3,
              }}
            />
          </lib.GeoJSONSource>
        </lib.Map>
      ) : null}
      {showMap && state === "ready" ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            right: 0,
            bottom: 0,
            backgroundColor: c.surface,
            paddingHorizontal: 6,
            paddingVertical: 2,
          }}
        >
          <Text color={c.textMuted} style={{ fontSize: 10, lineHeight: 14 }}>
            {MAP_CREDIT}
          </Text>
        </View>
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.surfaceMuted }]}>
          <RouteDrawing points={points} width={width} height={height} />
        </View>
      )}
    </View>
  );
}
