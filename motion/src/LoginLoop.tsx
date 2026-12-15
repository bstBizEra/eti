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
    mt ** 3 * p[0][0] +
    3 * mt ** 2 * t * p[1][0] +
    3 * mt * t ** 2 * p[2][0] +
    t ** 3 * p[3][0];
  const y =
    mt ** 3 * p[0][1] +
    3 * mt ** 2 * t * p[1][1] +
    3 * mt * t ** 2 * p[2][1] +
    t ** 3 * p[3][1];
  const dx =
    3 * mt ** 2 * (p[1][0] - p[0][0]) +
    6 * mt * t * (p[2][0] - p[1][0]) +
    3 * t ** 2 * (p[3][0] - p[2][0]);
  const dy =
    3 * mt ** 2 * (p[1][1] - p[0][1]) +
    6 * mt * t * (p[2][1] - p[1][1]) +
    3 * t ** 2 * (p[3][1] - p[2][1]);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

  return (
    <AbsoluteFill style={{ backgroundColor: "#f5f7f1", overflow: "hidden" }}>
      {/* Camera: the photo and the river journey move together. */}
      <AbsoluteFill
        style={{
          scale: String(1.06 + 0.015 * wave(frame, total)),
          translate: `${14 * wave(frame, total, 0.5)}px ${6 * wave(frame, total)}px`,
        }}
      >
        <Img
          src={staticFile("login-background.webp")}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
        <RiverJourney frame={frame} total={total} />
      </AbsoluteFill>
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
          opacity={interpolate(
            frame,
            [0.1 * total, 0.2 * total, 0.85 * total, 0.97 * total],
            [0, 0.9, 0.9, 0],
            {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            },
          )}
        />
        <g
          transform={`translate(${x} ${y}) rotate(${angle + 45}) translate(-12 -12) scale(1)`}
        >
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

// The dotted path painted on the river (traced from the photo, 1440x810 frame).
const RIVER: [number, number][] = [
  [200, 712],
  [238, 700],
  [266, 688],
  [300, 686],
  [350, 686],
  [405, 687],
  [450, 695],
  [500, 704],
  [550, 708],
  [600, 703],
  [650, 692],
  [690, 680],
  [727, 672],
  [770, 669],
  [830, 674],
  [890, 678],
  [950, 672],
  [990, 664],
  [1060, 652],
];

// Catmull-Rom through RIVER, sampled evenly by arc length.
const samplePath = (pts: [number, number][], step = 2) => {
  const dense: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    for (let k = 0; k < 20; k++) {
      const t = k / 20;
      const t2 = t * t;
      const t3 = t2 * t;
      dense.push(
        [0, 1].map(
          (a) =>
            0.5 *
            (2 * p1[a] +
              (-p0[a] + p2[a]) * t +
              (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 +
              (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3),
        ) as [number, number],
      );
    }
  }
  dense.push(pts[pts.length - 1]);
  const even: [number, number][] = [dense[0]];
  let carry = 0;
  for (let i = 1; i < dense.length; i++) {
    const [ax, ay] = dense[i - 1];
    const [bx, by] = dense[i];
    let seg = Math.hypot(bx - ax, by - ay);
    let from = 0;
    while (carry + seg - from >= step) {
      from += step - carry;
      carry = 0;
      const f = from / seg;
      even.push([ax + (bx - ax) * f, ay + (by - ay) * f]);
    }
    carry += seg - from;
    seg = 0;
  }
  return even;
};
const RIVER_SAMPLES = samplePath(RIVER);
const DOT_EVERY = 6; // samples between lit dots (12 px)

const RiverJourney: React.FC<{ frame: number; total: number }> = ({
  frame,
  total,
}) => {
  // The journey dot travels 8%..88% of the loop; the lit trail fades before the seam.
  const progress = interpolate(frame, [0.08 * total, 0.88 * total], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.37, 0, 0.63, 1),
  });
  const head = progress * (RIVER_SAMPLES.length - 1);
  const [hx, hy] = RIVER_SAMPLES[Math.round(head)];
  const visible = interpolate(
    frame,
    [0.04 * total, 0.1 * total, 0.88 * total, 0.96 * total],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const pulse = 0.5 + 0.5 * Math.sin((frame / 12) * Math.PI);
  return (
    <svg width="1440" height="810" style={{ position: "absolute", inset: 0 }}>
      <defs>
        <radialGradient id="glow">
          <stop offset="0%" stopColor="#fff7dc" stopOpacity={0.95} />
          <stop offset="100%" stopColor="#fff7dc" stopOpacity={0} />
        </radialGradient>
      </defs>
      {/* Dots already travelled glow warm, brightest just behind the journey dot. */}
      {RIVER_SAMPLES.filter((_, i) => i % DOT_EVERY === 0).map(([x, y], n) => {
        const behind = head - n * DOT_EVERY;
        if (behind < 0) return null;
        const near = Math.max(0, 1 - behind / 120);
        return (
          <circle
            key={n}
            cx={x}
            cy={y}
            r={2.2 + 1.6 * near}
            fill="#fffbe9"
            opacity={visible * (0.55 + 0.45 * near)}
          />
        );
      })}
      <circle
        cx={hx}
        cy={hy}
        r={24 + 8 * pulse}
        fill="url(#glow)"
        opacity={visible}
      />
      <circle
        cx={hx}
        cy={hy}
        r={7}
        fill="#0b6b58"
        stroke="#ffffff"
        strokeWidth={2.5}
        opacity={visible}
      />
    </svg>
  );
};
