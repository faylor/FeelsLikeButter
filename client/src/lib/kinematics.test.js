import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseStroke, findPeriod, smoothSamples, kinematicsSummary } from "./kinematics.js";

const ASPECT = 16 / 9;
// Synthetic side-view freestyle swimmer, head to the right, at 15 fps.
// The left arm windmills with period T; the elbow bends most mid-pull.
function swim({ T = 1.2, seconds = 5, fps = 15, noise = 0, dropEvery = 0, seed = 1 } = {}) {
  let r = seed; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const out = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps, ph = (2 * Math.PI * t) / T;
    const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
    const put = (j, x, y) => { lm[j] = { x: (x + noise * rnd()) / ASPECT, y: y + noise * rnd(), visibility: 0.9 }; };
    const sh = { x: 1.10, y: 0.50 }, hip = { x: 0.75, y: 0.53 };
    put(11, sh.x, sh.y); put(12, sh.x + 0.01, sh.y + 0.01); put(23, hip.x, hip.y); put(24, hip.x + 0.01, hip.y + 0.01);
    put(0, sh.x + 0.09, sh.y + 0.01);
    // upper arm direction rotates forward -> down -> back -> up (0 = forward)
    const th = ph;
    const el = { x: sh.x + 0.13 * Math.cos(th), y: sh.y + 0.13 * Math.sin(th) };
    const bend = 0.9 * Math.max(0, Math.sin(th));      // bends during the underwater pull
    const fth = th + bend;
    put(13, el.x, el.y); put(15, el.x + 0.12 * Math.cos(fth), el.y + 0.12 * Math.sin(fth));
    put(25, hip.x - 0.17, hip.y + 0.01); put(27, hip.x - 0.33, hip.y + 0.02);
    if (dropEvery && i % dropEvery === 0) lm[15] = { ...lm[15], visibility: 0.1 };
    out.push({ t, lm });
  }
  return out;
}

test("finds the stroke period from a sine", () => {
  const dt = 1 / 15, v = Array.from({ length: 90 }, (_, i) => Math.sin(2 * Math.PI * i * dt / 1.4));
  const p = findPeriod(v, dt);
  assert.ok(Math.abs(p.period - 1.4) < 0.1, `period ${p.period}`);
});

test("stroke rate and cycles from a clean swim", () => {
  const k = analyseStroke(swim({ T: 1.2 }));
  assert.ok(Math.abs(k.period - 1.2) < 0.1, `period ${k.period}`);
  assert.ok(Math.abs(k.strokeRate - 50) < 4, `rate ${k.strokeRate}`);
  assert.ok(k.cycles >= 3);
  assert.equal(k.facing, 1);
  // catch comes after entry and before the finish
  assert.ok(k.phases.catch && k.phases.catch.bin > 0 && k.phases.catch.bin < k.phases.finish.bin);
  // elbow is bent at the catch and nearly straight at entry
  assert.ok(k.phases.catch.angles.elbowL < k.phases.entry.angles.elbowL - 20);
});

test("noise and dropped frames are smoothed over", () => {
  const k = analyseStroke(swim({ T: 1.5, seconds: 6, noise: 0.006, dropEvery: 4 }));
  assert.ok(Math.abs(k.period - 1.5) < 0.15, `period ${k.period}`);
  assert.ok(k.quality > 0.9);
});

test("gaps longer than allowed stay empty", () => {
  const s = swim({ seconds: 2 });
  for (let i = 5; i < 15; i++) s[i].lm[15] = { ...s[i].lm[15], visibility: 0 };
  const sm = smoothSamples(s, { aspect: ASPECT, maxGap: 0.35 });
  assert.equal(sm[10].lm[15], null);
});

test("summary text for the coach", () => {
  const txt = kinematicsSummary(analyseStroke(swim()), "Freestyle");
  assert.match(txt, /Stroke rate: \d/);
  assert.match(txt, /Catch: elbow \d+deg/);
});
