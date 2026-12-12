import type { ColorValue } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

// Tab bar icons (12 Dec 2026 UX test N6). Drawn with react-native-svg, already in the app, from
// the Lucide outlines the web app uses (lucide, ISC licence): map, wallet, life-buoy and
// circle-user-round. No icon font, so nothing is added to the bundle or the native build.
export type TabIconName = 'trips' | 'wallet' | 'help' | 'profile';

export function TabIcon({
  name,
  color,
  size,
}: {
  name: TabIconName;
  color: ColorValue;
  size: number;
}) {
  const stroke = {
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {name === 'trips' && (
        <>
          <Path
            {...stroke}
            d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"
          />
          <Path {...stroke} d="M15 5.764v15" />
          <Path {...stroke} d="M9 3.236v15" />
        </>
      )}
      {name === 'wallet' && (
        <>
          <Path
            {...stroke}
            d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"
          />
          <Path {...stroke} d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
        </>
      )}
      {name === 'help' && (
        <>
          <Circle {...stroke} cx="12" cy="12" r="10" />
          <Path {...stroke} d="m4.93 4.93 4.24 4.24" />
          <Path {...stroke} d="m14.83 9.17 4.24-4.24" />
          <Path {...stroke} d="m14.83 14.83 4.24 4.24" />
          <Path {...stroke} d="m9.17 14.83-4.24 4.24" />
          <Circle {...stroke} cx="12" cy="12" r="4" />
        </>
      )}
      {name === 'profile' && (
        <>
          <Path {...stroke} d="M17.925 20.056a6 6 0 0 0-11.851.001" />
          <Circle {...stroke} cx="12" cy="11" r="4" />
          <Circle {...stroke} cx="12" cy="12" r="10" />
        </>
      )}
    </Svg>
  );
}
