// --- Find the swimmer inside a known lane -----------------------------------
// Once the lane ropes are known, the swimmer is whatever in the lane is not
// pool water and not a rope float: skin, cap, suit, hair, goggles. This finds
// the biggest such cluster along the lane and returns a box covering the
// whole swimmer, from rope to rope. It doesn't need a face or a pose, so it
// works for a swimmer lying flat with the face in the water, which is where
// person detectors return fragments (a head, an arm) or nothing.
//
// Pure functions on RGBA pixel data -- unit tested with `node --test`.

// Swimmer pixels. Skin is the clearest cue from the side: warm hue, moderate
// saturation (rope floats are more saturated; splash, glare and pillars are
// less). Very dark pixels (suit, hair, goggles) count too. Water is cyan, so
// neither test matches it. Returns a weight: 1 for skin, 0.6 for dark, 0.
export function swimmerWeight(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max < 55) return 0.6;                          // suit, hair, goggles
  const d = max - min, sat = d / max;
  if (max !== r || sat < 0.3 || sat > 0.62) return 0;   // < 0.3: pillars, tiles, splash
  const hue = 60 * (((g - b) / d) % 6);              // red is the max channel
  return hue >= 0 && hue <= 42 && max > 90 ? 1 : 0;
}

export const isSwimmerPixel = (r, g, b) => swimmerWeight(r, g, b) > 0;

const yOn = (L, x) => L.y1 + (L.y2 - L.y1) * x;

// rgba: pixel data, width x height. upper/lower: rope lines { x1:0, y1, x2:1, y2 }
// (normalised). Returns { x, y, w, h, cx, cy, confidence } normalised, or null.
export function findSwimmerInLane(rgba, width, height, upper, lower, opts = {}) {
  if (!upper || !lower) return null;
  const inset = opts.inset ?? 0.12;        // ignore rows next to the ropes
  const cols = new Float32Array(width);
  let laneArea = 0;
  for (let x = 0; x < width; x++) {
    const xn = x / width;
    const top = yOn(upper, xn) * height, bot = yOn(lower, xn) * height;
    const span = bot - top;
    if (span < 6) continue;
    const y0 = Math.max(0, Math.round(top + span * inset));
    const y1 = Math.min(height - 1, Math.round(bot - span * inset));
    let c = 0;
    for (let y = y0; y <= y1; y++) {
      const i = (y * width + x) * 4;
      c += swimmerWeight(rgba[i], rgba[i + 1], rgba[i + 2]);
    }
    const n = Math.max(1, y1 - y0 + 1);
    cols[x] = c / n;                         // fraction of the lane height
    laneArea += n;
  }
  if (!laneArea) return null;

  // Smooth along the lane (a swimmer is ~1/6 of a 25 m frame or more)
  const win = Math.max(3, Math.round(width * 0.03));
  const sm = new Float32Array(width);
  let acc = 0;
  for (let x = 0; x < width; x++) {
    acc += cols[x] - (x - win >= 0 ? cols[x - win] : 0);
    sm[Math.max(0, x - Math.floor(win / 2))] = acc / win;
  }
  let peak = 0, px = -1;
  for (let x = 0; x < width; x++) if (sm[x] > peak) { peak = sm[x]; px = x; }
  const minPeak = opts.minPeak ?? 0.06;
  if (peak < minPeak) return null;

  // Grow left and right while the signal stays above a share of the peak,
  // bridging short gaps (between an arm and the body)
  const thr = Math.max(minPeak * 0.5, peak * 0.3);
  const gap = Math.round(width * 0.04);
  const grow = dir => {
    let x = px, last = px, miss = 0;
    while (x + dir >= 0 && x + dir < width) {
      x += dir;
      if (sm[x] >= thr) { last = x; miss = 0; } else if (++miss > gap) break;
    }
    return last;
  };
  const xl = grow(-1), xr = grow(1);
  if ((xr - xl) / width < 0.03) return null;

  // Vertical extent: the lane between the ropes over that stretch
  const xs = [xl / width, xr / width];
  const top = Math.min(...xs.map(x => yOn(upper, x)));
  const bot = Math.max(...xs.map(x => yOn(lower, x)));
  const x = xl / width, w = (xr - xl) / width;
  // Centre of mass of the swimmer signal within a swimmer's length of the
  // peak -- the peak is often a raised arm, the body is beside it
  const laneHpx = (yOn(lower, px / width) - yOn(upper, px / width)) * height;
  const reach = Math.round(laneHpx * 2.5);
  let sw = 0, sx = 0;
  for (let k = Math.max(0, px - reach); k <= Math.min(width - 1, px + reach); k++) {
    const v = cols[k] * cols[k]; sw += v; sx += v * k;
  }
  const mass = sw > 0 ? sx / sw / width : x + w / 2;
  return {
    x, y: top, w, h: bot - top, cx: x + w / 2, cy: (top + bot) / 2, mass,
    confidence: Math.min(1, peak * 4),
  };
}

// --- One lane, one swimmer ---------------------------------------------------
// Person detectors return fragments of a swimmer (a head, an arm) and the odd
// false box on empty water. Inside a known lane there is only one swimmer, so
// every in-lane detection is merged into one box, which is then stretched to
// cover the lane from rope to rope and at least a swimmer's length. With no
// in-lane detection, the skin/suit finder above is used instead.
//   candidates: [{ bb: {x,y,w,h,cx,cy,confidence}, landmarks }]
//   upper, lower: rope lines; inLane(bb) -> bool
// Returns { bb, landmarks, source } or null.
export function laneSwimmerBox(candidates, upper, lower, inLane, rgba = null, width = 0, height = 0) {
  if (!upper || !lower) return null;
  const ins = (candidates || []).filter(c => c.bb && inLane(c.bb));
  let box, landmarks = null, source;
  if (ins.length) {
    const x0 = Math.min(...ins.map(c => c.bb.x)), x1 = Math.max(...ins.map(c => c.bb.x + c.bb.w));
    box = { x: x0, w: x1 - x0, confidence: Math.max(...ins.map(c => c.bb.confidence || 0)) };
    const withPose = ins.filter(c => c.landmarks).sort((a, b) => b.bb.confidence - a.bb.confidence);
    landmarks = withPose[0]?.landmarks || null;
    source = "detector";
  } else if (rgba) {
    const f = findSwimmerInLane(rgba, width, height, upper, lower);
    if (!f) return null;
    box = { x: f.x, w: f.w, confidence: f.confidence * 0.6, centre: f.mass };
    source = "colour";
  } else return null;

  // Stretch to a swimmer's length: about 4.5x the lane's height in the image
  // (a swimmer with arms out is ~2.3 m; a lane is ~2.5 m across, seen at an
  // angle that roughly halves it)
  const midX = box.centre ?? box.x + box.w / 2;
  const laneH = (yOn(lower, midX) - yOn(upper, midX)) * (height || 1);
  const minW = width ? Math.min(0.9, (laneH * 4.5) / width) : 0;
  if (box.w < minW) { box.x = midX - minW / 2; box.w = minW; }
  box.x = Math.max(0, box.x); box.w = Math.min(1 - box.x, box.w);

  const xs = [box.x, box.x + box.w];
  const top = Math.max(0, Math.min(...xs.map(x => yOn(upper, x))));
  const bot = Math.min(1, Math.max(...xs.map(x => yOn(lower, x))));
  const bb = { x: box.x, y: top, w: box.w, h: bot - top, cx: box.x + box.w / 2, cy: (top + bot) / 2, confidence: box.confidence };
  return { bb, landmarks, source };
}
