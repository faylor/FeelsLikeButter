import { useState } from "react";
import { T } from "../tokens.js";
import { Label } from "./ui.jsx";

const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const PHASES = [["entry", "Entry"], ["catch", "Catch"], ["finish", "Finish"], ["recovery", "Recovery"]];

// Elbow angle through one composite stroke cycle, with the key phases marked.
// One series, so no legend; hover shows the value at that point of the cycle.
function ElbowChart({ values, phases, color }) {
  const [hover, setHover] = useState(null);
  const W = 320, H = 150, L = 34, R = 10, Tp = 18, B = 24;
  const pts = values.map((v, i) => ({ i, v })).filter(p => p.v !== null);
  if (pts.length < 5) return null;
  const n = values.length;
  const x = i => L + (i / (n - 1)) * (W - L - R);
  const y = v => Tp + (1 - (v - 40) / 140) * (H - Tp - B);           // 40..180 degrees
  const path = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
  const onMove = e => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - L) / (W - L - R)) * (n - 1));
    const p = pts.reduce((a, b) => (Math.abs(b.i - i) < Math.abs(a.i - i) ? b : a), pts[0]);
    setHover(p);
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", touchAction: "pan-y" }}
      onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
      aria-label="Elbow angle through the stroke cycle">
      {[60, 90, 120, 150, 180].map(v => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={T.rule} strokeWidth="1" />
          <text x={L - 6} y={y(v) + 3} fontSize="9" textAnchor="end" fill={T.muted} fontFamily={FONT}>{v}°</text>
        </g>
      ))}
      {PHASES.map(([k, label]) => phases[k] && (
        <g key={k}>
          <line x1={x(phases[k].bin)} x2={x(phases[k].bin)} y1={Tp - 4} y2={H - B} stroke={T.muted} strokeDasharray="3 3" strokeWidth="1" />
          <text x={x(phases[k].bin) + 3} y={Tp - 6} fontSize="9" fill={T.mid} fontFamily={FONT}>{label}</text>
        </g>
      ))}
      <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <text x={L} y={H - 6} fontSize="9" fill={T.muted} fontFamily={FONT}>start of cycle</text>
      <text x={W - R} y={H - 6} fontSize="9" textAnchor="end" fill={T.muted} fontFamily={FONT}>end of cycle</text>
      {hover && (
        <g>
          <line x1={x(hover.i)} x2={x(hover.i)} y1={Tp} y2={H - B} stroke={T.dark} strokeWidth="1" />
          <circle cx={x(hover.i)} cy={y(hover.v)} r="4" fill={color} stroke="#fff" strokeWidth="2" />
          <rect x={Math.min(W - R - 92, x(hover.i) + 6)} y={Tp} width="86" height="18" rx="3" fill={T.dark} />
          <text x={Math.min(W - R - 92, x(hover.i) + 6) + 6} y={Tp + 12.5} fontSize="10" fill="#fff" fontFamily={FONT}>
            {Math.round((hover.i / n) * 100)}%: elbow {Math.round(hover.v)}°
          </text>
        </g>
      )}
    </svg>
  );
}

export function KinematicsPanel({ kinematics, accent }) {
  if (!kinematics) return null;
  if (kinematics.reason || !kinematics.kinematics) {
    return (
      <div style={{ padding: "12px 14px", background: T.offWhite, borderLeft: `2px solid ${T.muted}`, marginBottom: 20 }}>
        <Label style={{ marginBottom: 4 }}>Stroke kinematics</Label>
        <div style={{ fontFamily: FONT, fontSize: 12, color: T.mid }}>Not measured: {kinematics.reason}</div>
      </div>
    );
  }
  const k = kinematics.kinematics, a = k.arm;
  const cell = { fontFamily: FONT, fontSize: 12, padding: "6px 3px", borderBottom: `1px solid ${T.rule}`, textAlign: "right" };
  const head = { ...cell, color: T.muted, fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase" };
  const v = (ph, key) => { const d = k.phases[ph]?.angles?.[key]; return d === null || d === undefined ? "--" : `${d}°`; };
  return (
    <div style={{ marginBottom: 24 }}>
      <Label style={{ marginBottom: 10 }}>Stroke kinematics</Label>
      <div style={{ display: "flex", gap: 24, marginBottom: 14 }}>
        <div>
          <div style={{ fontFamily: FONT, fontSize: 28, fontWeight: 300, color: T.black, lineHeight: 1 }}>{k.strokeRate}</div>
          <div style={{ fontFamily: FONT, fontSize: 11, color: T.muted, marginTop: 4 }}>stroke cycles / min</div>
        </div>
        <div>
          <div style={{ fontFamily: FONT, fontSize: 28, fontWeight: 300, color: T.black, lineHeight: 1 }}>{k.cycles}</div>
          <div style={{ fontFamily: FONT, fontSize: 11, color: T.muted, marginTop: 4 }}>cycles combined</div>
        </div>
        <div>
          <div style={{ fontFamily: FONT, fontSize: 28, fontWeight: 300, color: T.black, lineHeight: 1 }}>{Math.round(k.quality * 100)}%</div>
          <div style={{ fontFamily: FONT, fontSize: 11, color: T.muted, marginTop: 4 }}>frames with a pose</div>
        </div>
      </div>

      <ElbowChart values={k.composite[`elbow${a}`]} phases={k.phases} color={accent} />

      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 10 }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: "left" }}>Phase</th>
            <th style={head}>Elbow</th>
            <th style={head}>Forearm*</th>
            <th style={head}>Body line</th>
            <th style={head}>Head</th>
          </tr>
        </thead>
        <tbody>
          {PHASES.map(([ph, label]) => k.phases[ph] && (
            <tr key={ph}>
              <td style={{ ...cell, textAlign: "left", color: T.dark }}>{label}</td>
              <td style={cell}>{v(ph, `elbow${a}`)}</td>
              <td style={cell}>{v(ph, `forearm${a}`)}</td>
              <td style={cell}>{v(ph, "bodyLine")}</td>
              <td style={cell}>{v(ph, "head")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ fontFamily: FONT, fontSize: 11, color: T.muted, marginTop: 8, lineHeight: 1.5 }}>
        *Forearm angle from vertical (0° = pointing straight down, the ideal catch).
        Every frame over {k.cycles} stroke cycles, at full video resolution, combined into one average cycle.
        Angles are measured from the side, in the picture, so treat them as approximate.
      </div>
    </div>
  );
}
