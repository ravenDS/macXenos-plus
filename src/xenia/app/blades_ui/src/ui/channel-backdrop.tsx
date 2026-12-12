import { useMemo } from "react";

/* ==========================================================================
   The Experience theme's ground: a green sky that lightens toward a white glow on
   the right, scattered bubbles and rings, and a grey floor whose edge is a
   wide ellipse, as the console's 2008 dashboard set its default theme. All
   of it is drawn here, in SVG and gradients (experience.css): nothing runs every
   frame, and a still background is one paint. With Background set to
   shifting, the bubbles drift slowly (a transform, so the compositor does
   it).
   ========================================================================== */

type Bubble = { x: number; y: number; r: number; ring: boolean; alpha: number };

/** The same bubbles on every run: a small linear congruential generator. */
function bubbles(): Bubble[] {
  let seed = 0x2008;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const found: Bubble[] = [];
  for (let i = 0; i < 46; i += 1) {
    const y = 4 + next() * 52;
    found.push({
      x: next() * 160,
      y,
      r: 0.4 + next() * next() * 4.2,
      ring: next() < 0.38,
      // Fainter toward the floor, where the sky is already pale.
      alpha: (0.1 + next() * 0.22) * (1 - y / 80)
    });
  }
  return found;
}

/** A set of concentric rings, as the theme's art scattered them. */
function Rings({ cx, cy, r, alpha }: { cx: number; cy: number; r: number; alpha: number }) {
  return (
    <g fill="none" stroke="#fff" strokeOpacity={alpha}>
      {[1, 0.78, 0.58, 0.4, 0.24].map((scale) => (
        <circle key={scale} cx={cx} cy={cy} r={r * scale} strokeWidth={0.18 + r * scale * 0.02} />
      ))}
    </g>
  );
}

export function ExperienceBackdrop() {
  const dots = useMemo(bubbles, []);
  return (
    <div className="xp-backdrop" aria-hidden="true">
      <div className="xp-sky" />
      <svg className="xp-bubbles" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice">
        <g className="xp-bubbles-drift">
          <Rings cx={118} cy={20} r={13} alpha={0.16} />
          <Rings cx={26} cy={30} r={8} alpha={0.12} />
          <Rings cx={150} cy={44} r={9} alpha={0.12} />
          {dots.map((dot, index) =>
            dot.ring ? (
              <circle
                key={index}
                cx={dot.x}
                cy={dot.y}
                r={dot.r}
                fill="none"
                stroke="#fff"
                strokeOpacity={dot.alpha * 1.4}
                strokeWidth={0.16}
              />
            ) : (
              <circle key={index} cx={dot.x} cy={dot.y} r={dot.r} fill="#fff" fillOpacity={dot.alpha} />
            )
          )}
        </g>
      </svg>
      <div className="xp-glow" />
      <svg className="xp-floor" viewBox="0 0 160 90" preserveAspectRatio="none">
        <defs>
          <radialGradient id="xp-floor-fill" cx="0.6" cy="0.06" r="0.95" fx="0.62" fy="0.02">
            <stop className="xp-floor-near" offset="0" />
            <stop className="xp-floor-mid" offset="0.32" />
            <stop className="xp-floor-far" offset="1" />
          </radialGradient>
          <linearGradient id="xp-floor-rim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* The floor: the top of an ellipse much wider than the screen. */}
        <ellipse cx="98" cy="124" rx="168" ry="86" fill="url(#xp-floor-fill)" />
        <ellipse
          cx="98"
          cy="124"
          rx="168"
          ry="86"
          fill="none"
          stroke="url(#xp-floor-rim)"
          strokeWidth="0.5"
          className="xp-floor-rim"
        />
        {/* Ripples on the floor, low on the right. */}
        <g className="xp-ripples" fill="none">
          {[5, 9, 13.5, 18.5, 24, 30].map((r, index) => (
            <ellipse
              key={r}
              cx="148"
              cy="86"
              rx={r * 1.9}
              ry={r * 0.55}
              strokeWidth="0.22"
              strokeOpacity={0.3 - index * 0.04}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

/* ==========================================================================
   The Kinetic theme's ground, as the console's 2010 dashboard lit its
   default theme: deep green overhead brightening to lime toward the
   horizon, darker toward the sides; a white haze along the horizon; and a
   pale grey floor that darkens toward the foot of the screen. Gradients
   only (kinetic.css): one paint, and nothing runs every frame. With
   Background set to shifting, the haze drifts slowly (a transform).
   ========================================================================== */

export function KineticBackdrop() {
  return (
    <div className="xp-backdrop kinetic-backdrop" aria-hidden="true">
      <div className="kinetic-sky" />
      <div className="kinetic-haze" />
      <div className="kinetic-floor" />
    </div>
  );
}

/* ==========================================================================
   The Subway theme's ground, as the console's 2011 dashboard lit its own:
   grey, darker overhead, lightest a little below the middle, darkening
   again toward the foot. One gradient (subway.css): one paint.
   ========================================================================== */

export function SubwayBackdrop() {
  return <div className="xp-backdrop subway-ground" aria-hidden="true" />;
}
