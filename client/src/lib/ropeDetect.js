// --- Per-frame lane rope snapping ---------------------------------------------
// Lane rope floats are saturated colours (orange, yellow, red, deep blue) that
// stand out from cyan/teal pool water. Given a predicted rope line (from the
// keyframes, or the previous frame) this finds the best-supported straight
// line of float-coloured pixels near it and returns it, so the lane follows a
// panning / zooming handheld camera between keyframes.
//
// Pure functions on RGBA pixel data -- unit tested with `node --test`.

// Is this pixel the colour of a rope float rather than water, skin or splash?
export function isFloatPixel(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max < 70) return false;                  // too dark
  const sat = (max - min) / max;
  if (sat < 0.5) return false;                 // splash, skin, white tiles
  let hue;                                     // degrees
  const d = max - min;
  if (max === r) hue = 60 * (((g - b) / d) % 6);
  else if (max === g) hue = 60 * ((b - r) / d + 2);
  else hue = 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  // Water sits around 165-205 degrees; floats are warm (< 65) or deep blue
  // (> 210) or red/magenta (> 320).
  return hue < 65 || hue > 210;
}

// Build a float mask (Uint8Array, 1 = float pixel) from RGBA data.
export function floatMask(data, width, height) {
  const m = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < m.length; i += 4, p++) {
    if (isFloatPixel(data[i], data[i + 1], data[i + 2])) m[p] = 1;
  }
  return m;
}

const STRIPS = 32;

// Fraction of the visible strips of the frame width that have float pixels
// within `tol` px of the line y = y0 + slope * x (pixel units).
function coverage(mask, width, height, slope, y0, tol = 4) {
  const stripW = width / STRIPS;
  let vis = 0, hit = 0;
  for (let s = 0; s < STRIPS; s++) {
    let count = 0, inFrame = false;
    const x0 = Math.floor(s * stripW), x1 = Math.floor((s + 1) * stripW);
    for (let x = x0; x < x1; x += 2) {
      const yc = Math.round(y0 + slope * x);
      if (yc < 0 || yc >= height) continue;
      inFrame = true;
      for (let dy = -tol; dy <= tol; dy++) {
        const y = yc + dy;
        if (y >= 0 && y < height && mask[y * width + x]) { count++; break; }
      }
    }
    if (inFrame) { vis++; if (count >= 2) hit++; }
  }
  return vis >= STRIPS / 4 ? hit / vis : 0;
}

// Snap one predicted rope to the image.
//   predicted: { x1: 0, y1, x2: 1, y2 } in normalised coordinates
//   window:    how far (normalised y) the rope may have moved
// Returns { rope, coverage } or null if nothing convincing was found.
export function snapRope(mask, width, height, predicted, { window = 0.15, minCoverage = 0.5 } = {}) {
  if (!predicted) return null;
  const pSlope = (predicted.y2 - predicted.y1) * height / width;   // px per px
  const pMid = ((predicted.y1 + predicted.y2) / 2) * height;       // y at x = width/2
  const win = window * height;

  // Hough-style vote over (slope, mid-y) near the prediction.
  const slopes = [];
  for (let s = -0.08; s <= 0.0801; s += 0.004) slopes.push(pSlope + s);
  const bins = Math.ceil(win * 2) + 1;
  const acc = slopes.map(() => new Float32Array(bins));
  const yMin = Math.max(0, Math.floor(pMid - win - Math.abs(pSlope) * width / 2 - 0.08 * width));
  const yMax = Math.min(height - 1, Math.ceil(pMid + win + Math.abs(pSlope) * width / 2 + 0.08 * width));
  for (let y = yMin; y <= yMax; y++) {
    const row = y * width;
    for (let x = 0; x < width; x += 2) {
      if (!mask[row + x]) continue;
      const dx = x - width / 2;
      for (let si = 0; si < slopes.length; si++) {
        const b = Math.round(y - slopes[si] * dx - (pMid - win));
        if (b >= 0 && b < bins) acc[si][b]++;
      }
    }
  }

  // Candidates: local maxima (smoothed over the rope's thickness), then the
  // best-covered one closest to the prediction -- the strongest line could
  // be the neighbouring rope.
  const cands = [];
  for (let si = 0; si < slopes.length; si++) {
    const a = acc[si];
    for (let b = 3; b < bins - 3; b++) {
      let v = 0;
      for (let k = -3; k <= 3; k++) v += a[b + k];
      if (v > 0) cands.push({ si, b, v });
    }
  }
  cands.sort((p, q) => q.v - p.v);
  const tried = [];
  let best = null;
  for (const c of cands) {
    if (tried.length >= 12) break;
    const mid = pMid - win + c.b;
    if (tried.some(t => Math.abs(t - mid) < 10)) continue;
    tried.push(mid);
    const slope = slopes[c.si];
    const y0 = mid - slope * width / 2;
    const cov = coverage(mask, width, height, slope, y0);
    if (cov < minCoverage) continue;
    const dist = Math.abs(mid - pMid);
    const score = cov - dist / win * 0.5;        // prefer close to prediction
    if (!best || score > best.score) best = { score, cov, slope, y0 };
  }
  if (!best) return null;
  return {
    rope: { x1: 0, y1: best.y0 / height, x2: 1, y2: (best.y0 + best.slope * width) / height },
    coverage: best.cov,
  };
}
