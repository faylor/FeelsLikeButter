// --- Is this pose a plausible swimmer? ----------------------------------------
// Pose models fitted to splash produce small tangles with impossible angles.
// Only poses that pass these checks get a skeleton and angles drawn, and only
// those frames are offered as "your frame" examples.
// landmarks: MediaPipe pose landmarks in normalised frame coordinates.
// aspect: frame width / height (so lengths are compared in real proportions).

const L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16, L_HIP = 23, R_HIP = 24;

const vis = (l, min = 0.5) => !!l && (l.visibility ?? 0) >= min;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function poseCheck(lm, aspect = 16 / 9) {
  if (!lm?.length) return { ok: false, reason: "no pose" };
  const core = [L_SH, R_SH, L_HIP, R_HIP];
  if (!core.every(i => vis(lm[i]))) return { ok: false, reason: "shoulders or hips not clearly seen" };
  const P = i => ({ x: lm[i].x * aspect, y: lm[i].y });   // units of frame height
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sh = mid(P(L_SH), P(R_SH)), hip = mid(P(L_HIP), P(R_HIP));
  const torso = dist(sh, hip);
  if (torso < 0.06) return { ok: false, reason: "too small to measure" };
  // Swimmers are roughly horizontal; a near-vertical torso is a misfit
  const tilt = Math.abs(Math.atan2(sh.y - hip.y, Math.abs(sh.x - hip.x)) * 180 / Math.PI);
  if (tilt > 50) return { ok: false, reason: "body not horizontal" };
  // Limbs can look shorter (foreshortened) but not much longer than the torso
  for (const [s, e, w] of [[L_SH, L_EL, L_WR], [R_SH, R_EL, R_WR]]) {
    if (vis(lm[s]) && vis(lm[e]) && dist(P(s), P(e)) > torso * 1.1) return { ok: false, reason: "arm too long for body" };
    if (vis(lm[e]) && vis(lm[w]) && dist(P(e), P(w)) > torso * 1.1) return { ok: false, reason: "arm too long for body" };
  }
  return { ok: true, torso, tilt };
}
