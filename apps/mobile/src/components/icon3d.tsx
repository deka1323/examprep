import { Image, type ImageStyle, type StyleProp } from "react-native";

import booksPng from "../../assets/icons3d/books.png";
import bullseyePng from "../../assets/icons3d/bullseye.png";
import bustsPng from "../../assets/icons3d/busts-in-silhouette.png";
import calendarPng from "../../assets/icons3d/calendar.png";
import dividersPng from "../../assets/icons3d/card-index-dividers.png";
import chartPng from "../../assets/icons3d/chart-increasing.png";
import checkPng from "../../assets/icons3d/check-mark-button.png";
import swordsPng from "../../assets/icons3d/crossed-swords.png";
import crownPng from "../../assets/icons3d/crown.png";
import firePng from "../../assets/icons3d/fire.png";
import capPng from "../../assets/icons3d/graduation-cap.png";
import zapPng from "../../assets/icons3d/high-voltage.png";
import bulbPng from "../../assets/icons3d/light-bulb.png";
import lockedPng from "../../assets/icons3d/locked.png";
import notebookPng from "../../assets/icons3d/notebook.png";
import partyPng from "../../assets/icons3d/party-popper.png";
import rocketPng from "../../assets/icons3d/rocket.png";
import scrollPng from "../../assets/icons3d/scroll.png";
import sparklesPng from "../../assets/icons3d/sparkles.png";
import stopwatchPng from "../../assets/icons3d/stopwatch.png";
import micPng from "../../assets/icons3d/studio-microphone.png";
import trophyPng from "../../assets/icons3d/trophy.png";

/** Fluent Emoji 3D pictures (MIT, see assets/icons3d/LICENSE.md), 144 px. */
const ICONS = {
  books: booksPng,
  bullseye: bullseyePng,
  busts: bustsPng,
  calendar: calendarPng,
  dividers: dividersPng,
  chart: chartPng,
  check: checkPng,
  swords: swordsPng,
  crown: crownPng,
  fire: firePng,
  cap: capPng,
  zap: zapPng,
  bulb: bulbPng,
  locked: lockedPng,
  notebook: notebookPng,
  party: partyPng,
  rocket: rocketPng,
  scroll: scrollPng,
  sparkles: sparklesPng,
  stopwatch: stopwatchPng,
  mic: micPng,
  trophy: trophyPng,
} as const;

export type Icon3DName = keyof typeof ICONS;

/** A 3D picture icon for features, heroes and empty states (decorative: hidden from readers). */
export function Icon3D({
  name,
  size = 40,
  style,
}: {
  name: Icon3DName;
  size?: number;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <Image
      source={ICONS[name]}
      accessible={false}
      importantForAccessibility="no"
      resizeMode="contain"
      style={[{ width: size, height: size }, style]}
    />
  );
}
