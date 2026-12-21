import { VIEW, figureGeometry } from "./swimmerFigure.js";

// Side-view swimmer, head to the right, at the water surface. The far-side
// limbs are drawn lighter so the near arm and the marked angle stand out.
export function SwimmerFigure({ pose, color = "#007A5E" }) {
  const g = figureGeometry(pose);
  const { w, h, surfaceY } = VIEW;
  const line = (a, b, width, stroke = color, opacity = 1) => (
    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={width}
      strokeLinecap="round" opacity={opacity} />
  );

  // Angle arc at the focus joint
  let arc = null;
  if (g.focus) {
    const { at, a, c, deg, label } = g.focus;
    const r = 11;
    const ang = p => Math.atan2(p.y - at.y, p.x - at.x);
    const a1 = ang(a), a2 = ang(c);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const p1 = { x: at.x + r * Math.cos(a1), y: at.y + r * Math.sin(a1) };
    const p2 = { x: at.x + r * Math.cos(a1 + d), y: at.y + r * Math.sin(a1 + d) };
    const mid = a1 + d / 2;
    // Label just outside the arc; for the head put it beyond the head so it
    // doesn't cover it
    let tx = at.x + (r + 20) * Math.cos(mid), ty = at.y + (r + 20) * Math.sin(mid);
    if (label === "head") { tx = g.head.x + 30; ty = g.head.y - 6; }
    tx = Math.max(18, Math.min(w - 18, tx)); ty = Math.max(10, Math.min(h - 22, ty));
    arc = (
      <g>
        <path d={`M ${p1.x} ${p1.y} A ${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${p2.x} ${p2.y}`}
          fill="none" stroke="#1A1A1A" strokeWidth="1.5" />
        <rect x={tx - 17} y={ty - 8} width="34" height="15" rx="3" fill="#1A1A1A" />
        <text x={tx} y={ty + 3.5} textAnchor="middle" fontSize="10" fontWeight="700"
          fill="#fff" fontFamily="Helvetica Neue, Arial, sans-serif">{deg}°</text>
        <text x={6} y={h - 6} fontSize="9" fill="#555" fontFamily="Helvetica Neue, Arial, sans-serif">
          {label} angle marked
        </text>
      </g>
    );
  }

  // Goggle on the face side of the head
  const faceDir = g.supine ? -1 : 1;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ display: "block" }} role="img"
      aria-label="Side view of a swimmer">
      {/* Water */}
      <rect x="0" y={surfaceY} width={w} height={h - surfaceY} fill="#DDF1F6" />
      <path d={`M0 ${surfaceY} ${Array.from({ length: 12 }, (_, i) => `Q ${i * 20 + 10} ${surfaceY - 3} ${i * 20 + 20} ${surfaceY}`).join(" ")}`}
        fill="none" stroke="#7FC4D6" strokeWidth="1.5" />

      {/* Far-side limbs (lighter) */}
      {line(g.hip, { x: g.knee.x - 2, y: g.knee.y + 5 }, 7, color, 0.3)}
      {line({ x: g.knee.x - 2, y: g.knee.y + 5 }, { x: g.ankle.x - 2, y: g.ankle.y + 7 }, 6, color, 0.3)}
      {line(g.shoulder, g.recElbow, 6, color, 0.45)}
      {line(g.recElbow, g.recHand, 5, color, 0.45)}

      {/* Body */}
      {line(g.hip, g.shoulder, 13)}
      {line(g.hip, g.knee, 8)}
      {line(g.knee, g.ankle, 7)}
      <path d={`M ${g.ankle.x} ${g.ankle.y} l -9 ${2} l 0 -4 z`} fill={color} />

      {/* Near (pulling) arm */}
      {line(g.shoulder, g.leadElbow, 6.5)}
      {line(g.leadElbow, g.leadHand, 5.5)}
      <circle cx={g.leadHand.x} cy={g.leadHand.y} r="3.5" fill={color} />
      <circle cx={g.leadElbow.x} cy={g.leadElbow.y} r="2.5" fill="#fff" stroke={color} strokeWidth="1.5" />

      {/* Neck, then head with cap and goggle */}
      {line(g.shoulder, g.head, 7)}
      <circle cx={g.head.x} cy={g.head.y} r="9" fill={color} />
      <circle cx={g.head.x + 4} cy={g.head.y + 4 * faceDir} r="2.4" fill="#fff" />

      {arc}
    </svg>
  );
}
