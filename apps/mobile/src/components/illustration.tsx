import { View } from "react-native";
import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

/**
 * A small scene for the motivation card: a sun over hills, and a stack of books with a flag on
 * top (the goal). Drawn in translucent white so it sits on any hero gradient.
 */
export function GoalScene({ size = 128 }: { size?: number }) {
  return (
    // A View around the SVG keeps it above a hero gradient on the web (stacking order).
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 128 128">
        <Circle cx={92} cy={34} r={18} fill="#FFFFFF" opacity={0.25} />
        <Circle cx={92} cy={34} r={11} fill="#FFE08A" />
        <Ellipse cx={64} cy={114} rx={60} ry={16} fill="#FFFFFF" opacity={0.14} />
        <Ellipse cx={58} cy={114} rx={40} ry={8} fill="#FFFFFF" opacity={0.18} />
        <Ellipse cx={52} cy={112} rx={30} ry={4} fill="#000000" opacity={0.12} />
        <G>
          <Rect x={26} y={94} width={52} height={14} rx={3} fill="#FFFFFF" />
          <Rect x={26} y={94} width={8} height={14} rx={2} fill="#FF8A3D" />
          <Rect x={30} y={80} width={46} height={14} rx={3} fill="#C7D2FE" />
          <Rect x={68} y={80} width={8} height={14} rx={2} fill="#6366F1" />
          <Rect x={34} y={66} width={40} height={14} rx={3} fill="#FFFFFF" />
          <Rect x={34} y={66} width={7} height={14} rx={2} fill="#22C55E" />
        </G>
        <Rect x={55} y={30} width={3} height={36} rx={1.5} fill="#FFFFFF" />
        <Path d="M58 31 L80 38 L58 46 Z" fill="#FFB21C" />
        <Circle cx={18} cy={30} r={2} fill="#FFFFFF" opacity={0.7} />
        <Circle cx={36} cy={16} r={1.5} fill="#FFFFFF" opacity={0.6} />
        <Circle cx={116} cy={64} r={1.5} fill="#FFFFFF" opacity={0.6} />
      </Svg>
    </View>
  );
}
