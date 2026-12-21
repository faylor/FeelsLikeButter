// --- Stroke kinematics from a continuous run of frames -----------------------
// Single frames are too noisy (and too few per stroke) to measure technique.
// This takes pose landmarks from every frame over a few stroke cycles and
// pieces them together:
//   1. smooth each joint over time and fill short gaps
//   2. find the stroke period from the arm's forward/back motion
//   3. cut the run into cycles, resample each to the same phase steps, and
//      take the median -> one clean composite stroke cycle
//   4. read angles at key phases (entry, catch, finish, recovery)
//
// Pure functions -- unit tested with `node --test`.
//
// Samples: [{ t, lm }] where t is seconds and lm is 33 MediaPipe landmarks
// { x, y, visibility } in normalised full-frame coordinates.

const I = { NOSE: 0, LS: 11, RS: 12, LE: 13, RE: 14, LW: 15, RW: 16, LH: 23, RH: 24, LK: 25, RK: 26, LA: 27, RA: 28 };
const USED = Object.values(I);
const MIN_VIS = 0.5;

// --- 1. Smoothing -----------------------------------------------------------
// Returns samples with the same t and smoothed landmarks (null where a joint
// is missing for longer than maxGap seconds).
export function smoothSamples(samples, { aspect = 16 / 9, maxGap = 0.35, window = 2 } = {}) {
  const n = samples.length;
  const out = samples.map(s => ({ t: s.t, lm: [] }));
  for (const j of USED) {
    // x in frame-height units so angles are true to the picture
    const xs = new Array(n).fill(null), ys = new Array(n).fill(null);
    samples.forEach((s, i) => {
      const l = s.lm?.[j];
      if (l && (l.visibility ?? 0) >= MIN_VIS) { xs[i] = l.x * aspect; ys[i] = l.y; }
    });
    fillGaps(xs, samples, maxGap); fillGaps(ys, samples, maxGap);
    const sx = movingAverage(xs, window), sy = movingAverage(ys, window);
    for (let i = 0; i < n; i++) out[i].lm[j] = sx[i] === null ? null : { x: sx[i], y: sy[i] };
  }
  return out;
}

function fillGaps(v, samples, maxGap) {
  let last = -1;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === null) continue;
    if (last >= 0 && i - last > 1 && samples[i].t - samples[last].t <= maxGap) {
      for (let k = last + 1; k < i; k++) {
        const a = (samples[k].t - samples[last].t) / (samples[i].t - samples[last].t);
        v[k] = v[last] + a * (v[i] - v[last]);
      }
    }
    last = i;
  }
}

function movingAverage(v, w) {
  return v.map((_, i) => {
    let s = 0, c = 0;
    for (let k = i - w; k <= i + w; k++) if (k >= 0 && k < v.length && v[k] !== null) { s += v[k]; c++; }
    return v[i] === null || !c ? null : s / c;
  });
}

// --- Angles -----------------------------------------------------------------
const ang = (a, b, c) => {
  if (!a || !b || !c) return null;
  const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
  const m = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (m < 1e-9) return null;
  return Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / m))) * 180 / Math.PI;
};
const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);

// Which way the swimmer faces in the picture: +1 head to the right, -1 left
export function facing(smoothed) {
  let s = 0;
  for (const { lm } of smoothed) {
    const sh = mid(lm[I.LS], lm[I.RS]), hip = mid(lm[I.LH], lm[I.RH]);
    if (sh && hip) s += Math.sign(sh.x - hip.x);
  }
  return s >= 0 ? 1 : -1;
}

