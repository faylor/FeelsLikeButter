// --- Pool calibration ---------------------------------------------------------
// Maps between image coordinates (normalised 0..1) and pool coordinates in
// metres using a homography (a perspective mapping of the water surface).
//
// Pool coordinates:
//   X = distance along the pool in metres (as marked by the user)
//   Y = distance across the swimmer's lane in metres:
//       0 on the upper rope, laneWidth on the lower rope
//
// On each keyframe the user drags along the upper and the lower rope between
// the same two marks they can see on both ropes (a wall, a 5 m float colour
// change, a 15 m mark...). The four drag endpoints give the four point pairs a
// homography needs. If the user enters the distances of those marks the
// calibration is metric; without them the lane geometry is still exact, only
// the X distances are nominal.
//
// Pure functions, no DOM -- unit tested with `node --test`.

export const DEFAULT_LANE_WIDTH = 2.5; // metres (FINA lane width)
const NOMINAL_A = 0, NOMINAL_B = 10;   // used when no marks are entered

// Solve A x = b by Gaussian elimination with partial pivoting.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-10) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

// Homography H (row-major, 9 numbers, H[8] = 1) mapping src[i] -> dst[i].
// src, dst: arrays of 4 {x, y}. Returns null if the points are degenerate.
export function homographyFromPoints(src, dst) {
  if (src?.length !== 4 || dst?.length !== 4) return null;
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h || h.some(v => !Number.isFinite(v))) return null;
  return [...h, 1];
}

export function applyH(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < 1e-12) return null;
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

export function invertH(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  const inv = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ].map(v => v / det);
  return inv.map(v => v / inv[8]);
}

// Endpoints of a drawn rope, ordered left to right in the image.
function ropeEnds(rope) {
  if (!rope?.p1 || !rope?.p2) return null;
  return rope.p1.x <= rope.p2.x ? [rope.p1, rope.p2] : [rope.p2, rope.p1];
}

// Distances of the left and right marks, or null if not usable.
function markDistances(marks) {
  const a = parseFloat(marks?.left), b = parseFloat(marks?.right);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > 0.1 ? { a, b } : null;
}

// Calibration for one keyframe: { poolToImg, imgToPool, worldPts, metric, laneWidth }
// or null when both ropes have not been drawn as two-point drags.
export function keyframeCalibration(kf, laneWidth = DEFAULT_LANE_WIDTH) {
  const up = ropeEnds(kf?.upper), lo = ropeEnds(kf?.lower);
  if (!up || !lo) return null;
  const m = markDistances(kf.marks);
  const a = m ? m.a : NOMINAL_A, b = m ? m.b : NOMINAL_B;
  const worldPts = [{ x: a, y: 0 }, { x: b, y: 0 }, { x: a, y: laneWidth }, { x: b, y: laneWidth }];
  const imgPts = [up[0], up[1], lo[0], lo[1]];
  return fromPairs(worldPts, imgPts, !!m, laneWidth);
}

function fromPairs(worldPts, imgPts, metric, laneWidth) {
  const poolToImg = homographyFromPoints(worldPts, imgPts);
  if (!poolToImg) return null;
  const imgToPool = invertH(poolToImg);
  if (!imgToPool) return null;
  return { poolToImg, imgToPool, worldPts, metric, laneWidth };
}

// Calibration at time t, interpolated between calibrated keyframes.
// Between two keyframes the image positions of keyframe A's four world points
// are interpolated (as seen through each keyframe's mapping) and a new
// homography is solved -- this follows a panning camera far better than
// interpolating the drawn lines directly.
export function interpolateCalibration(keyframes, t, laneWidth = DEFAULT_LANE_WIDTH, raceStartTime = null) {
  const cals = (keyframes || [])
    .map(kf => ({ time: kf.time, cal: keyframeCalibration(kf, laneWidth) }))
    .filter(k => k.cal)
    .sort((p, q) => p.time - q.time);
  if (!cals.length) return null;

  if (raceStartTime !== null && t < raceStartTime) {
    return (cals.find(k => k.time >= raceStartTime) || cals[0]).cal;
  }
  if (t <= cals[0].time) return cals[0].cal;
  const last = cals[cals.length - 1];
  if (t >= last.time) return last.cal;

  const i = cals.findIndex((k, j) => j < cals.length - 1 && k.time <= t && cals[j + 1].time >= t);
  const A = cals[i], B = cals[i + 1];
  const alpha = (t - A.time) / (B.time - A.time);
  const imgPts = A.cal.worldPts.map(w => {
    const pa = applyH(A.cal.poolToImg, w), pb = applyH(B.cal.poolToImg, w);
    if (!pa || !pb) return null;
    return { x: pa.x + alpha * (pb.x - pa.x), y: pa.y + alpha * (pb.y - pa.y) };
  });
  if (imgPts.some(p => !p)) return alpha < 0.5 ? A.cal : B.cal;
  return fromPairs(A.cal.worldPts, imgPts, A.cal.metric && B.cal.metric, laneWidth)
    || (alpha < 0.5 ? A.cal : B.cal);
}

// Re-fit a calibration so its ropes lie on the given image lines (e.g. ropes
// snapped to this frame's pixels). Each rope's two calibration points slide
// vertically onto the new line; the pool X they stand for is unchanged.
export function refitCalibration(cal, upperLine, lowerLine) {
  if (!cal) return null;
  const yOn = (L, x) => L.y1 + (L.y2 - L.y1) * x;
  const imgPts = cal.worldPts.map(w => {
    const p = applyH(cal.poolToImg, w);
    if (!p) return null;
    const L = w.y === 0 ? upperLine : lowerLine;
    return L ? { x: p.x, y: yOn(L, p.x) } : p;
  });
  if (imgPts.some(p => !p)) return cal;
  return fromPairs(cal.worldPts, imgPts, cal.metric, cal.laneWidth) || cal;
}

export function imageToPool(cal, p) { return cal ? applyH(cal.imgToPool, p) : null; }
export function poolToImage(cal, p) { return cal ? applyH(cal.poolToImg, p) : null; }

// The image line for pool Y = y (e.g. 0 = upper rope, laneWidth = lower rope),
// extended across the full frame width in the { x1: 0, y1, x2: 1, y2 } form the
// rest of the app uses for ropes.
export function laneLineInImage(cal, y) {
  if (!cal) return null;
  const [w1, w2] = [cal.worldPts[0].x, cal.worldPts[1].x];
  const p = applyH(cal.poolToImg, { x: w1, y }), q = applyH(cal.poolToImg, { x: w2, y });
  if (!p || !q) return null;
  if (Math.abs(q.x - p.x) < 1e-6) return { x1: 0, y1: p.y, x2: 1, y2: p.y };
  const slope = (q.y - p.y) / (q.x - p.x);
  return { x1: 0, y1: p.y - slope * p.x, x2: 1, y2: p.y + slope * (1 - p.x) };
}

// Is an image point inside the swimmer's lane, with a margin in metres
// either side (so arms reaching over the rope still count)?
export function isInLane(cal, p, marginM = 0.5) {
  const w = imageToPool(cal, p);
  if (!w) return false;
  return w.y >= -marginM && w.y <= cal.laneWidth + marginM;
}
