import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

// A 12 s seamless loop behind the eTravel sign-in card: the river scene breathes,
// mist drifts, and a plane crosses on its route once per loop. Every motion is
// periodic in the loop length (or off-screen at both ends), so the last frame
// meets the first.
const wave = (frame: number, total: number, phase = 0) =>
  Math.sin(((frame / total) * 2 + phase) * Math.PI);

// lucide "plane" (ISC licence), the same mark family as the app icon.
const PLANE =
  "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z";

// The route arc, in composition pixels.
const ROUTE = "M -80 300 C 360 120, 860 110, 1520 250";

export const LoginLoop: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames: total, width } = useVideoConfig();

  // Plane flies from 15% to 85% of the loop, so it is off-screen at the seam.
  const progress = interpolate(frame, [0.15 * total, 0.85 * total], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.45, 0, 0.55, 1),
  });
  // Cubic Bezier point and tangent for ROUTE.
  const p = [
    [-80, 300],
    [360, 120],
    [860, 110],
    [1520, 250],
  ];
  const t = progress;
  const mt = 1 - t;
  const x =
    mt ** 3 * p[0][0] + 3 * mt ** 2 * t * p[1][0] + 3 * mt * t ** 2 * p[2][0] + t ** 3 * p[3][0];
  const y =
    mt ** 3 * p[0][1] + 3 * mt ** 2 * t * p[1][1] + 3 * mt * t ** 2 * p[2][1] + t ** 3 * p[3][1];
  const dx =
    3 * mt ** 2 * (p[1][0] - p[0][0]) + 6 * mt * t * (p[2][0] - p[1][0]) + 3 * t ** 2 * (p[3][0] - p[2][0]);
  const dy =
    3 * mt ** 2 * (p[1][1] - p[0][1]) + 6 * mt * t * (p[2][1] - p[1][1]) + 3 * t ** 2 * (p[3][1] - p[2][1]);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

  return (
    <AbsoluteFill style={{ backgroundColor: "#f5f7f1", overflow: "hidden" }}>
      <Img
        src={staticFile("login-background.webp")}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          scale: String(1.06 + 0.015 * wave(frame, total)),
          translate: `${14 * wave(frame, total, 0.5)}px ${6 * wave(frame, total)}px`,
        }}
      />
      {/* Warm light over the far ridge, breathing once per loop. */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(40% 35% at 46% 48%, rgb(255 236 190 / 55%), transparent 70%)",
          opacity: 0.35 + 0.2 * wave(frame, total),
        }}
      />
      {/* Two mist bands crossing at different speeds; each wraps by exactly its width. */}
      {[
        { top: 470, speed: 1, alpha: 0.55 },
        { top: 600, speed: 2, alpha: 0.4 },
      ].map((band) => {
        const shift = ((frame / total) * band.speed * width) % width;
        return [0, -width].map((offset) => (
          <div
            key={`${band.top}${offset}`}
            style={{
              position: "absolute",
              top: band.top,
              left: shift + offset,
              width,
              height: 160,
              background: `radial-gradient(50% 50% at 30% 50%, rgb(255 255 255 / ${band.alpha}), transparent 70%), radial-gradient(40% 45% at 80% 50%, rgb(255 255 255 / ${band.alpha * 0.8}), transparent 70%)`,
              filter: "blur(18px)",
            }}
          />
        ));
      })}
      <svg width="1440" height="810" style={{ position: "absolute", inset: 0 }}>
        {/* Dotted route, revealed up to the plane (the arc only moves rightwards). */}
        <clipPath id="flown">
          <rect x={-100} y={0} width={x + 100} height={810} />
        </clipPath>
        <path
          d={ROUTE}
          fill="none"
          clipPath="url(#flown)"
          stroke="#ffffff"
          strokeWidth={6}
          strokeLinecap="round"
          strokeDasharray="0.1 16"
          opacity={interpolate(frame, [0.1 * total, 0.2 * total, 0.85 * total, 0.97 * total], [0, 0.9, 0.9, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })}
        />
        <g transform={`translate(${x} ${y}) rotate(${angle + 45}) translate(-12 -12) scale(1)`}>
          <path
            d={PLANE}
            fill="#0b6b58"
            stroke="#0b6b58"
            strokeWidth={1}
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </AbsoluteFill>
  );
};