// Per-sample measurements (degrees; null when not measurable)
export function measure(lm, dir = 1) {
  const sh = mid(lm[I.LS], lm[I.RS]), hip = mid(lm[I.LH], lm[I.RH]);
  const torso = sh && hip ? Math.hypot(sh.x - hip.x, sh.y - hip.y) : null;
  const forearmFromVertical = (e, w) => {
    if (!e || !w) return null;
    // 0 = forearm pointing straight down, 90 = horizontal
    return Math.abs(Math.atan2(w.x - e.x, w.y - e.y) * 180 / Math.PI);
  };
  // Hand forward of the shoulder, in torso lengths (+ = towards the head)
  const reach = (s, w) => (s && w && torso ? ((w.x - s.x) * dir) / torso : null);
  return {
    elbowL: ang(lm[I.LS], lm[I.LE], lm[I.LW]),
    elbowR: ang(lm[I.RS], lm[I.RE], lm[I.RW]),
    shoulderL: ang(lm[I.LH], lm[I.LS], lm[I.LE]),
    shoulderR: ang(lm[I.RH], lm[I.RS], lm[I.RE]),
    kneeL: ang(lm[I.LH], lm[I.LK], lm[I.LA]),
    kneeR: ang(lm[I.RH], lm[I.RK], lm[I.RA]),
    // hip drop: + when hips sit lower than shoulders
    bodyLine: sh && hip ? Math.atan2(hip.y - sh.y, Math.abs(sh.x - hip.x)) * 180 / Math.PI : null,
    // head: angle of shoulder->nose above the body line (+ = lifted)
    head: sh && hip && lm[I.NOSE]
      ? (Math.atan2(-(lm[I.NOSE].y - sh.y), Math.abs(lm[I.NOSE].x - sh.x)) -
         Math.atan2(-(sh.y - hip.y), Math.abs(sh.x - hip.x))) * 180 / Math.PI
      : null,
    forearmL: forearmFromVertical(lm[I.LE], lm[I.LW]),
    forearmR: forearmFromVertical(lm[I.RE], lm[I.RW]),
    reachL: reach(lm[I.LS], lm[I.LW]),
    reachR: reach(lm[I.RS], lm[I.RW]),
  };
}

// --- 2. Stroke period --------------------------------------------------------
// Autocorrelation of an evenly sampled signal; returns { period, score }.
export function findPeriod(values, dt, { min = 0.6, max = 2.6 } = {}) {
  const v = values.slice();
  const ok = v.filter(x => x !== null);
  if (ok.length < 8) return null;
  const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
  const c = v.map(x => (x === null ? null : x - mean));
  let best = null;
  const rs = {};
  for (let lag = Math.max(1, Math.round(min / dt)); lag <= Math.round(max / dt); lag++) {
    let num = 0, d1 = 0, d2 = 0, cnt = 0;
    for (let i = 0; i + lag < c.length; i++) {
      if (c[i] === null || c[i + lag] === null) continue;
      num += c[i] * c[i + lag]; d1 += c[i] * c[i]; d2 += c[i + lag] * c[i + lag]; cnt++;
    }
    if (cnt < 6 || !d1 || !d2) continue;
    const r = num / Math.sqrt(d1 * d2);
    rs[lag] = r;
    if (!best || r > best.score) best = { lag, score: r };
  }
  if (!best || best.score < 0.3) return null;
  // Prefer the shortest strong repeat: if half the lag correlates nearly as
  // well, the true period is the half (avoids reporting two cycles as one)
  for (const d of [-1, 0, 1]) {
    const h = Math.round(best.lag / 2) + d;
    if (rs[h] !== undefined && rs[h] >= 0.85 * best.score) return { period: h * dt, score: rs[h] };
  }
  return { period: best.lag * dt, score: best.score };
}

// --- 3 + 4. Cycles, composite and phases ---------------------------------------
const BINS = 40;
const median = a => { const s = a.filter(x => x !== null && Number.isFinite(x)).sort((p, q) => p - q);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// samples: [{t, lm}] evenly spaced in time (gaps allowed)
export function analyseStroke(samples, { aspect = 16 / 9 } = {}) {
  if (!samples?.length || samples.length < 10) return null;
  const smoothed = smoothSamples(samples, { aspect });
  const dir = facing(smoothed);
  const series = smoothed.map(s => ({ t: s.t, ...measure(s.lm, dir) }));
  const dt = (samples[samples.length - 1].t - samples[0].t) / (samples.length - 1);
  const quality = series.filter(s => s.elbowL !== null || s.elbowR !== null).length / series.length;

  // The arm with the clearest rhythm drives the cycle
  const arms = ["L", "R"].map(a => ({ a, p: findPeriod(series.map(s => s[`reach${a}`]), dt) }))
    .filter(x => x.p).sort((x, y) => y.p.score - x.p.score);
  if (!arms.length) return { quality, cycles: 0, strokeRate: null, reason: "no clear stroke rhythm" };
  const arm = arms[0].a, period = arms[0].p.period;

  // Cycle starts = hand furthest forward (entry/extension), one per period
  const reach = series.map(s => s[`reach${arm}`]);
  const starts = [];
  const minSep = Math.round((0.6 * period) / dt);
  for (let i = 1; i < reach.length - 1; i++) {
    if (reach[i] === null) continue;
    const lo = Math.max(0, i - minSep), hi = Math.min(reach.length - 1, i + minSep);
    let isMax = true;
    for (let k = lo; k <= hi; k++) if (reach[k] !== null && reach[k] > reach[i]) { isMax = false; break; }
    if (isMax && (!starts.length || i - starts[starts.length - 1] >= minSep)) starts.push(i);
  }
  const cycles = [];
  for (let c = 0; c + 1 < starts.length; c++) cycles.push([starts[c], starts[c + 1]]);
  if (!cycles.length) return { quality, cycles: 0, strokeRate: +(60 / period).toFixed(1), period, arm, reason: "less than one full cycle" };

  // Resample every cycle onto BINS phase steps; median across cycles
  const keys = ["elbowL", "elbowR", "shoulderL", "shoulderR", "kneeL", "kneeR", "bodyLine", "head",
    "forearmL", "forearmR", "reachL", "reachR"];
  const composite = Object.fromEntries(keys.map(k => [k, new Array(BINS).fill(null)]));
  for (const k of keys) {
    for (let b = 0; b < BINS; b++) {
      const vals = cycles.map(([s0, s1]) => {
        const pos = s0 + (b / BINS) * (s1 - s0), i0 = Math.floor(pos), f = pos - i0;
        const v0 = series[i0]?.[k], v1 = series[Math.min(i0 + 1, s1)]?.[k];
        return v0 === null || v1 === null || v0 === undefined || v1 === undefined ? null : v0 + f * (v1 - v0);
      });
      composite[k][b] = median(vals);
    }
  }

  // Key phases on the driving arm
  const r = composite[`reach${arm}`], fa = composite[`forearm${arm}`];
  let finish = 0;
  r.forEach((v, b) => { if (v !== null && (r[finish] === null || v < r[finish])) finish = b; });
  let catchB = null;
  for (let b = 1; b < finish; b++) if (fa[b] !== null && (catchB === null || fa[b] < fa[catchB])) catchB = b;
  const recovery = Math.round((finish + BINS) / 2) % BINS;
  const at = b => b === null ? null : Object.fromEntries(keys.map(k => [k, composite[k][b] === null ? null : Math.round(composite[k][b])]));
  const phaseBins = { entry: 0, catch: catchB, finish, recovery };

  // A real frame for each phase, from the cycle with the most data
  const best = cycles.map(([s0, s1]) => ({ s0, s1, n: series.slice(s0, s1).filter(s => s[`elbow${arm}`] !== null).length }))
    .sort((p, q) => q.n - p.n)[0];
  const sampleFor = b => b === null ? null : Math.round(best.s0 + (b / BINS) * (best.s1 - best.s0));

  return {
    quality: +quality.toFixed(2),
    cycles: cycles.length,
    period: +period.toFixed(2),
    strokeRate: +(60 / period).toFixed(1),   // full arm cycles per minute
    arm,
    facing: dir,
    composite,
    phases: Object.fromEntries(Object.entries(phaseBins).map(([name, b]) => [name, b === null ? null : {
      bin: b, pct: Math.round((b / BINS) * 100), angles: at(b), sample: sampleFor(b),
    }])),
    smoothed,
  };
}

// Plain-text summary for the AI coach
export function kinematicsSummary(k, stroke) {
  if (!k || !k.cycles) return null;
  const a = k.arm, p = k.phases;
  const v = (ph, key) => p[ph]?.angles?.[key] ?? "n/a";
  return [
    `Measured over ${k.cycles} full stroke cycle${k.cycles > 1 ? "s" : ""} (${stroke}), composite of all cycles, side view, 2D angles:`,
    `- Stroke rate: ${k.strokeRate} cycles/min (period ${k.period}s)`,
    `- Entry: elbow ${v("entry", `elbow${a}`)}deg, body line (hip drop) ${v("entry", "bodyLine")}deg, head ${v("entry", "head")}deg`,
    `- Catch: elbow ${v("catch", `elbow${a}`)}deg, forearm ${v("catch", `forearm${a}`)}deg from vertical`,
    `- Finish: elbow ${v("finish", `elbow${a}`)}deg`,
    `- Recovery: elbow ${v("recovery", `elbow${a}`)}deg`,
    `- Pose measured on ${Math.round(k.quality * 100)}% of frames`,
  ].join("\n");
}
